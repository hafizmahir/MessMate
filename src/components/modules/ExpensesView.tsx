import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  CheckCircle2,
  Info,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  EXPENSE_CATEGORIES,
  FIELD_LIMITS,
  isManagerOrOwner,
  isOwnerOrAdmin,
  type CurrencyCode,
  type CustomExpenseAllocation,
  type ExpenseAllocationRule,
  type ExpenseAllocationType,
  type ExpenseApprovalStatus,
  type ExpenseCategory,
  type LanguageCode,
  type MessMember,
  type SharedExpense,
  type UserRole,
} from '../../types/messmate';
import {
  addSharedExpense,
  deleteSharedExpense,
  updateExpenseApproval,
  updateSharedExpense,
} from '../../services/messService';
import { uploadImageFile } from '../../services/apiClient';
import { formatCurrency, formatMonthLabel, getTodayISO } from '../../utils/calculations';
import { useTranslation } from '../../hooks/useTranslation';
import { ConfirmDialog, useToast } from '../shared/Feedback';

const expenseSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES as [ExpenseCategory, ...ExpenseCategory[]]),
  amount: z.string().refine((v) => Number(v) > 0, 'Amount must be greater than 0'),
  date: z.string().min(10, 'Date is required'),
  paidByMemberId: z.string().min(1, 'Select who paid'),
  description: z.string().trim().min(3, 'Description is required').max(FIELD_LIMITS.DESCRIPTION_MAX),
  receiptRef: z.string().max(FIELD_LIMITS.RECEIPT_REF_MAX).optional(),
  allocationType: z.enum(['shared', 'individual']),
  sharedRuleOverride: z.enum(['', 'equal', 'by_meal_count', 'custom']).optional(),
  targetMemberId: z.string().optional(),
});

type ExpenseFormValues = z.infer<typeof expenseSchema>;

interface ExpensesViewProps {
  messId: string;
  currentUid: string;
  actorName: string;
  userRole: UserRole;
  language: LanguageCode;
  currency: CurrencyCode;
  selectedMonth: string;
  isMonthLocked: boolean;
  members: MessMember[];
  expenses: SharedExpense[];
}

