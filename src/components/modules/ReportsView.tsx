import React, { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Printer,
} from 'lucide-react';
import {
  EXPENSE_CATEGORIES,
  MARKET_CATEGORIES,
  type DepositRecord,
  type LanguageCode,
  type MarketDuty,
  type MarketPurchase,
  type MealEntry,
  type MessMember,
  type MessWorkspace,
  type SharedExpense,
} from '../../types/messmate';
import {
  computeMonthlyFinancialSummary,
  formatCurrency,
  formatMeals,
  formatMonthLabel,
  getTodayISO,
} from '../../utils/calculations';
import { exportReportToExcel, exportReportToPDF } from '../../utils/exports';
import { useTranslation } from '../../hooks/useTranslation';
import { EmptyState } from '../shared/Feedback';

type ReportType =
  | 'daily_meal'
  | 'monthly_meal'
  | 'daily_market'
  | 'monthly_market'
  | 'expense'
  | 'deposit'
  | 'member_balance'
  | 'due'
  | 'surplus_deficit'
  | 'member_statement'
  | 'market_duty'
  | 'annual_financial';

const REPORT_TYPES: { id: ReportType; label: string }[] = [
  { id: 'daily_meal', label: 'Daily Meal Report' },
  { id: 'monthly_meal', label: 'Monthly Meal Report' },
  { id: 'daily_market', label: 'Daily Market Report' },
  { id: 'monthly_market', label: 'Monthly Market Report' },
  { id: 'expense', label: 'Expense Report' },
  { id: 'deposit', label: 'Deposit Report' },
  { id: 'member_balance', label: 'Member Balance Report' },
  { id: 'due', label: 'Due Report' },
  { id: 'surplus_deficit', label: 'Monthly Surplus / Deficit Report' },
  { id: 'member_statement', label: 'Member Account Statement' },
  { id: 'market_duty', label: 'Market Duty Report' },
  { id: 'annual_financial', label: 'Annual Financial Report' },
];

