import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  FIELD_LIMITS,
  MARKET_CATEGORIES,
  MARKET_PAYMENT_METHODS,
  isManagerOrOwner,
  isOwnerOrAdmin,
  type CurrencyCode,
  type ExpenseApprovalStatus,
  type LanguageCode,
  type MarketCategory,
  type MarketPaymentMethod,
  type MarketPurchase,
  type MessMember,
  type UserRole,
} from '../../types/messmate';
import {
  deleteMarketPurchase,
  saveMarketPurchase,
  updateMarketPurchaseApproval,
} from '../../services/messService';
import { uploadImageFile } from '../../services/apiClient';
import { formatCurrency, formatMonthLabel, getTodayISO } from '../../utils/calculations';
import { useTranslation } from '../../hooks/useTranslation';
import { ConfirmDialog, useToast } from '../shared/Feedback';

const marketSchema = z.object({
  productName: z.string().trim().min(2, 'Product name required').max(FIELD_LIMITS.PRODUCT_NAME_MAX),
  category: z.enum(MARKET_CATEGORIES as [MarketCategory, ...MarketCategory[]]),
  quantity: z.string().refine((v) => Number(v) > 0, 'Quantity must be > 0'),
  unit: z.string().trim().min(1, 'Unit required').max(FIELD_LIMITS.UNIT_MAX),
  unitPrice: z.string().refine((v) => Number(v) >= 0, 'Price must be >= 0'),
  date: z.string().min(10, 'Date required'),
  purchasedByMemberId: z.string().min(1, 'Select purchaser'),
  paymentMethod: z.enum(MARKET_PAYMENT_METHODS as [MarketPaymentMethod, ...MarketPaymentMethod[]]),
  receiptRef: z.string().max(FIELD_LIMITS.RECEIPT_REF_MAX).optional(),
  notes: z.string().max(FIELD_LIMITS.NOTES_MAX).optional(),
});

type MarketFormValues = z.infer<typeof marketSchema>;

interface MarketViewProps {
  messId: string;
  currentUid: string;
  actorName: string;
  userRole: UserRole;
  language: LanguageCode;
  currency: CurrencyCode;
  selectedMonth: string;
  isMonthLocked: boolean;
  members: MessMember[];
  marketPurchases: MarketPurchase[];
}

