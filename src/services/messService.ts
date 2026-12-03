import { ApiError, apiFetch, refreshAccessToken, setAccessToken } from './apiClient';
import {
  auth,
  registerWithFirebaseEmailPassword,
  sendFirebasePasswordResetEmail,
  signInWithFirebaseEmailPassword,
  signInWithGooglePopup,
  signOutFirebase,
  waitForInitialFirebaseUser,
} from '../firebase';
import {
  fsAddDepositRecord,
  fsAddMember,
  fsAddSharedExpense,
  fsChangeFirebaseAdminCredentials,
  fsCreateMessFeedback,
  fsCreateMessWorkspace,
  fsCreateWorkspaceUser,
  fsDeleteMarketDuty,
  fsDeleteMarketPurchase,
  fsDeleteMealEntry,
  fsDeleteMessFeedback,
  fsDeleteMessNotice,
  fsDeleteSharedExpense,
  fsDeleteDepositRecord,
  fsFetchAdminOverview,
  fsFetchManagerRequests,
  fsFetchMessFeedbacks,
  fsFetchMessLedger,
  fsFetchMonthlyClosingPreview,
  fsFetchWorkspaceData,
  fsGetMemberPrivateContact,
  fsJoinExistingMess,
  fsLinkAccessToMember,
  fsRemoveAccessUser,
  fsReplyMessFeedback,
  fsReviewManagerRequest,
  fsSaveMarketDuty,
  fsSaveMarketPurchase,
  fsSaveMessNotice,
  fsSetMonthLock,
  fsSubmitManagerRequest,
  fsSwitchActiveMessWorkspace,
  fsToggleMealLock,
  fsToggleNoticeResolved,
  fsTransferFirebaseAdminOwnership,
  fsUpdateAccessRole,
  fsUpdateDepositApproval,
  fsUpdateDepositRecord,
  fsUpdateExpenseApproval,
  fsUpdateMarketDutyStatus,
  fsUpdateMarketPurchaseApproval,
  fsUpdateMember,
  fsUpdateMessFeedbackStatus,
  fsUpdateMessWorkspaceSettings,
  fsUpdateOwnProfile,
  fsUpdateSharedExpense,
  fsUpdateUserAccountStatus,
  fsUpdateUserLanguage,
  fsUpdateUserRoleInDefaultMess,
  fsUpsertMealEntry,
  syncFirebaseUserSession,
} from './firestoreMessService';
import {
  FIELD_LIMITS,
  type AccountStatus,
  type ActivityLog,
  type AdminOverviewResponse,
  type AppNotification,
  type CurrencyCode,
  type CustomExpenseAllocation,
  type DepositPaymentMethod,
  type DepositRecord,
  type ExpenseAllocationRule,
  type ExpenseAllocationType,
  type ExpenseApprovalStatus,
  type ExpenseCategory,
  type FeedbackCategory,
  type FeedbackRating,
  type LanguageCode,
  type LedgerEntry,
  type ManagerRequest,
  type MarketCategory,
  type MarketDuty,
  type MarketDutyStatus,
  type MarketPaymentMethod,
  type MarketPurchase,
  type MealEntry,
  type MemberPrivateContact,
  type MemberStatus,
  type MessAccess,
  type MessFeedbackItem,
  type MessMember,
  type MessMembershipSummary,
  type MessNotice,
  type MessWorkspace,
  type MonthClosure,
  type MonthlyClosingPreview,
  type NoticeType,
  type ServerComputedMonthlyFinancialSummary,
  type SharedExpense,
  type UserProfile,
  type UserRole,
} from '../types/messmate';

const AUTH_MODE_KEY = 'messmate_session_provider';
let activeProvider: 'backend' | 'firebase' =
  typeof window !== 'undefined' && window.localStorage.getItem(AUTH_MODE_KEY) === 'firebase'
    ? 'firebase'
    : 'backend';

function setSessionProvider(mode: 'backend' | 'firebase' | null): void {
  activeProvider = mode || 'backend';
  if (typeof window === 'undefined') return;
  if (!mode) {
    window.localStorage.removeItem(AUTH_MODE_KEY);
  } else {
    window.localStorage.setItem(AUTH_MODE_KEY, mode);
  }
}

export function isUsingFirebaseWorkspace(): boolean {
  return activeProvider === 'firebase';
}

function isBackendUnavailableError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 404 || err.status === 502 || err.status === 503;
  }
  return err instanceof TypeError;
}

function clampStr(value: string | undefined, max: number): string {
  return (value ?? '').trim().slice(0, max);
}

// ---------------------------------------------------------------------------
// Workspace Mutation Pub/Sub (triggers immediate refresh across App.tsx)
// ---------------------------------------------------------------------------
type MutationListener = () => void;
const mutationListeners = new Set<MutationListener>();

export function subscribeWorkspaceMutations(cb: MutationListener): () => void {
  mutationListeners.add(cb);
  return () => {
    mutationListeners.delete(cb);
  };
}

export function notifyWorkspaceMutated(): void {
  mutationListeners.forEach((cb) => cb());
}

// ---------------------------------------------------------------------------
// User Serialization & Auth Endpoints
// ---------------------------------------------------------------------------
export interface RawBackendUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  profileImage?: string;
  role: UserRole;
  accountStatus?: string;
  preferredLanguage?: LanguageCode;
  emailVerified?: boolean;
  activeMessId?: string;
  messMemberships?: Array<{
    messId: string;
    messName?: string;
    messCode?: string;
    memberId?: string;
    role: UserRole;
  }>;
}

export function mapBackendUserToProfile(raw: RawBackendUser): UserProfile {
  const memberships: MessMembershipSummary[] = (raw.messMemberships || []).map((m) => ({
    messId: m.messId,
    messName: m.messName,
    messCode: m.messCode,
    memberId: m.memberId,
    role: m.role,
  }));
  const activeMembership =
    memberships.find((m) => m.messId === raw.activeMessId) || memberships[0];

  return {
    uid: raw.id,
    displayName: raw.name,
    email: raw.email,
    phone: raw.phone,
    role: activeMembership?.role || raw.role || 'member',
    messId: activeMembership?.messId || raw.activeMessId,
    memberId: activeMembership?.memberId,
    photoUrl: raw.profileImage,
    language: raw.preferredLanguage || 'en',
    setupComplete: memberships.length > 0,
    messMemberships: memberships,
  };
}

export async function loginWithPassword(
  identifier: string,
  password: string,
  portalMode: 'member' | 'admin' = 'member'
): Promise<UserProfile> {
  const cleanId = identifier.trim();
  try {
    const res = await apiFetch<{ accessToken: string; user: RawBackendUser }>('/api/auth/login', {
      method: 'POST',
      skipAuthRefresh: true,
      body: JSON.stringify({ identifier: cleanId, email: cleanId, password, portalMode }),
    });
    setAccessToken(res.accessToken);
    setSessionProvider('backend');
    return mapBackendUserToProfile(res.user);
  } catch (err) {
    if (!isBackendUnavailableError(err) || !cleanId.includes('@')) {
      throw err;
    }
    const { user } = await signInWithFirebaseEmailPassword(cleanId, password);
    try {
      const profile = await syncFirebaseUserSession(user, portalMode);
      setSessionProvider('firebase');
      return profile;
    } catch (fsErr) {
      await signOutFirebase();
      throw fsErr;
    }
  }
}

