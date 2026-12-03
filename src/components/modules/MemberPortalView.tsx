import React, { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Bell,
  CalendarCheck2,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  FileText,
  KeyRound,
  Loader2,
  MessageSquare,
  Plus,
  Printer,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  EXPENSE_CATEGORIES,
  FIELD_LIMITS,
  GENERATED_AVATARS,
  type AppSection,
  type DepositRecord,
  type ExpenseCategory,
  type LanguageCode,
  type ManagerRequest,
  type MarketDuty,
  type MarketPurchase,
  type MealEntry,
  type MessNotice,
  type MessWorkspace,
  type MonthlyFinancialSummary,
  type SharedExpense,
  type UserProfile,
  type UserRole,
} from '../../types/messmate';
import {
  addSharedExpense,
  changeOwnPassword,
  fetchManagerRequests,
  getMemberPrivateContact,
  isUsingFirebaseWorkspace,
  submitManagerRequest,
  updateMarketDutyStatus,
  updateOwnProfile,
} from '../../services/messService';
import { uploadImageFile } from '../../services/apiClient';
import {
  formatCurrency,
  formatMeals,
  formatMonthLabel,
  getTodayISO,
} from '../../utils/calculations';
import { exportReportToExcel, exportReportToPDF } from '../../utils/exports';
import { useTranslation } from '../../hooks/useTranslation';
import { Avatar } from '../ui/Avatar';
import { EmptyState, useToast } from '../shared/Feedback';
import { uploadOrCompressAvatar } from '../shared/ProfileModal';
import { FeedbackChatView } from './FeedbackChatView';

const expenseSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES as [ExpenseCategory, ...ExpenseCategory[]]),
  amount: z.string().refine((v) => Number(v) > 0, 'Amount must be greater than 0'),
  date: z.string().min(10, 'Date is required'),
  description: z.string().trim().min(3, 'Description is required').max(FIELD_LIMITS.DESCRIPTION_MAX),
  receiptRef: z.string().max(FIELD_LIMITS.RECEIPT_REF_MAX).optional(),
});

const profileSchema = z.object({
  displayName: z.string().trim().min(2, 'Full name is required').max(FIELD_LIMITS.DISPLAY_NAME_MAX),
  photoUrl: z.string().max(FIELD_LIMITS.PHOTO_URL_MAX).optional(),
  phone: z.string().trim().min(4, 'Phone number is required').max(FIELD_LIMITS.PHONE_MAX),
  address: z.string().max(FIELD_LIMITS.ADDRESS_MAX).optional(),
  emergencyContact: z.string().max(FIELD_LIMITS.EMERGENCY_MAX).optional(),
});

type ExpenseFormValues = z.infer<typeof expenseSchema>;
type ProfileFormValues = z.infer<typeof profileSchema>;

interface MemberPortalViewProps {
  activeSection: AppSection;
  onNavigate: (section: AppSection) => void;
  workspace: MessWorkspace;
  userProfile: UserProfile;
  userRole?: UserRole;
  currentUid: string;
  language: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  selectedMonth: string;
  isMonthLocked: boolean;
  summary: MonthlyFinancialSummary;
  meals: MealEntry[];
  deposits: DepositRecord[];
  expenses: SharedExpense[];
  marketPurchases: MarketPurchase[];
  notices: MessNotice[];
  marketDuties: MarketDuty[];
}

