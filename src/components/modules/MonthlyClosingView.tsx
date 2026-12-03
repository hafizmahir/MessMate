import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Lock,
  Printer,
  RefreshCw,
  Unlock,
} from 'lucide-react';
import {
  isManagerOrOwner,
  isOwnerOrAdmin,
  type LanguageCode,
  type LedgerEntry,
  type MessWorkspace,
  type MonthClosure,
  type MonthlyClosingPreview,
  type MonthlyFinancialSummary,
  type UserRole,
} from '../../types/messmate';
import {
  fetchMessLedger,
  fetchMonthlyClosingPreview,
  setMonthLock,
} from '../../services/messService';
import {
  formatCurrency,
  formatMeals,
  formatMonthLabel,
} from '../../utils/calculations';
import { exportReportToExcel, exportReportToPDF } from '../../utils/exports';
import { useTranslation } from '../../hooks/useTranslation';
import { ConfirmDialog, useToast } from '../shared/Feedback';

interface MonthlyClosingViewProps {
  workspace: MessWorkspace;
  currentUid: string;
  actorName: string;
  userRole: UserRole;
  language: LanguageCode;
  selectedMonth: string;
  onMonthChange: (month: string) => void;
  summary: MonthlyFinancialSummary;
  monthClosures: MonthClosure[];
}

