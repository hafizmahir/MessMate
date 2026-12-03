import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import {
  isOwnerOrAdmin,
  type ActivityLog,
  type AppNotification,
  type AppSection,
  type DepositRecord,
  type LanguageCode,
  type MarketDuty,
  type MarketPurchase,
  type MealEntry,
  type MessAccess,
  type MessMember,
  type MessNotice,
  type MessWorkspace,
  type MonthClosure,
  type ServerComputedMonthlyFinancialSummary,
  type SharedExpense,
  type UserProfile,
  type UserRole,
} from './types/messmate';
import { setOnUnauthorized } from './services/apiClient';
import {
  fetchWorkspaceData,
  logoutSession,
  restoreSession,
  subscribeWorkspaceMutations,
  switchActiveMessWorkspace,
  updateUserLanguage,
} from './services/messService';
import {
  computeMonthlyFinancialSummary,
  getCurrentMonthISO,
  mapServerFinancialSummary,
} from './utils/calculations';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoadingSkeleton, ToastProvider, useToast } from './components/shared/Feedback';
import { ProfileModal } from './components/shared/ProfileModal';
import { AuthFlow } from './components/auth/AuthFlow';
import { AppShell } from './components/layout/AppShell';
import { DashboardView } from './components/modules/DashboardView';
import { MembersView } from './components/modules/MembersView';
import { MealsView } from './components/modules/MealsView';
import { MarketView } from './components/modules/MarketView';
import { DepositsView } from './components/modules/DepositsView';
import { ExpensesView } from './components/modules/ExpensesView';
import { MealRateView } from './components/modules/MealRateView';
import { MemberAccountView } from './components/modules/MemberAccountView';
import { MonthlyClosingView } from './components/modules/MonthlyClosingView';
import { MarketDutyView } from './components/modules/MarketDutyView';
import { NoticeBoardView } from './components/modules/NoticeBoardView';
import { FeedbackChatView } from './components/modules/FeedbackChatView';
import { ReportsView } from './components/modules/ReportsView';
import { SettingsView } from './components/modules/SettingsView';
import { UserManagementView } from './components/modules/UserManagementView';
import { ActivityLogsView } from './components/modules/ActivityLogsView';
import { MemberPortalView } from './components/modules/MemberPortalView';

function detectAdminPath(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.toLowerCase();
  return path === '/admin' || path.startsWith('/admin/');
}