export async function loginWithGoogle(
  portalMode: 'member' | 'admin' = 'member'
): Promise<UserProfile> {
  const { user, idToken } = await signInWithGooglePopup();
  try {
    const res = await apiFetch<{ accessToken: string; user: RawBackendUser }>(
      '/api/auth/firebase-google',
      {
        method: 'POST',
        skipAuthRefresh: true,
        body: JSON.stringify({ idToken, portalMode }),
      }
    );
    setAccessToken(res.accessToken);
    setSessionProvider('backend');
    return mapBackendUserToProfile(res.user);
  } catch (err) {
    if (!isBackendUnavailableError(err)) {
      await signOutFirebase();
      throw err;
    }
    // Backend/MongoDB unavailable (e.g., static Netlify deploy or Atlas IP block) -> use Firebase Firestore directly
    try {
      const profile = await syncFirebaseUserSession(user, portalMode);
      setSessionProvider('firebase');
      return profile;
    } catch (fsErr) {
      await signOutFirebase();
      throw fsErr;
    }
  }
}

export async function registerUserAccount(params: {
  name: string;
  email: string;
  phone?: string;
  password: string;
  preferredLanguage?: LanguageCode;
}): Promise<{
  user?: UserProfile;
  requiresVerification?: boolean;
  email?: string;
  message?: string;
}> {
  try {
    const res = await apiFetch<{ accessToken: string; user: RawBackendUser }>(
      '/api/auth/register',
      {
        method: 'POST',
        skipAuthRefresh: true,
        body: JSON.stringify({
          name: clampStr(params.name, FIELD_LIMITS.DISPLAY_NAME_MAX),
          email: params.email.trim(),
          phone: clampStr(params.phone, FIELD_LIMITS.PHONE_MAX),
          password: params.password,
          preferredLanguage: params.preferredLanguage || 'en',
        }),
      }
    );
    setAccessToken(res.accessToken);
    setSessionProvider('backend');
    return { user: mapBackendUserToProfile(res.user) };
  } catch (err) {
    if (!isBackendUnavailableError(err)) {
      throw err;
    }
    const res = await registerWithFirebaseEmailPassword({
      name: clampStr(params.name, FIELD_LIMITS.DISPLAY_NAME_MAX),
      email: params.email.trim(),
      password: params.password,
    });
    return {
      requiresVerification: true,
      email: res.email,
      message: res.verificationSent
        ? `Account created for ${res.email}. Please check your inbox and click the verification link before signing in.`
        : `Account created for ${res.email}. Verify your email address and sign in.`,
    };
  }
}

export async function restoreSession(): Promise<UserProfile | null> {
  // 1. Check Firebase persistent local session first if provider was firebase, or try backend refresh cookie
  if (activeProvider === 'firebase') {
    const fbUser = await waitForInitialFirebaseUser();
    if (fbUser) {
      try {
        return await syncFirebaseUserSession(fbUser);
      } catch {
        // Fall through to backend attempt
      }
    }
  }

  const result = await refreshAccessToken();
  if (result?.user) {
    setSessionProvider('backend');
    return mapBackendUserToProfile(result.user as unknown as RawBackendUser);
  }

  // 2. Fallback: if user signed in via Google & backend is offline/static, keep them logged in via Firebase persistent session!
  const fbUser = await waitForInitialFirebaseUser();
  if (fbUser) {
    try {
      const idToken = await fbUser.getIdToken();
      try {
        const res = await apiFetch<{ accessToken: string; user: RawBackendUser }>(
          '/api/auth/firebase-google',
          {
            method: 'POST',
            skipAuthRefresh: true,
            body: JSON.stringify({ idToken, portalMode: 'member' }),
          }
        );
        setAccessToken(res.accessToken);
        setSessionProvider('backend');
        return mapBackendUserToProfile(res.user);
      } catch (err) {
        if (isBackendUnavailableError(err)) {
          const profile = await syncFirebaseUserSession(fbUser);
          setSessionProvider('firebase');
          return profile;
        }
      }
    } catch {
      return null;
    }
  }

  return null;
}

export async function fetchCurrentUser(): Promise<UserProfile> {
  if (activeProvider === 'firebase' && auth.currentUser) {
    return syncFirebaseUserSession(auth.currentUser);
  }
  const res = await apiFetch<{ user: RawBackendUser }>('/api/auth/me');
  return mapBackendUserToProfile(res.user);
}

export async function logoutSession(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', {
      method: 'POST',
      skipAuthRefresh: true,
      body: JSON.stringify({}),
    });
  } catch {
    // Ignore backend logout errors on offline/static deployments
  } finally {
    await signOutFirebase();
    setAccessToken(null);
    setSessionProvider(null);
  }
}

export async function requestPasswordResetEmail(email: string): Promise<{
  ok: boolean;
  message: string;
  devResetToken?: string;
}> {
  try {
    return await apiFetch('/api/auth/forgot-password', {
      method: 'POST',
      skipAuthRefresh: true,
      body: JSON.stringify({ email: email.trim() }),
    });
  } catch (err) {
    if (!isBackendUnavailableError(err)) {
      throw err;
    }
    await sendFirebasePasswordResetEmail(email.trim());
    return {
      ok: true,
      message:
        'If an account matches that email address, a password reset link has been sent to your inbox.',
    };
  }
}

export async function resetPasswordWithToken(
  token: string,
  newPassword: string
): Promise<{ ok: boolean; message: string }> {
  return apiFetch('/api/auth/reset-password', {
    method: 'POST',
    skipAuthRefresh: true,
    body: JSON.stringify({ token: token.trim(), newPassword }),
  });
}

export async function changeOwnPassword(
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; message: string }> {
  return apiFetch('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function updateUserLanguage(
  uid: string,
  language: LanguageCode
): Promise<UserProfile> {
  if (activeProvider === 'firebase') {
    return fsUpdateUserLanguage(uid, language);
  }
  const res = await apiFetch<{ user: RawBackendUser }>('/api/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify({ preferredLanguage: language }),
  });
  return mapBackendUserToProfile(res.user);
}

export async function switchActiveMessWorkspace(messId: string): Promise<UserProfile> {
  if (activeProvider === 'firebase' && auth.currentUser) {
    return fsSwitchActiveMessWorkspace(messId);
  }
  const res = await apiFetch<{ user: RawBackendUser }>('/api/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify({ activeMessId: messId }),
  });
  return mapBackendUserToProfile(res.user);
}

export async function updateOwnProfile(params: {
  uid: string;
  messId: string;
  memberId?: string;
  displayName: string;
  photoUrl?: string;
  phone?: string;
  address?: string;
  emergencyContact?: string;
}): Promise<UserProfile> {
  if (activeProvider === 'firebase') {
    const updated = await fsUpdateOwnProfile(params);
    notifyWorkspaceMutated();
    return updated;
  }
  const res = await apiFetch<{ user: RawBackendUser }>('/api/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify({
      name: clampStr(params.displayName, FIELD_LIMITS.DISPLAY_NAME_MAX),
      ...(params.phone !== undefined ? { phone: clampStr(params.phone, FIELD_LIMITS.PHONE_MAX) } : {}),
      ...(params.photoUrl ? { profileImage: clampStr(params.photoUrl, FIELD_LIMITS.PHOTO_URL_MAX) } : {}),
      ...(params.address !== undefined ? { address: clampStr(params.address, FIELD_LIMITS.ADDRESS_MAX) } : {}),
      ...(params.emergencyContact !== undefined
        ? { emergencyContact: clampStr(params.emergencyContact, FIELD_LIMITS.EMERGENCY_MAX) }
        : {}),
    }),
  });
  notifyWorkspaceMutated();
  return mapBackendUserToProfile(res.user);
}

