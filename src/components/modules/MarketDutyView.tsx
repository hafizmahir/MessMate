import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Bell,
  CalendarDays,
  CheckCircle2,
  Clock,
  Edit3,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  FIELD_LIMITS,
  isManagerOrOwner,
  type LanguageCode,
  type MarketDuty,
  type MessMember,
  type UserRole,
} from '../../types/messmate';
import {
  deleteMarketDuty,
  saveMarketDuty,
  updateMarketDutyStatus,
} from '../../services/messService';
import { formatMonthLabel, getTodayISO } from '../../utils/calculations';
import { useTranslation } from '../../hooks/useTranslation';
import { ConfirmDialog, EmptyState, useToast } from '../shared/Feedback';

const dutySchema = z.object({
  date: z.string().min(10, 'Valid date required'),
  assignedMemberId: z.string().min(1, 'Select a member'),
  status: z.enum(['pending', 'completed']),
  notes: z.string().max(FIELD_LIMITS.NOTES_MAX).optional(),
  sendNotification: z.boolean().optional(),
});

type DutyFormValues = z.infer<typeof dutySchema>;

interface MarketDutyViewProps {
  messId: string;
  currentUid: string;
  actorName: string;
  userRole: UserRole;
  language: LanguageCode;
  selectedMonth: string;
  members: MessMember[];
  marketDuties: MarketDuty[];
}