interface ReportsViewProps {
  workspace: MessWorkspace;
  language: LanguageCode;
  selectedMonth: string;
  members: MessMember[];
  meals: MealEntry[];
  marketPurchases: MarketPurchase[];
  deposits: DepositRecord[];
  expenses: SharedExpense[];
  marketDuties: MarketDuty[];
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  workspace,
  language,
  selectedMonth,
  members,
  meals,
  marketPurchases,
  deposits,
  expenses,
  marketDuties,
}) => {
  const { t } = useTranslation(language);
  const currency = workspace.currency;

  const [reportType, setReportType] = useState<ReportType>('monthly_meal');
  const [month, setMonth] = useState(selectedMonth);
  const [dateFrom, setDateFrom] = useState(`${selectedMonth}-01`);
  const [dateTo, setDateTo] = useState(getTodayISO());
  const [memberFilter, setMemberFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [yearFilter, setYearFilter] = useState<string>(selectedMonth.slice(0, 4));

  const inDateRange = (d: string) => {
    if (dateFrom && d < dateFrom) return false;
    if (dateTo && d > dateTo) return false;
    return true;
  };

  const monthSummary = useMemo(
    () =>
      computeMonthlyFinancialSummary({
        month,
        members,
        meals,
        marketPurchases,
        deposits,
        expenses,
        allocationRule: workspace.expenseAllocationRule,
        openingCashBalance: workspace.openingCashBalance,
      }),
    [
      month,
      members,
      meals,
      marketPurchases,
      deposits,
      expenses,
      workspace.expenseAllocationRule,
      workspace.openingCashBalance,
    ]
  );

  const availableCategories = useMemo(() => {
    if (reportType === 'daily_market' || reportType === 'monthly_market') {
      return MARKET_CATEGORIES;
    }
    if (reportType === 'expense') {
      return EXPENSE_CATEGORIES;
    }
    return [];
  }, [reportType]);

  const reportData = useMemo((): {
    title: string;
    subtitle: string;
    headers: string[];
    rows: (string | number)[][];
    summaryLines: { label: string; value: string }[];
  } => {
    const label = REPORT_TYPES.find((r) => r.id === reportType)?.label || 'Report';

    if (reportType === 'daily_meal') {
      const filtered = meals.filter(
        (m) => inDateRange(m.date) && (memberFilter === 'all' || m.memberId === memberFilter)
      );
      return {
        title: label,
        subtitle: `Range: ${dateFrom || 'Start'} to ${dateTo || 'End'}`,
        headers: ['Date', 'Member', 'Breakfast', 'Lunch', 'Dinner', 'Guest', 'Total Meals', 'Status'],
        rows: filtered.map((m) => [
          m.date,
          m.memberName,
          formatMeals(m.breakfast),
          formatMeals(m.lunch),
          formatMeals(m.dinner),
          formatMeals(m.guest),
          formatMeals(m.totalMeals),
          m.isLocked ? 'Finalized' : 'Open',
        ]),
        summaryLines: [
          {
            label: 'Total Meals in Range',
            value: formatMeals(filtered.reduce((a, b) => a + b.totalMeals, 0)),
          },
        ],
      };
    }

    if (reportType === 'monthly_meal') {
      const list = monthSummary.memberSummaries.filter(
        (s) => memberFilter === 'all' || s.member.id === memberFilter
      );
      return {
        title: `${label} (${formatMonthLabel(month)})`,
        subtitle: workspace.name,
        headers: ['Member ID', 'Member', 'Breakfast', 'Lunch', 'Dinner', 'Guest', 'Total Meals', 'Meal Cost'],
        rows: list.map((s) => [
          s.member.memberCode,
          s.member.fullName,
          formatMeals(s.breakfastTotal),
          formatMeals(s.lunchTotal),
          formatMeals(s.dinnerTotal),
          formatMeals(s.guestTotal),
          formatMeals(s.totalMeals),
          formatCurrency(s.mealCost, currency),
        ]),
        summaryLines: [
          { label: 'Total Monthly Meals', value: formatMeals(monthSummary.totalMonthlyMeals) },
          { label: 'Meal Rate', value: formatCurrency(monthSummary.currentMealRate, currency) },
        ],
      };
    }

    if (reportType === 'daily_market' || reportType === 'monthly_market') {
      const filtered = marketPurchases.filter((p) => {
        if (reportType === 'monthly_market' && p.month !== month) return false;
        if (reportType === 'daily_market' && !inDateRange(p.date)) return false;
        if (memberFilter !== 'all' && p.purchasedByMemberId !== memberFilter) return false;
        if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
        return true;
      });
      const approvedTotal = filtered
        .filter((p) => !p.status || p.status === 'approved')
        .reduce((a, b) => a + b.totalPrice, 0);
      return {
        title: reportType === 'monthly_market' ? `${label} (${formatMonthLabel(month)})` : label,
        subtitle:
          reportType === 'daily_market'
            ? `Range: ${dateFrom || 'Start'} to ${dateTo || 'End'}`
            : workspace.name,
        headers: ['Date', 'Item', 'Category', 'Qty', 'Unit Price', 'Total', 'Buyer', 'Status'],
        rows: filtered.map((p) => [
          p.date,
          p.productName,
          p.category,
          `${p.quantity} ${p.unit}`,
          formatCurrency(p.unitPrice, currency),
          formatCurrency(p.totalPrice, currency),
          `${p.purchasedByName} (${p.paymentMethod})`,
          p.status || 'approved',
        ]),
        summaryLines: [
          { label: 'Total Bazaar Items', value: String(filtered.length) },
          { label: 'Approved Market Spend', value: formatCurrency(approvedTotal, currency) },
        ],
      };
    }

    if (reportType === 'expense') {
      const filtered = expenses.filter((e) => {
        if (e.month !== month) return false;
        if (memberFilter !== 'all' && e.paidByMemberId !== memberFilter) return false;
        if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
        return true;
      });
      const approvedSum = filtered
        .filter((e) => e.approvalStatus === 'approved')
        .reduce((a, b) => a + b.amount, 0);
      return {
        title: `${label} (${formatMonthLabel(month)})`,
        subtitle: workspace.name,
        headers: ['Date', 'Category', 'Description', 'Paid By', 'Approval', 'Amount'],
        rows: filtered.map((e) => [
          e.date,
          e.category,
          e.description,
          e.paidByName,
          e.approvalStatus,
          formatCurrency(e.amount, currency),
        ]),
        summaryLines: [
          { label: 'Approved Shared Expenses', value: formatCurrency(approvedSum, currency) },
        ],
      };
    }

    if (reportType === 'deposit') {
      const filtered = deposits.filter((d) => {
        if (d.month !== month) return false;
        if (memberFilter !== 'all' && d.memberId !== memberFilter) return false;
        return true;
      });
      const approvedSum = filtered
        .filter((d) => !d.status || d.status === 'approved')
        .reduce((a, b) => a + b.amount, 0);
      return {
        title: `${label} (${formatMonthLabel(month)})`,
        subtitle: workspace.name,
        headers: ['Receipt #', 'Date', 'Member', 'Method', 'Status', 'Received By', 'Amount'],
        rows: filtered.map((d) => [
          d.receiptNumber,
          d.date,
          d.memberName,
          `${d.paymentMethod}${d.transactionRef ? ` · ${d.transactionRef}` : ''}`,
          d.status || 'approved',
          d.receivedBy,
          formatCurrency(d.amount, currency),
        ]),
        summaryLines: [{ label: 'Approved Deposits Collected', value: formatCurrency(approvedSum, currency) }],
      };
    }

    if (reportType === 'member_balance') {
      const list = monthSummary.memberSummaries.filter(
        (s) => memberFilter === 'all' || s.member.id === memberFilter
      );
      return {
        title: `${label} (${formatMonthLabel(month)})`,
        subtitle: workspace.name,
        headers: ['ID', 'Member', 'Meals', 'Meal Cost', 'Shared+Fixed+Indiv', 'Total Bill', 'Deposits', 'Balance', 'Status'],
        rows: list.map((s) => [
          s.member.memberCode,
          s.member.fullName,
          formatMeals(s.totalMeals),
          formatCurrency(s.mealCost, currency),
          formatCurrency(
            s.allocatedSharedExpenses + s.fixedCharges + s.individualExpenses + s.otherIndividualCharges,
            currency
          ),
          formatCurrency(s.totalBill, currency),
          formatCurrency(s.totalDeposits, currency),
          formatCurrency(s.currentBalance, currency),
          s.dueAmount > 0 ? 'Due' : s.creditBalance > 0 ? 'Credit' : 'Settled',
        ]),
        summaryLines: [
          { label: 'Total Billed', value: formatCurrency(monthSummary.totalBilledAmount, currency) },
          { label: 'Closing Mess Cash', value: formatCurrency(monthSummary.closingCashBalance, currency) },
        ],
      };
    }

    if (reportType === 'due') {
      const list = monthSummary.memberSummaries.filter(
        (s) => s.dueAmount > 0.01 && (memberFilter === 'all' || s.member.id === memberFilter)
      );
      return {
        title: `${label} (${formatMonthLabel(month)})`,
        subtitle: workspace.name,
        headers: ['ID', 'Member', 'Prev Bal', 'Total Bill', 'Deposits', 'Due Payable'],
        rows: list.map((s) => [
          s.member.memberCode,
          s.member.fullName,
          formatCurrency(s.previousBalance, currency),
          formatCurrency(s.totalBill, currency),
          formatCurrency(s.totalDeposits, currency),
          formatCurrency(s.dueAmount, currency),
        ]),
        summaryLines: [
          { label: 'Members with Dues', value: String(list.length) },
          { label: 'Total Outstanding Due', value: formatCurrency(monthSummary.totalDue, currency) },
        ],
      };
    }

    if (reportType === 'surplus_deficit') {
      const surplus = monthSummary.totalDeposits - monthSummary.totalApprovedExpensesAll;
      return {
        title: `${label} (${formatMonthLabel(month)})`,
        subtitle: workspace.name,
        headers: ['Line Item', 'Category', 'Amount'],
        rows: [
          ['Opening Cash Balance', 'Opening Fund', formatCurrency(monthSummary.openingCashBalance, currency)],
          ['Approved Deposits Collected', 'Inflow', formatCurrency(monthSummary.totalDeposits, currency)],
          ['Total Market (Bazaar) Spend', 'Outflow', formatCurrency(monthSummary.totalMarketCost, currency)],
          ['Approved Shared Expenses', 'Outflow', formatCurrency(monthSummary.approvedSharedExpenses, currency)],
          ['Approved Individual Expenses', 'Outflow', formatCurrency(monthSummary.approvedIndividualExpenses, currency)],
          ['Total Operating Expenses', 'Total Outflow', formatCurrency(monthSummary.totalApprovedExpensesAll, currency)],
          ['Monthly Surplus / (Deficit)', surplus >= 0 ? 'Surplus' : 'Deficit', formatCurrency(surplus, currency)],
          ['Closing Mess Cash Balance', 'Cash Position', formatCurrency(monthSummary.closingCashBalance, currency)],
        ],
        summaryLines: [
          {
            label: surplus >= 0 ? 'Monthly Surplus' : 'Monthly Deficit',
            value: formatCurrency(surplus, currency),
          },
          {
            label: 'Closing Cash',
            value: formatCurrency(monthSummary.closingCashBalance, currency),
          },
        ],
      };
    }

    if (reportType === 'member_statement') {
      const target =
        monthSummary.memberSummaries.find((s) => s.member.id === memberFilter) ||
        monthSummary.memberSummaries[0];
      if (!target) {
        return { title: label, subtitle: workspace.name, headers: ['Item', 'Value'], rows: [], summaryLines: [] };
      }
      return {
        title: `Account Statement — ${target.member.fullName} (${target.member.memberCode})`,
        subtitle: `${workspace.name} · ${formatMonthLabel(month)}`,
        headers: ['Statement Item', 'Details', 'Amount'],
        rows: [
          ['Previous Carried Balance', 'Opening balance (+ Due / - Credit)', formatCurrency(target.previousBalance, currency)],
          ['Total Monthly Deposits', 'Approved credits received', formatCurrency(target.totalDeposits, currency)],
          [
            'Meal Consumption Cost',
            `${formatMeals(target.totalMeals)} meals @ ${formatCurrency(monthSummary.currentMealRate, currency)}`,
            formatCurrency(-target.mealCost, currency),
          ],
          [
            'Shared Expenses Share',
            workspace.expenseAllocationRule,
            formatCurrency(-target.allocatedSharedExpenses, currency),
          ],
          ['Monthly Fixed Charge', 'Seat / fixed fee', formatCurrency(-target.fixedCharges, currency)],
          ['Individual Expenses', 'Approved individual bills', formatCurrency(-target.individualExpenses, currency)],
          ['Other Individual Charges', 'Adjustments', formatCurrency(-target.otherIndividualCharges, currency)],
          ['Total Monthly Bill', 'All charges', formatCurrency(target.totalBill, currency)],
          [
            'Closing Net Balance',
            target.dueAmount > 0 ? 'Due Payable' : target.creditBalance > 0 ? 'Credit / Refundable' : 'Settled',
            formatCurrency(target.currentBalance, currency),
          ],
        ],
        summaryLines: [
          { label: 'Closing Balance', value: formatCurrency(target.currentBalance, currency) },
        ],
      };
    }

    if (reportType === 'market_duty') {
      const filtered = marketDuties.filter((d) => {
        if (d.month !== month) return false;
        if (memberFilter !== 'all' && d.assignedMemberId !== memberFilter) return false;
        return true;
      });
      return {
        title: `${label} (${formatMonthLabel(month)})`,
        subtitle: workspace.name,
        headers: ['Date', 'Assigned Member', 'Status', 'Notified', 'Notes'],
        rows: filtered.map((d) => [
          d.date,
          d.assignedMemberName,
          d.status,
          d.notified ? 'Yes' : 'No',
          d.notes || '—',
        ]),
        summaryLines: [
          { label: 'Total Scheduled Duties', value: String(filtered.length) },
          {
            label: 'Completed Duties',
            value: String(filtered.filter((d) => d.status === 'completed').length),
          },
        ],
      };
    }

    // Annual financial report
    const yearMonths = Array.from({ length: 12 }, (_, idx) => `${yearFilter}-${String(idx + 1).padStart(2, '0')}`);
    const annualRows = yearMonths
      .map((ym) => {
        const s = computeMonthlyFinancialSummary({
          month: ym,
          members,
          meals,
          marketPurchases,
          deposits,
          expenses,
          allocationRule: workspace.expenseAllocationRule,
          openingCashBalance: workspace.openingCashBalance,
        });
        if (s.totalMonthlyMeals === 0 && s.totalApprovedExpensesAll === 0 && s.totalDeposits === 0) {
          return null;
        }
        return [
          formatMonthLabel(ym),
          formatMeals(s.totalMonthlyMeals),
          formatCurrency(s.currentMealRate, currency),
          formatCurrency(s.totalMarketCost, currency),
          formatCurrency(s.approvedSharedExpenses + s.approvedIndividualExpenses, currency),
          formatCurrency(s.totalDeposits, currency),
          formatCurrency(s.totalDeposits - s.totalApprovedExpensesAll, currency),
        ];
      })
      .filter((r): r is string[] => r !== null);

    const annualDeposits = deposits
      .filter((d) => d.month.startsWith(yearFilter) && (!d.status || d.status === 'approved'))
      .reduce((a, b) => a + b.amount, 0);
    const annualMarket = marketPurchases
      .filter((p) => p.month.startsWith(yearFilter) && (!p.status || p.status === 'approved'))
      .reduce((a, b) => a + b.totalPrice, 0);
    const annualOtherExpenses = expenses
      .filter((e) => e.month.startsWith(yearFilter) && e.approvalStatus === 'approved')
      .reduce((a, b) => a + b.amount, 0);

    return {
      title: `${label} — ${yearFilter}`,
      subtitle: workspace.name,
      headers: ['Month', 'Meals', 'Meal Rate', 'Market Cost', 'Other Exp.', 'Deposits', 'Net Surplus/Deficit'],
      rows: annualRows,
      summaryLines: [
        { label: `${yearFilter} Total Deposits`, value: formatCurrency(annualDeposits, currency) },
        { label: `${yearFilter} Total Expenses`, value: formatCurrency(annualMarket + annualOtherExpenses, currency) },
      ],
    };
  }, [
    reportType,
    month,
    dateFrom,
    dateTo,
    memberFilter,
    categoryFilter,
    yearFilter,
    meals,
    marketPurchases,
    deposits,
    expenses,
    marketDuties,
    monthSummary,
    members,
    workspace,
    currency,
  ]);

  const exportOpts = {
    filename: `messmate-${reportType}-${month}`,
    title: reportData.title,
    subtitle: reportData.subtitle,
    headers: reportData.headers,
    rows: reportData.rows,
    summaryLines: reportData.summaryLines,
  };

  return (
    <div className="space-y-5 print-only-full">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.reports.title}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">{t.reports.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={reportData.rows.length === 0}
            onClick={() => exportReportToPDF(exportOpts)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            {t.exportPdf}
          </button>
          <button
            type="button"
            disabled={reportData.rows.length === 0}
            onClick={() => exportReportToExcel(exportOpts)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#E5E7EB] text-[#1A1F1D] text-xs font-medium rounded-lg hover:bg-[#F7F8FA] disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#176B50]" />
            {t.exportExcel}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#E5E7EB] text-[#1A1F1D] text-xs font-medium rounded-lg hover:bg-[#F7F8FA]"
          >
            <Printer className="w-3.5 h-3.5" />
            {t.printReport}
          </button>
        </div>
      </div>

      {/* Report Selector & Filters */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-4 space-y-4 no-print">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {REPORT_TYPES.map((rt) => (
            <button
              key={rt.id}
              type="button"
              onClick={() => {
                setReportType(rt.id);
                setCategoryFilter('all');
              }}
              className={`px-3 py-2 text-left text-xs font-medium rounded-lg border transition-colors ${
                reportType === rt.id
                  ? 'bg-[#E8F5EF] border-[#176B50] text-[#176B50]'
                  : 'bg-[#F7F8FA] border-[#E5E7EB] text-[#374151] hover:bg-white'
              }`}
            >
              {rt.label}
            </button>
          ))}
        </div>

        <div className="pt-3 border-t border-[#F1F5F9] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          {reportType === 'annual_financial' ? (
            <div>
              <label className="block text-[#6B7280] mb-1">Year</label>
              <input
                type="number"
                value={yearFilter}
                onChange={(e) => setYearFilter(e.target.value)}
                className="w-full px-3 py-1.5 font-mono border border-[#E5E7EB] rounded-lg"
              />
            </div>
          ) : reportType === 'daily_meal' || reportType === 'daily_market' ? (
            <>
              <div>
                <label className="block text-[#6B7280] mb-1">{t.reports.dateFrom}</label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full px-3 py-1.5 font-mono border border-[#E5E7EB] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[#6B7280] mb-1">{t.reports.dateTo}</label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full px-3 py-1.5 font-mono border border-[#E5E7EB] rounded-lg"
                />
              </div>
            </>
          ) : (
            <div>
              <label className="block text-[#6B7280] mb-1">{t.closing.selectMonth}</label>
              <input
                type="month"
                value={month}
                onChange={(e) => e.target.value && setMonth(e.target.value)}
                className="w-full px-3 py-1.5 font-mono border border-[#E5E7EB] rounded-lg"
              />
            </div>
          )}

          {reportType !== 'annual_financial' && reportType !== 'surplus_deficit' && (
            <div>
              <label className="block text-[#6B7280] mb-1">{t.reports.memberFilter}</label>
              <select
                value={memberFilter}
                onChange={(e) => setMemberFilter(e.target.value)}
                className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded-lg bg-white"
              >
                {reportType !== 'member_statement' && (
                  <option value="all">{t.reports.allMembers}</option>
                )}
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fullName} ({m.memberCode})
                  </option>
                ))}
              </select>
            </div>
          )}

          {availableCategories.length > 0 && (
            <div>
              <label className="block text-[#6B7280] mb-1">{t.reports.categoryFilter}</label>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded-lg bg-white"
              >
                <option value="all">{t.reports.allCategories}</option>
                {availableCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Report Output */}
      <section className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E7EB] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[#1A1F1D]">{reportData.title}</h3>
            <p className="text-xs text-[#6B7280] mt-0.5">{reportData.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            {reportData.summaryLines.map((sl) => (
              <div key={sl.label}>
                <span className="text-[#6B7280]">{sl.label}: </span>
                <strong className="font-mono tabular-nums text-[#176B50]">{sl.value}</strong>
              </div>
            ))}
          </div>
        </div>

        {reportData.rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title={t.noRecords}
              description="Try adjusting the month, date range, member, or category filter."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                  {reportData.headers.map((h) => (
                    <th key={h} className="py-3 px-4 whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {reportData.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-[#F7F8FA]/60">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className="py-2.5 px-4 tabular-nums text-[#1A1F1D] whitespace-nowrap"
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