// ---------------------------------------------------------------------------
// Mess Creation, Joining & Workspace Hydration
// ---------------------------------------------------------------------------
export async function createMessWorkspace(params: {
  messName: string;
  address?: string;
  contact?: string;
  currency: CurrencyCode;
  expenseAllocationRule: ExpenseAllocationRule;
  defaultFixedCharge: number;
  openingCashBalance?: number;
  phone: string;
  displayName: string;
}): Promise<{ messId: string; messCode: string; memberId: string }> {
  if (activeProvider === 'firebase') {
    const res = await fsCreateMessWorkspace(params);
    notifyWorkspaceMutated();
    return res;
  }
  const res = await apiFetch<{ messId: string; messCode: string; memberId: string }>(
    '/api/messes',
    {
      method: 'POST',
      body: JSON.stringify({
        name: clampStr(params.messName, FIELD_LIMITS.MESS_NAME_MAX),
        address: clampStr(params.address, FIELD_LIMITS.ADDRESS_MAX),
        contact: clampStr(params.contact || params.phone, 60),
        currency: params.currency,
        sharedExpenseAllocationRule: params.expenseAllocationRule,
        defaultFixedCharge: Math.max(0, Number(params.defaultFixedCharge) || 0),
        openingCashBalance: Number(params.openingCashBalance) || 0,
        phone: clampStr(params.phone, FIELD_LIMITS.PHONE_MAX),
        displayName: clampStr(params.displayName, FIELD_LIMITS.DISPLAY_NAME_MAX),
      }),
    }
  );
  notifyWorkspaceMutated();
  return res;
}

export async function joinExistingMess(params: {
  messId: string;
  displayName: string;
  phone: string;
}): Promise<{ messId: string; memberId: string }> {
  if (activeProvider === 'firebase') {
    const res = await fsJoinExistingMess(params);
    notifyWorkspaceMutated();
    return res;
  }
  const res = await apiFetch<{ messId: string; memberId: string }>('/api/messes/join', {
    method: 'POST',
    body: JSON.stringify({
      codeOrId: params.messId.trim(),
      displayName: clampStr(params.displayName, FIELD_LIMITS.DISPLAY_NAME_MAX),
      phone: clampStr(params.phone, FIELD_LIMITS.PHONE_MAX),
    }),
  });
  notifyWorkspaceMutated();
  return res;
}

export interface WorkspacePayload {
  role: UserRole;
  memberId?: string;
  workspace: MessWorkspace;
  members: MessMember[];
  meals: MealEntry[];
  marketPurchases: MarketPurchase[];
  deposits: DepositRecord[];
  expenses: SharedExpense[];
  notices: MessNotice[];
  marketDuties: MarketDuty[];
  monthClosures: MonthClosure[];
  activityLogs: ActivityLog[];
  notifications: AppNotification[];
  accessList: MessAccess[];
  financialSummary: ServerComputedMonthlyFinancialSummary;
}

interface BackendWorkspaceResponse {
  role: UserRole;
  memberId?: string;
  workspace: {
    id: string;
    name: string;
    address?: string;
    contact?: string;
    messCode?: string;
    ownerId: string;
    currency: CurrencyCode;
    expenseAllocationRule: ExpenseAllocationRule;
    defaultFixedCharge: number;
    openingCashBalance: number;
    mealSettings?: {
      allowDecimalMeals: boolean;
      maxMealsPerTypePerDay: number;
    };
  };
  members: Array<MessMember & { userId?: string }>;
  meals: MealEntry[];
  marketPurchases: MarketPurchase[];
  deposits: DepositRecord[];
  expenses: SharedExpense[];
  notices: MessNotice[];
  marketDuties: MarketDuty[];
  monthClosures: MonthClosure[];
  activityLogs: ActivityLog[];
  notifications: AppNotification[];
  accessList: Array<{
    userId: string;
    messId: string;
    role: UserRole;
    memberId?: string;
    displayName: string;
    email?: string;
    phone?: string;
    accountStatus?: string;
  }>;
  financialSummary: ServerComputedMonthlyFinancialSummary;
}

export async function fetchWorkspaceData(
  messId: string,
  month: string
): Promise<WorkspacePayload> {
  if (activeProvider === 'firebase') {
    return fsFetchWorkspaceData(messId, month);
  }
  const data = await apiFetch<BackendWorkspaceResponse>(
    `/api/messes/${messId}/workspace?month=${encodeURIComponent(month)}`
  );

  const workspace: MessWorkspace = {
    id: data.workspace.id,
    name: data.workspace.name,
    address: data.workspace.address,
    contact: data.workspace.contact,
    messCode: data.workspace.messCode,
    currency: data.workspace.currency || 'BDT',
    expenseAllocationRule: data.workspace.expenseAllocationRule || 'equal',
    defaultFixedCharge: Number(data.workspace.defaultFixedCharge) || 0,
    openingCashBalance: Number(data.workspace.openingCashBalance) || 0,
    ownerUid: data.workspace.ownerId,
    mealSettings: data.workspace.mealSettings,
  };

  const members: MessMember[] = (data.members || []).map((m) => ({
    ...m,
    linkedUid: m.userId || m.linkedUid,
  }));

  const accessList: MessAccess[] = (data.accessList || []).map((a) => ({
    uid: a.userId,
    userId: a.userId,
    messId: a.messId,
    role: a.role,
    memberId: a.memberId,
    displayName: a.displayName,
    email: a.email,
    phone: a.phone,
    accountStatus: a.accountStatus,
  }));

  return {
    role: data.role,
    memberId: data.memberId,
    workspace,
    members,
    meals: data.meals || [],
    marketPurchases: data.marketPurchases || [],
    deposits: data.deposits || [],
    expenses: data.expenses || [],
    notices: data.notices || [],
    marketDuties: data.marketDuties || [],
    monthClosures: data.monthClosures || [],
    activityLogs: data.activityLogs || [],
    notifications: data.notifications || [],
    accessList,
    financialSummary: data.financialSummary,
  };
}

// ---------------------------------------------------------------------------
// Member CRUD & Private Contacts
// ---------------------------------------------------------------------------
export async function getMemberPrivateContact(
  messId: string,
  memberId: string
): Promise<MemberPrivateContact | null> {
  if (activeProvider === 'firebase') {
    return fsGetMemberPrivateContact(messId, memberId);
  }
  try {
    const res = await apiFetch<{ members: MessMember[] }>(`/api/messes/${messId}/members`);
    const found = res.members.find((m) => m.id === memberId);
    if (!found) return null;
    return {
      messId,
      memberId,
      phone: found.phone || 'Not provided',
      email: found.email,
      address: found.address,
      emergencyContact: found.emergencyContact,
    };
  } catch {
    return null;
  }
}

