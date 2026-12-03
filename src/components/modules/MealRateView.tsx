import React, { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Lock,
  Unlock,
  Utensils,
} from 'lucide-react';
import {
  isOwnerOrAdmin,
  type ExpenseAllocationRule,
  type LanguageCode,
  type MealEntry,
  type MessWorkspace,
  type MonthlyFinancialSummary,
  type UserRole,
} from '../../types/messmate';
import {
  setMonthLock,
  updateMessWorkspaceSettings,
} from '../../services/messService';
import {
  formatCurrency,
  formatMeals,
  formatMonthLabel,
} from '../../utils/calculations';
import { exportReportToExcel, exportReportToPDF } from '../../utils/exports';
import { useTranslation } from '../../hooks/useTranslation';
import { ConfirmDialog, useToast } from '../shared/Feedback';

interface MealRateViewProps {
  workspace: MessWorkspace;
  currentUid: string;
  actorName: string;
  userRole: UserRole;
  language: LanguageCode;
  selectedMonth: string;
  isMonthLocked: boolean;
  summary: MonthlyFinancialSummary;
  meals: MealEntry[];
  onOpenMemberAccount: (memberId: string) => void;
}

export const MealRateView: React.FC<MealRateViewProps> = ({
  workspace,
  currentUid,
  actorName,
  userRole,
  language,
  selectedMonth,
  isMonthLocked,
  summary,
  meals,
  onOpenMemberAccount,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const isAdmin = isOwnerOrAdmin(userRole);
  const currency = workspace.currency;
  const [updatingRule, setUpdatingRule] = useState(false);
  const [confirmLockOpen, setConfirmLockOpen] = useState(false);
  const [locking, setLocking] = useState(false);
  const [mealBreakdownTab, setMealBreakdownTab] = useState<'daily' | 'member'>('daily');

  const monthMeals = useMemo(
    () => meals.filter((m) => m.month === selectedMonth && m.status !== 'pending'),
    [meals, selectedMonth]
  );

  const dailyMealRows = useMemo(() => {
    const byDate = new Map<
      string,
      {
        date: string;
        diners: Set<string>;
        breakfast: number;
        lunch: number;
        dinner: number;
        guest: number;
        totalMeals: number;
      }
    >();
    for (const m of monthMeals) {
      const existing = byDate.get(m.date) || {
        date: m.date,
        diners: new Set<string>(),
        breakfast: 0,
        lunch: 0,
        dinner: 0,
        guest: 0,
        totalMeals: 0,
      };
      if ((m.totalMeals || 0) > 0) {
        existing.diners.add(m.memberId);
      }
      existing.breakfast += Number(m.breakfast) || 0;
      existing.lunch += Number(m.lunch) || 0;
      existing.dinner += Number(m.dinner) || 0;
      existing.guest += Number(m.guest) || 0;
      existing.totalMeals += Number(m.totalMeals) || 0;
      byDate.set(m.date, existing);
    }
    return Array.from(byDate.values())
      .map((row) => ({
        date: row.date,
        dinerCount: row.diners.size,
        breakfast: row.breakfast,
        lunch: row.lunch,
        dinner: row.dinner,
        guest: row.guest,
        totalMeals: row.totalMeals,
      }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [monthMeals]);

  const memberDaysLogged = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const m of monthMeals) {
      if ((m.totalMeals || 0) <= 0) continue;
      const set = map.get(m.memberId) || new Set<string>();
      set.add(m.date);
      map.set(m.memberId, set);
    }
    return map;
  }, [monthMeals]);

  const mealColumnTotals = useMemo(
    () =>
      dailyMealRows.reduce(
        (acc, r) => ({
          breakfast: acc.breakfast + r.breakfast,
          lunch: acc.lunch + r.lunch,
          dinner: acc.dinner + r.dinner,
          guest: acc.guest + r.guest,
          totalMeals: acc.totalMeals + r.totalMeals,
        }),
        { breakfast: 0, lunch: 0, dinner: 0, guest: 0, totalMeals: 0 }
      ),
    [dailyMealRows]
  );

  const daysLogged = dailyMealRows.length;
  const avgMealsPerDay = daysLogged > 0 ? summary.totalMonthlyMeals / daysLogged : 0;

  const handleAllocationChange = async (rule: ExpenseAllocationRule) => {
    if (!isAdmin || rule === workspace.expenseAllocationRule) return;
    setUpdatingRule(true);
    try {
      await updateMessWorkspaceSettings(
        workspace.id,
        { expenseAllocationRule: rule },
        currentUid,
        actorName
      );
      notify(
        `Shared expense allocation updated to ${rule === 'equal' ? 'Equal Split' : 'By Meal Count'}.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update allocation rule.', 'error');
    } finally {
      setUpdatingRule(false);
    }
  };

  const handleConfirmToggleLock = async () => {
    if (!isAdmin) return;
    setLocking(true);
    try {
      await setMonthLock(
        workspace.id,
        selectedMonth,
        currentUid,
        !isMonthLocked,
        !isMonthLocked ? 'Finalized monthly ledger' : 'Reopened for adjustments',
        {
          totalMeals: summary.totalMonthlyMeals,
          marketExpenses: summary.totalMarketCost,
          otherExpenses: summary.approvedSharedExpenses,
          mealRate: summary.currentMealRate,
          totalDeposits: summary.totalDeposits,
          totalDue: summary.totalDue,
        },
        actorName
      );
      notify(
        !isMonthLocked
          ? `${formatMonthLabel(selectedMonth)} finalized and locked.`
          : `${formatMonthLabel(selectedMonth)} reopened.`,
        'info'
      );
      setConfirmLockOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update month lock.', 'error');
    } finally {
      setLocking(false);
    }
  };

  const ledgerHeaders = [
    'Member ID',
    'Member Name',
    'Status',
    'Total Meals',
    'Meal Cost',
    'Shared Expenses',
    'Fixed Charges',
    'Individual & Other',
    'Total Bill',
    'Prev Balance',
    'Deposits',
    'Closing Balance',
  ];

  const ledgerRows = summary.memberSummaries.map((s) => [
    s.member.memberCode,
    s.member.fullName,
    s.member.status,
    s.totalMeals,
    s.mealCost.toFixed(2),
    s.allocatedSharedExpenses.toFixed(2),
    s.fixedCharges.toFixed(2),
    (s.individualExpenses + s.otherIndividualCharges).toFixed(2),
    s.totalBill.toFixed(2),
    s.previousBalance.toFixed(2),
    s.totalDeposits.toFixed(2),
    s.currentBalance.toFixed(2),
  ]);

  const handleExportPDF = () => {
    exportReportToPDF({
      filename: `messmate-meal-rate-${selectedMonth}`,
      title: `Meal Rate & Financial Sheet — ${formatMonthLabel(selectedMonth)}`,
      subtitle: `${workspace.name} · Currency: ${currency}`,
      headers: ledgerHeaders,
      rows: ledgerRows,
      summaryLines: [
        { label: 'Total Monthly Meals', value: formatMeals(summary.totalMonthlyMeals) },
        { label: 'Market Cost', value: formatCurrency(summary.totalMarketCost, currency) },
        { label: 'Current Meal Rate', value: formatCurrency(summary.currentMealRate, currency) },
        { label: 'Approved Shared Expenses', value: formatCurrency(summary.approvedSharedExpenses, currency) },
        { label: 'Total Deposits', value: formatCurrency(summary.totalDeposits, currency) },
      ],
    });
  };

  const handleExportExcel = () => {
    exportReportToExcel({
      filename: `messmate-meal-rate-${selectedMonth}`,
      title: `Meal Rate & Financial Sheet — ${formatMonthLabel(selectedMonth)}`,
      subtitle: `${workspace.name} · Currency: ${currency}`,
      headers: ledgerHeaders,
      rows: ledgerRows,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.nav.mealRate}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Live settlement sheet for {formatMonthLabel(selectedMonth)}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportPDF}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-[#E5E7EB] text-[#1A1F1D] text-xs font-medium rounded-lg hover:bg-[#F7F8FA]"
          >
            <FileText className="w-3.5 h-3.5 text-[#176B50]" />
            {t.exportPdf}
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-[#E5E7EB] text-[#1A1F1D] text-xs font-medium rounded-lg hover:bg-[#F7F8FA]"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#176B50]" />
            {t.exportExcel}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setConfirmLockOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors ${
                isMonthLocked
                  ? 'bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] hover:bg-[#FEF3C7]'
                  : 'bg-[#176B50] text-white hover:bg-[#125540]'
              }`}
            >
              {isMonthLocked ? (
                <Unlock className="w-3.5 h-3.5" />
              ) : (
                <Lock className="w-3.5 h-3.5" />
              )}
              {isMonthLocked ? t.closing.reopenMonth : t.closing.lockMonth}
            </button>
          )}
        </div>
      </div>

      {/* Top Calculation Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">Total Monthly Meals</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#1A1F1D]">
            {formatMeals(summary.totalMonthlyMeals)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">Monthly Market Cost</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#1A1F1D]">
            {formatCurrency(summary.totalMarketCost, currency)}
          </div>
        </div>
        <div className="bg-[#E8F5EF]/70 border border-[#176B50]/25 rounded-xl p-4">
          <div className="text-xs font-medium text-[#176B50]">Current Meal Rate</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#176B50]">
            {formatCurrency(summary.currentMealRate, currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">Other Shared Expenses</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#1A1F1D]">
            {formatCurrency(summary.approvedSharedExpenses, currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">Total Deposits</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#176B50]">
            {formatCurrency(summary.totalDeposits, currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">Mess Cash Balance</div>
          <div
            className={`mt-1.5 text-lg font-semibold font-mono tabular-nums ${
              summary.closingCashBalance >= 0 ? 'text-[#176B50]' : 'text-[#DC2626]'
            }`}
          >
            {formatCurrency(summary.closingCashBalance, currency)}
          </div>
        </div>
      </div>

      {/* Monthly & Daily Meal Consumption + Allocation Config */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-8 bg-white border border-[#E5E7EB] rounded-xl p-5 flex flex-col">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Utensils className="w-4 h-4 text-[#176B50]" />
              <div>
                <h3 className="text-sm font-semibold text-[#1A1F1D]">
                  Monthly & Daily Meal Summary
                </h3>
                <p className="text-[11px] text-[#6B7280]">
                  {formatMonthLabel(selectedMonth)} · {daysLogged} day(s) logged · Avg{' '}
                  <span className="font-mono font-semibold text-[#176B50]">
                    {formatMeals(avgMealsPerDay)}
                  </span>{' '}
                  meals/day
                </p>
              </div>
            </div>

            <div className="inline-flex items-center p-1 bg-[#F7F8FA] border border-[#E5E7EB] rounded-lg text-xs self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setMealBreakdownTab('daily')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  mealBreakdownTab === 'daily'
                    ? 'bg-white text-[#1A1F1D] shadow-2xs'
                    : 'text-[#6B7280] hover:text-[#1A1F1D]'
                }`}
              >
                Daily Totals
              </button>
              <button
                type="button"
                onClick={() => setMealBreakdownTab('member')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  mealBreakdownTab === 'member'
                    ? 'bg-white text-[#1A1F1D] shadow-2xs'
                    : 'text-[#6B7280] hover:text-[#1A1F1D]'
                }`}
              >
                Per Member
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 mb-4 text-xs">
            <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
              <div className="text-[11px] text-[#6B7280]">Month Total Meals</div>
              <div className="mt-0.5 text-base font-semibold font-mono tabular-nums text-[#1A1F1D]">
                {formatMeals(summary.totalMonthlyMeals)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
              <div className="text-[11px] text-[#6B7280]">Days with Meals</div>
              <div className="mt-0.5 text-base font-semibold font-mono tabular-nums text-[#1A1F1D]">
                {daysLogged}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#E8F5EF]/70 border border-[#176B50]/20">
              <div className="text-[11px] font-medium text-[#176B50]">Daily Avg Meals</div>
              <div className="mt-0.5 text-base font-semibold font-mono tabular-nums text-[#176B50]">
                {formatMeals(avgMealsPerDay)}
              </div>
            </div>
          </div>

          {mealBreakdownTab === 'daily' ? (
            dailyMealRows.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-[#6B7280] bg-[#F7F8FA] border border-dashed border-[#E5E7EB] rounded-lg">
                No meals logged for {formatMonthLabel(selectedMonth)} yet. Daily and monthly totals remain 0.00 until meal entries are recorded.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-64 overflow-y-auto border border-[#E5E7EB] rounded-lg">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-[#F7F8FA] border-b border-[#E5E7EB] text-[11px] font-semibold text-[#6B7280]">
                    <tr>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-2.5 text-right">Diners</th>
                      <th className="py-2.5 px-2.5 text-right">Breakfast</th>
                      <th className="py-2.5 px-2.5 text-right">Lunch</th>
                      <th className="py-2.5 px-2.5 text-right">Dinner</th>
                      <th className="py-2.5 px-2.5 text-right">Guest</th>
                      <th className="py-2.5 px-3 text-right">Day Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-xs">
                    {dailyMealRows.map((row) => (
                      <tr key={row.date} className="hover:bg-[#F7F8FA]/70">
                        <td className="py-2 px-3 font-mono text-[#1A1F1D] whitespace-nowrap">
                          {row.date}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[#6B7280]">
                          {row.dinerCount}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatMeals(row.breakfast)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatMeals(row.lunch)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatMeals(row.dinner)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatMeals(row.guest)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-[#176B50]">
                          {formatMeals(row.totalMeals)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-[#F7F8FA] border-t border-[#E5E7EB] text-xs font-semibold text-[#1A1F1D]">
                    <tr>
                      <td className="py-2 px-3">Month Total</td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[#6B7280]">
                        —
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                        {formatMeals(mealColumnTotals.breakfast)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                        {formatMeals(mealColumnTotals.lunch)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                        {formatMeals(mealColumnTotals.dinner)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                        {formatMeals(mealColumnTotals.guest)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[#176B50]">
                        {formatMeals(mealColumnTotals.totalMeals)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )
          ) : (
            <div className="overflow-x-auto max-h-64 overflow-y-auto border border-[#E5E7EB] rounded-lg">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[#F7F8FA] border-b border-[#E5E7EB] text-[11px] font-semibold text-[#6B7280]">
                  <tr>
                    <th className="py-2.5 px-3">Member</th>
                    <th className="py-2.5 px-2.5 text-right">Days</th>
                    <th className="py-2.5 px-2.5 text-right">B</th>
                    <th className="py-2.5 px-2.5 text-right">L</th>
                    <th className="py-2.5 px-2.5 text-right">D</th>
                    <th className="py-2.5 px-2.5 text-right">Guest</th>
                    <th className="py-2.5 px-2.5 text-right">Month Total</th>
                    <th className="py-2.5 px-3 text-right">Daily Avg</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9] text-xs">
                  {summary.memberSummaries.map((s) => {
                    const mDays = memberDaysLogged.get(s.member.id)?.size || 0;
                    const memberAvg = daysLogged > 0 ? s.totalMeals / daysLogged : 0;
                    return (
                      <tr
                        key={s.member.id}
                        onClick={() => onOpenMemberAccount(s.member.id)}
                        className="hover:bg-[#F7F8FA]/80 cursor-pointer"
                      >
                        <td className="py-2 px-3 font-medium text-[#1A1F1D] whitespace-nowrap">
                          {s.member.fullName}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[#6B7280]">
                          {mDays}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatMeals(s.breakfastTotal)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatMeals(s.lunchTotal)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatMeals(s.dinnerTotal)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatMeals(s.guestTotal)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-[#176B50]">
                          {formatMeals(s.totalMeals)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[#4B5563]">
                          {formatMeals(memberAvg)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="lg:col-span-4 bg-white border border-[#E5E7EB] rounded-xl p-5">
          <h3 className="text-sm font-semibold text-[#1A1F1D]">
            Shared Expense Allocation Rule
          </h3>
          <p className="text-xs text-[#6B7280] mt-1">
            Configure how approved utility & staff expenses are divided.
          </p>
          <div className="mt-4 space-y-2">
            {(
              [
                {
                  id: 'equal',
                  title: 'Equal Split',
                  desc: 'Divided equally across active/participating members.',
                },
                {
                  id: 'by_meal_count',
                  title: 'By Meal Count',
                  desc: 'Proportional to each member’s monthly meal consumption.',
                },
              ] as const
            ).map((opt) => {
              const active = workspace.expenseAllocationRule === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={!isAdmin || updatingRule}
                  onClick={() => handleAllocationChange(opt.id)}
                  className={`w-full text-left p-3 rounded-lg border text-xs transition-colors ${
                    active
                      ? 'bg-[#E8F5EF] border-[#176B50] text-[#1A1F1D]'
                      : 'bg-white border-[#E5E7EB] text-[#4B5563] hover:bg-[#F7F8FA]'
                  } disabled:opacity-75`}
                >
                  <div className="font-semibold flex items-center justify-between">
                    <span>{opt.title}</span>
                    {active && <span className="text-[#176B50] text-[11px]">Active</span>}
                  </div>
                  <div className="text-[11px] text-[#6B7280] mt-0.5">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Individual Member Bill & Balance Sheet */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#1A1F1D]">
            Member-wise Consumption, Bill & Balance Sheet
          </h3>
          <span className="text-xs text-[#6B7280]">Click a member to open full statement</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                <th className="py-3 px-4">Member</th>
                <th className="py-3 px-3 text-right">Meals</th>
                <th className="py-3 px-3 text-right">Meal Cost</th>
                <th className="py-3 px-3 text-right">Shared Exp.</th>
                <th className="py-3 px-3 text-right">Fixed & Other</th>
                <th className="py-3 px-3 text-right">Total Bill</th>
                <th className="py-3 px-3 text-right">Prev. Bal</th>
                <th className="py-3 px-3 text-right">Deposits</th>
                <th className="py-3 px-4 text-right">Net Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-xs">
              {summary.memberSummaries.map((s) => (
                <tr
                  key={s.member.id}
                  onClick={() => onOpenMemberAccount(s.member.id)}
                  className="hover:bg-[#F7F8FA]/80 cursor-pointer transition-colors"
                >
                  <td className="py-3 px-4 font-medium text-[#1A1F1D] whitespace-nowrap">
                    {s.member.fullName}{' '}
                    <span className="text-[11px] font-mono text-[#6B7280]">
                      ({s.member.memberCode})
                    </span>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {formatMeals(s.totalMeals)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {formatCurrency(s.mealCost, currency)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {formatCurrency(s.allocatedSharedExpenses, currency)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {formatCurrency(
                      s.fixedCharges + s.individualExpenses + s.otherIndividualCharges,
                      currency
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#1A1F1D]">
                    {formatCurrency(s.totalBill, currency)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-[#6B7280]">
                    {formatCurrency(s.previousBalance, currency)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-[#176B50]">
                    {formatCurrency(s.totalDeposits, currency)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                      s.currentBalance > 0 ? 'text-[#DC2626]' : 'text-[#176B50]'
                    }`}
                  >
                    {formatCurrency(s.currentBalance, currency)}
                    <span className="ml-1 text-[10px] font-normal">
                      {s.currentBalance > 0 ? '(Due)' : s.currentBalance < 0 ? '(Cr)' : '(Settled)'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={confirmLockOpen}
        title={isMonthLocked ? t.closing.confirmReopenTitle : t.closing.confirmLockTitle}
        message={isMonthLocked ? t.closing.confirmReopenMsg : t.closing.confirmLockMsg}
        confirmLabel={isMonthLocked ? t.closing.reopenMonth : t.closing.lockMonth}
        cancelLabel={t.cancel}
        tone={isMonthLocked ? 'warning' : 'primary'}
        loading={locking}
        onConfirm={handleConfirmToggleLock}
        onCancel={() => setConfirmLockOpen(false)}
      />
    </div>
  );
};