export const MonthlyClosingView: React.FC<MonthlyClosingViewProps> = ({
  workspace,
  currentUid,
  actorName,
  userRole,
  language,
  selectedMonth,
  onMonthChange,
  summary,
  monthClosures,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const isAdmin = isOwnerOrAdmin(userRole);
  const canManage = isManagerOrOwner(userRole);
  const currency = workspace.currency;

  const closure = useMemo(
    () => monthClosures.find((c) => c.month === selectedMonth) || null,
    [monthClosures, selectedMonth]
  );
  const isLocked = Boolean(summary.isFinalized || closure?.isLocked);

  const [closingNotes, setClosingNotes] = useState(closure?.notes || '');
  const [confirmMode, setConfirmMode] = useState<'lock' | 'reopen' | null>(null);
  const [zeroMealOverride, setZeroMealOverride] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [previewData, setPreviewData] = useState<MonthlyClosingPreview | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [ledgerTotals, setLedgerTotals] = useState<{ totalDebit: number; totalCredit: number }>({
    totalDebit: 0,
    totalCredit: 0,
  });
  const [loadingDetails, setLoadingDetails] = useState(false);

  const loadClosingDetails = useCallback(async () => {
    setLoadingDetails(true);
    try {
      const [previewRes, ledgerRes] = await Promise.all([
        canManage ? fetchMonthlyClosingPreview(workspace.id, selectedMonth) : Promise.resolve(null),
        fetchMessLedger(workspace.id, selectedMonth),
      ]);
      if (previewRes) {
        setPreviewData(previewRes);
      }
      setLedgerEntries(ledgerRes.entries || []);
      setLedgerTotals({
        totalDebit: ledgerRes.summary?.totalDebit || 0,
        totalCredit: ledgerRes.summary?.totalCredit || 0,
      });
    } catch {
      // Non-fatal fallback: keep workspace summary visible
    } finally {
      setLoadingDetails(false);
    }
  }, [workspace.id, selectedMonth, canManage]);

  useEffect(() => {
    setClosingNotes(closure?.notes || '');
  }, [closure?.notes, selectedMonth]);

  useEffect(() => {
    void loadClosingDetails();
  }, [loadClosingDetails, isLocked]);

  const duesMembers = useMemo(
    () => summary.memberSummaries.filter((s) => s.dueAmount > 0.01),
    [summary.memberSummaries]
  );

  const handleConfirmClosingAction = async () => {
    if (!confirmMode) return;
    setProcessing(true);
    try {
      const targetLock = confirmMode === 'lock';
      await setMonthLock(
        workspace.id,
        selectedMonth,
        currentUid,
        targetLock,
        closingNotes.trim() || (targetLock ? 'Monthly accounts verified and closed.' : 'Reopened by Owner.'),
        {
          totalMeals: summary.totalMonthlyMeals,
          marketExpenses: summary.totalMarketCost,
          otherExpenses: summary.approvedSharedExpenses + summary.approvedIndividualExpenses,
          mealRate: summary.currentMealRate,
          totalDeposits: summary.totalDeposits,
          totalDue: summary.totalDue,
        },
        actorName,
        zeroMealOverride
      );
      notify(
        targetLock
          ? `${formatMonthLabel(selectedMonth)} finalized and locked.`
          : `${formatMonthLabel(selectedMonth)} reopened for edits.`,
        'success'
      );
      setConfirmMode(null);
      setZeroMealOverride(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update closing state.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const buildReportOpts = () => ({
    filename: `monthly-closing-${selectedMonth}`,
    title: `Monthly Closing Report — ${formatMonthLabel(selectedMonth)}`,
    subtitle: `${workspace.name} · Status: ${isLocked ? 'Finalized & Locked' : 'Open Draft'}`,
    summaryLines: [
      { label: 'Total Meals', value: formatMeals(summary.totalMonthlyMeals) },
      { label: 'Market Expenses', value: formatCurrency(summary.totalMarketCost, currency) },
      {
        label: 'Other Expenses',
        value: formatCurrency(
          summary.approvedSharedExpenses + summary.approvedIndividualExpenses,
          currency
        ),
      },
      { label: 'Meal Rate', value: formatCurrency(summary.currentMealRate, currency) },
      { label: 'Total Deposits', value: formatCurrency(summary.totalDeposits, currency) },
      { label: 'Total Due', value: formatCurrency(summary.totalDue, currency) },
      { label: 'Closing Cash Balance', value: formatCurrency(summary.closingCashBalance, currency) },
    ],
    headers: [
      'ID',
      'Member',
      'Meals',
      'Meal Cost',
      'Shared + Fixed + Indiv.',
      'Total Bill',
      'Deposits',
      'Closing Balance',
      'Due',
    ],
    rows: summary.memberSummaries.map((s) => [
      s.member.memberCode,
      s.member.fullName,
      formatMeals(s.totalMeals),
      s.mealCost.toFixed(2),
      (
        s.allocatedSharedExpenses +
        s.fixedCharges +
        s.individualExpenses +
        s.otherIndividualCharges
      ).toFixed(2),
      s.totalBill.toFixed(2),
      s.totalDeposits.toFixed(2),
      s.currentBalance.toFixed(2),
      s.dueAmount.toFixed(2),
    ]),
  });

  return (
    <div className="space-y-6 print-only-full">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.closing.title}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">{t.closing.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-2 px-3 py-2 bg-white border border-[#E5E7EB] rounded-lg text-xs">
            <span className="text-[#6B7280]">{t.closing.selectMonth}:</span>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => e.target.value && onMonthChange(e.target.value)}
              className="font-mono focus:outline-none"
            />
          </label>
          <button
            type="button"
            onClick={() => exportReportToPDF(buildReportOpts())}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-[#E5E7EB] rounded-lg text-xs font-medium text-[#1A1F1D] hover:bg-[#F7F8FA]"
          >
            <FileText className="w-3.5 h-3.5 text-[#176B50]" />
            {t.exportPdf}
          </button>
          <button
            type="button"
            onClick={() => exportReportToExcel(buildReportOpts())}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-[#E5E7EB] rounded-lg text-xs font-medium text-[#1A1F1D] hover:bg-[#F7F8FA]"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#176B50]" />
            {t.exportExcel}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-[#E5E7EB] rounded-lg text-xs font-medium text-[#1A1F1D] hover:bg-[#F7F8FA]"
          >
            <Printer className="w-3.5 h-3.5" />
            {t.printReport}
          </button>
        </div>
      </div>

      {/* Lock Status Banner */}
      <div
        className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
          isLocked
            ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
            : 'bg-[#E8F5EF]/60 border-[#176B50]/25 text-[#176B50]'
        }`}
      >
        <div className="flex items-start gap-2.5 text-xs">
          {isLocked ? (
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="font-semibold">
              {formatMonthLabel(selectedMonth)} — {isLocked ? 'Finalized & Locked' : 'Open Period'}
              {previewData?.existingAccount?.reopenCount
                ? ` · Reopened ${previewData.existingAccount.reopenCount}x`
                : ''}
            </div>
            <p className="mt-0.5 opacity-90">
              {isLocked ? t.closing.lockedBanner : t.closing.openBanner}
            </p>
            {previewData?.existingAccount?.finalizedAt && (
              <p className="mt-0.5 text-[11px] font-mono opacity-80">
                Snapshot timestamp: {new Date(previewData.existingAccount.finalizedAt).toLocaleString()}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 no-print">
          {!isLocked && isAdmin && (
            <button
              type="button"
              onClick={() => setConfirmMode('lock')}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540]"
            >
              <Lock className="w-3.5 h-3.5" />
              {t.closing.lockMonth}
            </button>
          )}
          {!isLocked && !isAdmin && canManage && (
            <span className="text-[11px] font-medium px-3 py-1.5 rounded-lg bg-white border border-[#E5E7EB] text-[#6B7280]">
              Owner approval required to finalize
            </span>
          )}
          {isLocked && isAdmin && (
            <button
              type="button"
              onClick={() => setConfirmMode('reopen')}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-[#F59E0B] text-[#92400E] text-xs font-medium rounded-lg hover:bg-[#FEF3C7]"
            >
              <Unlock className="w-3.5 h-3.5" />
              {t.closing.reopenMonth}
            </button>
          )}
        </div>
      </div>

      {!isLocked && summary.requiresOwnerReview && (
        <div className="p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B] space-y-2 no-print">
          <div className="font-semibold">
            Zero-Meal Warning: Total meals are 0 while market expenses ({formatCurrency(summary.totalMarketCost, currency)}) exist.
          </div>
          {isAdmin && (
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={zeroMealOverride}
                onChange={(e) => setZeroMealOverride(e.target.checked)}
                className="accent-[#DC2626]"
              />
              I have reviewed the zero-meal period and approve finalizing with Meal Rate = 0
            </label>
          )}
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">{t.kpi.totalMeals}</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#1A1F1D]">
            {formatMeals(summary.totalMonthlyMeals)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">{t.kpi.totalMarketExpenses}</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#1A1F1D]">
            {formatCurrency(summary.totalMarketCost, currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">Other Expenses</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#1A1F1D]">
            {formatCurrency(summary.approvedSharedExpenses, currency)}
          </div>
        </div>
        <div className="bg-[#E8F5EF]/70 border border-[#176B50]/25 rounded-xl p-4">
          <div className="text-xs font-medium text-[#176B50]">{t.kpi.currentMealRate}</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#176B50]">
            {formatCurrency(summary.currentMealRate, currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">{t.kpi.totalDeposits}</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#176B50]">
            {formatCurrency(summary.totalDeposits, currency)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs text-[#6B7280]">{t.kpi.totalDue}</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#DC2626]">
            {formatCurrency(summary.totalDue, currency)}
          </div>
        </div>
      </div>

      {/* Closing Remarks & Reviews */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <section className="lg:col-span-2 bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#1A1F1D]">
              Individual Bills, Deposits & Dues Review
            </h3>
            <span className="text-xs font-mono text-[#6B7280]">
              {summary.memberSummaries.length} members
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                  <th className="py-3 px-4">Member</th>
                  <th className="py-3 px-3 text-right">Meals</th>
                  <th className="py-3 px-3 text-right">Total Bill</th>
                  <th className="py-3 px-3 text-right">Deposits</th>
                  <th className="py-3 px-4 text-right">Closing Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {summary.memberSummaries.map((s) => (
                  <tr key={s.member.id}>
                    <td className="py-2.5 px-4 font-medium text-[#1A1F1D]">
                      {s.member.fullName}{' '}
                      <span className="text-[11px] font-mono text-[#6B7280]">
                        ({s.member.memberCode})
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatMeals(s.totalMeals)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatCurrency(s.totalBill, currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#176B50]">
                      {formatCurrency(s.totalDeposits, currency)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold ${
                        s.currentBalance > 0 ? 'text-[#DC2626]' : 'text-[#176B50]'
                      }`}
                    >
                      {formatCurrency(s.currentBalance, currency)}
                      <span className="ml-1 text-[10px] font-normal">
                        {s.dueAmount > 0 ? '(Due)' : s.creditBalance > 0 ? '(Cr)' : '(Settled)'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white border border-[#E5E7EB] rounded-xl p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-[#1A1F1D]">{t.closing.reviewDues}</h3>
            <p className="text-xs text-[#6B7280] mt-0.5">
              {duesMembers.length === 0
                ? 'Zero outstanding member dues for this period.'
                : `${duesMembers.length} member(s) have unpaid balances before closing.`}
            </p>
          </div>
          <div className="divide-y divide-[#F1F5F9] text-xs max-h-56 overflow-y-auto">
            {duesMembers.map((s) => (
              <div key={s.member.id} className="py-2 flex items-center justify-between">
                <span className="text-[#1A1F1D] font-medium truncate">{s.member.fullName}</span>
                <span className="font-mono tabular-nums font-semibold text-[#DC2626]">
                  {formatCurrency(s.dueAmount, currency)}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-[#E5E7EB] no-print">
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Closing Audit Notes
            </label>
            <textarea
              rows={3}
              disabled={isLocked && !isAdmin}
              value={closingNotes}
              onChange={(e) => setClosingNotes(e.target.value)}
              placeholder="e.g. Verified utility bills and cash handoff before month lock..."
              className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg disabled:bg-[#F7F8FA]"
            />
          </div>
        </section>
      </div>

      {/* Month Accounting Ledger */}
      <section className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden no-print">
        <div className="px-5 py-4 border-b border-[#E5E7EB] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#176B50]" />
            <div>
              <h3 className="text-sm font-semibold text-[#1A1F1D]">
                Accounting Ledger · {formatMonthLabel(selectedMonth)}
              </h3>
              <p className="text-[11px] text-[#6B7280]">
                Immutable double-entry audit trail across deposits, market, expenses, and closing snapshots.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
            <span className="text-[#6B7280]">
              Debits: <strong className="text-[#1A1F1D]">{formatCurrency(ledgerTotals.totalDebit, currency)}</strong>
            </span>
            <span className="text-[#6B7280]">
              Credits: <strong className="text-[#176B50]">{formatCurrency(ledgerTotals.totalCredit, currency)}</strong>
            </span>
            <button
              type="button"
              onClick={() => void loadClosingDetails()}
              disabled={loadingDetails}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F7F8FA] font-sans text-xs font-medium text-[#374151]"
            >
              <RefreshCw className={`w-3 h-3 ${loadingDetails ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[#F7F8FA] border-b border-[#E5E7EB] text-[11px] font-semibold text-[#6B7280]">
              <tr>
                <th className="py-2.5 px-4">Txn ID</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Member</th>
                <th className="py-2.5 px-3">Description & Ref</th>
                <th className="py-2.5 px-3 text-right">Debit</th>
                <th className="py-2.5 px-4 text-right">Credit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-xs">
              {ledgerEntries.map((entry) => (
                <tr key={entry.id} className="hover:bg-[#F7F8FA]/60">
                  <td className="py-2.5 px-4 font-mono text-[11px] text-[#4B5563] whitespace-nowrap">
                    {entry.transactionId}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[#4B5563] whitespace-nowrap">
                    {entry.date}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap capitalize">
                    <span className="text-[#1A1F1D] font-medium">
                      {entry.transactionType.replace(/_/g, ' ')}
                    </span>
                    {entry.isReversal && (
                      <span className="ml-1.5 text-[10px] font-semibold text-[#DC2626]">
                        [Reversal]
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-[#4B5563] whitespace-nowrap">
                    {entry.memberName || 'Mess Fund'}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="text-[#1A1F1D]">{entry.description}</div>
                    {entry.reference && (
                      <div className="text-[11px] font-mono text-[#6B7280]">
                        Ref: {entry.reference}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#DC2626]">
                    {entry.debit > 0 ? formatCurrency(entry.debit, currency) : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#176B50]">
                    {entry.credit > 0 ? formatCurrency(entry.credit, currency) : '—'}
                  </td>
                </tr>
              ))}
              {ledgerEntries.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-[#6B7280]">
                    No ledger entries posted yet for {formatMonthLabel(selectedMonth)}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Confirmation Dialog */}
      <ConfirmDialog
        open={confirmMode !== null}
        title={
          confirmMode === 'lock' ? t.closing.confirmLockTitle : t.closing.confirmReopenTitle
        }
        message={
          confirmMode === 'lock' ? t.closing.confirmLockMsg : t.closing.confirmReopenMsg
        }
        confirmLabel={confirmMode === 'lock' ? t.closing.lockMonth : t.closing.reopenMonth}
        cancelLabel={t.cancel}
        tone={confirmMode === 'lock' ? 'primary' : 'warning'}
        loading={processing}
        onConfirm={handleConfirmClosingAction}
        onCancel={() => setConfirmMode(null)}
      />
    </div>
  );
};