export async function addMember(
  messId: string,
  uid: string,
  actorName: string,
  data: {
    memberCode: string;
    fullName: string;
    status: MemberStatus;
    role: UserRole;
    joiningDate: string;
    monthlyFixedCharge: number;
    previousBalance: number;
    otherIndividualCharges: number;
    photoUrl?: string;
    phone: string;
    email?: string;
    address?: string;
    emergencyContact?: string;
    notes?: string;
  }
): Promise<string> {
  if (activeProvider === 'firebase') {
    const id = await fsAddMember(messId, uid, actorName, data);
    notifyWorkspaceMutated();
    return id;
  }
  const backendRole = data.role === 'admin' || data.role === 'super_admin' ? 'owner' : data.role;
  const res = await apiFetch<{ member: { id: string } }>(`/api/messes/${messId}/members`, {
    method: 'POST',
    body: JSON.stringify({
      memberCode: clampStr(data.memberCode, FIELD_LIMITS.MEMBER_CODE_MAX),
      fullName: clampStr(data.fullName, FIELD_LIMITS.DISPLAY_NAME_MAX),
      status: data.status,
      role: backendRole,
      joiningDate: data.joiningDate,
      monthlyFixedCharge: Math.max(0, Number(data.monthlyFixedCharge) || 0),
      previousBalance: Number(data.previousBalance) || 0,
      otherIndividualCharges: Math.max(0, Number(data.otherIndividualCharges) || 0),
      ...(data.photoUrl ? { photoUrl: clampStr(data.photoUrl, FIELD_LIMITS.PHOTO_URL_MAX) } : {}),
      phone: clampStr(data.phone || 'Not provided', FIELD_LIMITS.PHONE_MAX),
      ...(data.email ? { email: clampStr(data.email, FIELD_LIMITS.EMAIL_MAX) } : {}),
      ...(data.address ? { address: clampStr(data.address, FIELD_LIMITS.ADDRESS_MAX) } : {}),
      ...(data.emergencyContact
        ? { emergencyContact: clampStr(data.emergencyContact, FIELD_LIMITS.EMERGENCY_MAX) }
        : {}),
      ...(data.notes ? { notes: clampStr(data.notes, FIELD_LIMITS.NOTES_MAX) } : {}),
    }),
  });
  notifyWorkspaceMutated();
  return res.member.id;
}

export async function updateMember(
  messId: string,
  memberId: string,
  data: {
    fullName?: string;
    status?: MemberStatus;
    role?: UserRole;
    joiningDate?: string;
    leavingDate?: string;
    monthlyFixedCharge?: number;
    previousBalance?: number;
    otherIndividualCharges?: number;
    photoUrl?: string;
    phone?: string;
    email?: string;
    address?: string;
    emergencyContact?: string;
    notes?: string;
  },
  isAdminUser: boolean,
  _actorUid?: string,
  _actorName?: string
): Promise<void> {
  const payload: Record<string, unknown> = {};
  if (data.fullName !== undefined) payload.fullName = clampStr(data.fullName, FIELD_LIMITS.DISPLAY_NAME_MAX);
  if (data.status !== undefined) payload.status = data.status;
  if (isAdminUser && data.role !== undefined) {
    payload.role =
      data.role === 'admin' || data.role === 'super_admin' ? 'owner' : data.role;
  }
  if (data.joiningDate !== undefined) payload.joiningDate = data.joiningDate;
  if (data.leavingDate !== undefined) payload.leavingDate = data.leavingDate;
  if (data.monthlyFixedCharge !== undefined) {
    payload.monthlyFixedCharge = Math.max(0, Number(data.monthlyFixedCharge) || 0);
  }
  if (data.previousBalance !== undefined) payload.previousBalance = Number(data.previousBalance) || 0;
  if (data.otherIndividualCharges !== undefined) {
    payload.otherIndividualCharges = Math.max(0, Number(data.otherIndividualCharges) || 0);
  }
  if (data.photoUrl !== undefined && data.photoUrl.trim()) {
    payload.photoUrl = clampStr(data.photoUrl, FIELD_LIMITS.PHOTO_URL_MAX);
  }
  if (data.phone !== undefined) payload.phone = clampStr(data.phone, FIELD_LIMITS.PHONE_MAX);
  if (data.email !== undefined) payload.email = clampStr(data.email, FIELD_LIMITS.EMAIL_MAX);
  if (data.address !== undefined) payload.address = clampStr(data.address, FIELD_LIMITS.ADDRESS_MAX);
  if (data.emergencyContact !== undefined) {
    payload.emergencyContact = clampStr(data.emergencyContact, FIELD_LIMITS.EMERGENCY_MAX);
  }
  if (data.notes !== undefined) payload.notes = clampStr(data.notes, FIELD_LIMITS.NOTES_MAX);

  if (activeProvider === 'firebase') {
    await fsUpdateMember(messId, memberId, data, isAdminUser);
    notifyWorkspaceMutated();
    return;
  }

  await apiFetch(`/api/messes/${messId}/members/${memberId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  notifyWorkspaceMutated();
}

export async function deactivateMember(
  messId: string,
  memberId: string,
  leavingDate?: string,
  notes?: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateMember(
      messId,
      memberId,
      { status: 'inactive', ...(leavingDate ? { leavingDate } : {}) },
      true
    );
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/members/${memberId}/deactivate`, {
    method: 'POST',
    body: JSON.stringify({ leavingDate, notes }),
  });
  notifyWorkspaceMutated();
}

export async function restoreMember(messId: string, memberId: string): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateMember(messId, memberId, { status: 'active' }, true);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/members/${memberId}/restore`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  notifyWorkspaceMutated();
}

export async function deleteMemberRecord(messId: string, memberId: string): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateMember(messId, memberId, { status: 'inactive' }, true);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/members/${memberId}`, {
    method: 'DELETE',
  });
  notifyWorkspaceMutated();
}

// ---------------------------------------------------------------------------
// Meal Entry CRUD & Locking
// ---------------------------------------------------------------------------
export async function upsertMealEntry(
  messId: string,
  uid: string,
  entry: {
    date: string;
    memberId: string;
    memberName: string;
    breakfast: number;
    lunch: number;
    dinner: number;
    guest: number;
    isLocked?: boolean;
    notes?: string;
  },
  _existingEntry?: MealEntry
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpsertMealEntry(messId, uid, entry);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/meals/upsert`, {
    method: 'PUT',
    body: JSON.stringify({
      date: entry.date,
      memberId: entry.memberId,
      breakfast: Math.max(0, Number(entry.breakfast) || 0),
      lunch: Math.max(0, Number(entry.lunch) || 0),
      dinner: Math.max(0, Number(entry.dinner) || 0),
      guest: Math.max(0, Number(entry.guest) || 0),
      isLocked: Boolean(entry.isLocked),
      notes: entry.notes ? clampStr(entry.notes, FIELD_LIMITS.MEAL_NOTES_MAX) : undefined,
    }),
  });
  notifyWorkspaceMutated();
}

export async function toggleMealLock(
  messId: string,
  mealId: string,
  isLocked: boolean
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsToggleMealLock(messId, mealId, isLocked);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/meals/${mealId}/lock`, {
    method: 'PATCH',
    body: JSON.stringify({ isLocked }),
  });
  notifyWorkspaceMutated();
}

