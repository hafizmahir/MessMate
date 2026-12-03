import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  CheckCircle2,
  FileText,
  Loader2,
  Pencil,
  Plus,
  Printer,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  DEPOSIT_PAYMENT_METHODS,
  FIELD_LIMITS,
  isManagerOrOwner,
  isOwnerOrAdmin,
  type CurrencyCode,
  type DepositPaymentMethod,
  type DepositRecord,
  type ExpenseApprovalStatus,
  type LanguageCode,
  type MessMember,
  type UserRole,
} from '../../types/messmate';
import {
  addDepositRecord,
  deleteDepositRecord,
  updateDepositApproval,
  updateDepositRecord,
} from '../../services/messService';
import { formatCurrency, formatMonthLabel, getTodayISO } from '../../utils/calculations';
import { useTranslation } from '../../hooks/useTranslation';
import { ConfirmDialog, useToast } from '../shared/Feedback';

const depositSchema = z.object({
  memberId: z.string().min(1, 'Select a member'),
  amount: z.string().refine((v) => Number(v) > 0, 'Amount must be greater than 0'),
  date: z.string().min(10, 'Payment date is required'),
  paymentMethod: z.enum(DEPOSIT_PAYMENT_METHODS as [DepositPaymentMethod, ...DepositPaymentMethod[]]),
  transactionRef: z.string().max(FIELD_LIMITS.TX_REF_MAX).optional(),
  receivedBy: z.string().trim().min(2, 'Receiver name is required').max(FIELD_LIMITS.DISPLAY_NAME_MAX),
  notes: z.string().max(FIELD_LIMITS.NOTES_MAX).optional(),
});

type DepositFormValues = z.infer<typeof depositSchema>;

interface DepositsViewProps {
  messId: string;
  messName: string;
  currentUid: string;
  currentUserName: string;
  userRole: UserRole;
  language: LanguageCode;
  currency: CurrencyCode;
  selectedMonth: string;
  isMonthLocked: boolean;
  members: MessMember[];
  deposits: DepositRecord[];
}