export const MemberPortalView: React.FC<MemberPortalViewProps> = ({
  activeSection,
  onNavigate,
  workspace,
  userProfile,
  userRole,
  currentUid,
  language,
  onLanguageChange,
  selectedMonth,
  isMonthLocked,
  summary,
  meals,
  deposits,
  expenses,
  notices,
  marketDuties,
}) => {
  const { t } = useTranslation(language);
  const { notify } = useToast();
  const currency = workspace.currency;
  const today = getTodayISO();
  const isManager = (userRole || userProfile.role) === 'manager';

  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  // Manager Role Request state
  const isFirebaseMode = isUsingFirebaseWorkspace();
  const [managerRequests, setManagerRequests] = useState<ManagerRequest[]>([]);
  const [mgrLoading, setMgrLoading] = useState(false);
  const [mgrFullName, setMgrFullName] = useState(userProfile.displayName || '');
  const [mgrPhone, setMgrPhone] = useState(userProfile.phone || '');
  const [mgrEmail, setMgrEmail] = useState(userProfile.email || '');
  const [mgrPassword, setMgrPassword] = useState('');
  const [mgrReason, setMgrReason] = useState('');
  const [mgrSubmitting, setMgrSubmitting] = useState(false);

  const mySummary = useMemo(() => {
    if (userProfile.memberId) {
      const found = summary.memberSummaries.find((s) => s.member.id === userProfile.memberId);
      if (found) return found;
    }
    return summary.memberSummaries.find((s) => s.member.linkedUid === currentUid) || null;
  }, [summary.memberSummaries, userProfile.memberId, currentUid]);

  const myMemberId = mySummary?.member.id || userProfile.memberId || '';

  const myMeals = useMemo(
    () => meals.filter((m) => m.memberId === myMemberId && m.month === selectedMonth),
    [meals, myMemberId, selectedMonth]
  );

  const myDeposits = useMemo(
    () => deposits.filter((d) => d.memberId === myMemberId && d.month === selectedMonth),
    [deposits, myMemberId, selectedMonth]
  );

  const myExpenses = useMemo(
    () => expenses.filter((e) => e.paidByMemberId === myMemberId && e.month === selectedMonth),
    [expenses, myMemberId, selectedMonth]
  );

  const visibleNotices = useMemo(
    () =>
      notices.filter((n) => {
        if (n.expiresAt && n.expiresAt < today && !n.isResolved) return false;
        if (n.targetMemberId && n.targetMemberId !== myMemberId) return false;
        return true;
      }),
    [notices, myMemberId, today]
  );

  const myDuties = useMemo(
    () => marketDuties.filter((d) => d.month === selectedMonth),
    [marketDuties, selectedMonth]
  );

  // Forms
  const expenseForm = useForm<ExpenseFormValues>({
    resolver: zodResolver(expenseSchema),
    defaultValues: {
      category: 'Cleaning',
      amount: '',
      date: today.startsWith(selectedMonth) ? today : `${selectedMonth}-01`,
      description: '',
      receiptRef: '',
    },
  });

  const profileForm = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      displayName: userProfile.displayName,
      photoUrl: userProfile.photoUrl || GENERATED_AVATARS[0],
      phone: '',
      address: '',
      emergencyContact: '',
    },
  });

  useEffect(() => {
    if (activeSection === 'my-profile' && myMemberId) {
      const memberFallback = mySummary?.member;
      profileForm.reset({
        displayName: userProfile.displayName,
        photoUrl: userProfile.photoUrl || memberFallback?.photoUrl || GENERATED_AVATARS[0],
        phone: memberFallback?.phone || userProfile.phone || '',
        address: memberFallback?.address || '',
        emergencyContact: memberFallback?.emergencyContact || '',
      });
      getMemberPrivateContact(workspace.id, myMemberId)
        .then((contact) => {
          if (!contact) return;
          profileForm.reset({
            displayName: userProfile.displayName,
            photoUrl: userProfile.photoUrl || memberFallback?.photoUrl || GENERATED_AVATARS[0],
            phone: contact.phone || memberFallback?.phone || '',
            address: contact.address || memberFallback?.address || '',
            emergencyContact: contact.emergencyContact || memberFallback?.emergencyContact || '',
          });
          setMgrPhone((prev) => prev || contact.phone || memberFallback?.phone || '');
        })
        .catch(() => {});
    }
  }, [activeSection, myMemberId, workspace.id, userProfile.displayName, userProfile.photoUrl]);

  useEffect(() => {
    setMgrFullName((prev) => prev || userProfile.displayName || '');
    setMgrEmail((prev) => prev || userProfile.email || '');
    setMgrPhone((prev) => prev || mySummary?.member.phone || userProfile.phone || '');
  }, [userProfile.displayName, userProfile.email, userProfile.phone, mySummary?.member.phone]);

  useEffect(() => {
    if (activeSection !== 'my-dashboard' && activeSection !== 'my-profile') return;
    let active = true;
    setMgrLoading(true);
    fetchManagerRequests(workspace.id, false)
      .then((list) => {
        if (active) setManagerRequests(list);
      })
      .catch(() => {
        if (active) setManagerRequests([]);
      })
      .finally(() => {
        if (active) setMgrLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeSection, workspace.id]);

  const handleSubmitManagerRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mgrFullName.trim() || mgrPhone.trim().length < 6 || !mgrEmail.trim()) {
      notify('Please enter your full name, valid phone number, and email address.', 'error');
      return;
    }
    if (!isFirebaseMode && mgrPassword.trim() && mgrPassword.trim().length < 8) {
      notify('Manager login password must be at least 8 characters.', 'error');
      return;
    }
    setMgrSubmitting(true);
    try {
      await submitManagerRequest(workspace.id, currentUid, {
        applicantMemberId: myMemberId || undefined,
        fullName: mgrFullName.trim(),
        phone: mgrPhone.trim(),
        email: mgrEmail.trim(),
        reason: mgrReason.trim(),
        password: !isFirebaseMode && mgrPassword.trim() ? mgrPassword.trim() : undefined,
      });
      setMgrPassword('');
      const updated = await fetchManagerRequests(workspace.id, false);
      setManagerRequests(updated);
      notify(
        'Manager request submitted to Admin/Owner for approval.',
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to submit manager request.', 'error');
    } finally {
      setMgrSubmitting(false);
    }
  };

  const handleSubmitExpense = async (values: ExpenseFormValues) => {
    if (!mySummary) return;
    try {
      await addSharedExpense(workspace.id, currentUid, {
        date: values.date,
        category: values.category,
        amount: Number(values.amount),
        paidByMemberId: mySummary.member.id,
        paidByName: mySummary.member.fullName,
        description: values.description,
        receiptRef: values.receiptRef,
        approvalStatus: 'pending',
      });
      notify('Expense submitted for manager approval.', 'success');
      expenseForm.reset();
      setExpenseModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to submit expense.', 'error');
    }
  };

  const handleSaveProfile = async (values: ProfileFormValues) => {
    try {
      await updateOwnProfile({
        uid: currentUid,
        messId: workspace.id,
        memberId: myMemberId || undefined,
        displayName: values.displayName,
        photoUrl: values.photoUrl,
        phone: values.phone,
        address: values.address,
        emergencyContact: values.emergencyContact,
      });
      notify('Profile updated.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update profile.', 'error');
    }
  };

  if (activeSection === 'my-feedback') {
    return (
      <FeedbackChatView
        messId={workspace.id}
        currentUid={currentUid}
        actorName={userProfile.displayName}
        userRole={userProfile.role}
        photoUrl={userProfile.photoUrl}
        memberId={myMemberId || undefined}
        language={language}
      />
    );
  }

  if (!mySummary) {
    return (
      <EmptyState
        title="Member ledger not linked yet"
        description="Ask your Mess Admin to link your user account to your member record under User Management."
      />
    );
  }

  const statementExportOpts = {
    filename: `my-statement-${mySummary.member.memberCode}-${selectedMonth}`,
    title: `Account Statement — ${mySummary.member.fullName}`,
    subtitle: `${workspace.name} · ${formatMonthLabel(selectedMonth)}`,
    headers: ['Statement Item', 'Details', 'Amount'],
    rows: [
      ['Previous Balance', 'Carried forward', formatCurrency(mySummary.previousBalance, currency)],
      ['Total Deposits', `${myDeposits.length} deposit(s)`, formatCurrency(mySummary.totalDeposits, currency)],
      [
        'Meal Consumption',
        `${formatMeals(mySummary.totalMeals)} meals @ ${formatCurrency(summary.currentMealRate, currency)}`,
        formatCurrency(-mySummary.mealCost, currency),
      ],
      ['Shared Expenses Share', workspace.expenseAllocationRule, formatCurrency(-mySummary.allocatedSharedExpenses, currency)],
      ['Individual Expenses', 'Approved individual charges', formatCurrency(-mySummary.individualExpenses, currency)],
      ['Fixed & Individual Charges', 'Monthly seat/other', formatCurrency(-(mySummary.fixedCharges + mySummary.otherIndividualCharges), currency)],
      ['Total Monthly Bill', 'All charges', formatCurrency(mySummary.totalBill, currency)],
      [
        'Current Net Balance',
        mySummary.dueAmount > 0 ? 'Due Payable' : mySummary.creditBalance > 0 ? 'Credit / Refundable' : 'Settled',
        formatCurrency(mySummary.currentBalance, currency),
      ],
    ],
  };

  return (
    <div className="space-y-6">
      {/* My Dashboard */}
      {activeSection === 'my-dashboard' && (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
                {t.nav.myDashboard} · {formatMonthLabel(selectedMonth)}
              </h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Personal meal consumption, deposits, monthly bill, and mess schedule.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isManager ? (
                <button
                  type="button"
                  onClick={() => onNavigate('notice-board')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#176B50]/30 text-[#176B50] text-xs font-medium rounded-lg hover:bg-[#E8F5EF] whitespace-nowrap"
                >
                  <Bell className="w-3.5 h-3.5" />
                  Manage Notices (Manager)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('my-profile')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#E5E7EB] text-[#1A1F1D] text-xs font-medium rounded-lg hover:bg-[#F7F8FA] whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#176B50]" />
                  {managerRequests[0]?.status === 'pending'
                    ? 'Manager Request Pending'
                    : 'Request Manager Access'}
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('my-feedback')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#E5E7EB] text-[#1A1F1D] text-xs font-medium rounded-lg hover:bg-[#F7F8FA] whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5 text-[#176B50]" />
                {t.nav.myFeedback}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('my-statement')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] whitespace-nowrap"
              >
                {t.nav.myStatement}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
            <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
              <div className="text-xs text-[#6B7280]">{t.kpi.myTotalMeals}</div>
              <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#1A1F1D]">
                {formatMeals(mySummary.totalMeals)}
              </div>
              <div className="mt-1 text-[11px] text-[#6B7280]">
                Rate: {formatCurrency(summary.currentMealRate, currency)}
              </div>
            </div>
            <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
              <div className="text-xs text-[#6B7280]">{t.kpi.myMonthlyBill}</div>
              <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#1A1F1D]">
                {formatCurrency(mySummary.totalBill, currency)}
              </div>
              <div className="mt-1 text-[11px] text-[#6B7280]">Meals + shared + fixed</div>
            </div>
            <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
              <div className="text-xs text-[#6B7280]">{t.kpi.myDeposits}</div>
              <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#176B50]">
                {formatCurrency(mySummary.totalDeposits, currency)}
              </div>
              <div className="mt-1 text-[11px] text-[#6B7280]">{myDeposits.length} payment(s)</div>
            </div>
            <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
              <div className="text-xs text-[#6B7280]">{t.kpi.myCurrentBalance}</div>
              <div
                className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${
                  mySummary.currentBalance > 0 ? 'text-[#DC2626]' : 'text-[#176B50]'
                }`}
              >
                {formatCurrency(mySummary.currentBalance, currency)}
              </div>
              <div className="mt-1 text-[11px] text-[#6B7280]">
                Prev: {formatCurrency(mySummary.previousBalance, currency)}
              </div>
            </div>
            <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
              <div className="text-xs text-[#6B7280]">{t.kpi.myDueAmount}</div>
              <div
                className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${
                  mySummary.dueAmount > 0 ? 'text-[#DC2626]' : 'text-[#176B50]'
                }`}
              >
                {formatCurrency(mySummary.dueAmount, currency)}
              </div>
              <div className="mt-1 text-[11px] text-[#6B7280]">
                {mySummary.dueAmount > 0 ? 'Payment due' : 'Settled'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="bg-white border border-[#E5E7EB] rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-[#1A1F1D]">{t.nav.myNotices}</h3>
                <button
                  type="button"
                  onClick={() => onNavigate('my-notices')}
                  className="text-xs font-medium text-[#176B50] hover:underline"
                >
                  View All
                </button>
              </div>
              {visibleNotices.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#6B7280]">No active notices.</div>
              ) : (
                <div className="space-y-2.5">
                  {visibleNotices.slice(0, 4).map((n) => (
                    <div key={n.id} className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB] text-xs">
                      <div className="font-semibold text-[#1A1F1D] flex items-center gap-1.5">
                        <Bell className="w-3.5 h-3.5 text-[#176B50]" />
                        {n.title}
                      </div>
                      <p className="mt-1 text-[#4B5563]">{n.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white border border-[#E5E7EB] rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-[#1A1F1D]">{t.nav.myDuty}</h3>
                <button
                  type="button"
                  onClick={() => onNavigate('my-duty')}
                  className="text-xs font-medium text-[#176B50] hover:underline"
                >
                  Schedule
                </button>
              </div>
              {myDuties.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#6B7280]">
                  No market duties scheduled this month.
                </div>
              ) : (
                <div className="divide-y divide-[#F1F5F9] text-xs">
                  {myDuties.slice(0, 5).map((d) => (
                    <div key={d.id} className="py-2.5 flex items-center justify-between">
                      <div>
                        <span className="font-mono text-[#4B5563] mr-2">{d.date}</span>
                        <span className="font-medium text-[#1A1F1D]">
                          {d.assignedMemberName}
                          {d.assignedMemberId === myMemberId ? ' (You)' : ''}
                        </span>
                      </div>
                      <span
                        className={`font-medium ${
                          d.status === 'completed' ? 'text-[#176B50]' : 'text-[#D97706]'
                        }`}
                      >
                        {d.status === 'completed' ? t.marketDuty.completed : t.marketDuty.pending}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {/* My Meal History */}
      {activeSection === 'my-meals' && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.nav.myMeals} · {formatMonthLabel(selectedMonth)}
          </h2>
          {myMeals.length === 0 ? (
            <EmptyState
              title="No meals recorded"
              description={`No meal entries logged for you in ${formatMonthLabel(selectedMonth)}.`}
            />
          ) : (
            <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[520px]">
                  <thead>
                    <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                      <th className="py-3 px-4">{t.table.date}</th>
                      <th className="py-3 px-4 text-right">Breakfast</th>
                      <th className="py-3 px-4 text-right">Lunch</th>
                      <th className="py-3 px-4 text-right">Dinner</th>
                      <th className="py-3 px-4 text-right">Guest</th>
                      <th className="py-3 px-4 text-right">{t.table.total}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-xs">
                    {myMeals.map((m) => (
                      <tr key={m.id}>
                        <td className="py-2.5 px-4 font-mono text-[#4B5563] whitespace-nowrap">{m.date}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatMeals(m.breakfast)}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatMeals(m.lunch)}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatMeals(m.dinner)}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatMeals(m.guest)}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[#176B50]">
                          {formatMeals(m.totalMeals)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* My Deposits */}
      {activeSection === 'my-deposits' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
              {t.nav.myDeposits} · {formatMonthLabel(selectedMonth)}
            </h2>
            <span className="text-xs font-mono font-semibold text-[#176B50]">
              Total: {formatCurrency(mySummary.totalDeposits, currency)}
            </span>
          </div>
          {myDeposits.length === 0 ? (
            <EmptyState
              title="No deposits found"
              description="Your verified advance deposits for this month will appear here."
            />
          ) : (
            <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[540px]">
                  <thead>
                    <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                      <th className="py-3 px-4">Receipt #</th>
                      <th className="py-3 px-4">{t.table.date}</th>
                      <th className="py-3 px-4">Method & Ref</th>
                      <th className="py-3 px-4">Received By</th>
                      <th className="py-3 px-4 text-right">{t.table.amount}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-xs">
                    {myDeposits.map((d) => (
                      <tr key={d.id}>
                        <td className="py-2.5 px-4 font-mono text-[#1A1F1D] whitespace-nowrap">{d.receiptNumber}</td>
                        <td className="py-2.5 px-4 font-mono text-[#4B5563] whitespace-nowrap">{d.date}</td>
                        <td className="py-2.5 px-4 text-[#4B5563]">
                          {d.paymentMethod}
                          {d.transactionRef ? ` · ${d.transactionRef}` : ''}
                        </td>
                        <td className="py-2.5 px-4 text-[#4B5563]">{d.receivedBy}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[#176B50] whitespace-nowrap">
                          {formatCurrency(d.amount, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* My Expenses */}
      {activeSection === 'my-expenses' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
                {t.nav.myExpenses}
              </h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Expenses paid by you for the mess. New submissions require manager approval.
              </p>
            </div>
            {!isMonthLocked && (
              <button
                type="button"
                onClick={() => setExpenseModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540]"
              >
                <Plus className="w-3.5 h-3.5" />
                Submit Expense
              </button>
            )}
          </div>

          {myExpenses.length === 0 ? (
            <EmptyState
              title="No expenses logged by you"
              description="Submit any shared utility or household purchases you paid out-of-pocket."
            />
          ) : (
            <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[540px]">
                  <thead>
                    <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                      <th className="py-3 px-4">{t.table.date}</th>
                      <th className="py-3 px-4">{t.table.category}</th>
                      <th className="py-3 px-4">{t.table.description}</th>
                      <th className="py-3 px-4">{t.table.status}</th>
                      <th className="py-3 px-4 text-right">{t.table.amount}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-xs">
                    {myExpenses.map((e) => (
                      <tr key={e.id}>
                        <td className="py-2.5 px-4 font-mono text-[#4B5563] whitespace-nowrap">{e.date}</td>
                        <td className="py-2.5 px-4 font-medium text-[#1A1F1D] whitespace-nowrap">{e.category}</td>
                        <td className="py-2.5 px-4 text-[#4B5563]">{e.description}</td>
                        <td
                          className={`py-2.5 px-4 capitalize font-medium whitespace-nowrap ${
                            e.approvalStatus === 'approved'
                              ? 'text-[#176B50]'
                              : e.approvalStatus === 'rejected'
                                ? 'text-[#DC2626]'
                                : 'text-[#D97706]'
                          }`}
                        >
                          {e.approvalStatus}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                          {formatCurrency(e.amount, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {expenseModalOpen && (
            <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
              <div className="bg-white border border-[#E5E7EB] rounded-xl max-w-md w-full p-5 sm:p-6 max-h-[90vh] overflow-y-auto">
                <div className="flex items-center justify-between pb-4 border-b border-[#E5E7EB]">
                  <h3 className="text-base font-semibold text-[#1A1F1D]">Submit Shared Expense</h3>
                  <button
                    type="button"
                    onClick={() => setExpenseModalOpen(false)}
                    className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F7F8FA]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={expenseForm.handleSubmit(handleSubmitExpense)} className="mt-4 space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#374151] mb-1">Category</label>
                      <select
                        {...expenseForm.register('category')}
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
                        step="0.01"
                        {...expenseForm.register('amount')}
                        className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                      />
                      {expenseForm.formState.errors.amount && (
                        <p className="mt-1 text-[11px] text-[#DC2626]">
                          {expenseForm.formState.errors.amount.message}
                        </p>
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">Date</label>
                    <input
                      type="date"
                      {...expenseForm.register('date')}
                      className="w-full px-3 py-2 text-xs font-mono border border-[#E5E7EB] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">Description</label>
                    <input
                      type="text"
                      {...expenseForm.register('description')}
                      className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                    />
                    {expenseForm.formState.errors.description && (
                      <p className="mt-1 text-[11px] text-[#DC2626]">
                        {expenseForm.formState.errors.description.message}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      Receipt Reference / Photo (optional)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        {...expenseForm.register('receiptRef')}
                        placeholder="Invoice # or receipt URL"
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
                              expenseForm.setValue('receiptRef', uploaded.url);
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
                  <div className="pt-3 border-t border-[#E5E7EB] flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setExpenseModalOpen(false)}
                      className="px-4 py-2 text-xs font-medium border border-[#E5E7EB] rounded-lg"
                    >
                      {t.cancel}
                    </button>
                    <button
                      type="submit"
                      disabled={expenseForm.formState.isSubmitting}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg"
                    >
                      {expenseForm.formState.isSubmitting && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      Submit
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* My Account Statement */}
      {activeSection === 'my-statement' && (
        <div className="space-y-5 print-only-full">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
            <div>
              <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
                {t.nav.myStatement}
              </h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                {mySummary.member.fullName} ({mySummary.member.memberCode}) ·{' '}
                {formatMonthLabel(selectedMonth)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => exportReportToPDF(statementExportOpts)}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg"
              >
                <FileText className="w-3.5 h-3.5" />
                {t.exportPdf}
              </button>
              <button
                type="button"
                onClick={() => exportReportToExcel(statementExportOpts)}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-[#E5E7EB] text-xs font-medium rounded-lg"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#176B50]" />
                {t.exportExcel}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-[#E5E7EB] text-xs font-medium rounded-lg"
              >
                <Printer className="w-3.5 h-3.5" />
                {t.printReport}
              </button>
            </div>
          </div>

          <section className="bg-white border border-[#E5E7EB] rounded-xl p-6">
            <dl className="divide-y divide-[#F1F5F9] text-xs">
              {statementExportOpts.rows.map(([item, details, amt]) => (
                <div key={item} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <dt className="font-medium text-[#1A1F1D]">{item}</dt>
                    <dd className="text-[11px] text-[#6B7280]">{details}</dd>
                  </div>
                  <dd className="font-mono tabular-nums font-semibold text-[#1A1F1D]">{amt}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      )}

      {/* Mess Notices */}
      {activeSection === 'my-notices' && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.nav.myNotices}
          </h2>
          {visibleNotices.length === 0 ? (
            <EmptyState
              title="No active notices"
              description="Announcements, meetings, and payment reminders from your mess manager appear here."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {visibleNotices.map((n) => (
                <article key={n.id} className="bg-white border border-[#E5E7EB] rounded-xl p-5">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#1A1F1D]">{n.title}</h3>
                    <span className="text-[11px] text-[#176B50] shrink-0">
                      {t.noticeBoard.types[n.type]}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-[#4B5563] leading-relaxed">{n.message}</p>
                  <div className="mt-3 text-[11px] font-mono text-[#6B7280]">
                    {n.dueDate ? `Date: ${n.dueDate}` : ''}
                    {n.expiresAt ? ` · Expires: ${n.expiresAt}` : ''}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Market Duty Schedule */}
      {activeSection === 'my-duty' && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
            {t.nav.myDuty} · {formatMonthLabel(selectedMonth)}
          </h2>
          {myDuties.length === 0 ? (
            <EmptyState
              title="No duties scheduled"
              description="Your mess manager has not published market duties for this month yet."
            />
          ) : (
            <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[540px]">
                  <thead>
                    <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[11px] font-semibold text-[#6B7280]">
                      <th className="py-3 px-4">{t.table.date}</th>
                      <th className="py-3 px-4">{t.table.member}</th>
                      <th className="py-3 px-4">Notes</th>
                      <th className="py-3 px-4">{t.table.status}</th>
                      <th className="py-3 px-4 text-right">{t.table.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-xs">
                    {myDuties.map((d) => {
                      const isMine = d.assignedMemberId === myMemberId;
                      return (
                        <tr key={d.id} className={isMine ? 'bg-[#E8F5EF]/30' : ''}>
                          <td className="py-3 px-4 font-mono text-[#4B5563] whitespace-nowrap">{d.date}</td>
                          <td className="py-3 px-4 font-medium text-[#1A1F1D] whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5">
                              <CalendarCheck2 className="w-3.5 h-3.5 text-[#176B50]" />
                              {d.assignedMemberName}
                              {isMine && <span className="text-[11px] text-[#176B50]">(You)</span>}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-[#6B7280]">{d.notes || '—'}</td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 font-medium ${
                                d.status === 'completed' ? 'text-[#176B50]' : 'text-[#D97706]'
                              }`}
                            >
                              {d.status === 'completed' ? (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              ) : (
                                <Clock className="w-3.5 h-3.5" />
                              )}
                              {d.status === 'completed' ? t.marketDuty.completed : t.marketDuty.pending}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {isMine && d.status === 'pending' && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await updateMarketDutyStatus(
                                    workspace.id,
                                    d.id,
                                    'completed',
                                    currentUid,
                                    userProfile.displayName
                                  );
                                  notify('Marked your market duty as completed.', 'success');
                                }}
                                className="px-2.5 py-1 rounded-md bg-[#176B50] text-white text-[11px] font-medium hover:bg-[#125540]"
                              >
                                Mark Completed
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Profile Settings */}
      {activeSection === 'my-profile' && (
        <div className="max-w-2xl space-y-5">
          <div>
            <h2 className="text-xl font-semibold text-[#1A1F1D] tracking-tight">
              {t.nav.myProfile}
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Update your personal contact information and preferred interface language.
            </p>
          </div>

          <section className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#F1F5F9]">
              <div className="flex items-center gap-3">
                <Avatar
                  src={profileForm.watch('photoUrl') || userProfile.photoUrl}
                  name={userProfile.displayName}
                  size="lg"
                />
                <div>
                  <div className="text-sm font-semibold text-[#1A1F1D]">{userProfile.displayName}</div>
                  <div className="text-xs font-mono text-[#6B7280]">
                    {mySummary.member.memberCode} · {isManager ? 'Manager' : 'Member'}
                  </div>
                  <label className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#176B50] hover:underline cursor-pointer">
                    {uploadingAvatar ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Upload className="w-3 h-3" />
                    )}
                    Change Photo
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={uploadingAvatar}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setUploadingAvatar(true);
                        try {
                          const url = await uploadOrCompressAvatar(file);
                          profileForm.setValue('photoUrl', url);
                          notify('Photo ready. Click Save to apply.', 'info');
                        } catch (err) {
                          notify(err instanceof Error ? err.message : 'Upload failed.', 'error');
                        } finally {
                          setUploadingAvatar(false);
                        }
                      }}
                    />
                  </label>
                </div>
              </div>
              <div className="flex items-center gap-1 p-1 bg-[#F7F8FA] rounded-lg border border-[#E5E7EB] text-xs">
                <button
                  type="button"
                  onClick={() => onLanguageChange('en')}
                  className={`px-2.5 py-1 rounded-md font-medium ${
                    language === 'en' ? 'bg-white text-[#176B50] shadow-xs' : 'text-[#6B7280]'
                  }`}
                >
                  English
                </button>
                <button
                  type="button"
                  onClick={() => onLanguageChange('bn')}
                  className={`px-2.5 py-1 rounded-md font-medium ${
                    language === 'bn' ? 'bg-white text-[#176B50] shadow-xs' : 'text-[#6B7280]'
                  }`}
                >
                  বাংলা
                </button>
              </div>
            </div>

            <form onSubmit={profileForm.handleSubmit(handleSaveProfile)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Full Name</label>
                  <input
                    type="text"
                    {...profileForm.register('displayName')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                  />
                  {profileForm.formState.errors.displayName && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">
                      {profileForm.formState.errors.displayName.message}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">Phone</label>
                  <input
                    type="tel"
                    {...profileForm.register('phone')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                  />
                  {profileForm.formState.errors.phone && (
                    <p className="mt-1 text-[11px] text-[#DC2626]">
                      {profileForm.formState.errors.phone.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Room / Address
                  </label>
                  <input
                    type="text"
                    {...profileForm.register('address')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Emergency Contact
                  </label>
                  <input
                    type="text"
                    {...profileForm.register('emergencyContact')}
                    className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={profileForm.formState.isSubmitting}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540]"
              >
                {profileForm.formState.isSubmitting && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                {t.save}
              </button>
            </form>
          </section>

          <section className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#176B50]" />
              <h3 className="text-sm font-semibold text-[#1A1F1D]">Change Password</h3>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (newPassword.length < 8) {
                  notify('New password must be at least 8 characters.', 'error');
                  return;
                }
                if (newPassword !== confirmNewPassword) {
                  notify('New passwords do not match.', 'error');
                  return;
                }
                setChangingPassword(true);
                try {
                  await changeOwnPassword(currentPassword, newPassword);
                  setCurrentPassword('');
                  setNewPassword('');
                  setConfirmNewPassword('');
                  notify('Password changed successfully.', 'success');
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Unable to change password.', 'error');
                } finally {
                  setChangingPassword(false);
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs"
            >
              <div>
                <label className="block font-medium text-[#374151] mb-1">Current Password</label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-[#374151] mb-1">New Password (8+ chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-[#374151] mb-1">Confirm New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg"
                />
              </div>
              <div className="sm:col-span-3">
                <button
                  type="submit"
                  disabled={changingPassword}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-[#E5E7EB] text-[#1A1F1D] text-xs font-medium rounded-lg hover:bg-[#F7F8FA]"
                >
                  {changingPassword && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Update Password
                </button>
              </div>
            </form>
          </section>

          {isManager ? (
            <section className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-[#E8F5EF] text-[#176B50] flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#1A1F1D]">
                      Approved Mess Manager
                    </h3>
                    <p className="text-[11px] text-[#6B7280]">
                      You have all Member features plus Notice Board management access approved by Admin.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('notice-board')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] self-start sm:self-auto"
                >
                  <Bell className="w-3.5 h-3.5" />
                  Manage Notices
                </button>
              </div>
            </section>
          ) : (
          <section className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#F1F5F9]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#176B50]" />
                <div>
                  <h3 className="text-sm font-semibold text-[#1A1F1D]">
                    Request Manager Role
                  </h3>
                  <p className="text-[11px] text-[#6B7280]">
                    Submit your information to the Mess Admin. Only an Admin can approve Manager privileges (Notice management on top of your Member access).
                  </p>
                </div>
              </div>
              {managerRequests[0] && (
                <span
                  className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-medium capitalize self-start sm:self-auto ${
                    managerRequests[0].status === 'approved'
                      ? 'bg-[#E8F5EF] text-[#176B50]'
                      : managerRequests[0].status === 'rejected'
                        ? 'bg-[#FEF2F2] text-[#DC2626]'
                        : 'bg-[#FFFBEB] text-[#B45309]'
                  }`}
                >
                  {managerRequests[0].status === 'pending'
                    ? 'Pending Admin Approval'
                    : managerRequests[0].status}
                </span>
              )}
            </div>

            {isFirebaseMode && (
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB] text-[11px] text-[#4B5563]">
                In Firebase Google Workspace mode, submit your contact details below for Admin approval; once approved, sign in via{' '}
                <span className="font-medium text-[#176B50]">Continue with Google</span> to access Manager tools. (Full phone + password login is active when connected to the MongoDB backend.)
              </div>
            )}

            <form onSubmit={handleSubmitManagerRequest} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={mgrFullName}
                    onChange={(e) => setMgrFullName(e.target.value)}
                    placeholder="Your full name"
                    className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">
                    Phone Number (Manager Login ID)
                  </label>
                  <input
                    type="tel"
                    required
                    value={mgrPhone}
                    onChange={(e) => setMgrPhone(e.target.value)}
                    placeholder="+880 17XX-XXXXXX"
                    className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    value={mgrEmail}
                    onChange={(e) => setMgrEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                  />
                </div>
                {!isFirebaseMode && (
                  <div>
                    <label className="block font-medium text-[#374151] mb-1">
                      Manager Login Password (8+ chars)
                    </label>
                    <input
                      type="password"
                      minLength={8}
                      value={mgrPassword}
                      onChange={(e) => setMgrPassword(e.target.value)}
                      placeholder="Set or update login password"
                      className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block font-medium text-[#374151] mb-1">
                  Note for Admin / Reason (optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={400}
                  value={mgrReason}
                  onChange={(e) => setMgrReason(e.target.value)}
                  placeholder="Share why you are applying as Mess Manager or any notes for the Admin..."
                  className="w-full px-3 py-2 border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#176B50]"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <button
                  type="submit"
                  disabled={mgrSubmitting}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-[#176B50] text-white text-xs font-medium rounded-lg hover:bg-[#125540] disabled:opacity-60"
                >
                  {mgrSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {managerRequests[0]?.status === 'pending'
                    ? 'Update Pending Request'
                    : 'Submit Manager Request'}
                </button>
                {mgrLoading && (
                  <span className="text-[11px] text-[#6B7280]">Checking request status...</span>
                )}
              </div>
            </form>

            {managerRequests.length > 0 && (
              <div className="pt-3 border-t border-[#F1F5F9] space-y-2 text-xs">
                <div className="font-medium text-[#374151]">Your Request History</div>
                {managerRequests.slice(0, 3).map((reqItem) => (
                  <div
                    key={reqItem.id}
                    className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E7EB] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-medium text-[#1A1F1D]">
                        {reqItem.fullName} · <span className="font-mono">{reqItem.phone}</span>
                      </div>
                      {reqItem.reviewNote && (
                        <div className="text-[11px] text-[#4B5563] mt-0.5">
                          Admin Note: {reqItem.reviewNote}
                        </div>
                      )}
                    </div>
                    <span
                      className={`capitalize font-medium text-[11px] ${
                        reqItem.status === 'approved'
                          ? 'text-[#176B50]'
                          : reqItem.status === 'rejected'
                            ? 'text-[#DC2626]'
                            : 'text-[#D97706]'
                      }`}
                    >
                      {reqItem.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
          )}
        </div>
      )}
    </div>
  );
};