function MessMateApp() {
  const { notify } = useToast();
  const [authReady, setAuthReady] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [isAdminPath, setIsAdminPath] = useState<boolean>(() => detectAdminPath());

  const [language, setLanguage] = useState<LanguageCode>('en');
  const [activeSection, setActiveSection] = useState<AppSection>(() =>
    detectAdminPath() ? 'user-management' : 'dashboard'
  );
  const [selectedMonth, setSelectedMonth] = useState(getCurrentMonthISO());
  const [selectedAccountMemberId, setSelectedAccountMemberId] = useState('');
  const [mutationTick, setMutationTick] = useState(0);
  const [profileModalOpen, setProfileModalOpen] = useState(false);

  // MongoDB workspace state
  const [workspace, setWorkspace] = useState<MessWorkspace | null>(null);
  const [accessList, setAccessList] = useState<MessAccess[]>([]);
  const [members, setMembers] = useState<MessMember[]>([]);
  const [meals, setMeals] = useState<MealEntry[]>([]);
  const [marketPurchases, setMarketPurchases] = useState<MarketPurchase[]>([]);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [expenses, setExpenses] = useState<SharedExpense[]>([]);
  const [notices, setNotices] = useState<MessNotice[]>([]);
  const [marketDuties, setMarketDuties] = useState<MarketDuty[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [monthClosures, setMonthClosures] = useState<MonthClosure[]>([]);
  const [serverSummary, setServerSummary] =
    useState<ServerComputedMonthlyFinancialSummary | null>(null);
  const [workspaceRole, setWorkspaceRole] = useState<UserRole | null>(null);

  const clearWorkspaceState = useCallback(() => {
    setWorkspace(null);
    setAccessList([]);
    setMembers([]);
    setMeals([]);
    setMarketPurchases([]);
    setDeposits([]);
    setExpenses([]);
    setNotices([]);
    setMarketDuties([]);
    setActivityLogs([]);
    setNotifications([]);
    setMonthClosures([]);
    setServerSummary(null);
    setWorkspaceRole(null);
  }, []);

  // Bootstrap session on mount from HttpOnly refresh cookie
  useEffect(() => {
    let active = true;
    setOnUnauthorized(() => {
      if (!active) return;
      setUserProfile(null);
      clearWorkspaceState();
    });

    restoreSession()
      .then((profile) => {
        if (!active) return;
        setUserProfile(profile);
        if (profile?.language === 'bn' || profile?.language === 'en') {
          setLanguage(profile.language);
        }
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });

    return () => {
      active = false;
      setOnUnauthorized(null);
    };
  }, [clearWorkspaceState]);

  // Listen to service mutations and URL navigation (/ vs /admin)
  useEffect(() => {
    const onPopState = () => {
      const adminRoute = detectAdminPath();
      setIsAdminPath(adminRoute);
      if (adminRoute) {
        setActiveSection('user-management');
      }
    };
    window.addEventListener('popstate', onPopState);
    const unsubMutations = subscribeWorkspaceMutations(() => {
      setMutationTick((t) => t + 1);
    });
    return () => {
      window.removeEventListener('popstate', onPopState);
      unsubMutations();
    };
  }, []);

  const loadWorkspace = useCallback(
    async (messId: string, month: string, showSpinner = false) => {
      if (showSpinner) setWorkspaceLoading(true);
      try {
        const data = await fetchWorkspaceData(messId, month);
        setWorkspace(data.workspace);
        setAccessList(data.accessList);
        setMembers(data.members);
        setMeals(data.meals);
        setMarketPurchases(data.marketPurchases);
        setDeposits(data.deposits);
        setExpenses(data.expenses);
        setNotices(data.notices);
        setMarketDuties(data.marketDuties);
        setActivityLogs(data.activityLogs);
        setNotifications(data.notifications);
        setMonthClosures(data.monthClosures);
        setServerSummary(data.financialSummary);
        setWorkspaceRole(data.role);

        setSelectedAccountMemberId((prev) => {
          if (prev && data.members.some((m) => m.id === prev)) return prev;
          return data.memberId || data.members[0]?.id || '';
        });
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Failed to load Mess workspace data.',
          'error'
        );
      } finally {
        if (showSpinner) setWorkspaceLoading(false);
      }
    },
    [notify]
  );

  // Hydrate workspace whenever active messId, month, or mutationTick updates
  useEffect(() => {
    if (!userProfile?.messId) return;
    const isInitialLoad = !workspace || workspace.id !== userProfile.messId;
    void loadWorkspace(userProfile.messId, selectedMonth, isInitialLoad);
  }, [userProfile?.messId, selectedMonth, mutationTick]);

  const userRole: UserRole = useMemo(() => {
    if (workspaceRole) return workspaceRole;
    if (!userProfile) return 'member';
    const acc = accessList.find((a) => a.uid === userProfile.uid);
    if (acc) return acc.role;
    return userProfile.role || 'member';
  }, [workspaceRole, accessList, userProfile]);

  const isAdminUser = isOwnerOrAdmin(userRole);
  const isManagerUser = userRole === 'manager';

  // Enforce strict role-appropriate active route (Admin vs Manager vs Member)
  useEffect(() => {
    if (!workspace || !userProfile) return;
    if (isAdminUser) {
      if (isAdminPath && activeSection === 'dashboard') {
        setActiveSection('user-management');
      } else if (activeSection.startsWith('my-')) {
        setActiveSection(isAdminPath ? 'user-management' : 'dashboard');
      }
    } else if (isManagerUser) {
      if (!activeSection.startsWith('my-') && activeSection !== 'notice-board') {
        setActiveSection('my-dashboard');
      }
    } else if (!activeSection.startsWith('my-')) {
      setActiveSection('my-dashboard');
    }
  }, [isAdminUser, isManagerUser, isAdminPath, activeSection, workspace, userProfile]);

  const isMonthLocked = useMemo(() => {
    if (serverSummary?.isFinalized) return true;
    const closure = monthClosures.find((c) => c.month === selectedMonth);
    return Boolean(closure?.isLocked);
  }, [serverSummary?.isFinalized, monthClosures, selectedMonth]);

  const monthlySummary = useMemo(() => {
    if (serverSummary && serverSummary.month === selectedMonth) {
      return mapServerFinancialSummary(serverSummary, members);
    }
    return computeMonthlyFinancialSummary({
      month: selectedMonth,
      members,
      meals,
      marketPurchases,
      deposits,
      expenses,
      allocationRule: workspace?.expenseAllocationRule || 'equal',
      openingCashBalance: workspace?.openingCashBalance || 0,
      isFinalized: isMonthLocked,
    });
  }, [
    serverSummary,
    selectedMonth,
    members,
    meals,
    marketPurchases,
    deposits,
    expenses,
    workspace?.expenseAllocationRule,
    workspace?.openingCashBalance,
    isMonthLocked,
  ]);

  const handleLanguageChange = async (nextLang: LanguageCode) => {
    setLanguage(nextLang);
    if (userProfile) {
      try {
        const updated = await updateUserLanguage(userProfile.uid, nextLang);
        setUserProfile(updated);
        notify(
          nextLang === 'bn' ? 'ভাষা বাংলায় পরিবর্তন করা হয়েছে।' : 'Language switched to English.',
          'info'
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to save language preference.', 'error');
      }
    }
  };

  const handleAuthenticated = (profile: UserProfile) => {
    setUserProfile(profile);
    if (profile.language === 'bn' || profile.language === 'en') {
      setLanguage(profile.language);
    }
  };

  const handleSwitchMess = async (messId: string) => {
    try {
      const updated = await switchActiveMessWorkspace(messId);
      setUserProfile(updated);
      clearWorkspaceState();
      await loadWorkspace(messId, selectedMonth, true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to switch Mess workspace.', 'error');
    }
  };

  const handleLogout = async () => {
    await logoutSession();
    setUserProfile(null);
    clearWorkspaceState();
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] p-6 sm:p-10 max-w-5xl mx-auto space-y-5">
        <LoadingSkeleton rows={6} />
      </div>
    );
  }

  if (!userProfile) {
    return (
      <AuthFlow
        currentUser={null}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  // Strictly block /admin for non-admin roles (Members & Managers)
  if (isAdminPath && !isAdminUser) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#E5E7EB] rounded-2xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-semibold text-[#1A1F1D]">Admin Panel Access Denied</h1>
          <p className="text-xs text-[#6B7280] leading-relaxed">
            The <code className="font-mono text-[#1A1F1D]">/admin</code> route is strictly
            protected for the authorized System Admin account. Your current role is{' '}
            <span className="font-semibold capitalize text-[#1A1F1D]">{userRole}</span>.
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => {
                window.history.pushState({}, '', '/');
                setIsAdminPath(false);
                setActiveSection(isManagerUser ? 'notice-board' : 'my-dashboard');
              }}
              className="flex-1 py-2.5 px-4 bg-[#176B50] text-white text-xs font-semibold rounded-lg hover:bg-[#125540]"
            >
              Return to MessMate
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="flex-1 py-2.5 px-4 bg-white border border-[#E5E7EB] text-[#374151] text-xs font-medium rounded-lg hover:bg-[#F7F8FA]"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (workspaceLoading || !workspace) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] p-6 sm:p-10 max-w-6xl mx-auto space-y-5">
        <LoadingSkeleton rows={7} />
      </div>
    );
  }

  const actorName = userProfile.displayName || 'Mess User';
  const effectiveSection: AppSection = isAdminUser
    ? activeSection.startsWith('my-')
      ? isAdminPath
        ? 'user-management'
        : 'dashboard'
      : activeSection
    : isManagerUser && activeSection === 'notice-board'
      ? 'notice-board'
      : activeSection.startsWith('my-')
        ? activeSection
        : 'my-dashboard';

  return (
    <AppShell
      activeSection={effectiveSection}
      onNavigate={setActiveSection}
      onSelectMemberAccount={(id) => setSelectedAccountMemberId(id)}
      workspace={workspace}
      userProfile={userProfile}
      userRole={userRole}
      language={language}
      onLanguageChange={handleLanguageChange}
      selectedMonth={selectedMonth}
      onMonthChange={setSelectedMonth}
      isMonthLocked={isMonthLocked}
      members={members}
      notices={notices}
      marketDuties={marketDuties}
      notifications={notifications}
      onSwitchMess={handleSwitchMess}
      onOpenProfileModal={() => setProfileModalOpen(true)}
      onLogout={handleLogout}
    >
      {!isAdminUser ? (
        effectiveSection === 'notice-board' && isManagerUser ? (
          <NoticeBoardView
            messId={workspace.id}
            currentUid={userProfile.uid}
            actorName={actorName}
            userRole={userRole}
            language={language}
            members={members}
            notices={notices}
          />
        ) : (
          <MemberPortalView
            activeSection={effectiveSection}
            onNavigate={setActiveSection}
            workspace={workspace}
            userProfile={userProfile}
            userRole={userRole}
            currentUid={userProfile.uid}
            language={language}
            onLanguageChange={handleLanguageChange}
            selectedMonth={selectedMonth}
            isMonthLocked={isMonthLocked}
            summary={monthlySummary}
            meals={meals}
            deposits={deposits}
            expenses={expenses}
            marketPurchases={marketPurchases}
            notices={notices}
            marketDuties={marketDuties}
          />
        )
      ) : (
        <>
          {effectiveSection === 'dashboard' && (
            <DashboardView
              workspace={workspace}
              summary={monthlySummary}
              members={members}
              meals={meals}
              marketPurchases={marketPurchases}
              deposits={deposits}
              expenses={expenses}
              notices={notices}
              selectedMonth={selectedMonth}
              userRole={userRole}
              language={language}
              onNavigate={setActiveSection}
              onSelectMemberAccount={(id) => setSelectedAccountMemberId(id)}
            />
          )}

          {effectiveSection === 'members' && (
            <MembersView
              messId={workspace.id}
              currentUid={userProfile.uid}
              actorName={actorName}
              userRole={userRole}
              language={language}
              currency={workspace.currency}
              defaultFixedCharge={workspace.defaultFixedCharge}
              members={members}
              memberSummaries={monthlySummary.memberSummaries}
              meals={meals}
              deposits={deposits}
              expenses={expenses}
              onOpenAccountStatement={(memberId) => {
                setSelectedAccountMemberId(memberId);
                setActiveSection('member-account');
              }}
            />
          )}

          {effectiveSection === 'meals' && (
            <MealsView
              messId={workspace.id}
              currentUid={userProfile.uid}
              userRole={userRole}
              language={language}
              selectedMonth={selectedMonth}
              isMonthLocked={isMonthLocked}
              members={members}
              meals={meals}
            />
          )}

          {effectiveSection === 'market' && (
            <MarketView
              messId={workspace.id}
              currentUid={userProfile.uid}
              actorName={actorName}
              userRole={userRole}
              language={language}
              currency={workspace.currency}
              selectedMonth={selectedMonth}
              isMonthLocked={isMonthLocked}
              members={members}
              marketPurchases={marketPurchases}
            />
          )}

          {effectiveSection === 'deposits' && (
            <DepositsView
              messId={workspace.id}
              messName={workspace.name}
              currentUid={userProfile.uid}
              currentUserName={actorName}
              userRole={userRole}
              language={language}
              currency={workspace.currency}
              selectedMonth={selectedMonth}
              isMonthLocked={isMonthLocked}
              members={members}
              deposits={deposits}
            />
          )}

          {effectiveSection === 'expenses' && (
            <ExpensesView
              messId={workspace.id}
              currentUid={userProfile.uid}
              actorName={actorName}
              userRole={userRole}
              language={language}
              currency={workspace.currency}
              selectedMonth={selectedMonth}
              isMonthLocked={isMonthLocked}
              members={members}
              expenses={expenses}
            />
          )}

          {effectiveSection === 'meal-rate' && (
            <MealRateView
              workspace={workspace}
              currentUid={userProfile.uid}
              actorName={actorName}
              userRole={userRole}
              language={language}
              selectedMonth={selectedMonth}
              isMonthLocked={isMonthLocked}
              summary={monthlySummary}
              meals={meals}
              onOpenMemberAccount={(memberId) => {
                setSelectedAccountMemberId(memberId);
                setActiveSection('member-account');
              }}
            />
          )}

          {effectiveSection === 'member-account' && (
            <MemberAccountView
              workspace={workspace}
              language={language}
              currency={workspace.currency}
              selectedMonth={selectedMonth}
              currentMealRate={monthlySummary.currentMealRate}
              memberSummaries={monthlySummary.memberSummaries}
              selectedMemberId={
                selectedAccountMemberId || userProfile.memberId || members[0]?.id || ''
              }
              onSelectMemberId={setSelectedAccountMemberId}
              deposits={deposits}
              meals={meals}
              expenses={expenses}
              marketPurchases={marketPurchases}
            />
          )}

          {effectiveSection === 'monthly-closing' && (
            <MonthlyClosingView
              workspace={workspace}
              currentUid={userProfile.uid}
              actorName={actorName}
              userRole={userRole}
              language={language}
              selectedMonth={selectedMonth}
              onMonthChange={setSelectedMonth}
              summary={monthlySummary}
              monthClosures={monthClosures}
            />
          )}

          {effectiveSection === 'market-duty' && (
            <MarketDutyView
              messId={workspace.id}
              currentUid={userProfile.uid}
              actorName={actorName}
              userRole={userRole}
              language={language}
              selectedMonth={selectedMonth}
              members={members}
              marketDuties={marketDuties}
            />
          )}

          {effectiveSection === 'notice-board' && (
            <NoticeBoardView
              messId={workspace.id}
              currentUid={userProfile.uid}
              actorName={actorName}
              userRole={userRole}
              language={language}
              members={members}
              notices={notices}
            />
          )}

          {effectiveSection === 'feedback-chat' && (
            <FeedbackChatView
              messId={workspace.id}
              currentUid={userProfile.uid}
              actorName={actorName}
              userRole={userRole}
              photoUrl={userProfile.photoUrl}
              memberId={userProfile.memberId}
              language={language}
            />
          )}

          {effectiveSection === 'reports' && (
            <ReportsView
              workspace={workspace}
              language={language}
              selectedMonth={selectedMonth}
              members={members}
              meals={meals}
              marketPurchases={marketPurchases}
              deposits={deposits}
              expenses={expenses}
              marketDuties={marketDuties}
            />
          )}

          {effectiveSection === 'settings' && (
            <SettingsView
              workspace={workspace}
              currentUid={userProfile.uid}
              actorName={actorName}
              userRole={userRole}
              language={language}
            />
          )}

          {effectiveSection === 'user-management' && (
            <UserManagementView
              workspace={workspace}
              currentUid={userProfile.uid}
              actorName={actorName}
              userRole={userRole}
              language={language}
              accessList={accessList}
              members={members}
              onAdminCredentialsUpdated={(updatedProfile) => {
                if (updatedProfile) {
                  setUserProfile(updatedProfile);
                } else {
                  setUserProfile(null);
                  clearWorkspaceState();
                }
              }}
            />
          )}

          {effectiveSection === 'activity-logs' && (
            <ActivityLogsView language={language} activityLogs={activityLogs} />
          )}
        </>
      )}

      <ProfileModal
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        userProfile={userProfile}
        userRole={userRole}
        workspaceId={workspace.id}
        memberRecord={
          members.find(
            (m) => m.id === userProfile.memberId || m.linkedUid === userProfile.uid
          ) || null
        }
        onProfileUpdated={(updated) => setUserProfile(updated)}
      />
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <MessMateApp />
      </ToastProvider>
    </ErrorBoundary>
  );
}
