import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Calculator,
  Calendar,
  CalendarCheck2,
  ChevronDown,
  ChevronRight,
  CreditCard,
  FileBarChart2,
  Globe,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Search,
  Settings,
  Shield,
  ShoppingBasket,
  User,
  UserCheck,
  UserCog,
  Users,
  Utensils,
  X,
} from 'lucide-react';
import type {
  AppNotification,
  AppSection,
  LanguageCode,
  MarketDuty,
  MessMember,
  MessNotice,
  MessWorkspace,
  UserProfile,
  UserRole,
} from '../../types/messmate';
import { formatMonthLabel, getTodayISO } from '../../utils/calculations';
import { useTranslation } from '../../hooks/useTranslation';
import { markAllNotificationsRead, markNotificationRead } from '../../services/messService';
import { Avatar } from '../ui/Avatar';
import { OfflineIndicator, PWAInstallButton } from '../shared/PWAPrompts';

interface AppShellProps {
  activeSection: AppSection;
  onNavigate: (section: AppSection) => void;
  onSelectMemberAccount?: (memberId: string) => void;
  workspace: MessWorkspace;
  userProfile: UserProfile;
  userRole: UserRole;
  language: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  selectedMonth: string;
  onMonthChange: (month: string) => void;
  isMonthLocked: boolean;
  members: MessMember[];
  notices: MessNotice[];
  marketDuties: MarketDuty[];
  notifications?: AppNotification[];
  onSwitchMess?: (messId: string) => void;
  onOpenProfileModal: () => void;
  onLogout: () => Promise<void>;
  children: React.ReactNode;
}

