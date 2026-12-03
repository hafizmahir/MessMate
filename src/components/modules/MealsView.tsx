import React, { useMemo, useState } from 'react';
import {
  Check,
  Loader2,
  Lock,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  isManagerOrOwner,
  isOwnerOrAdmin,
  type LanguageCode,
  type MealEntry,
  type MessMember,
  type UserRole,
} from '../../types/messmate';
import {
  deleteMealEntry,
  toggleMealLock,
  upsertMealEntry,
} from '../../services/messService';
import { formatMeals, formatMonthLabel, getTodayISO } from '../../utils/calculations';
import { useTranslation } from '../../hooks/useTranslation';
import { Avatar } from '../ui/Avatar';
import { ConfirmDialog, useToast } from '../shared/Feedback';

interface MealsViewProps {
  messId: string;
  currentUid: string;
  userRole: UserRole;
  language: LanguageCode;
  selectedMonth: string;
  isMonthLocked: boolean;
  members: MessMember[];
  meals: MealEntry[];
}

interface DraftRow {
  breakfast: number;
  lunch: number;
  dinner: number;
  guest: number;
  notes: string;
}

const MEAL_STEP_OPTIONS = [0, 0.5, 1, 1.5, 2];

export const MealsView: React.FC<MealsViewProps> = ({
  messId,
  currentUid,
  userRole,
  language,
  selectedMonth,
  isMonthLocked,
  members,
  meals,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const canManage = isManagerOrOwner(userRole);
  const isAdmin = isOwnerOrAdmin(userRole);

  const defaultDate = useMemo(() => {
    const today = getTodayISO();
    return today.startsWith(selectedMonth) ? today : `${selectedMonth}-01`;
  }, [selectedMonth]);

  const [selectedDate, setSelectedDate] = useState(defaultDate);
  const [viewMode, setViewMode] = useState<'daily' | 'monthly' | 'history'>('daily');
  const [drafts, setDrafts] = useState<Record<string, DraftRow>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MealEntry | null>(null);
  const [deleting, setDeleting] = useState(false);

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === 'active'),
    [members]
  );

  const dayEntriesMap = useMemo(() => {
    const map = new Map<string, MealEntry>();
    meals
      .filter((m) => m.date === selectedDate)
      .forEach((m) => map.set(m.memberId, m));
    return map;
  }, [meals, selectedDate]);

  const getRowValues = (memberId: string): DraftRow => {
    if (drafts[memberId]) return drafts[memberId];
    const existing = dayEntriesMap.get(memberId);
    if (existing) {
      return {
        breakfast: existing.breakfast,
        lunch: existing.lunch,
        dinner: existing.dinner,
        guest: existing.guest,
        notes: existing.notes || '',
      };
    }
    return { breakfast: 0, lunch: 0, dinner: 0, guest: 0, notes: '' };
  };

  const updateDraft = (memberId: string, patch: Partial<DraftRow>) => {
    const current = getRowValues(memberId);
    setDrafts((prev) => ({
      ...prev,
      [memberId]: { ...current, ...patch },
    }));
  };

  const canEditEntry = (entry?: MealEntry) => {
    if (isAdmin) return true;
    if (!canManage) return false;
    if (isMonthLocked) return false;
    if (entry?.isLocked) return false;
    return true;
  };

  const handleSaveRow = async (member: MessMember) => {
    const existing = dayEntriesMap.get(member.id);
    if (!canEditEntry(existing)) return;
    const vals = getRowValues(member.id);
    setSavingId(member.id);
    try {
      await upsertMealEntry(
        messId,
        currentUid,
        {
          date: selectedDate,
          memberId: member.id,
          memberName: member.fullName,
          breakfast: vals.breakfast,
          lunch: vals.lunch,
          dinner: vals.dinner,
          guest: vals.guest,
          notes: vals.notes,
        },
        existing
      );
      setDrafts((prev) => {
        const copy = { ...prev };
        delete copy[member.id];
        return copy;
      });
      notify(`Saved meals for ${member.fullName}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save meal row.', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveAllChanged = async () => {
    setBulkSaving(true);
    try {
      for (const m of activeMembers) {
        const existing = dayEntriesMap.get(m.id);
        if (!canEditEntry(existing)) continue;
        if (drafts[m.id] || !existing) {
          const vals = getRowValues(m.id);
          await upsertMealEntry(
            messId,
            currentUid,
            {
              date: selectedDate,
              memberId: m.id,
              memberName: m.fullName,
              breakfast: vals.breakfast,
              lunch: vals.lunch,
              dinner: vals.dinner,
              guest: vals.guest,
              notes: vals.notes,
            },
            existing
          );
        }
      }
      setDrafts({});
      notify(`Daily meal sheet saved for ${selectedDate}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save daily sheet.', 'error');
    } finally {
      setBulkSaving(false);
    }
  };

  const dailyTotals = useMemo(() => {
    return activeMembers.reduce(
      (acc, m) => {
        const v = getRowValues(m.id);
        acc.breakfast += v.breakfast;
        acc.lunch += v.lunch;
        acc.dinner += v.dinner;
        acc.guest += v.guest;
        acc.total += v.breakfast + v.lunch + v.dinner + v.guest;
        return acc;
      },
      { breakfast: 0, lunch: 0, dinner: 0, guest: 0, total: 0 }
    );
  }, [activeMembers, drafts, dayEntriesMap]);

  // Monthly summary by member
  const monthlyByMember = useMemo(() => {
    const monthMeals = meals.filter((m) => m.month === selectedMonth);
    return members.map((m) => {
      const list = monthMeals.filter((x) => x.memberId === m.id);
      return {
        member: m,
        daysLogged: list.length,
        breakfast: list.reduce((a, b) => a + b.breakfast, 0),
        lunch: list.reduce((a, b) => a + b.lunch, 0),
        dinner: list.reduce((a, b) => a + b.dinner, 0),
        guest: list.reduce((a, b) => a + b.guest, 0),
        total: list.reduce((a, b) => a + b.totalMeals, 0),
      };
    });
  }, [members, meals, selectedMonth]);

  const monthHistory = useMemo(
    () => meals.filter((m) => m.month === selectedMonth),
    [meals, selectedMonth]
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.nav.meals}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Supports fractional decimal meals (0.5, 1, 1.5, 2) across Breakfast, Lunch, Dinner & Guest meals.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white border border-[#E5E7EB] rounded-lg">
          {([
            { id: 'daily', label: 'Daily Entry' },
            { id: 'monthly', label: 'Monthly Summary' },
            { id: 'history', label: 'Entry History' },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setViewMode(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewMode === tab.id
                  ? 'bg-[#E8F5EF] text-[#176B50]'
                  : 'text-[#6B7280] hover:text-[#1A1F1D]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {isMonthLocked && (
        <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] flex items-center gap-2">
          <Lock className="w-4 h-4 shrink-0" />
          <span>
            {formatMonthLabel(selectedMonth)} is finalized and locked. Only Mess Admins can modify finalized meal records.
          </span>
        </div>
      )}

      {viewMode === 'daily' && (
        <>
          {/* Daily Controls & Summary Strip */}
          <div className="bg-white border border-[#E5E7EB] rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-medium text-[#374151]">
                Meal Date:
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => {
                    if (e.target.value) {
                      setSelectedDate(e.target.value);
                      setDrafts({});
                    }
                  }}
                  className="ml-2 px-3 py-1.5 font-mono text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                />
              </label>
              <div className="text-xs text-[#6B7280] tabular-nums">
                B: <strong>{formatMeals(dailyTotals.breakfast)}</strong> · L:{' '}
                <strong>{formatMeals(dailyTotals.lunch)}</strong> · D:{' '}
                <strong>{formatMeals(dailyTotals.dinner)}</strong> · Guest:{' '}
                <strong>{formatMeals(dailyTotals.guest)}</strong> · Total:{' '}
                <strong className="text-[#176B50]">{formatMeals(dailyTotals.total)}</strong>
              </div>
            </div>

            {canManage && (!isMonthLocked || isAdmin) && (
              <button
                type="button"
                disabled={bulkSaving}
                onClick={handleSaveAllChanged}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {bulkSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Daily Sheet
              </button>
            )}
          </div>

          {/* Daily Entry Table */}
          <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                    <th className="py-3 px-4">Member</th>
                    <th className="py-3 px-3">Breakfast</th>
                    <th className="py-3 px-3">Lunch</th>
                    <th className="py-3 px-3">Dinner</th>
                    <th className="py-3 px-3">Guest Meals</th>
                    <th className="py-3 px-4 text-right">Daily Total</th>
                    <th className="py-3 px-4">Status / Lock</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9] text-xs">
                  {activeMembers.map((member) => {
                    const existing = dayEntriesMap.get(member.id);
                    const vals = getRowValues(member.id);
                    const rowTotal = vals.breakfast + vals.lunch + vals.dinner + vals.guest;
                    const editable = canEditEntry(existing);
                    const dirty = Boolean(drafts[member.id]);

                    return (
                      <tr key={member.id} className="hover:bg-[#F7F8FA]/60">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <Avatar src={member.photoUrl} name={member.fullName} size="sm" />
                            <div>
                              <div className="font-medium text-[#1A1F1D] whitespace-nowrap">
                                {member.fullName}
                              </div>
                              <div className="text-[11px] font-mono text-[#6B7280]">
                                {member.memberCode}
                              </div>
                            </div>
                          </div>
                        </td>
                        {(['breakfast', 'lunch', 'dinner', 'guest'] as const).map((field) => (
                          <td key={field} className="py-3 px-3">
                            <div className="flex items-center gap-1">
                              <select
                                disabled={!editable}
                                value={
                                  MEAL_STEP_OPTIONS.includes(vals[field])
                                    ? String(vals[field])
                                    : 'custom'
                                }
                                onChange={(e) => {
                                  if (e.target.value !== 'custom') {
                                    updateDraft(member.id, {
                                      [field]: Number(e.target.value),
                                    });
                                  }
                                }}
                                className="px-2 py-1.5 font-mono text-xs border border-[#E5E7EB] rounded-md bg-white disabled:bg-[#F7F8FA]"
                              >
                                {MEAL_STEP_OPTIONS.map((opt) => (
                                  <option key={opt} value={String(opt)}>
                                    {opt}
                                  </option>
                                ))}
                                {!MEAL_STEP_OPTIONS.includes(vals[field]) && (
                                  <option value="custom">{vals[field]}</option>
                                )}
                              </select>
                              <input
                                type="number"
                                step="0.5"
                                min="0"
                                max={field === 'guest' ? 50 : 20}
                                disabled={!editable}
                                value={vals[field]}
                                onChange={(e) =>
                                  updateDraft(member.id, {
                                    [field]: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="w-14 px-2 py-1.5 font-mono text-xs border border-[#E5E7EB] rounded-md disabled:bg-[#F7F8FA]"
                              />
                            </div>
                          </td>
                        ))}
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#176B50]">
                          {formatMeals(rowTotal)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {existing?.isLocked ? (
                            <span className="inline-flex items-center gap-1 text-[#B45309] font-medium">
                              <Lock className="w-3 h-3" /> Finalized
                            </span>
                          ) : existing ? (
                            <span className="text-[#176B50]">Logged</span>
                          ) : (
                            <span className="text-[#9CA3AF]">Not logged</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {editable && (
                              <button
                                type="button"
                                disabled={savingId === member.id}
                                onClick={() => handleSaveRow(member)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
                                  dirty
                                    ? 'bg-[#176B50] text-white hover:bg-[#125540]'
                                    : 'border border-[#E5E7EB] text-[#374151] hover:bg-[#F7F8FA]'
                                }`}
                              >
                                {savingId === member.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Check className="w-3 h-3" />
                                )}
                                Save
                              </button>
                            )}
                            {existing && isAdmin && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await toggleMealLock(messId, existing.id, !existing.isLocked);
                                    notify(
                                      !existing.isLocked
                                        ? `Finalized & locked ${member.fullName}'s entry.`
                                        : `Unlocked ${member.fullName}'s entry.`,
                                      'info'
                                    );
                                  } catch (err) {
                                    notify(
                                      err instanceof Error ? err.message : 'Unable to update lock.',
                                      'error'
                                    );
                                  }
                                }}
                                title={existing.isLocked ? 'Unlock record' : 'Finalize & Lock record'}
                                className="p-1.5 rounded-md text-[#6B7280] hover:text-[#1A1F1D] hover:bg-[#F3F4F6]"
                              >
                                {existing.isLocked ? (
                                  <Unlock className="w-3.5 h-3.5" />
                                ) : (
                                  <Lock className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                            {existing && editable && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(existing)}
                                title="Delete meal entry"
                                className="p-1.5 rounded-md text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {viewMode === 'monthly' && (
        <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#1A1F1D]">
              Monthly Meal Summary · {formatMonthLabel(selectedMonth)}
            </h3>
            <span className="text-xs font-mono tabular-nums font-semibold text-[#176B50]">
              Total: {formatMeals(monthlyByMember.reduce((a, b) => a + b.total, 0))} meals
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                  <th className="py-3 px-4">Member</th>
                  <th className="py-3 px-4 text-right">Days Logged</th>
                  <th className="py-3 px-4 text-right">Breakfast</th>
                  <th className="py-3 px-4 text-right">Lunch</th>
                  <th className="py-3 px-4 text-right">Dinner</th>
                  <th className="py-3 px-4 text-right">Guest</th>
                  <th className="py-3 px-4 text-right">Monthly Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {monthlyByMember.map((row) => (
                  <tr key={row.member.id} className="hover:bg-[#F7F8FA]/60">
                    <td className="py-3 px-4 font-medium text-[#1A1F1D]">
                      {row.member.fullName}{' '}
                      <span className="text-[11px] font-mono text-[#6B7280]">
                        ({row.member.memberCode})
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#6B7280]">
                      {row.daysLogged}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {formatMeals(row.breakfast)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {formatMeals(row.lunch)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {formatMeals(row.dinner)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {formatMeals(row.guest)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#176B50]">
                      {formatMeals(row.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {viewMode === 'history' && (
        <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5E7EB]">
            <h3 className="text-sm font-semibold text-[#1A1F1D]">
              Meal Entry History · {formatMonthLabel(selectedMonth)}
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Member</th>
                  <th className="py-3 px-4 text-right">B / L / D / G</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {monthHistory.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-4 font-mono text-[#4B5563]">{m.date}</td>
                    <td className="py-2.5 px-4 font-medium text-[#1A1F1D]">{m.memberName}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                      {formatMeals(m.breakfast)} / {formatMeals(m.lunch)} /{' '}
                      {formatMeals(m.dinner)} / {formatMeals(m.guest)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[#176B50]">
                      {formatMeals(m.totalMeals)}
                    </td>
                    <td className="py-2.5 px-4 text-[#6B7280]">
                      {m.isLocked ? 'Finalized' : 'Editable'}
                    </td>
                  </tr>
                ))}
                {monthHistory.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-xs text-[#6B7280]">
                      No meal entries found for {formatMonthLabel(selectedMonth)}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Meal Entry"
        message={
          deleteTarget
            ? `Delete meal entry for ${deleteTarget.memberName} on ${deleteTarget.date}? This will immediately recalculate monthly totals.`
            : ''
        }
        confirmLabel={t.delete}
        cancelLabel={t.cancel}
        tone="danger"
        loading={deleting}
        onConfirm={async () => {
          if (!deleteTarget) return;
          setDeleting(true);
          try {
            await deleteMealEntry(messId, deleteTarget.id);
            notify(`Deleted meal entry for ${deleteTarget.memberName}.`, 'info');
            setDeleteTarget(null);
          } catch (err) {
            notify(err instanceof Error ? err.message : 'Unable to delete entry.', 'error');
          } finally {
            setDeleting(false);
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
