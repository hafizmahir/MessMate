import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Bell,
  CalendarClock,
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  FIELD_LIMITS,
  NOTICE_TYPES,
  isManagerOrOwner,
  type LanguageCode,
  type MessMember,
  type MessNotice,
  type NoticeType,
  type UserRole,
} from '../../types/messmate';
import {
  deleteMessNotice,
  saveMessNotice,
  toggleNoticeResolved,
} from '../../services/messService';
import { getTodayISO } from '../../utils/calculations';
import { useTranslation } from '../../hooks/useTranslation';
import { ConfirmDialog, EmptyState, useToast } from '../shared/Feedback';

const noticeSchema = z.object({
  title: z.string().trim().min(2, 'Title is required').max(FIELD_LIMITS.TITLE_MAX),
  message: z.string().trim().min(4, 'Message is required').max(FIELD_LIMITS.MESSAGE_MAX),
  type: z.enum(['notice', 'announcement', 'meeting', 'reminder', 'market_duty']),
  dueDate: z.string().optional(),
  expiresAt: z.string().optional(),
  targetMemberId: z.string().optional(),
  amountDue: z.string().optional(),
});

type NoticeFormValues = z.infer<typeof noticeSchema>;

interface NoticeBoardViewProps {
  messId: string;
  currentUid: string;
  actorName: string;
  userRole: UserRole;
  language: LanguageCode;
  members: MessMember[];
  notices: MessNotice[];
}

