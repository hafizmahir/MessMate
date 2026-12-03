import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import {
  FEEDBACK_CATEGORIES,
  isManagerOrOwner,
  normalizeRoleLabel,
  type FeedbackCategory,
  type FeedbackRating,
  type LanguageCode,
  type MessFeedbackItem,
  type UserRole,
} from '../../types/messmate';
import {
  deleteMessFeedback,
  fetchMessFeedbacks,
  replyToMessFeedback,
  submitMessFeedback,
  subscribeWorkspaceMutations,
  updateMessFeedbackStatus,
} from '../../services/messService';
import { Avatar } from '../ui/Avatar';
import { EmptyState, useToast } from '../shared/Feedback';

interface FeedbackChatViewProps {
  messId: string;
  currentUid: string;
  actorName: string;
  userRole: UserRole;
  photoUrl?: string;
  memberId?: string;
  language: LanguageCode;
}

type FilterTab = 'all' | 'open' | 'good' | 'bad' | 'resolved';

function formatTimestamp(ts?: unknown): string {
  if (!ts) return 'Just now';
  const d = new Date(String(ts));
  if (Number.isNaN(d.getTime())) return 'Just now';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const FeedbackChatView: React.FC<FeedbackChatViewProps> = ({
  messId,
  currentUid,
  actorName,
  userRole,
  photoUrl,
  memberId,
  language,
}) => {
  const { notify } = useToast();
  const canManage = isManagerOrOwner(userRole);
  const isBn = language === 'bn';

  const [items, setItems] = useState<MessFeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Composer state
  const [rating, setRating] = useState<FeedbackRating>('good');
  const [category, setCategory] = useState<FeedbackCategory>('Food Quality');
  const [message, setMessage] = useState('');

  // Filter & reply state
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [sendingReplyId, setSendingReplyId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadFeedbacks = useCallback(
    async (showLoader = false) => {
      if (showLoader) setLoading(true);
      try {
        const list = await fetchMessFeedbacks(messId);
        setItems(list);
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Unable to load mess chat & reviews.',
          'error'
        );
      } finally {
        if (showLoader) setLoading(false);
      }
    },
    [messId, notify]
  );

  useEffect(() => {
    void loadFeedbacks(true);
    return subscribeWorkspaceMutations(() => {
      void loadFeedbacks(false);
    });
  }, [loadFeedbacks]);

  const stats = useMemo(() => {
    const total = items.length;
    const good = items.filter((i) => i.rating === 'good').length;
    const bad = items.filter((i) => i.rating === 'bad').length;
    const open = items.filter((i) => i.status === 'open').length;
    return { total, good, bad, open };
  }, [items]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (filterTab === 'open') return item.status === 'open';
      if (filterTab === 'resolved') return item.status === 'resolved';
      if (filterTab === 'good') return item.rating === 'good';
      if (filterTab === 'bad') return item.rating === 'bad';
      return true;
    });
  }, [items, filterTab]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (message.trim().length < 2) {
      notify('Please write a short message or review first.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await submitMessFeedback(messId, currentUid, {
        authorMemberId: memberId,
        authorName: actorName,
        authorRole: userRole,
        authorPhotoUrl: photoUrl,
        rating,
        category,
        message: message.trim(),
      });
      setMessage('');
      notify('Your feedback & review has been posted to the manager chatbox.', 'success');
      await loadFeedbacks(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to post feedback.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async (feedbackId: string) => {
    const draft = (replyDrafts[feedbackId] || '').trim();
    if (!draft) return;
    setSendingReplyId(feedbackId);
    try {
      await replyToMessFeedback(messId, feedbackId, {
        senderUid: currentUid,
        senderName: actorName,
        senderRole: userRole,
        message: draft,
      });
      setReplyDrafts((prev) => ({ ...prev, [feedbackId]: '' }));
      await loadFeedbacks(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to send reply.', 'error');
    } finally {
      setSendingReplyId(null);
    }
  };

  const handleToggleStatus = async (item: MessFeedbackItem) => {
    const nextStatus = item.status === 'open' ? 'resolved' : 'open';
    setUpdatingId(item.id);
    try {
      await updateMessFeedbackStatus(messId, item.id, nextStatus);
      notify(
        nextStatus === 'resolved' ? 'Marked issue as resolved.' : 'Reopened feedback thread.',
        'success'
      );
      await loadFeedbacks(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update status.', 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDelete = async (item: MessFeedbackItem) => {
    setUpdatingId(item.id);
    try {
      await deleteMessFeedback(messId, item.id);
      notify('Review deleted.', 'info');
      await loadFeedbacks(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete review.', 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {isBn ? 'মেস চ্যাট ও খাবার রিভিউ' : 'Mess Food Chatbox & Reviews'}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            {isBn
              ? 'সদস্যরা খাবার ও মেস ব্যবস্থাপনা সম্পর্কে ভালো বা খারাপ রিভিউ এবং সমস্যা সরাসরি ম্যানেজারকে জানাতে পারবেন।'
              : 'Members can report meal or dining issues directly to the Manager/Owner and submit Good or Bad reviews.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadFeedbacks(true)}
          className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-[#E5E7EB] rounded-lg text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#176B50] ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs font-medium text-[#6B7280]">Total Messages</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#1A1F1D]">
            {stats.total}
          </div>
          <div className="mt-1 text-[11px] text-[#6B7280]">All dining threads</div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs font-medium text-[#6B7280]">Good Reviews</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#176B50]">
            {stats.good}
          </div>
          <div className="mt-1 text-[11px] text-[#6B7280]">Positive food & service</div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs font-medium text-[#6B7280]">Bad Reviews / Issues</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#DC2626]">
            {stats.bad}
          </div>
          <div className="mt-1 text-[11px] text-[#6B7280]">Reported concerns</div>
        </div>
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
          <div className="text-xs font-medium text-[#6B7280]">Open Issues</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#D97706]">
            {stats.open}
          </div>
          <div className="mt-1 text-[11px] text-[#6B7280]">Awaiting manager resolution</div>
        </div>
      </div>

      {/* Composer */}
      <section className="bg-white border border-[#E5E7EB] rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4">
          <MessageSquare className="w-4 h-4 text-[#176B50]" />
          <h3 className="text-sm font-semibold text-[#1A1F1D]">
            {isBn ? 'নতুন মতামত বা সমস্যা পাঠান' : 'Send Feedback or Review to Manager'}
          </h3>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1.5">
                Review Rating
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRating('good')}
                  className={`py-2 px-3 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    rating === 'good'
                      ? 'bg-[#E8F5EF] border-[#176B50] text-[#176B50]'
                      : 'bg-white border-[#E5E7EB] text-[#4B5563] hover:bg-[#F7F8FA]'
                  }`}
                >
                  <ThumbsUp className="w-3.5 h-3.5" />
                  <span>Good Review</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRating('bad')}
                  className={`py-2 px-3 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    rating === 'bad'
                      ? 'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]'
                      : 'bg-white border-[#E5E7EB] text-[#4B5563] hover:bg-[#F7F8FA]'
                  }`}
                >
                  <ThumbsDown className="w-3.5 h-3.5" />
                  <span>Bad / Issue</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1.5">
                Topic Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
                className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white focus:outline-none focus:border-[#176B50]"
              >
                {FEEDBACK_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1.5">
              Message / Details
            </label>
            <textarea
              rows={3}
              required
              minLength={2}
              maxLength={500}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write about today's breakfast/lunch/dinner quality, portion size, hygiene, or anything the manager should check..."
              className="w-full px-3.5 py-2.5 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50] resize-y"
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] text-[#6B7280] font-mono">
              {message.length}/500
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60 transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Post to Mess Chatbox</span>
            </button>
          </div>
        </form>
      </section>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E5E7EB] pb-3">
        {(
          [
            { id: 'all', label: `All (${stats.total})` },
            { id: 'open', label: `Open (${stats.open})` },
            { id: 'good', label: `Good (${stats.good})` },
            { id: 'bad', label: `Bad (${stats.bad})` },
            {
              id: 'resolved',
              label: `Resolved (${items.filter((i) => i.status === 'resolved').length})`,
            },
          ] as Array<{ id: FilterTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilterTab(tab.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              filterTab === tab.id
                ? 'bg-[#176B50] text-white'
                : 'bg-white border border-[#E5E7EB] text-[#4B5563] hover:bg-[#F7F8FA]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Threads List */}
      {loading && items.length === 0 ? (
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-10 text-center text-xs text-[#6B7280]">
          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-[#176B50]" />
          Loading mess feedback chatbox...
        </div>
      ) : filteredItems.length === 0 ? (
        <EmptyState
          title="No reviews or chat messages yet"
          description="Use the form above to send food feedback, complaints, or appreciation directly to the mess manager."
        />
      ) : (
        <div className="space-y-4">
          {filteredItems.map((item) => {
            const isAuthor = item.authorUid === currentUid;
            const isGood = item.rating === 'good';
            const isResolved = item.status === 'resolved';
            return (
              <article
                key={item.id}
                className="bg-white border border-[#E5E7EB] rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <Avatar
                      src={item.authorPhotoUrl}
                      name={item.authorName}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#1A1F1D] truncate">
                          {item.authorName}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[#F7F8FA] border border-[#E5E7EB] text-[#4B5563] capitalize">
                          {normalizeRoleLabel(item.authorRole)}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded font-medium ${
                            isGood
                              ? 'bg-[#E8F5EF] text-[#176B50]'
                              : 'bg-[#FEF2F2] text-[#DC2626]'
                          }`}
                        >
                          {isGood ? (
                            <ThumbsUp className="w-3 h-3" />
                          ) : (
                            <ThumbsDown className="w-3 h-3" />
                          )}
                          {isGood ? 'Good' : 'Bad'}
                        </span>
                        <span className="text-[11px] font-medium text-[#176B50]">
                          {item.category}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#6B7280] font-mono mt-0.5">
                        {formatTimestamp(item.createdAt)} ·{' '}
                        <span className={isResolved ? 'text-[#176B50]' : 'text-[#D97706]'}>
                          {isResolved ? 'Resolved' : 'Open'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {canManage && (
                      <button
                        type="button"
                        disabled={updatingId === item.id}
                        onClick={() => void handleToggleStatus(item)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                          isResolved
                            ? 'bg-white border-[#E5E7EB] text-[#374151] hover:bg-[#F7F8FA]'
                            : 'bg-[#E8F5EF] border-[#176B50]/20 text-[#176B50] hover:bg-[#D1FAE5]'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {isResolved ? 'Reopen' : 'Mark Resolved'}
                      </button>
                    )}
                    {(canManage || isAuthor) && (
                      <button
                        type="button"
                        disabled={updatingId === item.id}
                        onClick={() => void handleDelete(item)}
                        className="p-1.5 rounded-lg border border-[#E5E7EB] text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                        title="Delete message"
                        aria-label="Delete message"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-[#1A1F1D] leading-relaxed whitespace-pre-wrap break-words bg-[#F7F8FA] rounded-lg p-3.5 border border-[#F1F5F9]">
                  {item.message}
                </p>

                {/* Replies Thread */}
                {item.replies.length > 0 && (
                  <div className="space-y-2.5 pl-3 sm:pl-5 border-l-2 border-[#E5E7EB]">
                    {item.replies.map((rep) => (
                      <div
                        key={rep.id}
                        className="bg-[#F7F8FA] border border-[#E5E7EB] rounded-lg px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-[#1A1F1D]">
                              {rep.senderName}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-[#E5E7EB] text-[#6B7280] capitalize">
                              {normalizeRoleLabel(rep.senderRole)}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono text-[#6B7280]">
                            {formatTimestamp(rep.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1 text-[#374151] leading-relaxed break-words">
                          {rep.message}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Quick Reply Form */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleReply(item.id);
                  }}
                  className="flex items-center gap-2 pt-1"
                >
                  <input
                    type="text"
                    maxLength={500}
                    value={replyDrafts[item.id] || ''}
                    onChange={(e) =>
                      setReplyDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    placeholder={
                      canManage
                        ? 'Reply as Manager/Owner...'
                        : 'Add a follow-up comment...'
                    }
                    className="flex-1 min-w-0 px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                  />
                  <button
                    type="submit"
                    disabled={
                      sendingReplyId === item.id ||
                      !(replyDrafts[item.id] || '').trim()
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] disabled:opacity-50 shrink-0"
                  >
                    {sendingReplyId === item.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span className="hidden sm:inline">Reply</span>
                  </button>
                </form>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