export const ExpensesView: React.FC<ExpensesViewProps> = ({
  messId,
  currentUid,
  actorName,
  userRole,
  language,
  currency,
  selectedMonth,
  isMonthLocked,
  members,
  expenses,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const canManage = isManagerOrOwner(userRole);
  const isOwner = isOwnerOrAdmin(userRole);
  const canApprove = isOwner || (canManage && !isMonthLocked);

  const [statusFilter, setStatusFilter] = useState<'all' | ExpenseApprovalStatus>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<SharedExpense | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SharedExpense | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [customSplits, setCustomSplits] = useState<Record<string, string>>({});

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ExpenseFormValues>({
    resolver: zodResolver(expenseSchema),
    defaultValues: {
      category: 'Electricity',
      amount: '',
      date: getTodayISO(),
      paidByMemberId: members[0]?.id || '',
      description: '',
      receiptRef: '',
      allocationType: 'shared',
      sharedRuleOverride: '',
      targetMemberId: members[0]?.id || '',
    },
  });

  const watchedAllocationType = watch('allocationType');
  const watchedRuleOverride = watch('sharedRuleOverride');
  const watchedAmount = watch('amount');

  const monthExpenses = useMemo(
    () =>
      expenses.filter(
        (e) =>
          e.month === selectedMonth &&
          (statusFilter === 'all' || e.approvalStatus === statusFilter)
      ),
    [expenses, selectedMonth, statusFilter]
  );

  const approvedTotal = expenses
    .filter((e) => e.month === selectedMonth && e.approvalStatus === 'approved')
    .reduce((a, b) => a + b.amount, 0);

  const pendingTotal = expenses
    .filter((e) => e.month === selectedMonth && e.approvalStatus === 'pending')
    .reduce((a, b) => a + b.amount, 0);

  const openModal = () => {
    setEditingExpense(null);
    const today = getTodayISO();
    const defaultMemberId = members.find((m) => m.status === 'active')?.id || members[0]?.id || '';
    reset({
      category: 'Electricity',
      amount: '',
      date: today.startsWith(selectedMonth) ? today : `${selectedMonth}-01`,
      paidByMemberId: defaultMemberId,
      description: '',
      receiptRef: '',
      allocationType: 'shared',
      sharedRuleOverride: '',
      targetMemberId: defaultMemberId,
    });
    const initSplits: Record<string, string> = {};
    members.forEach((m) => {
      initSplits[m.id] = '0';
    });
    setCustomSplits(initSplits);
    setModalOpen(true);
  };

  const openEditModal = (exp: SharedExpense) => {
    setEditingExpense(exp);
    const defaultMemberId = members.find((m) => m.status === 'active')?.id || members[0]?.id || '';
    reset({
      category: exp.category,
      amount: String(exp.amount),
      date: exp.date,
      paidByMemberId: exp.paidByMemberId,
      description: exp.description,
      receiptRef: exp.receiptRef || '',
      allocationType: exp.allocationType || 'shared',
      sharedRuleOverride: exp.sharedRuleOverride || '',
      targetMemberId: exp.targetMemberId || defaultMemberId,
    });
    const initSplits: Record<string, string> = {};
    members.forEach((m) => {
      const existing = exp.customAllocations?.find((a) => a.memberId === m.id);
      initSplits[m.id] = existing ? String(existing.amount) : '0';
    });
    setCustomSplits(initSplits);
    setModalOpen(true);
  };

  const onSubmit = async (values: ExpenseFormValues) => {
    const payer = members.find((m) => m.id === values.paidByMemberId);
    if (!payer) return;
    const totalAmt = Number(values.amount);

    if (values.allocationType === 'individual' && !values.targetMemberId) {
      notify('Select the member to bill for an individual expense.', 'error');
      return;
    }

    let customAllocations: CustomExpenseAllocation[] | undefined;
    if (values.allocationType === 'shared' && values.sharedRuleOverride === 'custom') {
      customAllocations = Object.entries(customSplits)
        .map(([memberId, val]) => ({ memberId, amount: Math.max(0, Number(val) || 0) }))
        .filter((x) => x.amount > 0);
      const sumSplit = customAllocations.reduce((a, b) => a + b.amount, 0);
      if (Math.abs(sumSplit - totalAmt) > 0.02) {
        notify(
          `Custom split total (${sumSplit.toFixed(2)}) must equal expense amount (${totalAmt.toFixed(2)}).`,
          'error'
        );
        return;
      }
    }

    try {
      if (editingExpense) {
        await updateSharedExpense(messId, editingExpense.id, {
          date: values.date,
          category: values.category,
          amount: totalAmt,
          paidByMemberId: payer.id,
          paidByName: payer.fullName,
          description: values.description.trim(),
          receiptRef: values.receiptRef?.trim(),
          allocationType: values.allocationType as ExpenseAllocationType,
          sharedRuleOverride:
            values.allocationType === 'shared' && values.sharedRuleOverride
              ? (values.sharedRuleOverride as ExpenseAllocationRule)
              : undefined,
          targetMemberId:
            values.allocationType === 'individual' ? values.targetMemberId : undefined,
          customAllocations,
        });
        notify('Expense updated.', 'success');
      } else {
        await addSharedExpense(messId, currentUid, {
          date: values.date,
          category: values.category,
          amount: totalAmt,
          paidByMemberId: payer.id,
          paidByName: payer.fullName,
          description: values.description.trim(),
          receiptRef: values.receiptRef?.trim(),
          allocationType: values.allocationType as ExpenseAllocationType,
          sharedRuleOverride:
            values.allocationType === 'shared' && values.sharedRuleOverride
              ? (values.sharedRuleOverride as ExpenseAllocationRule)
              : undefined,
          targetMemberId:
            values.allocationType === 'individual' ? values.targetMemberId : undefined,
          customAllocations,
          approvalStatus: canManage ? 'approved' : 'pending',
        });
        notify(
          canManage ? 'Expense recorded & approved.' : 'Expense submitted for approval.',
          'success'
        );
      }
      setModalOpen(false);
      setEditingExpense(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save expense.', 'error');
    }
  };

  const handleApproval = async (exp: SharedExpense, nextStatus: ExpenseApprovalStatus) => {
    try {
      await updateExpenseApproval(messId, exp.id, currentUid, nextStatus, actorName);
      notify(`Expense "${exp.description}" marked ${nextStatus}.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update approval.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteSharedExpense(messId, deleteTarget.id);
      notify(`Deleted expense "${deleteTarget.description}".`, 'info');
      setDeleteTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete expense.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.nav.expenses}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Track Electricity, Gas, Water, Internet, Rent, Cleaning, Maintenance & Staff payments.
          </p>
        </div>
        {(!isMonthLocked || isOwner) && (
          <button
            type="button"
            onClick={openModal}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Expense
          </button>
        )}
      </div>

      {/* Safeguard against double counting */}
      <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E5E7EB] text-xs text-[#374151] flex items-start gap-2.5">
        <Info className="w-4 h-4 text-[#176B50] shrink-0 mt-0.5" />
        <span>
          <strong>Double-Counting Safeguard:</strong> Daily food/bazaar costs are recorded exclusively in the{' '}
          <strong>Market (Bazaar)</strong> module to compute the Meal Rate. Only non-market shared bills approved here are added to Total Expenses.
        </span>
      </div>

      {/* Summary & Filters */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#F7F8FA] rounded-lg border border-[#E5E7EB]">
          {(['all', 'approved', 'pending', 'rejected'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                statusFilter === st ? 'bg-white text-[#1A1F1D] shadow-xs' : 'text-[#6B7280]'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-4 text-xs tabular-nums">
          <span className="text-[#4B5563]">
            Approved ({formatMonthLabel(selectedMonth)}):{' '}
            <strong className="font-mono text-[#176B50]">
              {formatCurrency(approvedTotal, currency)}
            </strong>
          </span>
          <span className="text-[#4B5563]">
            Pending:{' '}
            <strong className="font-mono text-[#D97706]">
              {formatCurrency(pendingTotal, currency)}
            </strong>
          </span>
        </div>
      </div>

      {/* Expenses Table */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Description</th>
                <th className="py-3 px-4">Paid By</th>
                <th className="py-3 px-4">Approval</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-xs">
              {monthExpenses.map((exp) => (
                <tr key={exp.id} className="hover:bg-[#F7F8FA]/60">
                  <td className="py-3 px-4 font-mono text-[#4B5563] whitespace-nowrap">
                    {exp.date}
                  </td>
                  <td className="py-3 px-4 font-medium text-[#1A1F1D] whitespace-nowrap">
                    <div>{exp.category}</div>
                    <div className="text-[11px] font-normal text-[#6B7280]">
                      {exp.allocationType === 'individual'
                        ? `Individual: ${members.find((m) => m.id === exp.targetMemberId)?.fullName || 'Member'}`
                        : `Shared${exp.sharedRuleOverride ? ` (${exp.sharedRuleOverride})` : ''}`}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="text-[#1A1F1D]">{exp.description}</div>
                    {exp.receiptRef && (
                      <div className="text-[11px] text-[#6B7280]">Ref: {exp.receiptRef}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-[#4B5563] whitespace-nowrap">
                    {exp.paidByName}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap capitalize">
                    <span
                      className={`font-medium ${
                        exp.approvalStatus === 'approved'
                          ? 'text-[#176B50]'
                          : exp.approvalStatus === 'rejected'
                            ? 'text-[#DC2626]'
                            : 'text-[#D97706]'
                      }`}
                    >
                      {exp.approvalStatus}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#1A1F1D]">
                    {formatCurrency(exp.amount, currency)}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      {canApprove && exp.approvalStatus !== 'approved' && (
                        <button
                          type="button"
                          onClick={() => handleApproval(exp, 'approved')}
                          title="Approve Expense"
                          className="p-1.5 rounded-md text-[#176B50] hover:bg-[#E8F5EF]"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canApprove && exp.approvalStatus !== 'rejected' && (
                        <button
                          type="button"
                          onClick={() => handleApproval(exp, 'rejected')}
                          title="Reject Expense"
                          className="p-1.5 rounded-md text-[#D97706] hover:bg-[#FFFBEB]"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {(isOwner || (canManage && exp.approvalStatus !== 'approved')) &&
                        (!isMonthLocked || isOwner) && (
                          <button
                            type="button"
                            onClick={() => openEditModal(exp)}
                            title="Edit Expense"
                            className="p-1.5 rounded-md text-[#6B7280] hover:text-[#176B50] hover:bg-[#E8F5EF]"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(exp)}
                          title="Delete Expense"
                          className="p-1.5 rounded-md text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {monthExpenses.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-[#6B7280]">
                    No shared expenses recorded for {formatMonthLabel(selectedMonth)}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Expense Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E7EB] rounded-xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-[#E5E7EB]">
              <h3 className="text-base font-semibold text-[#1A1F1D]">
                {editingExpense ? 'Edit Expense' : 'Add Expense'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  setEditingExpense(null);
                }}
                className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F7F8FA]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Category</label>
                  <select
                    {...register('category')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Amount</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    {...register('amount')}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                  />
                  {errors.amount && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">{errors.amount.message}</p>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Date</label>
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
                  <label className="block text-xs font-medium text-[#374151] mb-1">Paid By</label>
                  <select
                    {...register('paidByMemberId')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                  >
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.fullName}
                      </option>
                    ))}
                  </select>
                  {errors.paidByMemberId && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">
                      {errors.paidByMemberId.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Allocation Type
                  </label>
                  <select
                    {...register('allocationType')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                  >
                    <option value="shared">Shared Mess Expense</option>
                    <option value="individual">Individual Member Charge</option>
                  </select>
                </div>
                {watchedAllocationType === 'individual' ? (
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      Charge To Member
                    </label>
                    <select
                      {...register('targetMemberId')}
                      className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                    >
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      Split Rule Override
                    </label>
                    <select
                      {...register('sharedRuleOverride')}
                      className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                    >
                      <option value="">Workspace Default</option>
                      <option value="equal">Equal Split</option>
                      <option value="by_meal_count">Proportional by Meals</option>
                      <option value="custom">Custom Split</option>
                    </select>
                  </div>
                )}
              </div>

              {watchedAllocationType === 'shared' && watchedRuleOverride === 'custom' && (
                <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB] space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[#374151]">
                    <span>Custom Member Split</span>
                    <span className="font-mono">
                      Sum:{' '}
                      {Object.values(customSplits)
                        .reduce((a, b) => a + (Number(b) || 0), 0)
                        .toFixed(2)}{' '}
                      / {(Number(watchedAmount) || 0).toFixed(2)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 max-h-36 overflow-y-auto">
                    {members.map((m) => (
                      <div key={m.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate text-[#4B5563]">{m.fullName}</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={customSplits[m.id] ?? '0'}
                          onChange={(e) =>
                            setCustomSplits((prev) => ({ ...prev, [m.id]: e.target.value }))
                          }
                          className="w-20 px-2 py-1 text-xs font-mono border border-[#E5E7EB] rounded bg-white"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Description
                </label>
                <input
                  type="text"
                  {...register('description')}
                  placeholder="e.g. Monthly gas & line maintenance"
                  className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                />
                {errors.description && (
                  <p className="mt-1 text-[11px] text-[#DC2626]">{errors.description.message}</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Receipt Reference / Photo (optional)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    {...register('receiptRef')}
                    placeholder="Invoice # or URL"
                    className="flex-1 px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                  />
                  <label className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#F7F8FA] hover:bg-[#EFEFF2] cursor-pointer whitespace-nowrap">
                    {uploadingReceipt ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5 text-[#176B50]" />
                    )}
                    Upload
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={uploadingReceipt}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setUploadingReceipt(true);
                        try {
                          const uploaded = await uploadImageFile(file, 'receipts');
                          setValue('receiptRef', uploaded.url);
                          notify('Receipt image uploaded.', 'success');
                        } catch (err) {
                          notify(err instanceof Error ? err.message : 'Upload failed.', 'error');
                        } finally {
                          setUploadingReceipt(false);
                        }
                      }}
                    />
                  </label>
                </div>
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
                  {editingExpense
                    ? t.save
                    : canManage
                      ? 'Save & Approve'
                      : 'Submit for Approval'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Shared Expense"
        message={
          deleteTarget
            ? `Delete "${deleteTarget.description}" (${formatCurrency(deleteTarget.amount, currency)})? This immediately updates member allocations.`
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