export const NoticeBoardView: React.FC<NoticeBoardViewProps> = ({
  messId,
  currentUid,
  actorName,
  userRole,
  language,
  members,
  notices,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const canManage = isManagerOrOwner(userRole);
  const today = getTodayISO();

  const [tab, setTab] = useState<'active' | 'expired'>('active');
  const [typeFilter, setTypeFilter] = useState<'all' | NoticeType>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MessNotice | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MessNotice | null>(null);
  const [deleting, setDeleting] = useState(false);

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<NoticeFormValues>({
    resolver: zodResolver(noticeSchema),
    defaultValues: {
      title: '',
      message: '',
      type: 'announcement',
      dueDate: '',
      expiresAt: '',
      targetMemberId: '',
      amountDue: '',
    },
  });

  const watchedType = watch('type');

  const filteredNotices = useMemo(() => {
    return notices.filter((n) => {
      const isExpired = Boolean(n.isResolved || (n.expiresAt && n.expiresAt < today));
      if (tab === 'active' && isExpired) return false;
      if (tab === 'expired' && !isExpired) return false;
      if (typeFilter !== 'all' && n.type !== typeFilter) return false;
      return true;
    });
  }, [notices, tab, typeFilter, today]);

  const openModal = (notice?: MessNotice) => {
    if (notice) {
      setEditing(notice);
      reset({
        title: notice.title,
        message: notice.message,
        type: notice.type,
        dueDate: notice.dueDate || '',
        expiresAt: notice.expiresAt || '',
        targetMemberId: notice.targetMemberId || '',
        amountDue: notice.amountDue ? String(notice.amountDue) : '',
      });
    } else {
      setEditing(null);
      reset({
        title: '',
        message: '',
        type: 'announcement',
        dueDate: '',
        expiresAt: '',
        targetMemberId: '',
        amountDue: '',
      });
    }
    setModalOpen(true);
  };

  const onSubmit = async (values: NoticeFormValues) => {
    const targetMem = members.find((m) => m.id === values.targetMemberId);
    try {
      await saveMessNotice(messId, currentUid, actorName, {
        id: editing?.id,
        title: values.title,
        message: values.message,
        type: values.type,
        dueDate: values.dueDate || undefined,
        expiresAt: values.expiresAt || undefined,
        targetMemberId: targetMem?.id,
        targetMemberName: targetMem?.fullName,
        amountDue: values.amountDue ? Number(values.amountDue) || 0 : undefined,
      });
      notify(editing ? 'Notice updated.' : 'Notice published to board.', 'success');
      setModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save notice.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteMessNotice(messId, deleteTarget.id);
      notify('Notice deleted.', 'info');
      setDeleteTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete notice.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.noticeBoard.title}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">{t.noticeBoard.subtitle}</p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => openModal()}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {t.noticeBoard.createNotice}
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-[#E5E7EB] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#F7F8FA] rounded-lg border border-[#E5E7EB]">
          <button
            type="button"
            onClick={() => setTab('active')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'active' ? 'bg-white text-[#1A1F1D] shadow-xs' : 'text-[#6B7280]'
            }`}
          >
            {t.noticeBoard.activeNotices}
          </button>
          <button
            type="button"
            onClick={() => setTab('expired')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'expired' ? 'bg-white text-[#1A1F1D] shadow-xs' : 'text-[#6B7280]'
            }`}
          >
            {t.noticeBoard.expiredNotices}
          </button>
        </div>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'all' | NoticeType)}
          className="px-3 py-1.5 text-xs border border-[#E5E7EB] rounded-lg bg-white"
        >
          <option value="all">{t.reports.allCategories}</option>
          {NOTICE_TYPES.map((nt) => (
            <option key={nt} value={nt}>
              {t.noticeBoard.types[nt]}
            </option>
          ))}
        </select>
      </div>

      {/* Notices List */}
      {filteredNotices.length === 0 ? (
        <EmptyState
          title="No notices in this view"
          description="Publish announcements, meeting reminders, payment reminders, or market duty alerts."
          actionLabel={canManage ? t.noticeBoard.createNotice : undefined}
          onAction={canManage ? () => openModal() : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredNotices.map((n) => {
            const isReminder = n.type === 'reminder' || n.type === 'market_duty';
            return (
              <article
                key={n.id}
                className={`bg-white border rounded-xl p-5 flex flex-col justify-between gap-3 ${
                  isReminder && !n.isResolved ? 'border-[#FDE68A]' : 'border-[#E5E7EB]'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      {isReminder ? (
                        <CalendarClock className="w-4 h-4 text-[#D97706] shrink-0" />
                      ) : (
                        <Bell className="w-4 h-4 text-[#176B50] shrink-0" />
                      )}
                      <h3 className="text-sm font-semibold text-[#1A1F1D] truncate">{n.title}</h3>
                    </div>
                    <span className="text-[11px] font-medium text-[#6B7280] shrink-0">
                      {t.noticeBoard.types[n.type]}
                    </span>
                  </div>

                  <p className="mt-2 text-xs text-[#374151] leading-relaxed">{n.message}</p>

                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#6B7280] font-mono">
                    {n.targetMemberName && <span>Member: {n.targetMemberName}</span>}
                    {n.dueDate && <span>Date: {n.dueDate}</span>}
                    {n.expiresAt && <span>Expires: {n.expiresAt}</span>}
                    {n.amountDue ? <span className="text-[#DC2626]">Due: {n.amountDue}</span> : null}
                  </div>
                </div>

                {canManage && (
                  <div className="pt-3 border-t border-[#F1F5F9] flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => toggleNoticeResolved(messId, n.id, !n.isResolved)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E5E7EB] text-[11px] font-medium text-[#374151] hover:bg-[#F7F8FA]"
                    >
                      <CheckCircle2 className="w-3 h-3 text-[#176B50]" />
                      {n.isResolved ? 'Reopen' : 'Mark Resolved'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openModal(n)}
                      className="p-1.5 rounded-md text-[#4B5563] hover:bg-[#F3F4F6]"
                      title={t.edit}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(n)}
                      className="p-1.5 rounded-md text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                      title={t.delete}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E7EB] rounded-xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-[#E5E7EB]">
              <h3 className="text-base font-semibold text-[#1A1F1D]">
                {editing ? t.noticeBoard.editNotice : t.noticeBoard.createNotice}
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
                <label className="block text-xs font-medium text-[#374151] mb-1">Notice Type</label>
                <select
                  {...register('type')}
                  className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                >
                  {NOTICE_TYPES.map((nt) => (
                    <option key={nt} value={nt}>
                      {t.noticeBoard.types[nt]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Title</label>
                <input
                  type="text"
                  {...register('title')}
                  placeholder="e.g. Monthly Mess Meeting at 9:00 PM"
                  className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                />
                {errors.title && (
                  <p className="mt-1 text-[11px] text-[#DC2626]">{errors.title.message}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Message</label>
                <textarea
                  rows={3}
                  {...register('message')}
                  className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                />
                {errors.message && (
                  <p className="mt-1 text-[11px] text-[#DC2626]">{errors.message.message}</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Event / Due Date
                  </label>
                  <input
                    type="date"
                    {...register('dueDate')}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    {t.noticeBoard.expiryDate}
                  </label>
                  <input
                    type="date"
                    {...register('expiresAt')}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                  />
                </div>
              </div>

              {(watchedType === 'reminder' || watchedType === 'market_duty') && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      Target Member (optional)
                    </label>
                    <select
                      {...register('targetMemberId')}
                      className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
                    >
                      <option value="">All Members</option>
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                  {watchedType === 'reminder' && (
                    <div>
                      <label className="block text-xs font-medium text-[#374151] mb-1">
                        Amount Due (optional)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        {...register('amountDue')}
                        className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                      />
                    </div>
                  )}
                </div>
              )}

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
        title="Delete Notice"
        message={`Are you sure you want to delete "${deleteTarget?.title || ''}"?`}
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