export const MarketDutyView: React.FC<MarketDutyViewProps> = ({
  messId,
  currentUid,
  actorName,
  userRole,
  language,
  selectedMonth,
  members,
  marketDuties,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const canManage = isManagerOrOwner(userRole);

  const [tab, setTab] = useState<'schedule' | 'calendar' | 'history'>('schedule');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MarketDuty | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MarketDuty | null>(null);
  const [deleting, setDeleting] = useState(false);

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === 'active'),
    [members]
  );

  const monthDuties = useMemo(
    () => marketDuties.filter((d) => d.month === selectedMonth),
    [marketDuties, selectedMonth]
  );

  const memberDutyCounts = useMemo(() => {
    const map = new Map<string, { name: string; total: number; completed: number }>();
    members.forEach((m) => map.set(m.id, { name: m.fullName, total: 0, completed: 0 }));
    monthDuties.forEach((d) => {
      const cur = map.get(d.assignedMemberId) || {
        name: d.assignedMemberName,
        total: 0,
        completed: 0,
      };
      cur.total += 1;
      if (d.status === 'completed') cur.completed += 1;
      map.set(d.assignedMemberId, cur);
    });
    return Array.from(map.values());
  }, [members, monthDuties]);

  // Calendar grid generation for selectedMonth
  const calendarDays = useMemo(() => {
    const [y, m] = selectedMonth.split('-').map(Number);
    if (!y || !m) return [];
    const firstDay = new Date(y, m - 1, 1).getDay();
    const totalDays = new Date(y, m, 0).getDate();
    const cells: Array<{ day: number | null; dateStr: string; duties: MarketDuty[] }> = [];
    for (let i = 0; i < firstDay; i++) {
      cells.push({ day: null, dateStr: '', duties: [] });
    }
    for (let d = 1; d <= totalDays; d++) {
      const dateStr = `${selectedMonth}-${String(d).padStart(2, '0')}`;
      cells.push({
        day: d,
        dateStr,
        duties: monthDuties.filter((duty) => duty.date === dateStr),
      });
    }
    return cells;
  }, [selectedMonth, monthDuties]);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<DutyFormValues>({
    resolver: zodResolver(dutySchema),
    defaultValues: {
      date: getTodayISO(),
      assignedMemberId: activeMembers[0]?.id || '',
      status: 'pending',
      notes: '',
      sendNotification: true,
    },
  });

  const openModal = (duty?: MarketDuty, presetDate?: string) => {
    if (duty) {
      setEditing(duty);
      reset({
        date: duty.date,
        assignedMemberId: duty.assignedMemberId,
        status: duty.status,
        notes: duty.notes || '',
        sendNotification: false,
      });
    } else {
      setEditing(null);
      const today = getTodayISO();
      reset({
        date: presetDate || (today.startsWith(selectedMonth) ? today : `${selectedMonth}-01`),
        assignedMemberId: activeMembers[0]?.id || members[0]?.id || '',
        status: 'pending',
        notes: '',
        sendNotification: true,
      });
    }
    setModalOpen(true);
  };

  const onSubmit = async (values: DutyFormValues) => {
    const member = members.find((m) => m.id === values.assignedMemberId);
    if (!member) return;
    try {
      await saveMarketDuty(messId, currentUid, actorName, {
        id: editing?.id,
        date: values.date,
        assignedMemberId: member.id,
        assignedMemberName: member.fullName,
        status: values.status,
        notes: values.notes,
        sendNotification: values.sendNotification,
      });
      notify(
        editing
          ? `Duty updated for ${member.fullName}.`
          : `Market duty assigned to ${member.fullName}.`,
        'success'
      );
      setModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save market duty.', 'error');
    }
  };

  const handleToggleStatus = async (duty: MarketDuty) => {
    const next = duty.status === 'pending' ? 'completed' : 'pending';
    try {
      await updateMarketDutyStatus(messId, duty.id, next, currentUid, actorName);
      notify(`Duty marked as ${next}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update status.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteMarketDuty(messId, deleteTarget.id);
      notify('Market duty removed.', 'info');
      setDeleteTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete duty.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.marketDuty.title}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">{t.marketDuty.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-white border border-[#E5E7EB] rounded-lg">
            {([
              { id: 'schedule', label: t.marketDuty.scheduleView },
              { id: 'calendar', label: t.marketDuty.calendarView },
              { id: 'history', label: t.marketDuty.historyView },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === item.id ? 'bg-[#E8F5EF] text-[#176B50]' : 'text-[#6B7280]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {canManage && (
            <button
              type="button"
              onClick={() => openModal()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              {t.marketDuty.assignDuty}
            </button>
          )}
        </div>
      </div>

      {/* Member-wise Duty Summary Strip */}
      <section className="bg-white border border-[#E5E7EB] rounded-xl p-4">
        <div className="text-xs font-semibold text-[#1A1F1D] mb-3">
          Member-wise Duty Allocation · {formatMonthLabel(selectedMonth)}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {memberDutyCounts.map((row) => (
            <div
              key={row.name}
              className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB] text-xs"
            >
              <div className="font-medium text-[#1A1F1D] truncate">{row.name}</div>
              <div className="mt-1 font-mono text-[11px] text-[#6B7280] tabular-nums">
                {row.completed}/{row.total} completed
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Schedule Table */}
      {tab === 'schedule' && (
        monthDuties.length === 0 ? (
          <EmptyState
            title="No market duties scheduled"
            description={`No bazaar duties assigned for ${formatMonthLabel(selectedMonth)} yet.`}
            actionLabel={canManage ? t.marketDuty.assignDuty : undefined}
            onAction={canManage ? () => openModal() : undefined}
          />
        ) : (
          <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                    <th className="py-3 px-4">{t.table.date}</th>
                    <th className="py-3 px-4">{t.table.member}</th>
                    <th className="py-3 px-4">Notes</th>
                    <th className="py-3 px-4">{t.table.status}</th>
                    <th className="py-3 px-4">Notification</th>
                    <th className="py-3 px-4 text-right">{t.table.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9] text-xs">
                  {monthDuties.map((d) => (
                    <tr key={d.id} className="hover:bg-[#F7F8FA]/60">
                      <td className="py-3 px-4 font-mono text-[#4B5563] whitespace-nowrap">
                        {d.date}
                      </td>
                      <td className="py-3 px-4 font-medium text-[#1A1F1D] whitespace-nowrap">
                        {d.assignedMemberName}
                      </td>
                      <td className="py-3 px-4 text-[#6B7280]">{d.notes || '—'}</td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            d.status === 'completed' ? 'text-[#176B50]' : 'text-[#D97706]'
                          }`}
                        >
                          {d.status === 'completed' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <Clock className="w-3.5 h-3.5" />
                          )}
                          {d.status === 'completed' ? t.marketDuty.completed : t.marketDuty.pending}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[11px] text-[#6B7280] whitespace-nowrap">
                        {d.notified ? 'Sent' : 'Not sent'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleStatus(d)}
                                className="px-2.5 py-1 rounded-md border border-[#E5E7EB] text-[11px] font-medium text-[#1A1F1D] hover:bg-[#F7F8FA]"
                              >
                                {d.status === 'pending' ? 'Mark Done' : 'Set Pending'}
                              </button>
                              <button
                                type="button"
                                onClick={() => openModal(d)}
                                title={t.marketDuty.reassign}
                                className="p-1.5 rounded-md text-[#4B5563] hover:bg-[#F3F4F6]"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(d)}
                                title={t.delete}
                                className="p-1.5 rounded-md text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {/* Duty Calendar Grid */}
      {tab === 'calendar' && (
        <section className="bg-white border border-[#E5E7EB] rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#1A1F1D]">
              <CalendarDays className="w-4 h-4 text-[#176B50]" />
              {formatMonthLabel(selectedMonth)} Duty Calendar
            </div>
            <span className="text-xs text-[#6B7280]">Click any day to assign duty</span>
          </div>
          <div className="overflow-x-auto pb-1">
            <div className="min-w-[520px]">
              <div className="grid grid-cols-7 gap-2 text-[11px] font-semibold text-[#6B7280] mb-2 text-center">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((dayName) => (
                  <div key={dayName} className="py-1">
                    {dayName}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-2">
                {calendarDays.map((cell, idx) =>
                  cell.day === null ? (
                    <div key={`empty_${idx}`} className="min-h-[78px] rounded-lg bg-[#F7F8FA]/50" />
                  ) : (
                    <div
                      key={cell.dateStr}
                      onClick={() => canManage && openModal(undefined, cell.dateStr)}
                      className={`min-h-[78px] rounded-lg border p-2 text-xs transition-colors ${
                        canManage ? 'cursor-pointer hover:border-[#176B50]' : ''
                      } ${
                        cell.duties.length > 0
                          ? 'bg-[#E8F5EF]/35 border-[#176B50]/25'
                          : 'bg-white border-[#E5E7EB]'
                      }`}
                    >
                      <div className="font-mono text-[11px] font-semibold text-[#4B5563]">
                        {cell.day}
                      </div>
                      <div className="mt-1 space-y-1">
                        {cell.duties.map((d) => (
                          <div
                            key={d.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (canManage) openModal(d);
                            }}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium truncate ${
                              d.status === 'completed'
                                ? 'bg-[#176B50] text-white'
                                : 'bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]'
                            }`}
                          >
                            {d.assignedMemberName.split(' ')[0]}
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Full Duty History */}
      {tab === 'history' && (
        <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5E7EB]">
            <h3 className="text-sm font-semibold text-[#1A1F1D]">Complete Duty History</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                  <th className="py-3 px-4">{t.table.date}</th>
                  <th className="py-3 px-4">Month</th>
                  <th className="py-3 px-4">{t.table.member}</th>
                  <th className="py-3 px-4">{t.table.status}</th>
                  <th className="py-3 px-4">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {[...marketDuties]
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((d) => (
                    <tr key={d.id}>
                      <td className="py-2.5 px-4 font-mono text-[#4B5563]">{d.date}</td>
                      <td className="py-2.5 px-4 font-mono text-[#6B7280]">{d.month}</td>
                      <td className="py-2.5 px-4 font-medium text-[#1A1F1D]">
                        {d.assignedMemberName}
                      </td>
                      <td
                        className={`py-2.5 px-4 capitalize font-medium ${
                          d.status === 'completed' ? 'text-[#176B50]' : 'text-[#D97706]'
                        }`}
                      >
                        {d.status}
                      </td>
                      <td className="py-2.5 px-4 text-[#6B7280]">{d.notes || '—'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Assign / Reassign Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E7EB] rounded-xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-[#E5E7EB]">
              <h3 className="text-base font-semibold text-[#1A1F1D]">
                {editing ? t.marketDuty.reassign : t.marketDuty.assignDuty}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F7F8FA]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Duty Date</label>
                <input
                  type="date"
                  {...register('date')}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                />
                {errors.date && (
                  <p className="mt-1 text-[11px] text-[#DC2626]">{errors.date.message}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Assigned Member
                </label>
                <select
                  {...register('assignedMemberId')}
                  className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                >
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fullName} ({m.memberCode})
                    </option>
                  ))}
                </select>
                {errors.assignedMemberId && (
                  <p className="mt-1 text-[11px] text-[#DC2626]">
                    {errors.assignedMemberId.message}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Status</label>
                <select
                  {...register('status')}
                  className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                >
                  <option value="pending">{t.marketDuty.pending}</option>
                  <option value="completed">{t.marketDuty.completed}</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Notes</label>
                <input
                  type="text"
                  {...register('notes')}
                  placeholder="e.g. Buy rice, fish & fresh vegetables"
                  className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                />
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB] text-xs cursor-pointer">
                <input
                  type="checkbox"
                  {...register('sendNotification')}
                  className="accent-[#176B50]"
                />
                <Bell className="w-3.5 h-3.5 text-[#176B50]" />
                <span>{t.marketDuty.notifyMember}</span>
              </label>

              <div className="pt-3 border-t border-[#E5E7EB] flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium border border-[#E5E7EB] rounded-lg text-[#4B5563]"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60"
                >
                  {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {t.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Market Duty"
        message={`Remove market duty on ${deleteTarget?.date || ''} for ${deleteTarget?.assignedMemberName || ''}?`}
        confirmLabel={t.delete}
        cancelLabel={t.cancel}
        tone="danger"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