export async function deleteMealEntry(messId: string, mealId: string): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsDeleteMealEntry(messId, mealId);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/meals/${mealId}`, {
    method: 'DELETE',
  });
  notifyWorkspaceMutated();
}

// ---------------------------------------------------------------------------
// Market Purchase CRUD & Approval
// ---------------------------------------------------------------------------
export async function saveMarketPurchase(
  messId: string,
  uid: string,
  data: {
    id?: string;
    date: string;
    productName: string;
    category: MarketCategory;
    quantity: number;
    unit: string;
    unitPrice: number;
    purchasedByMemberId: string;
    purchasedByName: string;
    paymentMethod: MarketPaymentMethod;
    receiptRef?: string;
    notes?: string;
  },
  _actorName?: string
): Promise<void> {
  const payload = {
    date: data.date,
    productName: clampStr(data.productName, FIELD_LIMITS.PRODUCT_NAME_MAX),
    category: data.category,
    quantity: Math.max(0.01, Number(data.quantity) || 1),
    unit: clampStr(data.unit, FIELD_LIMITS.UNIT_MAX),
    unitPrice: Math.max(0, Number(data.unitPrice) || 0),
    purchasedByMemberId: data.purchasedByMemberId,
    paymentMethod: data.paymentMethod,
    receiptRef: data.receiptRef ? clampStr(data.receiptRef, FIELD_LIMITS.RECEIPT_REF_MAX) : undefined,
    notes: data.notes ? clampStr(data.notes, FIELD_LIMITS.NOTES_MAX) : undefined,
  };

  if (activeProvider === 'firebase') {
    await fsSaveMarketPurchase(messId, uid, data);
    notifyWorkspaceMutated();
    return;
  }

  if (data.id) {
    await apiFetch(`/api/messes/${messId}/market-purchases/${data.id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  } else {
    await apiFetch(`/api/messes/${messId}/market-purchases`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  notifyWorkspaceMutated();
}

export async function updateMarketPurchaseApproval(
  messId: string,
  purchaseId: string,
  status: ExpenseApprovalStatus
): Promise<void> {
  if (activeProvider === 'firebase') {
    if (!auth.currentUser) throw new Error('Not signed in.');
    await fsUpdateMarketPurchaseApproval(messId, purchaseId, auth.currentUser.uid, status);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/market-purchases/${purchaseId}/approval`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
  notifyWorkspaceMutated();
}

export async function deleteMarketPurchase(messId: string, purchaseId: string): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsDeleteMarketPurchase(messId, purchaseId);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/market-purchases/${purchaseId}`, {
    method: 'DELETE',
  });
  notifyWorkspaceMutated();
}

// ---------------------------------------------------------------------------
// Deposit CRUD & Approval
// ---------------------------------------------------------------------------
export async function addDepositRecord(
  messId: string,
  uid: string,
  data: {
    date: string;
    memberId: string;
    memberName: string;
    amount: number;
    paymentMethod: DepositPaymentMethod;
    transactionRef?: string;
    receivedBy: string;
    notes?: string;
  }
): Promise<string> {
  if (activeProvider === 'firebase') {
    const receiptNumber = await fsAddDepositRecord(messId, uid, data);
    notifyWorkspaceMutated();
    return receiptNumber;
  }
  const res = await apiFetch<{ id: string; receiptNumber: string; status: string }>(
    `/api/messes/${messId}/deposits`,
    {
      method: 'POST',
      body: JSON.stringify({
        date: data.date,
        memberId: data.memberId,
        amount: Math.max(0.01, Number(data.amount) || 0),
        paymentMethod: data.paymentMethod,
        transactionRef: data.transactionRef
          ? clampStr(data.transactionRef, FIELD_LIMITS.TX_REF_MAX)
          : undefined,
        receivedBy: clampStr(data.receivedBy, FIELD_LIMITS.DISPLAY_NAME_MAX),
        notes: data.notes ? clampStr(data.notes, FIELD_LIMITS.NOTES_MAX) : undefined,
      }),
    }
  );
  notifyWorkspaceMutated();
  return res.receiptNumber;
}

export async function updateDepositRecord(
  messId: string,
  depositId: string,
  data: {
    date?: string;
    memberId?: string;
    amount?: number;
    paymentMethod?: DepositPaymentMethod;
    transactionRef?: string;
    receivedBy?: string;
    notes?: string;
  }
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateDepositRecord(messId, depositId, data);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/deposits/${depositId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      ...(data.date !== undefined ? { date: data.date } : {}),
      ...(data.memberId !== undefined ? { memberId: data.memberId } : {}),
      ...(data.amount !== undefined ? { amount: Math.max(0.01, Number(data.amount) || 0) } : {}),
      ...(data.paymentMethod !== undefined ? { paymentMethod: data.paymentMethod } : {}),
      ...(data.transactionRef !== undefined
        ? { transactionRef: clampStr(data.transactionRef, FIELD_LIMITS.TX_REF_MAX) }
        : {}),
      ...(data.receivedBy !== undefined
        ? { receivedBy: clampStr(data.receivedBy, FIELD_LIMITS.DISPLAY_NAME_MAX) }
        : {}),
      ...(data.notes !== undefined ? { notes: clampStr(data.notes, FIELD_LIMITS.NOTES_MAX) } : {}),
    }),
  });
  notifyWorkspaceMutated();
}

export async function updateDepositApproval(
  messId: string,
  depositId: string,
  status: ExpenseApprovalStatus,
  note?: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    if (!auth.currentUser) throw new Error('Not signed in.');
    await fsUpdateDepositApproval(messId, depositId, auth.currentUser.uid, status);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/deposits/${depositId}/approval`, {
    method: 'PATCH',
    body: JSON.stringify({ status, note }),
  });
  notifyWorkspaceMutated();
}

export async function deleteDepositRecord(messId: string, depositId: string): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsDeleteDepositRecord(messId, depositId);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/deposits/${depositId}`, {
    method: 'DELETE',
  });
  notifyWorkspaceMutated();
}