interface NavItem {
  id: AppSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeSection,
  onNavigate,
  onSelectMemberAccount,
  workspace,
  userProfile,
  userRole,
  language,
  onLanguageChange,
  selectedMonth,
  onMonthChange,
  isMonthLocked,
  members,
  notices,
  marketDuties,
  notifications = [],
  onSwitchMess,
  onOpenProfileModal,
  onLogout,
  children,
}) => {
  const { t } = useTranslation(language);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);

  const isAdmin =
    userRole === 'owner' || userRole === 'super_admin' || userRole === 'admin';
  const isManager = userRole === 'manager';
  const usesMemberPortal = !isAdmin;

  const navItems: NavItem[] = useMemo(() => {
    if (!isAdmin) {
      const memberItems: NavItem[] = [
        { id: 'my-dashboard', label: t.nav.myDashboard, icon: LayoutDashboard },
        { id: 'my-meals', label: t.nav.myMeals, icon: Utensils },
        { id: 'my-deposits', label: t.nav.myDeposits, icon: CreditCard },
        { id: 'my-expenses', label: t.nav.myExpenses, icon: Receipt },
        { id: 'my-statement', label: t.nav.myStatement, icon: UserCheck },
        { id: 'my-notices', label: t.nav.myNotices, icon: Bell },
        { id: 'my-duty', label: t.nav.myDuty, icon: CalendarCheck2 },
        { id: 'my-feedback', label: t.nav.myFeedback, icon: MessageSquare },
        { id: 'my-profile', label: t.nav.myProfile, icon: UserCog },
      ];
      if (isManager) {
        memberItems.splice(6, 0, {
          id: 'notice-board',
          label: `${t.nav.noticeBoard} (Manager)`,
          icon: Shield,
        });
      }
      return memberItems;
    }

    return [
      { id: 'dashboard', label: t.nav.dashboard, icon: LayoutDashboard },
      { id: 'members', label: t.nav.members, icon: Users },
      { id: 'meals', label: t.nav.meals, icon: Utensils },
      { id: 'market', label: t.nav.market, icon: ShoppingBasket },
      { id: 'deposits', label: t.nav.deposits, icon: CreditCard },
      { id: 'expenses', label: t.nav.expenses, icon: Receipt },
      { id: 'meal-rate', label: t.nav.mealRate, icon: Calculator },
      { id: 'member-account', label: t.nav.memberAccounts, icon: UserCheck },
      { id: 'monthly-closing', label: t.nav.monthlyClosing, icon: Lock },
      { id: 'market-duty', label: t.nav.marketDuty, icon: CalendarCheck2 },
      { id: 'notice-board', label: t.nav.noticeBoard, icon: Bell },
      { id: 'feedback-chat', label: t.nav.feedbackChat, icon: MessageSquare },
      { id: 'reports', label: t.nav.reports, icon: FileBarChart2 },
      { id: 'settings', label: t.nav.settings, icon: Settings },
      { id: 'user-management', label: t.nav.userManagement, icon: Shield },
      { id: 'activity-logs', label: t.nav.activityLogs, icon: Activity },
    ];
  }, [isAdmin, isManager, t]);

  const activeLabel = navItems.find((n) => n.id === activeSection)?.label || navItems[0]?.label || t.brand;

  const today = getTodayISO();

  const activeNotifications = useMemo(() => {
    const activeNotices = notices.filter((n) => {
      if (n.isResolved) return false;
      if (n.expiresAt && n.expiresAt < today) return false;
      if (usesMemberPortal && !isManager && n.targetMemberId && n.targetMemberId !== userProfile.memberId) {
        return false;
      }
      return true;
    });
    const pendingDuties = marketDuties.filter((d) => {
      if (d.status !== 'pending') return false;
      if (usesMemberPortal) return d.assignedMemberId === userProfile.memberId;
      return true;
    });
    const unreadAlerts = notifications.filter((n) => !n.isRead);
    return {
      activeNotices,
      pendingDuties,
      unreadAlerts,
      total: activeNotices.length + pendingDuties.length + unreadAlerts.length,
    };
  }, [notices, marketDuties, notifications, today, usesMemberPortal, isManager, userProfile.memberId]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return { sections: [], members: [], notices: [] };

    const matchedSections = navItems
      .filter((item) => item.label.toLowerCase().includes(q))
      .slice(0, 4);

    const matchedMembers = usesMemberPortal
      ? []
      : members
          .filter(
            (m) =>
              m.fullName.toLowerCase().includes(q) ||
              m.memberCode.toLowerCase().includes(q)
          )
          .slice(0, 4);

    const matchedNotices = notices
      .filter(
        (n) =>
          (!usesMemberPortal || isManager || !n.targetMemberId || n.targetMemberId === userProfile.memberId) &&
          (n.title.toLowerCase().includes(q) || n.message.toLowerCase().includes(q))
      )
      .slice(0, 3);

    return { sections: matchedSections, members: matchedMembers, notices: matchedNotices };
  }, [searchQuery, navItems, usesMemberPortal, isManager, members, notices, userProfile.memberId]);

  const hasSearchResults =
    searchResults.sections.length > 0 ||
    searchResults.members.length > 0 ||
    searchResults.notices.length > 0;

  const renderSidebar = (isMobile = false) => {
    const isCollapsed = collapsed && !isMobile;
    return (
      <div className="flex flex-col h-full bg-white border-r border-[#E5E7EB]">
        <div
          className={`h-16 flex items-center border-b border-[#E5E7EB] shrink-0 ${
            isCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          {!isCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/assets/aistudio/image_af2b4e01.png"
                alt="MessMate logo"
                className="w-8 h-8 rounded-lg object-cover border border-[#176B50]/20 bg-[#203923] shrink-0"
              />
              <span className="text-lg font-bold tracking-tight text-[#176B50] whitespace-nowrap truncate">
                {t.brand}
              </span>
            </div>
          )}
          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F7F8FA]"
              aria-label="Close navigation"
            >
              <X className="w-5 h-5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F7F8FA] hover:text-[#1A1F1D]"
              title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {isCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          )}
        </div>

        {!isCollapsed && (
          <div className="px-4 py-3 border-b border-[#E5E7EB]">
            {userProfile.messMemberships && userProfile.messMemberships.length > 1 && onSwitchMess ? (
              <select
                value={workspace.id}
                onChange={(e) => onSwitchMess(e.target.value)}
                aria-label="Switch Mess Workspace"
                className="w-full text-xs font-semibold text-[#1A1F1D] bg-[#F7F8FA] border border-[#E5E7EB] rounded-md px-2 py-1 focus:outline-none focus:border-[#176B50]"
              >
                {userProfile.messMemberships.map((m) => (
                  <option key={m.messId} value={m.messId}>
                    {m.messName || m.messId}
                  </option>
                ))}
              </select>
            ) : (
              <div className="text-xs font-semibold text-[#1A1F1D] truncate">{workspace.name}</div>
            )}
            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#6B7280]">
              <span className="capitalize">{userRole}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono truncate">{workspace.currency}</span>
              {workspace.messCode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[#176B50] truncate">{workspace.messCode}</span>
                </>
              )}
            </div>
          </div>
        )}

        <nav className="flex-1 px-2.5 py-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={isCollapsed ? item.label : undefined}
                onClick={() => {
                  onNavigate(item.id);
                  setMobileOpen(false);
                }}
                className={`w-full flex items-center ${
                  isCollapsed ? 'justify-center px-2' : 'gap-3 px-3'
                } py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#E8F5EF] text-[#176B50]'
                    : 'text-[#4B5563] hover:bg-[#F7F8FA] hover:text-[#1A1F1D]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#176B50]' : 'text-[#6B7280]'}`} />
                {!isCollapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}

          <div className="pt-2 mt-2 border-t border-[#F1F5F9]">
            <button
              type="button"
              title={isCollapsed ? t.nav.logout : undefined}
              onClick={onLogout}
              className={`w-full flex items-center ${
                isCollapsed ? 'justify-center px-2' : 'gap-3 px-3'
              } py-2 rounded-lg text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] transition-colors whitespace-nowrap`}
            >
              <LogOut className="w-4 h-4 shrink-0" />
              {!isCollapsed && <span>{t.nav.logout}</span>}
            </button>
          </div>
        </nav>

        {isCollapsed ? (
          <div className="p-2 border-t border-[#E5E7EB] shrink-0 flex justify-center">
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onOpenProfileModal();
              }}
              title="View Profile & Change Photo"
              className="p-1 rounded-lg hover:bg-[#F7F8FA] transition-colors"
            >
              <Avatar src={userProfile.photoUrl} name={userProfile.displayName} size="sm" />
            </button>
          </div>
        ) : (
          <div className="p-3 border-t border-[#E5E7EB] shrink-0 space-y-2">
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onOpenProfileModal();
              }}
              className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-[#F7F8FA] transition-colors text-left"
              title="View Profile & Change Picture"
            >
              <Avatar src={userProfile.photoUrl} name={userProfile.displayName} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-[#1A1F1D] truncate">
                  {userProfile.displayName}
                </div>
                <div className="text-[11px] text-[#6B7280] capitalize">
                  {userRole} · Edit Photo
                </div>
              </div>
            </button>
            <div className="pt-2 border-t border-[#F1F5F9] px-1.5 text-[11px] font-medium text-[#6B7280]">
              Developed by <span className="text-[#176B50] font-semibold">HAFIZ</span>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex overflow-x-hidden">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-all duration-200 no-print ${
          collapsed ? 'w-16' : 'w-64'
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-black/35"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">{renderSidebar(true)}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <OfflineIndicator />
        {/* Top Header */}
        <header className="h-16 bg-white border-b border-[#E5E7EB] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 sticky top-0 z-30 no-print">
          {/* Left: Mobile Menu + Breadcrumbs */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#E5E7EB] text-[#374151] hover:bg-[#F7F8FA]"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs sm:text-sm min-w-0">
              <button
                type="button"
                onClick={() => onNavigate(usesMemberPortal ? 'my-dashboard' : 'dashboard')}
                className="text-[#6B7280] hover:text-[#176B50] hidden sm:inline truncate max-w-[160px]"
              >
                {workspace.name}
              </button>
              <ChevronRight className="w-3.5 h-3.5 text-[#D1D5DB] hidden sm:inline shrink-0" />
              <h1 className="font-semibold text-[#1A1F1D] truncate">{activeLabel}</h1>
              {isMonthLocked && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#B45309] ml-1.5 whitespace-nowrap">
                  <Lock className="w-3 h-3" />
                  {t.finalized}
                </span>
              )}
            </nav>
          </div>

          {/* Right: Search, Month Picker, Language, Notifications, Profile */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Global Search */}
            <div ref={searchRef} className="relative hidden md:block w-56 lg:w-64">
              <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F7F8FA] border border-[#E5E7EB] rounded-lg focus:outline-none focus:bg-white focus:border-[#176B50]"
              />
              {searchFocused && searchQuery.trim() && (
                <div className="absolute left-0 right-0 mt-1.5 bg-white border border-[#E5E7EB] rounded-xl shadow-lg py-2 z-50 max-h-80 overflow-y-auto text-xs">
                  {!hasSearchResults ? (
                    <div className="px-3 py-2 text-[#6B7280]">{t.noRecords}</div>
                  ) : (
                    <>
                      {searchResults.sections.map((sec) => (
                        <button
                          key={sec.id}
                          type="button"
                          onMouseDown={() => {
                            onNavigate(sec.id);
                            setSearchQuery('');
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-[#F7F8FA] flex items-center justify-between"
                        >
                          <span className="font-medium text-[#1A1F1D]">{sec.label}</span>
                          <span className="text-[11px] text-[#6B7280]">Section</span>
                        </button>
                      ))}
                      {searchResults.members.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onMouseDown={() => {
                            if (onSelectMemberAccount) {
                              onSelectMemberAccount(m.id);
                              onNavigate('member-account');
                            } else {
                              onNavigate('members');
                            }
                            setSearchQuery('');
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-[#F7F8FA] flex items-center justify-between"
                        >
                          <span className="font-medium text-[#1A1F1D]">{m.fullName}</span>
                          <span className="font-mono text-[11px] text-[#6B7280]">{m.memberCode}</span>
                        </button>
                      ))}
                      {searchResults.notices.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onMouseDown={() => {
                            onNavigate(usesMemberPortal && !isManager ? 'my-notices' : 'notice-board');
                            setSearchQuery('');
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-[#F7F8FA] flex items-center justify-between gap-2"
                        >
                          <span className="truncate text-[#1A1F1D]">{n.title}</span>
                          <span className="text-[11px] text-[#176B50] shrink-0">Notice</span>
                        </button>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Period selector */}
            <label className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 bg-[#F7F8FA] border border-[#E5E7EB] rounded-lg text-xs font-medium text-[#1A1F1D]">
              <Calendar className="w-3.5 h-3.5 text-[#176B50] shrink-0" />
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => {
                  if (e.target.value) onMonthChange(e.target.value);
                }}
                aria-label={`${t.period}: ${formatMonthLabel(selectedMonth)}`}
                className="bg-transparent font-mono text-[11px] sm:text-xs focus:outline-none cursor-pointer w-[94px] sm:w-[112px]"
              />
            </label>

            {/* Language Switcher */}
            <button
              type="button"
              onClick={() => onLanguageChange(language === 'en' ? 'bn' : 'en')}
              title="Switch Language (English / বাংলা)"
              className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F7F8FA] text-xs font-medium text-[#1A1F1D]"
            >
              <Globe className="w-3.5 h-3.5 text-[#176B50]" />
              <span className="hidden xs:inline sm:inline">{language === 'en' ? 'EN' : 'বাংলা'}</span>
            </button>

            {/* Install App (when available) */}
            <PWAInstallButton compact />

            {/* Notifications Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileMenuOpen(false);
                }}
                className="relative p-2 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F7F8FA] text-[#4B5563]"
                aria-label={t.notifications}
              >
                <Bell className="w-4 h-4" />
                {activeNotifications.total > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#176B50] text-white text-[10px] font-mono flex items-center justify-center">
                    {activeNotifications.total > 9 ? '9+' : activeNotifications.total}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-[#E5E7EB] rounded-xl shadow-lg z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#1A1F1D]">{t.notifications}</span>
                    <div className="flex items-center gap-3">
                      {activeNotifications.unreadAlerts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void markAllNotificationsRead(workspace.id)}
                          className="text-[11px] font-medium text-[#6B7280] hover:text-[#1A1F1D]"
                        >
                          Mark read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          onNavigate(usesMemberPortal && !isManager ? 'my-notices' : 'notice-board');
                        }}
                        className="text-[11px] font-medium text-[#176B50] hover:underline"
                      >
                        {t.nav.noticeBoard}
                      </button>
                    </div>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#F1F5F9]">
                    {activeNotifications.total === 0 ? (
                      <div className="p-5 text-center text-xs text-[#6B7280]">
                        {t.noNotifications}
                      </div>
                    ) : (
                      <>
                        {activeNotifications.unreadAlerts.slice(0, 4).map((alert) => (
                          <button
                            key={alert.id}
                            type="button"
                            onClick={() => void markNotificationRead(workspace.id, alert.id)}
                            className="w-full text-left px-4 py-2.5 bg-[#E8F5EF]/30 hover:bg-[#E8F5EF]/60 text-xs transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[#1A1F1D] truncate">
                                {alert.title}
                              </span>
                              <span className="text-[10px] font-medium text-[#176B50] shrink-0">
                                Mark read
                              </span>
                            </div>
                            <div className="text-[11px] text-[#4B5563] mt-0.5 line-clamp-2">
                              {alert.message}
                            </div>
                          </button>
                        ))}
                        {activeNotifications.pendingDuties.slice(0, 3).map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => {
                              setNotifOpen(false);
                              onNavigate(usesMemberPortal ? 'my-duty' : 'market-duty');
                            }}
                            className="w-full text-left px-4 py-2.5 hover:bg-[#F7F8FA] text-xs"
                          >
                            <div className="font-medium text-[#1A1F1D]">
                              Market Duty · {d.assignedMemberName}
                            </div>
                            <div className="text-[11px] text-[#6B7280] font-mono mt-0.5">
                              {d.date} · Pending
                            </div>
                          </button>
                        ))}
                        {activeNotifications.activeNotices.slice(0, 5).map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              setNotifOpen(false);
                              onNavigate(usesMemberPortal && !isManager ? 'my-notices' : 'notice-board');
                            }}
                            className="w-full text-left px-4 py-2.5 hover:bg-[#F7F8FA] text-xs"
                          >
                            <div className="font-medium text-[#1A1F1D] truncate">{n.title}</div>
                            <div className="text-[11px] text-[#6B7280] truncate mt-0.5">
                              {n.message}
                            </div>
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen((o) => !o);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F7F8FA]"
              >
                <Avatar src={userProfile.photoUrl} name={userProfile.displayName} size="sm" />
                <span className="hidden xl:inline text-xs font-medium text-[#1A1F1D] max-w-[100px] truncate">
                  {userProfile.displayName}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#6B7280]" />
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-2 w-52 bg-white border border-[#E5E7EB] rounded-xl shadow-lg py-1.5 z-50 text-xs">
                  <div className="px-3.5 py-2 border-b border-[#F1F5F9]">
                    <div className="font-semibold text-[#1A1F1D] truncate">
                      {userProfile.displayName}
                    </div>
                    <div className="text-[11px] text-[#6B7280] capitalize">{userRole}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onOpenProfileModal();
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-[#F7F8FA] text-[#176B50] font-medium flex items-center gap-2"
                  >
                    <User className="w-3.5 h-3.5 text-[#176B50]" />
                    My Profile &amp; Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onNavigate(usesMemberPortal ? 'my-profile' : 'settings');
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-[#F7F8FA] text-[#374151] flex items-center gap-2"
                  >
                    <UserCog className="w-3.5 h-3.5 text-[#6B7280]" />
                    {usesMemberPortal ? t.profileSettings : t.nav.settings}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onLogout();
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-[#FEF2F2] text-[#DC2626] flex items-center gap-2"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    {t.logout}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>

        <footer className="px-4 sm:px-6 lg:px-8 py-3 border-t border-[#E5E7EB] bg-white text-center sm:text-right text-[11px] text-[#6B7280] no-print">
          Developed by <span className="font-semibold text-[#176B50]">HAFIZ</span>
        </footer>
      </div>
    </div>
  );
};
