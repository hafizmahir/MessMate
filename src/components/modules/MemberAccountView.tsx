import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, FileText, Printer } from 'lucide-react';
import type {
  CurrencyCode,
  DepositRecord,
  LanguageCode,
  MarketPurchase,
  MealEntry,
  MemberAccountSummary,
  MessWorkspace,
  SharedExpense,
} from '../../types/messmate';
import {
  formatCurrency,
  formatMeals,
  formatMonthLabel,
} from '../../utils/calculations';
import { exportReportToExcel, exportReportToPDF } from '../../utils/exports';
import { useTranslation } from '../../hooks/useTranslation';
import { Avatar } from '../ui/Avatar';

interface MemberAccountViewProps {
  workspace: MessWorkspace;
  language: LanguageCode;
  currency: CurrencyCode;
  selectedMonth: string;
  currentMealRate: number;
  memberSummaries: MemberAccountSummary[];
  selectedMemberId: string;
  onSelectMemberId: (id: string) => void;
  deposits: DepositRecord[];
  meals: MealEntry[];
  expenses: SharedExpense[];
  marketPurchases: MarketPurchase[];
}

export const MemberAccountView: React.FC<MemberAccountViewProps> = ({
  workspace,
  language,
  currency,
  selectedMonth,
  currentMealRate,
  memberSummaries,
  selectedMemberId,
  onSelectMemberId,
  deposits,
  meals,
  expenses,
  marketPurchases,
}) => {
  const { t } = useTranslation(language);
  const [historyTab, setHistoryTab] = useState<'payments' | 'meals' | 'refunds'>('payments');

  const activeSummary = useMemo(() => {
    return (
      memberSummaries.find((s) => s.member.id === selectedMemberId) ||
      memberSummaries[0] ||
      null
    );
  }, [memberSummaries, selectedMemberId]);

  if (!activeSummary) {
    return (
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-8 text-center text-xs text-[#6B7280]">
        No member accounts available yet. Add members to generate account statements.
      </div>
    );
  }

  const member = activeSummary.member;
  const memberDeposits = deposits.filter(
    (d) => d.memberId === member.id && d.month === selectedMonth
  );
  const memberMeals = meals.filter(
    (m) => m.memberId === member.id && m.month === selectedMonth
  );
  const memberPaidExpenses = expenses.filter(
    (e) => e.paidByMemberId === member.id && e.month === selectedMonth
  );
  const memberMarketPaid = marketPurchases.filter(
    (p) => p.purchasedByMemberId === member.id && p.month === selectedMonth
  );

  const statementRows: (string | number)[][] = [
    ['Previous Balance', 'Carried forward', activeSummary.previousBalance.toFixed(2)],
    ['Total Deposits', `${memberDeposits.length} payment(s)`, activeSummary.totalDeposits.toFixed(2)],
    ['Total Meal Consumption', `${formatMeals(activeSummary.totalMeals)} meals @ ${currentMealRate.toFixed(2)}`, (-activeSummary.mealCost).toFixed(2)],
    ['Allocated Shared Expenses', workspace.expenseAllocationRule, (-activeSummary.allocatedSharedExpenses).toFixed(2)],
    ['Fixed Monthly Charges', 'Seat / Mess fixed charge', (-activeSummary.fixedCharges).toFixed(2)],
    ['Individual Expenses', 'Approved individual charges', (-activeSummary.individualExpenses).toFixed(2)],
    ['Other Individual Charges', 'Individual adjustments', (-activeSummary.otherIndividualCharges).toFixed(2)],
    ['Total Bill', 'Sum of all charges', activeSummary.totalBill.toFixed(2)],
    [
      'Current Balance',
      activeSummary.dueAmount > 0
        ? 'Due Payable'
        : activeSummary.creditBalance > 0
          ? 'Credit / Refundable'
          : 'Settled',
      activeSummary.currentBalance.toFixed(2),
    ],
  ];

  const handleExportPDF = () => {
    exportReportToPDF({
      filename: `statement-${member.memberCode}-${selectedMonth}`,
      title: `Account Statement — ${member.fullName} (${member.memberCode})`,
      subtitle: `${workspace.name} · ${formatMonthLabel(selectedMonth)}`,
      headers: ['Statement Item', 'Details', 'Amount'],
      rows: statementRows,
      summaryLines: [
        { label: 'Total Bill', value: formatCurrency(activeSummary.totalBill, currency) },
        { label: 'Total Deposits', value: formatCurrency(activeSummary.totalDeposits, currency) },
        { label: 'Net Balance', value: formatCurrency(activeSummary.currentBalance, currency) },
      ],
    });
  };

  const handleExportExcel = () => {
    exportReportToExcel({
      filename: `statement-${member.memberCode}-${selectedMonth}`,
      title: `Account Statement — ${member.fullName} (${member.memberCode})`,
      subtitle: `${workspace.name} · ${formatMonthLabel(selectedMonth)}`,
      headers: ['Statement Item', 'Details', 'Amount'],
      rows: statementRows,
    });
  };

  return (
    <div className="space-y-6 print-only-full">
      {/* Header & Member Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.nav.memberAccounts}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Individual financial statement for {formatMonthLabel(selectedMonth)}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={member.id}
            onChange={(e) => onSelectMemberId(e.target.value)}
            className="px-3 py-2 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-white text-[#1A1F1D]"
          >
            {memberSummaries.map((s) => (
              <option key={s.member.id} value={s.member.id}>
                {s.member.fullName} ({s.member.memberCode})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleExportPDF}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540]"
          >
            <FileText className="w-3.5 h-3.5" />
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
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-[#E5E7EB] text-[#1A1F1D] text-xs font-medium rounded-lg hover:bg-[#F7F8FA]"
          >
            <Printer className="w-3.5 h-3.5" />
            {t.printReport}
          </button>
        </div>
      </div>

      {/* Statement Header Card */}
      <section className="bg-white border border-[#E5E7EB] rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#E5E7EB]">
          <div className="flex items-center gap-3.5">
            <Avatar src={member.photoUrl} name={member.fullName} size="xl" />
            <div>
              <h3 className="text-lg font-semibold text-[#1A1F1D]">{member.fullName}</h3>
              <div className="text-xs text-[#6B7280] mt-0.5">
                <span className="font-mono">{member.memberCode}</span>
                <span className="mx-1.5">·</span>
                <span className="capitalize">{member.role}</span>
                <span className="mx-1.5">·</span>
                <span className="capitalize">{member.status}</span>
                <span className="mx-1.5">·</span>
                <span>Joined {member.joiningDate}</span>
              </div>
            </div>
          </div>

          <div className="sm:text-right">
            <div className="text-xs text-[#6B7280]">Current Net Balance</div>
            <div
              className={`text-2xl font-bold font-mono tabular-nums mt-0.5 ${
                activeSummary.currentBalance > 0 ? 'text-[#DC2626]' : 'text-[#176B50]'
              }`}
            >
              {formatCurrency(activeSummary.currentBalance, currency)}
            </div>
            <div className="text-[11px] font-medium mt-0.5 text-[#6B7280]">
              {activeSummary.dueAmount > 0
                ? `Due Amount: ${formatCurrency(activeSummary.dueAmount, currency)}`
                : activeSummary.creditBalance > 0
                  ? `Credit / Refundable: ${formatCurrency(activeSummary.creditBalance, currency)}`
                  : 'Settled'}
            </div>
          </div>
        </div>

        {/* All Account Fields Grid */}
        <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-4 text-xs">
          <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
            <div className="text-[#6B7280]">Total Deposits</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#176B50]">
              {formatCurrency(activeSummary.totalDeposits, currency)}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
            <div className="text-[#6B7280]">Total Meal Consumption</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#1A1F1D]">
              {formatMeals(activeSummary.totalMeals)} meals
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
            <div className="text-[#6B7280]">Meal Cost</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#1A1F1D]">
              {formatCurrency(activeSummary.mealCost, currency)}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
            <div className="text-[#6B7280]">Allocated Shared Exp.</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#1A1F1D]">
              {formatCurrency(activeSummary.allocatedSharedExpenses, currency)}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
            <div className="text-[#6B7280]">Fixed & Individual Charges</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#1A1F1D]">
              {formatCurrency(
                activeSummary.fixedCharges +
                  activeSummary.individualExpenses +
                  activeSummary.otherIndividualCharges,
                currency
              )}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
            <div className="text-[#6B7280]">Total Monthly Bill</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#1A1F1D]">
              {formatCurrency(activeSummary.totalBill, currency)}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
            <div className="text-[#6B7280]">Previous Balance</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#4B5563]">
              {formatCurrency(activeSummary.previousBalance, currency)}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
            <div className="text-[#6B7280]">Due Amount</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#DC2626]">
              {formatCurrency(activeSummary.dueAmount, currency)}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
            <div className="text-[#6B7280]">Credit / Refund Balance</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#176B50]">
              {formatCurrency(activeSummary.creditBalance, currency)}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
            <div className="text-[#6B7280]">Bazaar Handled</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-[#1A1F1D]">
              {formatCurrency(activeSummary.marketSpentByMember, currency)}
            </div>
          </div>
        </div>
      </section>

      {/* Payment, Meal, and Credit/Refund History */}
      <section className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 bg-[#F7F8FA] rounded-lg border border-[#E5E7EB]">
            {([
              { id: 'payments', label: 'Payment History' },
              { id: 'meals', label: 'Meal Log' },
              { id: 'refunds', label: 'Credit & Reimbursements' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setHistoryTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  historyTab === tab.id ? 'bg-white text-[#1A1F1D] shadow-xs' : 'text-[#6B7280]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          {historyTab === 'payments' && (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Receipt #</th>
                  <th className="py-3 px-4">Method & Reference</th>
                  <th className="py-3 px-4">Received By</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {memberDeposits.map((d) => (
                  <tr key={d.id}>
                    <td className="py-3 px-4 font-mono text-[#4B5563]">{d.date}</td>
                    <td className="py-3 px-4 font-mono text-[#1A1F1D]">{d.receiptNumber}</td>
                    <td className="py-3 px-4 text-[#4B5563]">
                      {d.paymentMethod}
                      {d.transactionRef ? ` · ${d.transactionRef}` : ''}
                    </td>
                    <td className="py-3 px-4 text-[#4B5563]">{d.receivedBy}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#176B50]">
                      +{formatCurrency(d.amount, currency)}
                    </td>
                  </tr>
                ))}
                {memberDeposits.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-xs text-[#6B7280]">
                      No deposits recorded for this member in {formatMonthLabel(selectedMonth)}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {historyTab === 'meals' && (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-right">Breakfast</th>
                  <th className="py-3 px-4 text-right">Lunch</th>
                  <th className="py-3 px-4 text-right">Dinner</th>
                  <th className="py-3 px-4 text-right">Guest</th>
                  <th className="py-3 px-4 text-right">Total Meals</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {memberMeals.map((m) => (
                  <tr key={m.id}>
                    <td className="py-3 px-4 font-mono text-[#4B5563]">{m.date}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{formatMeals(m.breakfast)}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{formatMeals(m.lunch)}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{formatMeals(m.dinner)}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{formatMeals(m.guest)}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#176B50]">
                      {formatMeals(m.totalMeals)}
                    </td>
                  </tr>
                ))}
                {memberMeals.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-xs text-[#6B7280]">
                      No meals logged for this member in {formatMonthLabel(selectedMonth)}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {historyTab === 'refunds' && (
            <div className="p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB]">
                <div>
                  <div className="font-semibold text-[#1A1F1D]">Carried / Refundable Credit</div>
                  <div className="text-[#6B7280] mt-0.5">
                    Any credit balance carries forward to next month or may be refunded upon checkout.
                  </div>
                </div>
                <div className="font-mono tabular-nums font-semibold text-sm text-[#176B50]">
                  {formatCurrency(activeSummary.creditBalance, currency)}
                </div>
              </div>
              <div>
                <h4 className="font-semibold text-[#1A1F1D] mb-2">
                  Out-of-Pocket Shared & Bazaar Payments by {member.fullName}
                </h4>
                {memberPaidExpenses.length === 0 && memberMarketPaid.length === 0 ? (
                  <p className="text-[#6B7280]">No out-of-pocket bills paid this month.</p>
                ) : (
                  <div className="divide-y divide-[#F1F5F9]">
                    {memberPaidExpenses.map((e) => (
                      <div key={e.id} className="py-2 flex justify-between">
                        <span>
                          {e.date} · {e.category} ({e.description})
                        </span>
                        <span className="font-mono tabular-nums font-medium">
                          {formatCurrency(e.amount, currency)}
                        </span>
                      </div>
                    ))}
                    {memberMarketPaid.map((p) => (
                      <div key={p.id} className="py-2 flex justify-between">
                        <span>
                          {p.date} · Bazaar: {p.productName} ({p.paymentMethod})
                        </span>
                        <span className="font-mono tabular-nums font-medium">
                          {formatCurrency(p.totalPrice, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