// ---------------------------------------------------------------------------
// Shared & Individual Expense CRUD & Approval
// ---------------------------------------------------------------------------
export async function addSharedExpense(
  messId: string,
  uid: string,
  data: {
    date: string;
    category: ExpenseCategory;
    amount: number;
    paidByMemberId: string;
    paidByName: string;
    description: string;
    receiptRef?: string;
    paymentMethod?: string;
    allocationType?: ExpenseAllocationType;
    sharedRuleOverride?: ExpenseAllocationRule;
    targetMemberId?: string;
    customAllocations?: CustomExpenseAllocation[];
    approvalStatus: ExpenseApprovalStatus;
  }
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsAddSharedExpense(messId, uid, data);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/expenses`, {
    method: 'POST',
    body: JSON.stringify({
      date: data.date,
      category: data.category,
      amount: Math.max(0.01, Number(data.amount) || 0),
      paidByMemberId: data.paidByMemberId,
      description: clampStr(data.description, FIELD_LIMITS.DESCRIPTION_MAX),
      receiptRef: data.receiptRef ? clampStr(data.receiptRef, FIELD_LIMITS.RECEIPT_REF_MAX) : undefined,
      paymentMethod: data.paymentMethod || 'Mess Fund',
      allocationType: data.allocationType || 'shared',
      sharedRuleOverride: data.sharedRuleOverride,
      targetMemberId: data.targetMemberId,
      customAllocations: data.customAllocations || [],
      approvalStatus: data.approvalStatus,
    }),
  });
  notifyWorkspaceMutated();
}

export async function updateSharedExpense(
  messId: string,
  expenseId: string,
  data: {
    date?: string;
    category?: ExpenseCategory;
    amount?: number;
    paidByMemberId?: string;
    paidByName?: string;
    description?: string;
    receiptRef?: string;
    paymentMethod?: string;
    allocationType?: ExpenseAllocationType;
    sharedRuleOverride?: ExpenseAllocationRule;
    targetMemberId?: string;
    customAllocations?: CustomExpenseAllocation[];
  }
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateSharedExpense(messId, expenseId, data);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/expenses/${expenseId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      ...(data.date !== undefined ? { date: data.date } : {}),
      ...(data.category !== undefined ? { category: data.category } : {}),
      ...(data.amount !== undefined ? { amount: Math.max(0.01, Number(data.amount) || 0) } : {}),
      ...(data.paidByMemberId !== undefined ? { paidByMemberId: data.paidByMemberId } : {}),
      ...(data.description !== undefined
        ? { description: clampStr(data.description, FIELD_LIMITS.DESCRIPTION_MAX) }
        : {}),
      ...(data.receiptRef !== undefined
        ? { receiptRef: clampStr(data.receiptRef, FIELD_LIMITS.RECEIPT_REF_MAX) }
        : {}),
      ...(data.paymentMethod !== undefined ? { paymentMethod: data.paymentMethod } : {}),
      ...(data.allocationType !== undefined ? { allocationType: data.allocationType } : {}),
      ...(data.sharedRuleOverride !== undefined ? { sharedRuleOverride: data.sharedRuleOverride } : {}),
      ...(data.targetMemberId !== undefined ? { targetMemberId: data.targetMemberId } : {}),
      ...(data.customAllocations !== undefined ? { customAllocations: data.customAllocations } : {}),
    }),
  });
  notifyWorkspaceMutated();
}

export async function updateExpenseApproval(
  messId: string,
  expenseId: string,
  uid: string,
  approvalStatus: ExpenseApprovalStatus,
  _actorName?: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateExpenseApproval(messId, expenseId, uid, approvalStatus);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/expenses/${expenseId}/approval`, {
    method: 'PATCH',
    body: JSON.stringify({ approvalStatus }),
  });
  notifyWorkspaceMutated();
}

export async function deleteSharedExpense(messId: string, expenseId: string): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsDeleteSharedExpense(messId, expenseId);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/expenses/${expenseId}`, {
    method: 'DELETE',
  });
  notifyWorkspaceMutated();
}

export async function fetchMemberHistory(
  messId: string,
  memberId: string,
  month?: string
): Promise<Record<string, unknown>> {
  if (activeProvider === 'firebase') {
    const ws = await fsFetchWorkspaceData(messId, month || new Date().toISOString().slice(0, 7));
    return {
      meals: ws.meals.filter((m) => m.memberId === memberId),
      deposits: ws.deposits.filter((d) => d.memberId === memberId),
      expenses: ws.expenses.filter((e) => e.paidByMemberId === memberId),
    };
  }
  const query = month ? `?month=${encodeURIComponent(month)}` : '';
  return apiFetch(`/api/messes/${messId}/members/${memberId}/history${query}`);
}

// ---------------------------------------------------------------------------
// Notices
// ---------------------------------------------------------------------------
export async function saveMessNotice(
  messId: string,
  uid: string,
  _actorName: string,
  data: {
    id?: string;
    title: string;
    message: string;
    type: NoticeType;
    dueDate?: string;
    expiresAt?: string;
    targetMemberId?: string;
    targetMemberName?: string;
    amountDue?: number;
  }
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsSaveMessNotice(messId, uid, data);
    notifyWorkspaceMutated();
    return;
  }
  const payload = {
    title: clampStr(data.title, FIELD_LIMITS.TITLE_MAX),
    message: clampStr(data.message, FIELD_LIMITS.MESSAGE_MAX),
    type: data.type,
    dueDate: data.dueDate || undefined,
    expiresAt: data.expiresAt || undefined,
    targetMemberId: data.targetMemberId || undefined,
    targetMemberName: data.targetMemberName
      ? clampStr(data.targetMemberName, FIELD_LIMITS.DISPLAY_NAME_MAX)
      : undefined,
    amountDue: data.amountDue !== undefined && data.amountDue > 0 ? Number(data.amountDue) : undefined,
  };

  if (data.id) {
    await apiFetch(`/api/messes/${messId}/notices/${data.id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  } else {
    await apiFetch(`/api/messes/${messId}/notices`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  notifyWorkspaceMutated();
}

export async function toggleNoticeResolved(
  messId: string,
  noticeId: string,
  isResolved: boolean
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsToggleNoticeResolved(messId, noticeId, isResolved);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/notices/${noticeId}/resolve`, {
    method: 'PATCH',
    body: JSON.stringify({ isResolved }),
  });
  notifyWorkspaceMutated();
}

export async function deleteMessNotice(messId: string, noticeId: string): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsDeleteMessNotice(messId, noticeId);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/notices/${noticeId}`, {
    method: 'DELETE',
  });
  notifyWorkspaceMutated();
}

// ---------------------------------------------------------------------------
// Market Duty Management
// ---------------------------------------------------------------------------
export async function saveMarketDuty(
  messId: string,
  uid: string,
  _actorName: string,
  data: {
    id?: string;
    date: string;
    assignedMemberId: string;
    assignedMemberName: string;
    status: MarketDutyStatus;
    notes?: string;
    sendNotification?: boolean;
  }
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsSaveMarketDuty(messId, uid, data);
    notifyWorkspaceMutated();
    return;
  }
  const payload = {
    date: data.date,
    assignedMemberId: data.assignedMemberId,
    status: data.status,
    notes: data.notes ? clampStr(data.notes, FIELD_LIMITS.NOTES_MAX) : undefined,
    sendNotification: Boolean(data.sendNotification),
  };

  if (data.id) {
    await apiFetch(`/api/messes/${messId}/market-duties/${data.id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  } else {
    await apiFetch(`/api/messes/${messId}/market-duties`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  notifyWorkspaceMutated();
}

export async function updateMarketDutyStatus(
  messId: string,
  dutyId: string,
  status: MarketDutyStatus,
  _actorUid?: string,
  _actorName?: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateMarketDutyStatus(messId, dutyId, status);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/market-duties/${dutyId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
  notifyWorkspaceMutated();
}

export async function deleteMarketDuty(messId: string, dutyId: string): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsDeleteMarketDuty(messId, dutyId);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/market-duties/${dutyId}`, {
    method: 'DELETE',
  });
  notifyWorkspaceMutated();
}

// ---------------------------------------------------------------------------
// Monthly Closing, Settings, User Access & Notifications
// ---------------------------------------------------------------------------
export async function setMonthLock(
  messId: string,
  month: string,
  uid: string,
  isLocked: boolean,
  notes?: string,
  _snapshot?: unknown,
  _actorName?: string,
  zeroMealOverrideApproved = false
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsSetMonthLock(messId, month, uid, isLocked, notes);
    notifyWorkspaceMutated();
    return;
  }
  if (isLocked) {
    await apiFetch(`/api/messes/${messId}/monthly-closing/finalize`, {
      method: 'POST',
      body: JSON.stringify({
        month,
        notes: notes ? clampStr(notes, FIELD_LIMITS.NOTES_MAX) : undefined,
        zeroMealOverrideApproved,
      }),
    });
  } else {
    await apiFetch(`/api/messes/${messId}/monthly-closing/reopen`, {
      method: 'POST',
      body: JSON.stringify({
        month,
        notes: notes ? clampStr(notes, FIELD_LIMITS.NOTES_MAX) : undefined,
      }),
    });
  }
  notifyWorkspaceMutated();
}