export const MarketView: React.FC<MarketViewProps> = ({
  messId,
  currentUid,
  actorName,
  userRole,
  language,
  currency,
  selectedMonth,
  isMonthLocked,
  members,
  marketPurchases,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const canManage = isManagerOrOwner(userRole);
  const isOwner = isOwnerOrAdmin(userRole);
  const canEdit = isOwner || (canManage && !isMonthLocked);

  const [reportTab, setReportTab] = useState<'monthly' | 'weekly' | 'daily'>('monthly');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MarketCategory>('all');
  const [search, setSearch] = useState('');

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MarketPurchase | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MarketPurchase | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<MarketFormValues>({
    resolver: zodResolver(marketSchema),
    defaultValues: {
      productName: '',
      category: 'Vegetables',
      quantity: '1',
      unit: 'kg',
      unitPrice: '0',
      date: getTodayISO(),
      purchasedByMemberId: members[0]?.id || '',
      paymentMethod: 'Mess Fund',
      receiptRef: '',
      notes: '',
    },
  });

  const watchedQty = watch('quantity');
  const watchedPrice = watch('unitPrice');
  const computedTotalPrice = (Number(watchedQty) || 0) * (Number(watchedPrice) || 0);

  const monthItems = useMemo(
    () => marketPurchases.filter((p) => p.month === selectedMonth),
    [marketPurchases, selectedMonth]
  );

  const filteredItems = useMemo(() => {
    const today = getTodayISO();
    const weekAgoDate = new Date();
    weekAgoDate.setDate(weekAgoDate.getDate() - 7);
    const weekAgoISO = weekAgoDate.toISOString().slice(0, 10);

    return monthItems.filter((p) => {
      if (reportTab === 'daily' && p.date !== today) return false;
      if (reportTab === 'weekly' && p.date < weekAgoISO) return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (
          !p.productName.toLowerCase().includes(q) &&
          !p.purchasedByName.toLowerCase().includes(q) &&
          !p.category.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [monthItems, reportTab, categoryFilter, search]);

  const categoryBreakdown = useMemo(() => {
    const map = new Map<MarketCategory, number>();
    filteredItems.forEach((p) => {
      map.set(p.category, (map.get(p.category) || 0) + p.totalPrice);
    });
    return Array.from(map.entries())
      .map(([cat, amount]) => ({ cat, amount }))
      .sort((a, b) => b.amount - a.amount);
  }, [filteredItems]);

  const memberResponsibility = useMemo(() => {
    const map = new Map<string, { name: string; count: number; total: number }>();
    filteredItems.forEach((p) => {
      const cur = map.get(p.purchasedByMemberId) || {
        name: p.purchasedByName,
        count: 0,
        total: 0,
      };
      cur.count += 1;
      cur.total += p.totalPrice;
      map.set(p.purchasedByMemberId, cur);
    });
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filteredItems]);

  const totalFiltered = filteredItems.reduce((a, b) => a + b.totalPrice, 0);

  const openModal = (item?: MarketPurchase) => {
    if (item) {
      setEditing(item);
      reset({
        productName: item.productName,
        category: item.category,
        quantity: String(item.quantity),
        unit: item.unit,
        unitPrice: String(item.unitPrice),
        date: item.date,
        purchasedByMemberId: item.purchasedByMemberId,
        paymentMethod: item.paymentMethod,
        receiptRef: item.receiptRef || '',
        notes: item.notes || '',
      });
    } else {
      setEditing(null);
      const today = getTodayISO();
      reset({
        productName: '',
        category: 'Vegetables',
        quantity: '1',
        unit: 'kg',
        unitPrice: '',
        date: today.startsWith(selectedMonth) ? today : `${selectedMonth}-01`,
        purchasedByMemberId: members.find((m) => m.status === 'active')?.id || members[0]?.id || '',
        paymentMethod: 'Mess Fund',
        receiptRef: '',
        notes: '',
      });
    }
    setModalOpen(true);
  };

  const onSubmit = async (values: MarketFormValues) => {
    const buyer = members.find((m) => m.id === values.purchasedByMemberId);
    if (!buyer) return;
    try {
      await saveMarketPurchase(
        messId,
        currentUid,
        {
          id: editing?.id,
          date: values.date,
          productName: values.productName.trim(),
          category: values.category,
          quantity: Number(values.quantity) || 1,
          unit: values.unit.trim() || 'kg',
          unitPrice: Number(values.unitPrice) || 0,
          purchasedByMemberId: buyer.id,
          purchasedByName: buyer.fullName,
          paymentMethod: values.paymentMethod,
          receiptRef: values.receiptRef?.trim(),
          notes: values.notes?.trim(),
        },
        actorName
      );
      notify(editing ? 'Market purchase updated.' : 'Market purchase saved.', 'success');
      setModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save purchase.', 'error');
    }
  };

  const handleApproval = async (item: MarketPurchase, status: ExpenseApprovalStatus) => {
    try {
      await updateMarketPurchaseApproval(messId, item.id, status);
      notify(`Purchase "${item.productName}" marked ${status}.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update purchase status.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteMarketPurchase(messId, deleteTarget.id);
      notify('Market purchase deleted.', 'info');
      setDeleteTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete purchase.', 'error');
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
            {t.nav.market}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Track daily food purchases used exclusively to calculate the monthly meal rate.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => openModal()}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Market Purchase
          </button>
        )}
      </div>

      {/* Report Horizon + Filters */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-[#F7F8FA] rounded-lg border border-[#E5E7EB]">
            {([
              { id: 'daily', label: 'Daily Report' },
              { id: 'weekly', label: 'Weekly Report' },
              { id: 'monthly', label: 'Monthly Report' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setReportTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  reportTab === tab.id ? 'bg-white text-[#1A1F1D] shadow-xs' : 'text-[#6B7280]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | MarketCategory)}
            className="px-3 py-1.5 text-xs border border-[#E5E7EB] rounded-lg bg-white"
          >
            <option value="all">All Categories</option>
            {MARKET_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-4">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search item or buyer..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
            />
          </div>
          <div className="text-xs font-mono tabular-nums font-semibold text-[#176B50] whitespace-nowrap">
            Total: {formatCurrency(totalFiltered, currency)}
          </div>
        </div>
      </div>

      {/* Category & Member Responsibility Summaries */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-white border border-[#E5E7EB] rounded-xl p-5">
          <h3 className="text-sm font-semibold text-[#1A1F1D] mb-3">
            Category-wise Expenses · {formatMonthLabel(selectedMonth)}
          </h3>
          {categoryBreakdown.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#6B7280]">No purchases in this view.</div>
          ) : (
            <div className="space-y-2.5">
              {categoryBreakdown.map(({ cat, amount }) => {
                const pct = totalFiltered > 0 ? Math.round((amount / totalFiltered) * 100) : 0;
                return (
                  <div key={cat} className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="font-medium text-[#1A1F1D]">{cat}</span>
                      <span className="font-mono tabular-nums text-[#374151]">
                        {formatCurrency(amount, currency)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 bg-[#F1F5F9] rounded-full overflow-hidden">
                      <div style={{ width: `${pct}%` }} className="h-full bg-[#176B50]" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-white border border-[#E5E7EB] rounded-xl p-5">
          <h3 className="text-sm font-semibold text-[#1A1F1D] mb-3">
            Member-wise Market Responsibility
          </h3>
          {memberResponsibility.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#6B7280]">No bazaar trips recorded.</div>
          ) : (
            <div className="divide-y divide-[#F1F5F9] text-xs">
              {memberResponsibility.map((row) => (
                <div key={row.name} className="py-2.5 flex items-center justify-between">
                  <div>
                    <span className="font-medium text-[#1A1F1D]">{row.name}</span>
                    <span className="text-[#6B7280] ml-2">· {row.count} items</span>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-[#1A1F1D]">
                    {formatCurrency(row.total, currency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Purchase History Table */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Product & Notes</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4 text-right">Qty & Unit</th>
                <th className="py-3 px-4 text-right">Unit Price</th>
                <th className="py-3 px-4 text-right">Total Price</th>
                <th className="py-3 px-4">Purchased By</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-xs">
              {filteredItems.map((item) => {
                const status = item.status || 'approved';
                return (
                  <tr key={item.id} className="hover:bg-[#F7F8FA]/60">
                    <td className="py-3 px-4 font-mono text-[#4B5563] whitespace-nowrap">
                      {item.date}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#1A1F1D]">{item.productName}</div>
                      {(item.notes || item.receiptRef) && (
                        <div className="text-[11px] text-[#6B7280] truncate max-w-[220px]">
                          {[item.receiptRef && `Receipt: ${item.receiptRef}`, item.notes]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-[#4B5563] whitespace-nowrap">{item.category}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {item.quantity} {item.unit}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                      {formatCurrency(item.unitPrice, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#1A1F1D]">
                      {formatCurrency(item.totalPrice, currency)}
                    </td>
                    <td className="py-3 px-4 text-[#4B5563] whitespace-nowrap">
                      {item.purchasedByName} · {item.paymentMethod}
                    </td>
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
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {canEdit && (
                        <div className="inline-flex items-center gap-1">
                          {isOwner && status !== 'approved' && (
                            <button
                              type="button"
                              onClick={() => handleApproval(item, 'approved')}
                              className="p-1.5 rounded-md text-[#176B50] hover:bg-[#E8F5EF]"
                              title="Approve"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isOwner && status !== 'rejected' && (
                            <button
                              type="button"
                              onClick={() => handleApproval(item, 'rejected')}
                              className="p-1.5 rounded-md text-[#D97706] hover:bg-[#FFFBEB]"
                              title="Reject"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openModal(item)}
                            className="p-1.5 rounded-md text-[#4B5563] hover:text-[#1A1F1D] hover:bg-[#F3F4F6]"
                            title="Edit"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(item)}
                            className="p-1.5 rounded-md text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredItems.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-xs text-[#6B7280]">
                    No market purchases found for the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Purchase Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E7EB] rounded-xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-[#E5E7EB]">
              <h3 className="text-base font-semibold text-[#1A1F1D]">
                {editing ? 'Edit Market Purchase' : 'Add Market Purchase'}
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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Product Name
                  </label>
                  <input
                    type="text"
                    {...register('productName')}
                    placeholder="e.g. Miniket Rice"
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                  />
                  {errors.productName && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">{errors.productName.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Category</label>
                  <select
                    {...register('category')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                  >
                    {MARKET_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Quantity</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    {...register('quantity')}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                  />
                  {errors.quantity && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">{errors.quantity.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Unit</label>
                  <input
                    type="text"
                    {...register('unit')}
                    placeholder="kg / pcs / L"
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                  />
                  {errors.unit && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">{errors.unit.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Unit Price
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    {...register('unitPrice')}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                  />
                  {errors.unitPrice && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">{errors.unitPrice.message}</p>
                  )}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB] flex items-center justify-between text-xs">
                <span className="text-[#6B7280]">Calculated Total Price</span>
                <span className="font-mono tabular-nums font-semibold text-[#176B50]">
                  {formatCurrency(computedTotalPrice, currency)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Purchase Date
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
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Purchased By
                  </label>
                  <select
                    {...register('purchasedByMemberId')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                  >
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.fullName}
                      </option>
                    ))}
                  </select>
                  {errors.purchasedByMemberId && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">
                      {errors.purchasedByMemberId.message}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Payment Method
                  </label>
                  <select
                    {...register('paymentMethod')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                  >
                    {MARKET_PAYMENT_METHODS.map((pm) => (
                      <option key={pm} value={pm}>
                        {pm}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Receipt Ref / Attachment Link (optional)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    {...register('receiptRef')}
                    placeholder="Memo # or photo URL"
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

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Notes</label>
                <textarea
                  rows={2}
                  {...register('notes')}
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

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Market Purchase"
        message={
          deleteTarget
            ? `Delete "${deleteTarget.productName}" (${formatCurrency(deleteTarget.totalPrice, currency)}) from ${deleteTarget.date}? This will update the monthly meal rate.`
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
