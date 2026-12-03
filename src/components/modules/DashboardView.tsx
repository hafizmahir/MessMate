import React, { useMemo } from 'react';
import {
  ArrowRight,
  Bell,
  CalendarClock,
  Plus,
  ShoppingBasket,
  Utensils,
} from 'lucide-react';
import {
  isManagerOrOwner,
  type AppSection,
  type DepositRecord,
  type LanguageCode,
  type MarketPurchase,
  type MealEntry,
  type MessMember,
  type MessNotice,
  type MessWorkspace,
  type MonthlyFinancialSummary,
  type SharedExpense,
  type UserRole,
} from '../../types/messmate';
import { useTranslation } from '../../hooks/useTranslation';
import {
  formatCurrency,
  formatMeals,
  formatMonthLabel,
  getTodayISO,
} from '../../utils/calculations';
import {
  DailyMarketExpenseChart,
  MemberExpenseDistributionChart,
  MonthlyDepositOverviewChart,
  MonthlyIncomeVsExpenseChart,
  MonthlyMealStatsChart,
} from '../ui/Charts';
import { Avatar } from '../ui/Avatar';

interface DashboardViewProps {
  workspace: MessWorkspace;
  summary: MonthlyFinancialSummary;
  members: MessMember[];
  meals: MealEntry[];
  marketPurchases: MarketPurchase[];
  deposits: DepositRecord[];
  expenses: SharedExpense[];
  notices: MessNotice[];
  selectedMonth: string;
  userRole: UserRole;
  language: LanguageCode;
  onNavigate: (section: AppSection) => void;
  onSelectMemberAccount: (memberId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  workspace,
  summary,
  meals,
  marketPurchases,
  deposits,
  expenses,
  notices,
  selectedMonth,
  userRole,
  language,
  onNavigate,
  onSelectMemberAccount,
}) => {
  const { t } = useTranslation(language);
  const currency = workspace.currency;
  const today = getTodayISO();
  const canManage = isManagerOrOwner(userRole);

  // Monthly Income vs Expense (across available months + selectedMonth)
  const incomeVsExpenseData = useMemo(() => {
    const monthsSet = new Set<string>([selectedMonth]);
    deposits.forEach((d) => monthsSet.add(d.month));
    marketPurchases.forEach((p) => monthsSet.add(p.month));
    expenses.forEach((e) => monthsSet.add(e.month));

    return Array.from(monthsSet)
      .sort()
      .slice(-6)
      .map((m) => {
        const dep = deposits
          .filter((d) => d.month === m && (!d.status || d.status === 'approved'))
          .reduce((a, b) => a + b.amount, 0);
        const mkt = marketPurchases
          .filter((p) => p.month === m && (!p.status || p.status === 'approved'))
          .reduce((a, b) => a + b.totalPrice, 0);
        const exp = expenses
          .filter((e) => e.month === m && e.approvalStatus === 'approved')
          .reduce((a, b) => a + b.amount, 0);
        return { label: m, deposits: dep, expenses: mkt + exp };
      });
  }, [deposits, marketPurchases, expenses, selectedMonth]);

  // Daily meal stats for selected month
  const dailyMealSeries = useMemo(() => {
    const byDate = new Map<string, { totalMeals: number; guest: number }>();
    meals
      .filter((m) => m.month === selectedMonth && m.status !== 'pending')
      .forEach((m) => {
        const cur = byDate.get(m.date) || { totalMeals: 0, guest: 0 };
        cur.totalMeals += m.totalMeals;
        cur.guest += m.guest;
        byDate.set(m.date, cur);
      });
    return Array.from(byDate.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, val]) => ({ date, ...val }));
  }, [meals, selectedMonth]);

  // Daily market expenses for selected month
  const dailyMarketSeries = useMemo(() => {
    const byDate = new Map<string, number>();
    marketPurchases
      .filter((p) => p.month === selectedMonth && (!p.status || p.status === 'approved'))
      .forEach((p) => {
        byDate.set(p.date, (byDate.get(p.date) || 0) + p.totalPrice);
      });
    return Array.from(byDate.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, amount]) => ({ date, amount }));
  }, [marketPurchases, selectedMonth]);

  // Deposit overview by method
  const depositMethodSeries = useMemo(() => {
    const byMethod = new Map<string, number>();
    deposits
      .filter((d) => d.month === selectedMonth && (!d.status || d.status === 'approved'))
      .forEach((d) => {
        byMethod.set(d.paymentMethod, (byMethod.get(d.paymentMethod) || 0) + d.amount);
      });
    return Array.from(byMethod.entries())
      .map(([label, amount]) => ({ label, amount }))
      .sort((a, b) => b.amount - a.amount);
  }, [deposits, selectedMonth]);

  // Member expense distribution
  const memberDistData = useMemo(
    () =>
      summary.memberSummaries
        .filter((s) => s.totalBill > 0 || s.member.status === 'active')
        .map((s) => ({
          name: s.member.fullName,
          totalBill: s.totalBill,
          mealCost: s.mealCost,
          shared:
            s.allocatedSharedExpenses +
            s.fixedCharges +
            s.individualExpenses +
            s.otherIndividualCharges,
        }))
        .sort((a, b) => b.totalBill - a.totalBill),
    [summary.memberSummaries]
  );

  // Recent combined transactions (deposits + approved/pending expenses)
  const recentTransactions = useMemo(() => {
    const depTx = deposits
      .filter((d) => d.month === selectedMonth)
      .map((d) => ({
        id: d.id,
        date: d.date,
        title: `Deposit · ${d.memberName}`,
        subtitle: `${d.paymentMethod}${d.transactionRef ? ` · ${d.transactionRef}` : ''}`,
        amount: d.amount,
        kind: 'deposit' as const,
      }));
    const expTx = expenses
      .filter((e) => e.month === selectedMonth)
      .map((e) => ({
        id: e.id,
        date: e.date,
        title: `${e.category} · ${e.description}`,
        subtitle: `Paid by ${e.paidByName} · ${e.approvalStatus}`,
        amount: -e.amount,
        kind: 'expense' as const,
      }));
    return [...depTx, ...expTx]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 6);
  }, [deposits, expenses, selectedMonth]);

  const recentMarketPurchases = useMemo(
    () => marketPurchases.filter((p) => p.month === selectedMonth).slice(0, 6),
    [marketPurchases, selectedMonth]
  );

  const todayMealsSummary = useMemo(() => {
    const todayEntries = meals.filter((m) => m.date === today);
    return {
      entries: todayEntries,
      breakfast: todayEntries.reduce((a, b) => a + b.breakfast, 0),
      lunch: todayEntries.reduce((a, b) => a + b.lunch, 0),
      dinner: todayEntries.reduce((a, b) => a + b.dinner, 0),
      guest: todayEntries.reduce((a, b) => a + b.guest, 0),
      total: todayEntries.reduce((a, b) => a + b.totalMeals, 0),
    };
  }, [meals, today]);

  const outstandingDues = useMemo(
    () =>
      summary.memberSummaries
        .filter((s) => s.dueAmount > 0.01)
        .sort((a, b) => b.dueAmount - a.dueAmount),
    [summary.memberSummaries]
  );

  const activeReminders = useMemo(
    () => notices.filter((n) => n.type === 'reminder' && !n.isResolved).slice(0, 5),
    [notices]
  );

  const recentNotices = useMemo(
    () => notices.filter((n) => n.type === 'notice').slice(0, 5),
    [notices]
  );

  const kpiCards = [
    { label: t.kpi.totalMembers, value: summary.totalMembers.toString(), sub: `${summary.activeMembers} active` },
    { label: t.kpi.activeMembers, value: summary.activeMembers.toString(), sub: `${summary.totalMembers - summary.activeMembers} inactive` },
    { label: t.kpi.totalMeals, value: formatMeals(summary.totalMonthlyMeals), sub: formatMonthLabel(selectedMonth) },
    { label: t.kpi.todaysMeals, value: formatMeals(summary.todayMeals), sub: today },
    { label: t.kpi.totalMarketExpenses, value: formatCurrency(summary.totalMarketCost, currency), sub: 'Bazaar purchases' },
    { label: t.kpi.totalDeposits, value: formatCurrency(summary.totalDeposits, currency), sub: 'Collected funds' },
    { label: t.kpi.totalExpenses, value: formatCurrency(summary.totalExpenses, currency), sub: `Market + ${formatCurrency(summary.approvedSharedExpenses, currency)} shared` },
    {
      label: t.kpi.currentBalance,
      value: formatCurrency(summary.closingCashBalance, currency),
      sub: summary.closingCashBalance >= 0 ? 'Cash in fund' : 'Cash deficit',
      tone: summary.closingCashBalance >= 0 ? 'positive' : 'negative',
    },
    {
      label: t.kpi.totalDue,
      value: formatCurrency(summary.totalDue, currency),
      sub: `${outstandingDues.length} members owing`,
      tone: summary.totalDue > 0 ? 'warning' : 'neutral',
    },
    {
      label: t.kpi.currentMealRate,
      value: formatCurrency(summary.currentMealRate, currency),
      sub: 'Market cost / total meals',
      tone: 'accent',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Quick Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {formatMonthLabel(selectedMonth)} Overview
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Live figures computed from verified meals, bazaar purchases, deposits & approved expenses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('meals')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Log Today&apos;s Meals
              </button>
              <button
                type="button"
                onClick={() => onNavigate('market')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#E5E7EB] text-[#1A1F1D] text-xs font-medium rounded-lg hover:bg-[#F7F8FA] transition-colors whitespace-nowrap"
              >
                <ShoppingBasket className="w-3.5 h-3.5 text-[#176B50]" />
                Add Bazaar
              </button>
            </>
          )}
        </div>
      </div>

      {/* 10 Real-time KPI Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        {kpiCards.map((kpi) => (
          <div
            key={kpi.label}
            className="bg-white border border-[#E5E7EB] rounded-xl p-4 flex flex-col justify-between"
          >
            <div className="text-xs font-medium text-[#6B7280]">{kpi.label}</div>
            <div
              className={`mt-2 text-lg sm:text-xl font-semibold font-mono tabular-nums truncate ${
                kpi.tone === 'positive'
                  ? 'text-[#176B50]'
                  : kpi.tone === 'negative'
                    ? 'text-[#DC2626]'
                    : kpi.tone === 'warning'
                      ? 'text-[#D97706]'
                      : kpi.tone === 'accent'
                        ? 'text-[#176B50]'
                        : 'text-[#1A1F1D]'
              }`}
            >
              {kpi.value}
            </div>
            <div className="mt-1 text-[11px] text-[#6B7280] truncate">{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Dashboard Charts (All 5 required charts) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <MonthlyIncomeVsExpenseChart data={incomeVsExpenseData} currency={currency} />
        <MonthlyMealStatsChart data={dailyMealSeries} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <MemberExpenseDistributionChart data={memberDistData} currency={currency} />
        <MonthlyDepositOverviewChart data={depositMethodSeries} currency={currency} />
        <DailyMarketExpenseChart data={dailyMarketSeries} currency={currency} />
      </div>

      {/* Operational & Financial Sub-sections */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Today's Meal Summary */}
        <section className="bg-white border border-[#E5E7EB] rounded-xl p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#1A1F1D]">Today&apos;s Meal Summary</h3>
              <p className="text-xs text-[#6B7280] mt-0.5 font-mono">{today}</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('meals')}
              className="text-xs font-medium text-[#176B50] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
            >
              Open Matrix <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          <div className="grid grid-cols-4 gap-2 p-3 bg-[#F7F8FA] rounded-lg border border-[#E5E7EB] text-center mb-4">
            <div>
              <div className="text-[11px] text-[#6B7280]">Breakfast</div>
              <div className="text-sm font-semibold font-mono tabular-nums text-[#1A1F1D]">
                {formatMeals(todayMealsSummary.breakfast)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#6B7280]">Lunch</div>
              <div className="text-sm font-semibold font-mono tabular-nums text-[#1A1F1D]">
                {formatMeals(todayMealsSummary.lunch)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#6B7280]">Dinner</div>
              <div className="text-sm font-semibold font-mono tabular-nums text-[#1A1F1D]">
                {formatMeals(todayMealsSummary.dinner)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#6B7280]">Guest</div>
              <div className="text-sm font-semibold font-mono tabular-nums text-[#176B50]">
                {formatMeals(todayMealsSummary.guest)}
              </div>
            </div>
          </div>
          {todayMealsSummary.entries.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#6B7280]">
              <Utensils className="w-5 h-5 mx-auto mb-2 text-[#9CA3AF]" />
              No meals logged for today yet.
            </div>
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {todayMealsSummary.entries.slice(0, 5).map((entry) => (
                <div key={entry.id} className="py-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-[#1A1F1D] truncate">{entry.memberName}</span>
                  <span className="font-mono tabular-nums text-[#374151]">
                    {formatMeals(entry.breakfast)} / {formatMeals(entry.lunch)} /{' '}
                    {formatMeals(entry.dinner)}
                    {entry.guest > 0 ? ` +${formatMeals(entry.guest)}g` : ''} ·{' '}
                    <strong className="text-[#176B50]">{formatMeals(entry.totalMeals)}</strong>
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Recent Transactions */}
        <section className="bg-white border border-[#E5E7EB] rounded-xl p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#1A1F1D]">Recent Transactions</h3>
              <p className="text-xs text-[#6B7280] mt-0.5">Deposits & shared expenses</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('deposits')}
              className="text-xs font-medium text-[#176B50] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
            >
              View All <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          {recentTransactions.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6B7280]">
              No deposits or shared expenses recorded this month.
            </div>
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {recentTransactions.map((tx) => (
                <div key={tx.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#1A1F1D] truncate">{tx.title}</div>
                    <div className="text-[11px] text-[#6B7280] truncate">
                      {tx.date} · {tx.subtitle}
                    </div>
                  </div>
                  <div
                    className={`text-xs font-mono tabular-nums font-semibold shrink-0 ${
                      tx.kind === 'deposit' ? 'text-[#176B50]' : 'text-[#DC2626]'
                    }`}
                  >
                    {tx.kind === 'deposit' ? '+' : ''}
                    {formatCurrency(tx.amount, currency)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Recent Market Purchases */}
        <section className="bg-white border border-[#E5E7EB] rounded-xl p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#1A1F1D]">Recent Market Purchases</h3>
              <p className="text-xs text-[#6B7280] mt-0.5">Latest bazaar entries</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('market')}
              className="text-xs font-medium text-[#176B50] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
            >
              View Bazaar <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          {recentMarketPurchases.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6B7280]">
              No bazaar purchases logged for {formatMonthLabel(selectedMonth)}.
            </div>
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {recentMarketPurchases.map((p) => (
                <div key={p.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#1A1F1D] truncate">
                      {p.productName}
                    </div>
                    <div className="text-[11px] text-[#6B7280] truncate">
                      {p.category} · {p.quantity} {p.unit} · {p.purchasedByName}
                    </div>
                  </div>
                  <div className="text-xs font-mono tabular-nums font-semibold text-[#1A1F1D] shrink-0">
                    {formatCurrency(p.totalPrice, currency)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Bottom Row: Outstanding Dues, Payment Reminders, Recent Notices, Monthly Financial Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Members with Outstanding Dues */}
        <section className="lg:col-span-5 bg-white border border-[#E5E7EB] rounded-xl p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#1A1F1D]">
                Members with Outstanding Dues
              </h3>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Positive closing balance where monthly bills exceed deposits
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('member-account')}
              className="text-xs font-medium text-[#176B50] hover:underline whitespace-nowrap"
            >
              Statements
            </button>
          </div>
          {outstandingDues.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#176B50] bg-[#E8F5EF]/50 rounded-lg">
              All members are settled or in positive credit for this month.
            </div>
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {outstandingDues.slice(0, 6).map((s) => (
                <div key={s.member.id} className="py-2.5 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectMemberAccount(s.member.id);
                      onNavigate('member-account');
                    }}
                    className="flex items-center gap-2.5 min-w-0 text-left hover:underline"
                  >
                    <Avatar src={s.member.photoUrl} name={s.member.fullName} size="sm" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#1A1F1D] truncate">
                        {s.member.fullName}
                      </div>
                      <div className="text-[11px] text-[#6B7280] font-mono">
                        {s.member.memberCode} · {formatMeals(s.totalMeals)} meals
                      </div>
                    </div>
                  </button>
                  <span className="text-xs font-mono tabular-nums font-semibold text-[#DC2626] shrink-0">
                    Due {formatCurrency(s.dueAmount, currency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Reminders & Notices */}
        <section className="lg:col-span-4 bg-white border border-[#E5E7EB] rounded-xl p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="text-sm font-semibold text-[#1A1F1D]">
              Upcoming Reminders & Notices
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('notice-board')}
              className="text-xs font-medium text-[#176B50] hover:underline whitespace-nowrap"
            >
              {t.nav.noticeBoard}
            </button>
          </div>
          <div className="space-y-3">
            {activeReminders.map((rem) => (
              <div
                key={rem.id}
                className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs"
              >
                <div className="flex items-center justify-between gap-2 font-medium text-[#92400E]">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                    {rem.title}
                  </span>
                  {rem.dueDate && <span className="font-mono text-[11px]">{rem.dueDate}</span>}
                </div>
                <p className="mt-1 text-[#78350F] leading-relaxed">{rem.message}</p>
              </div>
            ))}
            {recentNotices.map((ntc) => (
              <div
                key={ntc.id}
                className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB] text-xs"
              >
                <div className="flex items-center gap-1.5 font-medium text-[#1A1F1D]">
                  <Bell className="w-3.5 h-3.5 text-[#176B50] shrink-0" />
                  <span className="truncate">{ntc.title}</span>
                </div>
                <p className="mt-1 text-[#4B5563] leading-relaxed">{ntc.message}</p>
              </div>
            ))}
            {activeReminders.length === 0 && recentNotices.length === 0 && (
              <div className="py-6 text-center text-xs text-[#6B7280]">
                No active notices or payment reminders.
              </div>
            )}
          </div>
        </section>

        {/* Monthly Financial Summary */}
        <section className="lg:col-span-3 bg-white border border-[#E5E7EB] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-[#1A1F1D]">Monthly Financial Summary</h3>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Split rule:{' '}
              {workspace.expenseAllocationRule === 'equal'
                ? 'Equal per active member'
                : workspace.expenseAllocationRule === 'by_meal_count'
                  ? 'Proportional by meal count'
                  : 'Custom allocation'}
            </p>
            <dl className="mt-4 divide-y divide-[#F1F5F9] text-xs">
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-[#6B7280]">Opening Cash</dt>
                <dd className="font-mono tabular-nums text-[#374151]">
                  {formatCurrency(summary.openingCashBalance, currency)}
                </dd>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-[#6B7280]">Approved Deposits</dt>
                <dd className="font-mono tabular-nums font-medium text-[#176B50]">
                  {formatCurrency(summary.totalDeposits, currency)}
                </dd>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-[#6B7280]">Market (Bazaar) Cost</dt>
                <dd className="font-mono tabular-nums font-medium text-[#1A1F1D]">
                  {formatCurrency(summary.totalMarketCost, currency)}
                </dd>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-[#6B7280]">Approved Shared Exp.</dt>
                <dd className="font-mono tabular-nums font-medium text-[#1A1F1D]">
                  {formatCurrency(summary.approvedSharedExpenses, currency)}
                </dd>
              </div>
              {summary.approvedIndividualExpenses > 0 && (
                <div className="py-2 flex justify-between gap-2">
                  <dt className="text-[#6B7280]">Individual Exp.</dt>
                  <dd className="font-mono tabular-nums font-medium text-[#1A1F1D]">
                    {formatCurrency(summary.approvedIndividualExpenses, currency)}
                  </dd>
                </div>
              )}
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-[#6B7280]">Pending Expenses</dt>
                <dd className="font-mono tabular-nums text-[#D97706]">
                  {formatCurrency(summary.pendingSharedExpenses, currency)}
                </dd>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-[#6B7280]">Total Billed to Members</dt>
                <dd className="font-mono tabular-nums font-medium text-[#1A1F1D]">
                  {formatCurrency(summary.totalBilledAmount, currency)}
                </dd>
              </div>
              <div className="py-2 flex justify-between gap-2 font-semibold">
                <dt className="text-[#1A1F1D]">Closing Cash Balance</dt>
                <dd
                  className={`font-mono tabular-nums ${
                    summary.closingCashBalance >= 0 ? 'text-[#176B50]' : 'text-[#DC2626]'
                  }`}
                >
                  {formatCurrency(summary.closingCashBalance, currency)}
                </dd>
              </div>
            </dl>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('meal-rate')}
            className="mt-4 w-full py-2 px-3 bg-[#F7F8FA] border border-[#E5E7EB] rounded-lg text-xs font-medium text-[#1A1F1D] hover:bg-[#EFEFF2] transition-colors"
          >
            Inspect Meal Rate Calculation
          </button>
        </section>
      </div>
    </div>
  );
};