export async function updateMessWorkspaceSettings(
  messId: string,
  data: {
    name?: string;
    address?: string;
    contact?: string;
    currency?: CurrencyCode;
    expenseAllocationRule?: ExpenseAllocationRule;
    defaultFixedCharge?: number;
    openingCashBalance?: number;
  },
  _actorUid?: string,
  _actorName?: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateMessWorkspaceSettings(messId, data);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/settings`, {
    method: 'PATCH',
    body: JSON.stringify({
      ...(data.name !== undefined ? { name: clampStr(data.name, FIELD_LIMITS.MESS_NAME_MAX) } : {}),
      ...(data.address !== undefined ? { address: clampStr(data.address, FIELD_LIMITS.ADDRESS_MAX) } : {}),
      ...(data.contact !== undefined ? { contact: clampStr(data.contact, 60) } : {}),
      ...(data.currency !== undefined ? { currency: data.currency } : {}),
      ...(data.expenseAllocationRule !== undefined
        ? { sharedExpenseAllocationRule: data.expenseAllocationRule }
        : {}),
      ...(data.defaultFixedCharge !== undefined
        ? { defaultFixedCharge: Math.max(0, Number(data.defaultFixedCharge) || 0) }
        : {}),
      ...(data.openingCashBalance !== undefined
        ? { openingCashBalance: Number(data.openingCashBalance) || 0 }
        : {}),
    }),
  });
  notifyWorkspaceMutated();
}

export async function updateAccessRole(
  messId: string,
  targetUid: string,
  role: UserRole,
  _actorUid?: string,
  _actorName?: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateAccessRole(messId, targetUid, role);
    notifyWorkspaceMutated();
    return;
  }
  const backendRole = role === 'admin' || role === 'super_admin' ? 'owner' : role;
  await apiFetch(`/api/messes/${messId}/users/${targetUid}/role`, {
    method: 'PATCH',
    body: JSON.stringify({ role: backendRole }),
  });
  notifyWorkspaceMutated();
}

export async function linkAccessToMember(
  messId: string,
  targetUid: string,
  memberId: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsLinkAccessToMember(messId, targetUid, memberId);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/users/${targetUid}/link-member`, {
    method: 'PATCH',
    body: JSON.stringify({ memberId }),
  });
  notifyWorkspaceMutated();
}

export async function removeAccessUser(
  messId: string,
  targetUid: string,
  _actorUid?: string,
  _actorName?: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsRemoveAccessUser(messId, targetUid);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/users/${targetUid}`, {
    method: 'DELETE',
  });
  notifyWorkspaceMutated();
}

export async function markAllNotificationsRead(messId: string): Promise<void> {
  if (activeProvider === 'firebase') return;
  await apiFetch(`/api/messes/${messId}/notifications/read-all`, {
    method: 'PATCH',
    body: JSON.stringify({}),
  });
  notifyWorkspaceMutated();
}

export async function markNotificationRead(
  messId: string,
  notificationId: string
): Promise<void> {
  if (activeProvider === 'firebase') return;
  await apiFetch(`/api/messes/${messId}/notifications/${notificationId}/read`, {
    method: 'PATCH',
    body: JSON.stringify({}),
  });
  notifyWorkspaceMutated();
}

export async function fetchMonthlyClosingPreview(
  messId: string,
  month: string
): Promise<MonthlyClosingPreview> {
  if (activeProvider === 'firebase') {
    return fsFetchMonthlyClosingPreview(messId, month);
  }
  return apiFetch<MonthlyClosingPreview>(`/api/messes/${messId}/monthly-closing/preview`, {
    method: 'POST',
    body: JSON.stringify({ month }),
  });
}

export async function fetchMessLedger(
  messId: string,
  month: string
): Promise<{
  entries: LedgerEntry[];
  summary: { totalDebit: number; totalCredit: number; entryCount: number };
}> {
  if (activeProvider === 'firebase') {
    return fsFetchMessLedger(messId, month);
  }
  return apiFetch(`/api/messes/${messId}/ledger?month=${encodeURIComponent(month)}`);
}

export async function postLedgerCorrection(
  messId: string,
  payload: {
    month: string;
    date: string;
    memberId?: string;
    debit: number;
    credit: number;
    description: string;
    reference?: string;
    reversalOfTransactionId?: string;
  }
): Promise<{ entry: LedgerEntry }> {
  if (activeProvider === 'firebase') {
    throw new Error('Manual ledger correction entries require the MongoDB backend.');
  }
  const res = await apiFetch<{ entry: LedgerEntry }>(`/api/messes/${messId}/ledger/correction`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  notifyWorkspaceMutated();
  return res;
}

// ---------------------------------------------------------------------------
// Mess Food & Dining Feedback Chatbox + Good/Bad Reviews
// ---------------------------------------------------------------------------
export async function fetchMessFeedbacks(messId: string): Promise<MessFeedbackItem[]> {
  if (activeProvider === 'firebase') {
    return fsFetchMessFeedbacks(messId);
  }
  const res = await apiFetch<{ feedbacks: MessFeedbackItem[] }>(`/api/messes/${messId}/feedback`);
  return res.feedbacks || [];
}

export async function submitMessFeedback(
  messId: string,
  uid: string,
  data: {
    authorMemberId?: string;
    authorName: string;
    authorRole: UserRole;
    authorPhotoUrl?: string;
    rating: FeedbackRating;
    category: FeedbackCategory;
    message: string;
  }
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsCreateMessFeedback(messId, uid, data);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/feedback`, {
    method: 'POST',
    body: JSON.stringify({
      rating: data.rating,
      category: data.category,
      message: clampStr(data.message, 500),
    }),
  });
  notifyWorkspaceMutated();
}

export async function replyToMessFeedback(
  messId: string,
  feedbackId: string,
  reply: {
    senderUid: string;
    senderName: string;
    senderRole: UserRole;
    message: string;
  }
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsReplyMessFeedback(messId, feedbackId, reply);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/feedback/${feedbackId}/replies`, {
    method: 'POST',
    body: JSON.stringify({ message: clampStr(reply.message, 500) }),
  });
  notifyWorkspaceMutated();
}

export async function updateMessFeedbackStatus(
  messId: string,
  feedbackId: string,
  status: 'open' | 'resolved'
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateMessFeedbackStatus(messId, feedbackId, status);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/feedback/${feedbackId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
  notifyWorkspaceMutated();
}

export async function deleteMessFeedback(
  messId: string,
  feedbackId: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsDeleteMessFeedback(messId, feedbackId);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/feedback/${feedbackId}`, {
    method: 'DELETE',
  });
  notifyWorkspaceMutated();
}