export const DepositsView: React.FC<DepositsViewProps> = ({
  messId,
  messName,
  currentUid,
  currentUserName,
  userRole,
  language,
  currency,
  selectedMonth,
  isMonthLocked,
  members,
  deposits,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const canManage = isManagerOrOwner(userRole);
  const isOwner = isOwnerOrAdmin(userRole);
  const canCreate = isOwner || (canManage && !isMonthLocked);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingDeposit, setEditingDeposit] = useState<DepositRecord | null>(null);
  const [receiptModal, setReceiptModal] = useState<DepositRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DepositRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<DepositFormValues>({
    resolver: zodResolver(depositSchema),
    defaultValues: {
      memberId: members[0]?.id || '',
      amount: '',
      date: getTodayISO(),
      paymentMethod: 'bKash',
      transactionRef: '',
      receivedBy: currentUserName,
      notes: '',
    },
  });

  const monthDeposits = useMemo(
    () => deposits.filter((d) => d.month === selectedMonth),
    [deposits, selectedMonth]
  );

  const approvedMonthDeposits = useMemo(
    () => monthDeposits.filter((d) => !d.status || d.status === 'approved'),
    [monthDeposits]
  );

  const memberDepositTotals = useMemo(() => {
    const map = new Map<string, number>();
    approvedMonthDeposits.forEach((d) => {
      map.set(d.memberId, (map.get(d.memberId) || 0) + d.amount);
    });
    return members.map((m) => ({
      member: m,
      total: map.get(m.id) || 0,
      count: approvedMonthDeposits.filter((d) => d.memberId === m.id).length,
    }));
  }, [members, approvedMonthDeposits]);

  const totalMonthDeposits = approvedMonthDeposits.reduce((a, b) => a + b.amount, 0);

  const openModal = () => {
    setEditingDeposit(null);
    const today = getTodayISO();
    reset({
      memberId: members.find((m) => m.status === 'active')?.id || members[0]?.id || '',
      amount: '',
      date: today.startsWith(selectedMonth) ? today : `${selectedMonth}-01`,
      paymentMethod: 'bKash',
      transactionRef: '',
      receivedBy: currentUserName,
      notes: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (dep: DepositRecord) => {
    setEditingDeposit(dep);
    reset({
      memberId: dep.memberId,
      amount: String(dep.amount),
      date: dep.date,
      paymentMethod: dep.paymentMethod,
      transactionRef: dep.transactionRef || '',
      receivedBy: dep.receivedBy || currentUserName,
      notes: dep.notes || '',
    });
    setModalOpen(true);
  };

  const onSubmit = async (values: DepositFormValues) => {
    const mem = members.find((m) => m.id === values.memberId);
    if (!mem) return;
    try {
      if (editingDeposit) {
        await updateDepositRecord(messId, editingDeposit.id, {
          date: values.date,
          memberId: mem.id,
          amount: Number(values.amount),
          paymentMethod: values.paymentMethod,
          transactionRef: values.transactionRef?.trim(),
          receivedBy: values.receivedBy.trim() || currentUserName,
          notes: values.notes?.trim(),
        });
        notify(`Updated deposit ${editingDeposit.receiptNumber} for ${mem.fullName}.`, 'success');
      } else {
        const receiptNumber = await addDepositRecord(messId, currentUid, {
          date: values.date,
          memberId: mem.id,
          memberName: mem.fullName,
          amount: Number(values.amount),
          paymentMethod: values.paymentMethod,
          transactionRef: values.transactionRef?.trim(),
          receivedBy: values.receivedBy.trim() || currentUserName,
          notes: values.notes?.trim(),
        });
        notify(`Recorded deposit for ${mem.fullName} (${receiptNumber}).`, 'success');
      }
      setModalOpen(false);
      setEditingDeposit(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save deposit.', 'error');
    }
  };

  const handleApproval = async (dep: DepositRecord, status: ExpenseApprovalStatus) => {
    try {
      await updateDepositApproval(messId, dep.id, status);
      notify(`Deposit ${dep.receiptNumber} marked ${status}.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update deposit status.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDepositRecord(messId, deleteTarget.id);
      notify(`Deleted deposit receipt ${deleteTarget.receiptNumber}.`, 'info');
      setDeleteTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete deposit.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.nav.deposits}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Record member advance payments across Cash, bKash, Nagad, Bank Transfer & generate receipts.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={openModal}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Deposit
          </button>
        )}
      </div>

      {/* Member-wise Deposit Summary */}
      <section className="bg-white border border-[#E5E7EB] rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="text-sm font-semibold text-[#1A1F1D]">
            Member-wise Deposit Summary · {formatMonthLabel(selectedMonth)}
          </h3>
          <span className="text-xs font-mono tabular-nums font-semibold text-[#176B50]">
            Total Collected: {formatCurrency(totalMonthDeposits, currency)}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {memberDepositTotals.map(({ member, total, count }) => (
            <div
              key={member.id}
              className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB] flex items-center justify-between"
            >
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#1A1F1D] truncate">{member.fullName}</div>
                <div className="text-[11px] text-[#6B7280] font-mono">
                  {member.memberCode} · {count} payments
                </div>
              </div>
              <div className="text-sm font-mono tabular-nums font-semibold text-[#176B50]">
                {formatCurrency(total, currency)}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Deposit History Table */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E7EB]">
          <h3 className="text-sm font-semibold text-[#1A1F1D]">Deposit History</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                <th className="py-3 px-4">Receipt #</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Member</th>
                <th className="py-3 px-4">Method & Ref</th>
                <th className="py-3 px-4">Received By</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-xs">
              {monthDeposits.map((dep) => {
                const status = dep.status || 'approved';
                return (
                  <tr key={dep.id} className="hover:bg-[#F7F8FA]/60">
                    <td className="py-3 px-4 font-mono text-[#4B5563] whitespace-nowrap">
                      {dep.receiptNumber}
                    </td>
                    <td className="py-3 px-4 font-mono text-[#4B5563] whitespace-nowrap">
                      {dep.date}
                    </td>
                    <td className="py-3 px-4 font-medium text-[#1A1F1D] whitespace-nowrap">
                      {dep.memberName}
                    </td>
                    <td className="py-3 px-4 text-[#4B5563] whitespace-nowrap">
                      {dep.paymentMethod}
                      {dep.transactionRef ? ` · ${dep.transactionRef}` : ''}
                    </td>
                    <td className="py-3 px-4 text-[#4B5563] whitespace-nowrap">{dep.receivedBy}</td>
                    <td className="py-3 px-4 whitespace-nowrap capitalize">
                      <span
                        className={`font-medium ${
                          status === 'approved'
                            ? 'text-[#176B50]'
                            : status === 'rejected'
                              ? 'text-[#DC2626]'
                              : 'text-[#D97706]'
                        }`}
                      >
                        {status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#176B50]">
                      {formatCurrency(dep.amount, currency)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {isOwner && status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => handleApproval(dep, 'approved')}
                            className="p-1.5 rounded-md text-[#176B50] hover:bg-[#E8F5EF]"
                            title="Approve Deposit"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {isOwner && status !== 'rejected' && (
                          <button
                            type="button"
                            onClick={() => handleApproval(dep, 'rejected')}
                            className="p-1.5 rounded-md text-[#D97706] hover:bg-[#FFFBEB]"
                            title="Reject Deposit"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setReceiptModal(dep)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E5E7EB] text-[#1A1F1D] hover:bg-[#F7F8FA]"
                        >
                          <FileText className="w-3 h-3 text-[#176B50]" />
                          Receipt
                        </button>
                        {(isOwner || (canManage && status !== 'approved')) &&
                          (!isMonthLocked || isOwner) && (
                            <button
                              type="button"
                              onClick={() => openEditModal(dep)}
                              className="p-1.5 rounded-md text-[#6B7280] hover:text-[#176B50] hover:bg-[#E8F5EF]"
                              title="Edit Deposit"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(dep)}
                            className="p-1.5 rounded-md text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                            title="Delete Deposit"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {monthDeposits.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-xs text-[#6B7280]">
                    No deposits recorded for {formatMonthLabel(selectedMonth)}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Deposit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E7EB] rounded-xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-[#E5E7EB]">
              <h3 className="text-base font-semibold text-[#1A1F1D]">
                {editingDeposit
                  ? `Edit Deposit (${editingDeposit.receiptNumber})`
                  : 'Record Member Deposit'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  setEditingDeposit(null);
                }}
                className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F7F8FA]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Member</label>
                <select
                  {...register('memberId')}
                  className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                >
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fullName} ({m.memberCode})
                    </option>
                  ))}
                </select>
                {errors.memberId && (
                  <p className="mt-1 text-[11px] text-[#DC2626]">{errors.memberId.message}</p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Amount</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    {...register('amount')}
                    placeholder="3000"
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                  />
                  {errors.amount && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">{errors.amount.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    {...register('date')}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                  />
                  {errors.date && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">{errors.date.message}</p>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Payment Method
                  </label>
                  <select
                    {...register('paymentMethod')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                  >
                    {DEPOSIT_PAYMENT_METHODS.map((pm) => (
                      <option key={pm} value={pm}>
                        {pm}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Transaction Ref
                  </label>
                  <input
                    type="text"
                    {...register('transactionRef')}
                    placeholder="TrxID / Ref"
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Received By
                </label>
                <input
                  type="text"
                  {...register('receivedBy')}
                  className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                />
                {errors.receivedBy && (
                  <p className="mt-1 text-[11px] text-[#DC2626]">{errors.receivedBy.message}</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Notes</label>
                <input
                  type="text"
                  {...register('notes')}
                  placeholder="Optional payment note"
                  className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                />
              </div>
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

      {/* Printable Receipt Modal */}
      {receiptModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E7EB] rounded-xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 print-only-full">
            <div className="flex items-start justify-between pb-4 border-b border-[#E5E7EB]">
              <div>
                <div className="text-sm font-bold text-[#176B50]">MessMate Payment Receipt</div>
                <div className="text-xs text-[#6B7280] mt-0.5">{messName}</div>
              </div>
              <button
                type="button"
                onClick={() => setReceiptModal(null)}
                className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F7F8FA] no-print"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <dl className="mt-4 divide-y divide-[#F1F5F9] text-xs">
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#6B7280]">Receipt Number</dt>
                <dd className="font-mono font-semibold text-[#1A1F1D]">
                  {receiptModal.receiptNumber}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#6B7280]">Payment Date</dt>
                <dd className="font-mono text-[#1A1F1D]">{receiptModal.date}</dd>
              </div>
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#6B7280]">Member</dt>
                <dd className="font-medium text-[#1A1F1D]">{receiptModal.memberName}</dd>
              </div>
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#6B7280]">Payment Method</dt>
                <dd className="text-[#1A1F1D]">{receiptModal.paymentMethod}</dd>
              </div>
              {receiptModal.transactionRef && (
                <div className="py-2.5 flex justify-between">
                  <dt className="text-[#6B7280]">Transaction Reference</dt>
                  <dd className="font-mono text-[#1A1F1D]">{receiptModal.transactionRef}</dd>
                </div>
              )}
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#6B7280]">Received By</dt>
                <dd className="text-[#1A1F1D]">{receiptModal.receivedBy}</dd>
              </div>
              <div className="py-3 flex justify-between text-sm font-semibold">
                <dt className="text-[#1A1F1D]">Amount Deposited</dt>
                <dd className="font-mono tabular-nums text-[#176B50]">
                  {formatCurrency(receiptModal.amount, currency)}
                </dd>
              </div>
            </dl>
            <div className="mt-5 flex justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540]"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Receipt
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Deposit Record"
        message={
          deleteTarget
            ? `Delete deposit ${deleteTarget.receiptNumber} (${formatCurrency(deleteTarget.amount, currency)}) from ${deleteTarget.memberName}? This will immediately update their balance.`
            : ''
        }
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