// ---------------------------------------------------------------------------
// Manager Role Requests & Admin Approval
// ---------------------------------------------------------------------------
export async function fetchManagerRequests(
  messId: string,
  isAdminOrOwner: boolean
): Promise<ManagerRequest[]> {
  if (activeProvider === 'firebase') {
    return fsFetchManagerRequests(messId, isAdminOrOwner);
  }
  const res = await apiFetch<{ requests: ManagerRequest[] }>(
    `/api/messes/${messId}/manager-requests`
  );
  return res.requests || [];
}

export async function submitManagerRequest(
  messId: string,
  uid: string,
  data: {
    applicantMemberId?: string;
    fullName: string;
    phone: string;
    email: string;
    reason?: string;
    password?: string;
  }
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsSubmitManagerRequest(messId, uid, data);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/manager-requests`, {
    method: 'POST',
    body: JSON.stringify({
      fullName: clampStr(data.fullName, FIELD_LIMITS.DISPLAY_NAME_MAX),
      phone: clampStr(data.phone, FIELD_LIMITS.PHONE_MAX),
      email: clampStr(data.email.toLowerCase(), FIELD_LIMITS.EMAIL_MAX),
      reason: clampStr(data.reason, 400),
      ...(data.password?.trim() ? { password: data.password } : {}),
    }),
  });
  notifyWorkspaceMutated();
}

export async function approveManagerRequest(
  messId: string,
  request: ManagerRequest,
  reviewerUid: string,
  reviewNote?: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsReviewManagerRequest(messId, request, reviewerUid, 'approved', reviewNote);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/manager-requests/${request.id}/approve`, {
    method: 'POST',
    body: JSON.stringify({ reviewNote: clampStr(reviewNote, 300) }),
  });
  notifyWorkspaceMutated();
}

export async function rejectManagerRequest(
  messId: string,
  request: ManagerRequest,
  reviewerUid: string,
  reviewNote?: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsReviewManagerRequest(messId, request, reviewerUid, 'rejected', reviewNote);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/messes/${messId}/manager-requests/${request.id}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reviewNote: clampStr(reviewNote, 300) }),
  });
  notifyWorkspaceMutated();
}

export async function createWorkspaceUserWithEmailPassword(
  messId: string,
  actorUid: string,
  actorName: string,
  data: {
    name: string;
    email: string;
    password: string;
    phone?: string;
    role: 'owner' | 'manager' | 'member';
    createMemberRecord?: boolean;
  }
): Promise<{ verificationSent?: boolean }> {
  if (activeProvider === 'firebase') {
    const res = await fsCreateWorkspaceUser(messId, actorUid, actorName, data);
    notifyWorkspaceMutated();
    return { verificationSent: res.verificationSent };
  }
  await apiFetch(`/api/messes/${messId}/users`, {
    method: 'POST',
    body: JSON.stringify({
      name: clampStr(data.name, FIELD_LIMITS.DISPLAY_NAME_MAX),
      email: clampStr(data.email.toLowerCase(), FIELD_LIMITS.EMAIL_MAX),
      password: data.password,
      phone: clampStr(data.phone, FIELD_LIMITS.PHONE_MAX),
      role: data.role,
      createMemberRecord: data.createMemberRecord !== false,
    }),
  });
  notifyWorkspaceMutated();
  return { verificationSent: false };
}

// ---------------------------------------------------------------------------
// Protected Admin Panel Overview, User Management & Credential Rotation
// ---------------------------------------------------------------------------
export async function fetchAdminOverview(messId: string): Promise<AdminOverviewResponse> {
  if (activeProvider === 'firebase') {
    return fsFetchAdminOverview(messId);
  }
  return apiFetch<AdminOverviewResponse>('/api/admin/overview');
}

export async function updateAdminUserStatus(
  userId: string,
  accountStatus: AccountStatus
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateUserAccountStatus(userId, accountStatus);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/admin/users/${userId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ accountStatus }),
  });
  notifyWorkspaceMutated();
}

export async function updateAdminUserRole(
  messId: string,
  userId: string,
  role: 'member' | 'manager'
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsUpdateUserRoleInDefaultMess(messId, userId, role);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/admin/users/${userId}/role`, {
    method: 'PATCH',
    body: JSON.stringify({ role }),
  });
  notifyWorkspaceMutated();
}

export async function approveAdminManagerRequest(
  messId: string,
  request: ManagerRequest,
  reviewerUid: string,
  reviewNote?: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsReviewManagerRequest(messId, request, reviewerUid, 'approved', reviewNote);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/admin/manager-requests/${request.id}/approve`, {
    method: 'POST',
    body: JSON.stringify({ reviewNote: clampStr(reviewNote, 300) }),
  });
  notifyWorkspaceMutated();
}

export async function rejectAdminManagerRequest(
  messId: string,
  request: ManagerRequest,
  reviewerUid: string,
  reviewNote?: string
): Promise<void> {
  if (activeProvider === 'firebase') {
    await fsReviewManagerRequest(messId, request, reviewerUid, 'rejected', reviewNote);
    notifyWorkspaceMutated();
    return;
  }
  await apiFetch(`/api/admin/manager-requests/${request.id}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reviewNote: clampStr(reviewNote, 300) }),
  });
  notifyWorkspaceMutated();
}

export async function updateAdminCredentials(
  messId: string,
  params: {
    currentPassword?: string;
    newEmail: string;
    newPassword: string;
  }
): Promise<{
  adminEmail: string;
  user?: UserProfile;
  requiresReauth?: boolean;
  verificationSent?: boolean;
}> {
  if (activeProvider === 'firebase') {
    const res = await fsChangeFirebaseAdminCredentials(messId, {
      newEmail: params.newEmail,
      newPassword: params.newPassword,
    });
    await signOutFirebase();
    setAccessToken(null);
    setSessionProvider(null);
    return {
      adminEmail: res.newEmail,
      requiresReauth: true,
      verificationSent: res.verificationSent,
    };
  }

  const res = await apiFetch<{
    ok: boolean;
    adminEmail: string;
    accessToken: string;
    user: RawBackendUser;
  }>('/api/admin/credentials', {
    method: 'POST',
    body: JSON.stringify({
      currentPassword: params.currentPassword || '',
      newEmail: params.newEmail.trim().toLowerCase(),
      newPassword: params.newPassword,
    }),
  });
  setAccessToken(res.accessToken);
  notifyWorkspaceMutated();
  return {
    adminEmail: res.adminEmail,
    user: mapBackendUserToProfile(res.user),
    requiresReauth: false,
  };
}

export async function transferAdminOwnership(
  messId: string,
  params: {
    targetUserId: string;
    currentPassword?: string;
    confirmPhrase: 'TRANSFER';
  }
): Promise<{
  transferredToEmail: string;
  transferredToName: string;
}> {
  if (activeProvider === 'firebase') {
    const res = await fsTransferFirebaseAdminOwnership(messId, params.targetUserId);
    await signOutFirebase();
    setAccessToken(null);
    setSessionProvider(null);
    return res;
  }

  const res = await apiFetch<{
    ok: boolean;
    transferredToEmail: string;
    transferredToName: string;
  }>('/api/admin/transfer-ownership', {
    method: 'POST',
    body: JSON.stringify({
      targetUserId: params.targetUserId,
      currentPassword: params.currentPassword || '',
      confirmPhrase: params.confirmPhrase,
    }),
  });
  await signOutFirebase();
  setAccessToken(null);
  setSessionProvider(null);
  return {
    transferredToEmail: res.transferredToEmail,
    transferredToName: res.transferredToName,
  };
}
