import { type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  createFirebaseUserWithEmailPassword,
  db,
  getAdminAuthConfigIfAuthorized,
  grantFirebaseAdminAccess,
  handleFirestoreError,
  isFirebaseAdminDocPresent,
  OperationType,
} from '../firebase';
import {
  FIELD_LIMITS,
  type AccountStatus,
  type ActivityLog,
  type AdminOverviewResponse,
  type AdminOverviewUser,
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
  type ManagerRequestStatus,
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
  type MessFeedbackReply,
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
import { computeMonthlyFinancialSummary } from '../utils/calculations';

function clampStr(value: string | undefined, max: number): string {
  return (value ?? '').trim().slice(0, max);
}

function generateId(prefix = 'rec'): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function generateMessCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'MM-';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export async function isVerifiedFirebaseAdmin(user: User): Promise<boolean> {
  if (!user.email || !user.emailVerified) return false;
  const cleanEmail = user.email.trim().toLowerCase();

  const authConfig = await getAdminAuthConfigIfAuthorized();
  if (authConfig.exists) {
    if (authConfig.permissionDenied || !authConfig.data) return false;
    return (
      authConfig.data.activeAdminUid === user.uid &&
      authConfig.data.activeAdminEmail === cleanEmail
    );
  }

  // First-time setup before /appConfig/adminAuth exists:
  // Rules allow ONLY the bootstrapped admin UID/email to claim/initialize adminAuth.
  const hasAdminDoc = await isFirebaseAdminDocPresent(user.uid);
  try {
    await setDoc(doc(db, 'appConfig', 'adminAuth'), {
      activeAdminEmail: cleanEmail,
      activeAdminUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    if (!hasAdminDoc) {
      await grantFirebaseAdminAccess(user.uid, cleanEmail).catch(() => undefined);
    }
    return true;
  } catch {
    return hasAdminDoc;
  }
}

async function ensureDefaultFirestoreWorkspaceMembership(
  user: User,
  displayName: string,
  isGlobalAdmin: boolean,
  profileData: Record<string, unknown>
): Promise<{
  messId: string;
  memberId?: string;
  role: UserRole;
  messMemberships: MessMembershipSummary[];
}> {
  const existingMessId = typeof profileData.messId === 'string' ? profileData.messId : undefined;
  const existingMemberId = typeof profileData.memberId === 'string' ? profileData.memberId : undefined;
  const targetRoleForUser: UserRole = isGlobalAdmin ? 'admin' : 'member';

  if (existingMessId) {
    try {
      const [messSnap, accessSnap] = await Promise.all([
        getDoc(doc(db, 'messes', existingMessId)),
        getDoc(doc(db, 'messes', existingMessId, 'access', user.uid)),
      ]);
      if (messSnap.exists() && accessSnap.exists()) {
        const acc = accessSnap.data() as Partial<MessAccess>;
        let resolvedRole: UserRole = isGlobalAdmin ? 'admin' : (acc.role || 'member');
        if (isGlobalAdmin && acc.role !== 'admin') {
          await updateDoc(doc(db, 'messes', existingMessId, 'access', user.uid), {
            role: 'admin',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
          resolvedRole = 'admin';
        }
        const memberId = acc.memberId || existingMemberId;
        return {
          messId: existingMessId,
          memberId,
          role: resolvedRole,
          messMemberships: [
            {
              messId: existingMessId,
              messName: String(messSnap.data()?.name || 'MessMate'),
              messCode: String(messSnap.data()?.messCode || ''),
              memberId,
              role: resolvedRole,
            },
          ],
        };
      }
    } catch {
      // Fall through to attach to defaultMess
    }
  }

  let targetMessId = '';
  let messName = 'MessMate';
  let messCode = '';
  let defaultFixedCharge = 0;

  const defaultMessRef = doc(db, 'appConfig', 'defaultMess');
  const defaultMessSnap = await getDoc(defaultMessRef).catch(() => null);

  if (defaultMessSnap && defaultMessSnap.exists()) {
    const dData = defaultMessSnap.data() as { messId?: string; messName?: string; messCode?: string };
    if (dData.messId) {
      targetMessId = dData.messId;
      messName = String(dData.messName || 'MessMate');
      messCode = String(dData.messCode || '');
      const mSnap = await getDoc(doc(db, 'messes', targetMessId)).catch(() => null);
      if (mSnap?.exists()) {
        messName = String(mSnap.data()?.name || messName);
        messCode = String(mSnap.data()?.messCode || messCode);
        defaultFixedCharge = Number(mSnap.data()?.defaultFixedCharge) || 0;
      }
    }
  }

  if (!targetMessId) {
    targetMessId = generateId('mess');
    messCode = generateMessCode();
    const step1 = writeBatch(db);
    step1.set(doc(db, 'messes', targetMessId), {
      name: messName,
      address: '',
      messCode,
      currency: 'BDT',
      expenseAllocationRule: 'equal',
      defaultFixedCharge: 0,
      openingCashBalance: 0,
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    step1.set(doc(db, 'messCodes', messCode), {
      messId: targetMessId,
      messCode,
      ownerUid: user.uid,
      defaultFixedCharge: 0,
    });
    step1.set(defaultMessRef, {
      messId: targetMessId,
      messName,
      messCode,
      updatedAt: serverTimestamp(),
    });
    await step1.commit();
  }

  const accessRef = doc(db, 'messes', targetMessId, 'access', user.uid);
  const existingAccess = await getDoc(accessRef).catch(() => null);
  if (existingAccess && existingAccess.exists()) {
    const accData = existingAccess.data() as Partial<MessAccess>;
    const resolvedRole: UserRole = isGlobalAdmin ? 'admin' : (accData.role || 'member');
    await updateDoc(doc(db, 'users', user.uid), {
      messId: targetMessId,
      ...(accData.memberId ? { memberId: accData.memberId } : {}),
      setupComplete: true,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);

    return {
      messId: targetMessId,
      memberId: accData.memberId,
      role: resolvedRole,
      messMemberships: [
        {
          messId: targetMessId,
          messName,
          messCode,
          memberId: accData.memberId,
          role: resolvedRole,
        },
      ],
    };
  }

  const memberId = generateId('mem');
  const today = new Date().toISOString().slice(0, 10);
  const memberCode = `M${Math.floor(100 + Math.random() * 900)}`;

  const attachBatch1 = writeBatch(db);
  attachBatch1.set(accessRef, {
    uid: user.uid,
    messId: targetMessId,
    role: targetRoleForUser,
    memberId,
    displayName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  attachBatch1.set(doc(db, 'messes', targetMessId, 'members', memberId), {
    messId: targetMessId,
    memberCode,
    fullName: displayName,
    status: 'active',
    role: targetRoleForUser,
    linkedUid: user.uid,
    joiningDate: today,
    monthlyFixedCharge: defaultFixedCharge,
    previousBalance: 0,
    otherIndividualCharges: 0,
    ...(user.photoURL ? { photoUrl: clampStr(user.photoURL, FIELD_LIMITS.PHOTO_URL_MAX) } : {}),
    createdByUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await attachBatch1.commit();

  const attachBatch2 = writeBatch(db);
  attachBatch2.set(doc(db, 'messes', targetMessId, 'members', memberId, 'private', 'contact'), {
    messId: targetMessId,
    memberId,
    email: clampStr((user.email || '').toLowerCase(), FIELD_LIMITS.EMAIL_MAX),
    phone: clampStr(user.phoneNumber || 'Not provided', FIELD_LIMITS.PHONE_MAX),
    updatedAt: serverTimestamp(),
  });
  attachBatch2.update(doc(db, 'users', user.uid), {
    messId: targetMessId,
    memberId,
    setupComplete: true,
    updatedAt: serverTimestamp(),
  });
  await attachBatch2.commit();

  return {
    messId: targetMessId,
    memberId,
    role: targetRoleForUser,
    messMemberships: [
      {
        messId: targetMessId,
        messName,
        messCode,
        memberId,
        role: targetRoleForUser,
      },
    ],
  };
}

export async function syncFirebaseUserSession(
  user: User,
  portalMode?: 'member' | 'admin'
): Promise<UserProfile> {
  if (!user.email || !user.emailVerified) {
    throw new Error('A verified email address is required.');
  }

  const userRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users', user.uid, 'private', 'info');
  const isGlobalAdmin = await isVerifiedFirebaseAdmin(user);

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
  }

  let profileData: Record<string, unknown>;
  const fallbackName = clampStr(
    user.displayName || user.email.split('@')[0] || 'MessMate User',
    FIELD_LIMITS.DISPLAY_NAME_MAX
  );

  if (!existingSnap.exists()) {
    const initialRole: UserRole = isGlobalAdmin ? 'admin' : 'member';
    profileData = {
      uid: user.uid,
      displayName: fallbackName,
      role: initialRole,
      accountStatus: 'active',
      ...(user.photoURL ? { photoUrl: clampStr(user.photoURL, FIELD_LIMITS.PHOTO_URL_MAX) } : {}),
      language: 'en',
      setupComplete: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(userRef, profileData);
      await setDoc(privateRef, {
        uid: user.uid,
        email: clampStr(user.email.toLowerCase(), FIELD_LIMITS.EMAIL_MAX),
        ...(user.phoneNumber ? { phone: clampStr(user.phoneNumber, FIELD_LIMITS.PHONE_MAX) } : {}),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}`);
    }
  } else {
    profileData = existingSnap.data() as Record<string, unknown>;
  }

  const accountStatus =
    typeof profileData.accountStatus === 'string'
      ? (profileData.accountStatus as AccountStatus)
      : 'active';

  if (accountStatus !== 'active' && !isGlobalAdmin) {
    throw new Error(
      accountStatus === 'suspended'
        ? 'Your account has been suspended by Admin.'
        : 'Your account is currently inactive. Contact Admin.'
    );
  }

  let privateData: Record<string, unknown> = {};
  try {
    const privSnap = await getDoc(privateRef);
    if (privSnap.exists()) {
      privateData = privSnap.data() as Record<string, unknown>;
    }
  } catch {
    // Ignore private read if unavailable
  }

  const displayName = String(profileData.displayName || fallbackName);
  const membership = await ensureDefaultFirestoreWorkspaceMembership(
    user,
    displayName,
    isGlobalAdmin,
    profileData
  );

  const resolvedRole: UserRole = isGlobalAdmin ? 'admin' : membership.role;

  if (portalMode === 'admin') {
    const allowed =
      isGlobalAdmin ||
      resolvedRole === 'admin' ||
      resolvedRole === 'owner' ||
      resolvedRole === 'super_admin';
    if (!allowed) {
      throw new Error(
        'Admin Panel access denied: only authorized Admin accounts can access /admin.'
      );
    }
  }

  return {
    uid: user.uid,
    displayName,
    email: String(privateData.email || user.email),
    phone: typeof privateData.phone === 'string' ? privateData.phone : undefined,
    address: typeof privateData.address === 'string' ? privateData.address : undefined,
    emergencyContact:
      typeof privateData.emergencyContact === 'string' ? privateData.emergencyContact : undefined,
    role: resolvedRole,
    accountStatus,
    messId: membership.messId,
    memberId: membership.memberId,
    photoUrl:
      typeof profileData.photoUrl === 'string'
        ? profileData.photoUrl
        : user.photoURL || undefined,
    language: profileData.language === 'bn' ? 'bn' : 'en',
    setupComplete: true,
    messMemberships: membership.messMemberships,
  };
}

export async function fsUpdateUserLanguage(
  uid: string,
  language: LanguageCode
): Promise<UserProfile> {
  const userRef = doc(db, 'users', uid);
  try {
    await updateDoc(userRef, {
      language,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in.');
  return syncFirebaseUserSession(user);
}

export async function fsSwitchActiveMessWorkspace(messId: string): Promise<UserProfile> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in.');
  const userRef = doc(db, 'users', user.uid);
  const accessSnap = await getDoc(doc(db, 'messes', messId, 'access', user.uid));
  if (!accessSnap.exists()) {
    throw new Error('You do not have access to this Mess workspace.');
  }
  const accData = accessSnap.data() as Partial<MessAccess>;
  await updateDoc(userRef, {
    messId,
    ...(accData.memberId ? { memberId: accData.memberId } : {}),
    updatedAt: serverTimestamp(),
  });
  return syncFirebaseUserSession(user);
}

export async function fsUpdateOwnProfile(params: {
  uid: string;
  messId: string;
  memberId?: string;
  displayName: string;
  photoUrl?: string;
  phone?: string;
  address?: string;
  emergencyContact?: string;
}): Promise<UserProfile> {
  const userRef = doc(db, 'users', params.uid);
  const privateRef = doc(db, 'users', params.uid, 'private', 'info');
  const cleanName = clampStr(params.displayName, FIELD_LIMITS.DISPLAY_NAME_MAX);
  try {
    await updateDoc(userRef, {
      displayName: cleanName,
      ...(params.photoUrl ? { photoUrl: clampStr(params.photoUrl, FIELD_LIMITS.PHOTO_URL_MAX) } : {}),
      updatedAt: serverTimestamp(),
    });
    const currentEmail = auth.currentUser?.email || '';
    await setDoc(
      privateRef,
      {
        uid: params.uid,
        email: clampStr(currentEmail, FIELD_LIMITS.EMAIL_MAX),
        ...(params.phone !== undefined ? { phone: clampStr(params.phone, FIELD_LIMITS.PHONE_MAX) } : {}),
        ...(params.address !== undefined ? { address: clampStr(params.address, FIELD_LIMITS.ADDRESS_MAX) } : {}),
        ...(params.emergencyContact !== undefined
          ? { emergencyContact: clampStr(params.emergencyContact, FIELD_LIMITS.EMERGENCY_MAX) }
          : {}),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    if (params.messId && params.memberId) {
      try {
        await updateDoc(doc(db, 'messes', params.messId, 'members', params.memberId), {
          fullName: cleanName,
          ...(params.photoUrl ? { photoUrl: clampStr(params.photoUrl, FIELD_LIMITS.PHOTO_URL_MAX) } : {}),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-fatal if member record is unlinked or managed separately
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${params.uid}`);
  }
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in.');
  return syncFirebaseUserSession(user);
}

export async function fsCreateMessWorkspace(params: {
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
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in with Google first.');

  const cleanMessName = clampStr(params.messName, FIELD_LIMITS.MESS_NAME_MAX);
  const cleanName = clampStr(params.displayName, FIELD_LIMITS.DISPLAY_NAME_MAX);
  if (cleanMessName.length < 2) {
    throw new Error('Mess / Hostel Name must be at least 2 characters.');
  }
  if (cleanName.length < 2) {
    throw new Error('Your Full Name must be at least 2 characters.');
  }

  const messId = generateId('mess');
  const messCode = generateMessCode();
  const memberId = generateId('mem');
  const today = new Date().toISOString().slice(0, 10);

  // Step 1: Create parent mess workspace and invite code first so subsequent
  // access/member security rules can verify exists(messes/{messId}).
  const step1Batch = writeBatch(db);
  step1Batch.set(doc(db, 'messes', messId), {
    name: cleanMessName,
    address: clampStr(params.address, FIELD_LIMITS.ADDRESS_MAX),
    messCode,
    currency: params.currency,
    expenseAllocationRule:
      params.expenseAllocationRule === 'custom' ? 'equal' : params.expenseAllocationRule,
    defaultFixedCharge: Math.max(0, Number(params.defaultFixedCharge) || 0),
    openingCashBalance: Number(params.openingCashBalance) || 0,
    ownerUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  step1Batch.set(doc(db, 'messCodes', messCode), {
    messId,
    messCode,
    ownerUid: user.uid,
    defaultFixedCharge: Math.max(0, Number(params.defaultFixedCharge) || 0),
  });

  try {
    await step1Batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `messes/${messId}`);
  }

  // Step 2: Create owner access record and initial member profile.
  const step2Batch = writeBatch(db);
  step2Batch.set(doc(db, 'messes', messId, 'access', user.uid), {
    uid: user.uid,
    messId,
    role: 'admin',
    memberId,
    displayName: cleanName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  step2Batch.set(doc(db, 'messes', messId, 'members', memberId), {
    messId,
    memberCode: 'M001',
    fullName: cleanName,
    status: 'active',
    role: 'admin',
    linkedUid: user.uid,
    joiningDate: today,
    monthlyFixedCharge: Math.max(0, Number(params.defaultFixedCharge) || 0),
    previousBalance: 0,
    otherIndividualCharges: 0,
    ...(user.photoURL ? { photoUrl: clampStr(user.photoURL, FIELD_LIMITS.PHOTO_URL_MAX) } : {}),
    createdByUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await step2Batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `messes/${messId}/members/${memberId}`);
  }

  // Step 3: Create member private contact (requires members/{memberId} to exist)
  // and link workspace on users/{uid} without mutating protected users.role field.
  const step3Batch = writeBatch(db);
  step3Batch.set(doc(db, 'messes', messId, 'members', memberId, 'private', 'contact'), {
    messId,
    memberId,
    email: clampStr(user.email || '', FIELD_LIMITS.EMAIL_MAX),
    phone: clampStr(params.phone || 'Not provided', FIELD_LIMITS.PHONE_MAX),
    updatedAt: serverTimestamp(),
  });

  step3Batch.update(doc(db, 'users', user.uid), {
    displayName: cleanName,
    messId,
    memberId,
    setupComplete: true,
    updatedAt: serverTimestamp(),
  });

  try {
    await step3Batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }

  return { messId, messCode, memberId };
}

export async function fsJoinExistingMess(params: {
  messId: string;
  displayName: string;
  phone: string;
}): Promise<{ messId: string; memberId: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');

  const cleanName = clampStr(params.displayName, FIELD_LIMITS.DISPLAY_NAME_MAX);
  if (cleanName.length < 2) {
    throw new Error('Your Full Name must be at least 2 characters.');
  }

  const codeOrId = params.messId.trim();
  let targetMessId = codeOrId;
  let defaultFixedCharge = 0;
  if (codeOrId.toUpperCase().startsWith('MM-')) {
    const codeSnap = await getDoc(doc(db, 'messCodes', codeOrId.toUpperCase()));
    if (!codeSnap.exists()) throw new Error('Invalid Mess invite code.');
    const codeData = codeSnap.data() as { messId?: string; defaultFixedCharge?: number };
    if (!codeData.messId) throw new Error('Invalid Mess invite code.');
    targetMessId = codeData.messId;
    defaultFixedCharge = Number(codeData.defaultFixedCharge) || 0;
  } else {
    const messSnap = await getDoc(doc(db, 'messes', targetMessId));
    if (!messSnap.exists()) throw new Error('Mess workspace not found.');
    defaultFixedCharge = Number(messSnap.data()?.defaultFixedCharge) || 0;
  }

  const memberId = generateId('mem');
  const today = new Date().toISOString().slice(0, 10);

  // Step 1: Commit access and member record first so private/contact rule sees members/{memberId}.
  const step1Batch = writeBatch(db);
  step1Batch.set(doc(db, 'messes', targetMessId, 'access', user.uid), {
    uid: user.uid,
    messId: targetMessId,
    role: 'member',
    memberId,
    displayName: cleanName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  step1Batch.set(doc(db, 'messes', targetMessId, 'members', memberId), {
    messId: targetMessId,
    memberCode: `M${Math.floor(100 + Math.random() * 900)}`,
    fullName: cleanName,
    status: 'active',
    role: 'member',
    linkedUid: user.uid,
    joiningDate: today,
    monthlyFixedCharge: defaultFixedCharge,
    previousBalance: 0,
    otherIndividualCharges: 0,
    ...(user.photoURL ? { photoUrl: clampStr(user.photoURL, FIELD_LIMITS.PHOTO_URL_MAX) } : {}),
    createdByUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await step1Batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `messes/${targetMessId}/members/${memberId}`);
  }

  // Step 2: Create private contact and update users/{uid}.
  const step2Batch = writeBatch(db);
  step2Batch.set(doc(db, 'messes', targetMessId, 'members', memberId, 'private', 'contact'), {
    messId: targetMessId,
    memberId,
    email: clampStr(user.email || '', FIELD_LIMITS.EMAIL_MAX),
    phone: clampStr(params.phone || 'Not provided', FIELD_LIMITS.PHONE_MAX),
    updatedAt: serverTimestamp(),
  });

  step2Batch.update(doc(db, 'users', user.uid), {
    displayName: cleanName,
    messId: targetMessId,
    memberId,
    setupComplete: true,
    updatedAt: serverTimestamp(),
  });

  try {
    await step2Batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }

  return { messId: targetMessId, memberId };
}

export async function fsFetchWorkspaceData(messId: string, month: string) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in.');

  try {
    const [
      messSnap,
      accessSnap,
      accessListSnap,
      membersSnap,
      mealsSnap,
      marketSnap,
      depositsSnap,
      expensesSnap,
      noticesSnap,
      dutiesSnap,
      closuresSnap,
      logsSnap,
    ] = await Promise.all([
      getDoc(doc(db, 'messes', messId)),
      getDoc(doc(db, 'messes', messId, 'access', uid)),
      getDocs(query(collection(db, 'messes', messId, 'access'), where('messId', '==', messId))),
      getDocs(query(collection(db, 'messes', messId, 'members'), where('messId', '==', messId))),
      getDocs(query(collection(db, 'messes', messId, 'meals'), where('messId', '==', messId))),
      getDocs(query(collection(db, 'messes', messId, 'marketPurchases'), where('messId', '==', messId))),
      getDocs(query(collection(db, 'messes', messId, 'deposits'), where('messId', '==', messId))),
      getDocs(query(collection(db, 'messes', messId, 'expenses'), where('messId', '==', messId))),
      getDocs(query(collection(db, 'messes', messId, 'notices'), where('messId', '==', messId))),
      getDocs(query(collection(db, 'messes', messId, 'marketDuties'), where('messId', '==', messId))),
      getDocs(query(collection(db, 'messes', messId, 'monthClosures'), where('messId', '==', messId))),
      getDocs(query(collection(db, 'messes', messId, 'activityLogs'), where('messId', '==', messId), limit(120))).catch(
        () => ({ docs: [] })
      ),
    ]);

    if (!messSnap.exists()) throw new Error('Mess workspace not found.');
    const mData = messSnap.data() as Record<string, unknown>;
    const accData = accessSnap.exists() ? (accessSnap.data() as Partial<MessAccess>) : {};
    const isGlobalAdmin = auth.currentUser
      ? await isVerifiedFirebaseAdmin(auth.currentUser)
      : false;
    const role: UserRole = isGlobalAdmin ? 'admin' : accData.role || 'member';

    const workspace: MessWorkspace = {
      id: messId,
      name: String(mData.name || 'MessMate Workspace'),
      address: typeof mData.address === 'string' ? mData.address : '',
      messCode: typeof mData.messCode === 'string' ? mData.messCode : undefined,
      currency: (mData.currency as CurrencyCode) || 'BDT',
      expenseAllocationRule: (mData.expenseAllocationRule as ExpenseAllocationRule) || 'equal',
      defaultFixedCharge: Number(mData.defaultFixedCharge) || 0,
      openingCashBalance: Number(mData.openingCashBalance) || 0,
      ownerUid: String(mData.ownerUid || uid),
    };

    const members: MessMember[] = membersSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<MessMember, 'id'>),
    }));
    const meals: MealEntry[] = mealsSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<MealEntry, 'id'>),
    }));
    const marketPurchases: MarketPurchase[] = marketSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<MarketPurchase, 'id'>),
    }));
    const deposits: DepositRecord[] = depositsSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<DepositRecord, 'id'>),
    }));
    const expenses: SharedExpense[] = expensesSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<SharedExpense, 'id'>),
    }));
    const notices: MessNotice[] = noticesSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<MessNotice, 'id'>),
    }));
    const marketDuties: MarketDuty[] = dutiesSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<MarketDuty, 'id'>),
    }));
    const monthClosures: MonthClosure[] = closuresSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<MonthClosure, 'id'>),
    }));
    const accessList: MessAccess[] = accessListSnap.docs.map((d) => ({
      uid: d.id,
      ...(d.data() as Omit<MessAccess, 'uid'>),
    }));
    const activityLogs: ActivityLog[] = logsSnap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ActivityLog, 'id'>),
      }))
      .sort((a, b) =>
        String(tsToIsoString(b.createdAt) || '').localeCompare(
          String(tsToIsoString(a.createdAt) || '')
        )
      )
      .slice(0, 60);

    const closure = monthClosures.find((c) => c.month === month);
    const localSummary = computeMonthlyFinancialSummary({
      month,
      members,
      meals,
      marketPurchases,
      deposits,
      expenses,
      allocationRule: workspace.expenseAllocationRule,
      openingCashBalance: workspace.openingCashBalance,
      isFinalized: Boolean(closure?.isLocked),
      zeroMealOverrideApproved: Boolean(closure?.zeroMealOverrideApproved),
    });

    const financialSummary: ServerComputedMonthlyFinancialSummary = {
      messId,
      month,
      totalMembers: localSummary.totalMembers,
      activeMembers: localSummary.activeMembers,
      totalMonthlyMeals: localSummary.totalMonthlyMeals,
      todayMeals: localSummary.todayMeals,
      totalMarketCost: localSummary.totalMarketCost,
      pendingMarketCost: localSummary.pendingMarketCost,
      approvedSharedExpenses: localSummary.approvedSharedExpenses,
      approvedIndividualExpenses: localSummary.approvedIndividualExpenses,
      pendingSharedExpenses: localSummary.pendingSharedExpenses,
      totalExpenses: localSummary.totalExpenses,
      totalApprovedExpensesAll: localSummary.totalApprovedExpensesAll,
      totalDeposits: localSummary.totalDeposits,
      pendingDeposits: localSummary.pendingDeposits,
      currentMealRate: localSummary.currentMealRate,
      totalBilledAmount: localSummary.totalBilledAmount,
      totalDue: localSummary.totalDue,
      totalCredit: localSummary.totalCredit,
      openingCashBalance: localSummary.openingCashBalance,
      closingCashBalance: localSummary.closingCashBalance,
      requiresOwnerReview: localSummary.requiresOwnerReview,
      zeroEligibleMembersWarning: localSummary.zeroEligibleMembersWarning,
      isFinalized: localSummary.isFinalized,
      zeroMealOverrideApproved: localSummary.zeroMealOverrideApproved,
      memberSummaries: localSummary.memberSummaries.map((s) => ({
        memberId: s.member.id,
        memberCode: s.member.memberCode,
        fullName: s.member.fullName,
        status: s.member.status,
        role: s.member.role,
        photoUrl: s.member.photoUrl,
        joiningDate: s.member.joiningDate,
        leavingDate: s.member.leavingDate,
        totalMeals: s.totalMeals,
        breakfastTotal: s.breakfastTotal,
        lunchTotal: s.lunchTotal,
        dinnerTotal: s.dinnerTotal,
        guestTotal: s.guestTotal,
        mealCost: s.mealCost,
        allocatedSharedExpenses: s.allocatedSharedExpenses,
        fixedCharges: s.fixedCharges,
        individualExpenses: s.individualExpenses,
        otherIndividualCharges: s.otherIndividualCharges,
        totalBill: s.totalBill,
        totalDeposits: s.totalDeposits,
        previousBalance: s.previousBalance,
        closingBalance: s.currentBalance,
        balanceStatus: s.balanceStatus,
        dueAmount: s.dueAmount,
        creditBalance: s.creditBalance,
        marketSpentByMember: s.marketSpentByMember,
      })),
    };

    const notifications: AppNotification[] = [];
    return {
      role,
      memberId: accData.memberId,
      workspace,
      members,
      meals,
      marketPurchases,
      deposits,
      expenses,
      notices,
      marketDuties,
      monthClosures,
      activityLogs,
      notifications,
      accessList,
      financialSummary,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `messes/${messId}`);
  }
}

async function logActivity(
  messId: string,
  actorUid: string,
  actorName: string,
  module: string,
  action: string,
  details?: string
): Promise<void> {
  try {
    const id = generateId('log');
    await setDoc(doc(db, 'messes', messId, 'activityLogs', id), {
      messId,
      actorUid,
      actorName: clampStr(actorName, FIELD_LIMITS.DISPLAY_NAME_MAX),
      module: clampStr(module, 40),
      action: clampStr(action, FIELD_LIMITS.ACTION_MAX),
      ...(details ? { details: clampStr(details, FIELD_LIMITS.DETAILS_MAX) } : {}),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if activity log fails
  }
}

export async function fsGetMemberPrivateContact(
  messId: string,
  memberId: string
): Promise<MemberPrivateContact | null> {
  try {
    const snap = await getDoc(doc(db, 'messes', messId, 'members', memberId, 'private', 'contact'));
    if (!snap.exists()) return null;
    return snap.data() as MemberPrivateContact;
  } catch {
    return null;
  }
}

export async function fsAddMember(
  messId: string,
  actorUid: string,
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
  }
): Promise<string> {
  const memberId = generateId('mem');
  const fsRole = data.role === 'owner' || data.role === 'super_admin' ? 'admin' : data.role;
  await setDoc(doc(db, 'messes', messId, 'members', memberId), {
    messId,
    memberCode: clampStr(data.memberCode, FIELD_LIMITS.MEMBER_CODE_MAX),
    fullName: clampStr(data.fullName, FIELD_LIMITS.DISPLAY_NAME_MAX),
    status: data.status,
    role: fsRole,
    joiningDate: data.joiningDate,
    monthlyFixedCharge: Math.max(0, Number(data.monthlyFixedCharge) || 0),
    previousBalance: Number(data.previousBalance) || 0,
    otherIndividualCharges: Math.max(0, Number(data.otherIndividualCharges) || 0),
    ...(data.photoUrl ? { photoUrl: clampStr(data.photoUrl, FIELD_LIMITS.PHOTO_URL_MAX) } : {}),
    createdByUid: actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await setDoc(doc(db, 'messes', messId, 'members', memberId, 'private', 'contact'), {
    messId,
    memberId,
    phone: clampStr(data.phone || 'Not provided', FIELD_LIMITS.PHONE_MAX),
    ...(data.email ? { email: clampStr(data.email, FIELD_LIMITS.EMAIL_MAX) } : {}),
    ...(data.address ? { address: clampStr(data.address, FIELD_LIMITS.ADDRESS_MAX) } : {}),
    ...(data.emergencyContact
      ? { emergencyContact: clampStr(data.emergencyContact, FIELD_LIMITS.EMERGENCY_MAX) }
      : {}),
    updatedAt: serverTimestamp(),
  });
  await logActivity(messId, actorUid, actorName, 'members', 'Added member', data.fullName);
  return memberId;
}

export async function fsUpdateMember(
  messId: string,
  memberId: string,
  data: Record<string, unknown>,
  isAdminUser: boolean
): Promise<void> {
  const memberUpdates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof data.fullName === 'string') {
    memberUpdates.fullName = clampStr(data.fullName, FIELD_LIMITS.DISPLAY_NAME_MAX);
  }
  if (data.status === 'active' || data.status === 'inactive') memberUpdates.status = data.status;
  if (typeof data.leavingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.leavingDate)) {
    memberUpdates.leavingDate = data.leavingDate;
  }
  if (isAdminUser && typeof data.role === 'string') {
    memberUpdates.role =
      data.role === 'owner' || data.role === 'super_admin' ? 'admin' : data.role;
  }
  if (data.monthlyFixedCharge !== undefined) {
    memberUpdates.monthlyFixedCharge = Math.max(0, Number(data.monthlyFixedCharge) || 0);
  }
  if (data.previousBalance !== undefined) {
    memberUpdates.previousBalance = Number(data.previousBalance) || 0;
  }
  if (data.otherIndividualCharges !== undefined) {
    memberUpdates.otherIndividualCharges = Math.max(0, Number(data.otherIndividualCharges) || 0);
  }
  if (typeof data.photoUrl === 'string' && data.photoUrl.trim()) {
    memberUpdates.photoUrl = clampStr(data.photoUrl, FIELD_LIMITS.PHOTO_URL_MAX);
  }
  await updateDoc(doc(db, 'messes', messId, 'members', memberId), memberUpdates);
  if (
    data.phone !== undefined ||
    data.email !== undefined ||
    data.address !== undefined ||
    data.emergencyContact !== undefined
  ) {
    await setDoc(
      doc(db, 'messes', messId, 'members', memberId, 'private', 'contact'),
      {
        messId,
        memberId,
        phone: clampStr(String(data.phone || 'Not provided'), FIELD_LIMITS.PHONE_MAX),
        ...(typeof data.email === 'string' ? { email: clampStr(data.email, FIELD_LIMITS.EMAIL_MAX) } : {}),
        ...(typeof data.address === 'string'
          ? { address: clampStr(data.address, FIELD_LIMITS.ADDRESS_MAX) }
          : {}),
        ...(typeof data.emergencyContact === 'string'
          ? { emergencyContact: clampStr(data.emergencyContact, FIELD_LIMITS.EMERGENCY_MAX) }
          : {}),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }
}

export async function fsUpsertMealEntry(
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
  }
): Promise<void> {
  const mealId = `${entry.date}_${entry.memberId}`;
  const ref = doc(db, 'messes', messId, 'meals', mealId);
  const existing = await getDoc(ref);
  const b = Math.max(0, Number(entry.breakfast) || 0);
  const l = Math.max(0, Number(entry.lunch) || 0);
  const d = Math.max(0, Number(entry.dinner) || 0);
  const g = Math.max(0, Number(entry.guest) || 0);
  const totalMeals = Number((b + l + d + g).toFixed(2));
  const payload = {
    messId,
    date: entry.date,
    month: entry.date.slice(0, 7),
    memberId: entry.memberId,
    memberName: clampStr(entry.memberName, FIELD_LIMITS.DISPLAY_NAME_MAX),
    breakfast: b,
    lunch: l,
    dinner: d,
    guest: g,
    totalMeals,
    isLocked: Boolean(entry.isLocked),
    ...(entry.notes ? { notes: clampStr(entry.notes, FIELD_LIMITS.MEAL_NOTES_MAX) } : {}),
    updatedAt: serverTimestamp(),
  };
  if (existing.exists()) {
    await updateDoc(ref, payload);
  } else {
    await setDoc(ref, {
      ...payload,
      enteredByUid: uid,
      createdAt: serverTimestamp(),
    });
  }
}

export async function fsToggleMealLock(
  messId: string,
  mealId: string,
  isLocked: boolean
): Promise<void> {
  await updateDoc(doc(db, 'messes', messId, 'meals', mealId), {
    isLocked,
    updatedAt: serverTimestamp(),
  });
}

export async function fsDeleteMealEntry(messId: string, mealId: string): Promise<void> {
  await deleteDoc(doc(db, 'messes', messId, 'meals', mealId));
}

export async function fsSaveMarketPurchase(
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
  }
): Promise<void> {
  const id = data.id || generateId('mkt');
  const quantity = Math.max(0.01, Number(data.quantity) || 1);
  const unitPrice = Math.max(0, Number(data.unitPrice) || 0);
  const totalPrice = Number((quantity * unitPrice).toFixed(2));
  const payload = {
    messId,
    date: data.date,
    month: data.date.slice(0, 7),
    productName: clampStr(data.productName, FIELD_LIMITS.PRODUCT_NAME_MAX) || 'Item',
    category: data.category,
    quantity,
    unit: clampStr(data.unit, FIELD_LIMITS.UNIT_MAX) || 'pcs',
    unitPrice,
    totalPrice,
    purchasedByMemberId: data.purchasedByMemberId,
    purchasedByName: clampStr(data.purchasedByName, FIELD_LIMITS.DISPLAY_NAME_MAX) || 'Member',
    paymentMethod: data.paymentMethod,
    ...(data.receiptRef ? { receiptRef: clampStr(data.receiptRef, 300) } : {}),
    ...(data.notes ? { notes: clampStr(data.notes, FIELD_LIMITS.NOTES_MAX) } : {}),
    updatedAt: serverTimestamp(),
  };
  const ref = doc(db, 'messes', messId, 'marketPurchases', id);
  if (data.id) {
    await updateDoc(ref, payload);
  } else {
    await setDoc(ref, {
      ...payload,
      createdByUid: uid,
      createdAt: serverTimestamp(),
    });
  }
}

export async function fsUpdateMarketPurchaseApproval(
  messId: string,
  purchaseId: string,
  uid: string,
  status: ExpenseApprovalStatus
): Promise<void> {
  await updateDoc(doc(db, 'messes', messId, 'marketPurchases', purchaseId), {
    status,
    approvedByUid: uid,
    updatedAt: serverTimestamp(),
  });
}

export async function fsDeleteMarketPurchase(messId: string, id: string): Promise<void> {
  await deleteDoc(doc(db, 'messes', messId, 'marketPurchases', id));
}

export async function fsAddDepositRecord(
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
  const id = generateId('dep');
  const receiptNumber = `RCP-${Math.floor(100000 + Math.random() * 900000)}`;
  await setDoc(doc(db, 'messes', messId, 'deposits', id), {
    messId,
    date: data.date,
    month: data.date.slice(0, 7),
    memberId: data.memberId,
    memberName: clampStr(data.memberName, FIELD_LIMITS.DISPLAY_NAME_MAX) || 'Member',
    amount: Math.max(0.01, Number(data.amount) || 0),
    paymentMethod: data.paymentMethod,
    ...(data.transactionRef ? { transactionRef: clampStr(data.transactionRef, FIELD_LIMITS.TX_REF_MAX) } : {}),
    receivedBy: clampStr(data.receivedBy, FIELD_LIMITS.DISPLAY_NAME_MAX) || 'Manager',
    receiptNumber,
    ...(data.notes ? { notes: clampStr(data.notes, FIELD_LIMITS.NOTES_MAX) } : {}),
    createdByUid: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return receiptNumber;
}

export async function fsUpdateDepositRecord(
  messId: string,
  depositId: string,
  data: Record<string, unknown>
): Promise<void> {
  const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
    updates.date = data.date;
    updates.month = data.date.slice(0, 7);
  }
  if (typeof data.memberId === 'string' && data.memberId.trim()) {
    updates.memberId = clampStr(data.memberId, 128);
  }
  if (typeof data.memberName === 'string' && data.memberName.trim()) {
    updates.memberName = clampStr(data.memberName, FIELD_LIMITS.DISPLAY_NAME_MAX);
  }
  if (data.amount !== undefined) {
    updates.amount = Math.max(0.01, Number(data.amount) || 0);
  }
  if (typeof data.paymentMethod === 'string' && data.paymentMethod.trim()) {
    updates.paymentMethod = data.paymentMethod;
  }
  if (typeof data.transactionRef === 'string') {
    updates.transactionRef = clampStr(data.transactionRef, FIELD_LIMITS.TX_REF_MAX);
  }
  if (typeof data.receivedBy === 'string' && data.receivedBy.trim()) {
    updates.receivedBy = clampStr(data.receivedBy, FIELD_LIMITS.DISPLAY_NAME_MAX);
  }
  if (typeof data.notes === 'string') {
    updates.notes = clampStr(data.notes, FIELD_LIMITS.NOTES_MAX);
  }
  await updateDoc(doc(db, 'messes', messId, 'deposits', depositId), updates);
}

export async function fsUpdateDepositApproval(
  messId: string,
  depositId: string,
  uid: string,
  status: ExpenseApprovalStatus
): Promise<void> {
  await updateDoc(doc(db, 'messes', messId, 'deposits', depositId), {
    status,
    approvedByUid: uid,
    updatedAt: serverTimestamp(),
  });
}

export async function fsDeleteDepositRecord(messId: string, depositId: string): Promise<void> {
  await deleteDoc(doc(db, 'messes', messId, 'deposits', depositId));
}

export async function fsAddSharedExpense(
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
    approvalStatus: ExpenseApprovalStatus;
    allocationType?: ExpenseAllocationType;
    sharedRuleOverride?: ExpenseAllocationRule;
    targetMemberId?: string;
    customAllocations?: CustomExpenseAllocation[];
  }
): Promise<void> {
  const id = generateId('exp');
  await setDoc(doc(db, 'messes', messId, 'expenses', id), {
    messId,
    date: data.date,
    month: data.date.slice(0, 7),
    category: data.category,
    amount: Math.max(0.01, Number(data.amount) || 0),
    paidByMemberId: data.paidByMemberId,
    paidByName: clampStr(data.paidByName, FIELD_LIMITS.DISPLAY_NAME_MAX) || 'Member',
    description: clampStr(data.description, FIELD_LIMITS.DESCRIPTION_MAX) || data.category,
    ...(data.receiptRef ? { receiptRef: clampStr(data.receiptRef, 300) } : {}),
    ...(data.paymentMethod ? { paymentMethod: clampStr(data.paymentMethod, 40) } : {}),
    ...(data.allocationType ? { allocationType: data.allocationType } : {}),
    ...(data.sharedRuleOverride ? { sharedRuleOverride: data.sharedRuleOverride } : {}),
    ...(data.targetMemberId ? { targetMemberId: clampStr(data.targetMemberId, 128) } : {}),
    ...(data.customAllocations && data.customAllocations.length > 0
      ? { customAllocations: data.customAllocations.slice(0, 100) }
      : {}),
    approvalStatus: data.approvalStatus,
    ...(data.approvalStatus === 'approved' ? { approvedByUid: uid } : {}),
    createdByUid: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function fsUpdateSharedExpense(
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
  const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (data.date !== undefined) {
    updates.date = data.date;
    updates.month = data.date.slice(0, 7);
  }
  if (data.category !== undefined) updates.category = data.category;
  if (data.amount !== undefined) updates.amount = Math.max(0.01, Number(data.amount) || 0);
  if (data.paidByMemberId !== undefined) updates.paidByMemberId = data.paidByMemberId;
  if (data.paidByName !== undefined) updates.paidByName = clampStr(data.paidByName, FIELD_LIMITS.DISPLAY_NAME_MAX);
  if (data.description !== undefined) updates.description = clampStr(data.description, FIELD_LIMITS.DESCRIPTION_MAX);
  if (data.receiptRef !== undefined) updates.receiptRef = clampStr(data.receiptRef, 300);
  if (data.paymentMethod !== undefined) updates.paymentMethod = clampStr(data.paymentMethod, 40);
  if (data.allocationType !== undefined) updates.allocationType = data.allocationType;
  if (data.sharedRuleOverride !== undefined) updates.sharedRuleOverride = data.sharedRuleOverride;
  if (data.targetMemberId !== undefined) updates.targetMemberId = clampStr(data.targetMemberId, 128);
  if (data.customAllocations !== undefined) {
    updates.customAllocations = data.customAllocations.slice(0, 100);
  }
  await updateDoc(doc(db, 'messes', messId, 'expenses', expenseId), updates);
}

export async function fsUpdateExpenseApproval(
  messId: string,
  expenseId: string,
  uid: string,
  approvalStatus: ExpenseApprovalStatus
): Promise<void> {
  await updateDoc(doc(db, 'messes', messId, 'expenses', expenseId), {
    approvalStatus,
    approvedByUid: uid,
    updatedAt: serverTimestamp(),
  });
}

export async function fsDeleteSharedExpense(messId: string, expenseId: string): Promise<void> {
  await deleteDoc(doc(db, 'messes', messId, 'expenses', expenseId));
}

export async function fsSaveMessNotice(
  messId: string,
  uid: string,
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
  const id = data.id || generateId('not');
  const cleanTitle = clampStr(data.title, FIELD_LIMITS.TITLE_MAX);
  const cleanMessage = clampStr(data.message, FIELD_LIMITS.MESSAGE_MAX);
  if (cleanTitle.length < 2) throw new Error('Notice title must be at least 2 characters.');
  if (cleanMessage.length < 2) throw new Error('Notice message must be at least 2 characters.');
  const payload = {
    messId,
    title: cleanTitle,
    message: cleanMessage,
    type: data.type,
    ...(data.dueDate ? { dueDate: clampStr(data.dueDate, 10) } : {}),
    ...(data.expiresAt ? { expiresAt: clampStr(data.expiresAt, 10) } : {}),
    ...(data.targetMemberId ? { targetMemberId: clampStr(data.targetMemberId, 128) } : {}),
    ...(data.targetMemberName
      ? { targetMemberName: clampStr(data.targetMemberName, FIELD_LIMITS.DISPLAY_NAME_MAX) }
      : {}),
    ...(data.amountDue !== undefined && Number(data.amountDue) > 0
      ? { amountDue: Math.min(10000000, Math.max(0, Number(data.amountDue))) }
      : {}),
    isResolved: false,
    updatedAt: serverTimestamp(),
  };
  const ref = doc(db, 'messes', messId, 'notices', id);
  if (data.id) {
    await updateDoc(ref, payload);
  } else {
    await setDoc(ref, {
      ...payload,
      createdByUid: uid,
      createdAt: serverTimestamp(),
    });
  }
}

export async function fsToggleNoticeResolved(
  messId: string,
  noticeId: string,
  isResolved: boolean
): Promise<void> {
  await updateDoc(doc(db, 'messes', messId, 'notices', noticeId), {
    isResolved,
    updatedAt: serverTimestamp(),
  });
}

export async function fsDeleteMessNotice(messId: string, noticeId: string): Promise<void> {
  await deleteDoc(doc(db, 'messes', messId, 'notices', noticeId));
}

export async function fsSaveMarketDuty(
  messId: string,
  uid: string,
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
  const id = data.id || generateId('duty');
  const payload = {
    messId,
    date: data.date,
    month: data.date.slice(0, 7),
    assignedMemberId: data.assignedMemberId,
    assignedMemberName: clampStr(data.assignedMemberName, FIELD_LIMITS.DISPLAY_NAME_MAX) || 'Member',
    status: data.status,
    ...(data.notes ? { notes: clampStr(data.notes, FIELD_LIMITS.NOTES_MAX) } : {}),
    notified: Boolean(data.sendNotification),
    updatedAt: serverTimestamp(),
  };
  const ref = doc(db, 'messes', messId, 'marketDuties', id);
  if (data.id) {
    await updateDoc(ref, payload);
  } else {
    await setDoc(ref, {
      ...payload,
      createdByUid: uid,
      createdAt: serverTimestamp(),
    });
  }
}

export async function fsUpdateMarketDutyStatus(
  messId: string,
  dutyId: string,
  status: MarketDutyStatus
): Promise<void> {
  await updateDoc(doc(db, 'messes', messId, 'marketDuties', dutyId), {
    status,
    updatedAt: serverTimestamp(),
  });
}

export async function fsDeleteMarketDuty(messId: string, dutyId: string): Promise<void> {
  await deleteDoc(doc(db, 'messes', messId, 'marketDuties', dutyId));
}

export async function fsSetMonthLock(
  messId: string,
  month: string,
  uid: string,
  isLocked: boolean,
  notes?: string
): Promise<void> {
  const ref = doc(db, 'messes', messId, 'monthClosures', month);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    await updateDoc(ref, {
      isLocked,
      lockedByUid: uid,
      ...(notes ? { notes: clampStr(notes, FIELD_LIMITS.NOTES_MAX) } : {}),
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(ref, {
      messId,
      month,
      isLocked,
      lockedByUid: uid,
      ...(notes ? { notes: clampStr(notes, FIELD_LIMITS.NOTES_MAX) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
}

export async function fsUpdateMessWorkspaceSettings(
  messId: string,
  data: {
    name?: string;
    address?: string;
    currency?: CurrencyCode;
    expenseAllocationRule?: ExpenseAllocationRule;
    defaultFixedCharge?: number;
    openingCashBalance?: number;
  }
): Promise<void> {
  await updateDoc(doc(db, 'messes', messId), {
    ...(data.name !== undefined ? { name: clampStr(data.name, FIELD_LIMITS.MESS_NAME_MAX) } : {}),
    ...(data.address !== undefined ? { address: clampStr(data.address, FIELD_LIMITS.ADDRESS_MAX) } : {}),
    ...(data.currency !== undefined ? { currency: data.currency } : {}),
    ...(data.expenseAllocationRule !== undefined
      ? {
          expenseAllocationRule:
            data.expenseAllocationRule === 'custom' ? 'equal' : data.expenseAllocationRule,
        }
      : {}),
    ...(data.defaultFixedCharge !== undefined
      ? { defaultFixedCharge: Math.max(0, Number(data.defaultFixedCharge) || 0) }
      : {}),
    ...(data.openingCashBalance !== undefined
      ? { openingCashBalance: Number(data.openingCashBalance) || 0 }
      : {}),
    updatedAt: serverTimestamp(),
  });
}

export async function fsUpdateAccessRole(
  messId: string,
  targetUid: string,
  role: UserRole
): Promise<void> {
  const fsRole = role === 'owner' || role === 'super_admin' ? 'admin' : role;
  await updateDoc(doc(db, 'messes', messId, 'access', targetUid), {
    role: fsRole,
    updatedAt: serverTimestamp(),
  });
}

export async function fsLinkAccessToMember(
  messId: string,
  targetUid: string,
  memberId: string
): Promise<void> {
  await updateDoc(doc(db, 'messes', messId, 'access', targetUid), {
    memberId,
    updatedAt: serverTimestamp(),
  });
}

export async function fsRemoveAccessUser(messId: string, targetUid: string): Promise<void> {
  await deleteDoc(doc(db, 'messes', messId, 'access', targetUid));
}

export async function fsFetchMonthlyClosingPreview(
  messId: string,
  month: string
): Promise<MonthlyClosingPreview> {
  const ws = await fsFetchWorkspaceData(messId, month);
  const closure = ws.monthClosures.find((c) => c.month === month);
  return {
    summary: ws.financialSummary,
    existingAccount: closure
      ? {
          id: closure.id,
          status: closure.isLocked ? 'finalized' : 'open',
          reopenCount: 0,
          notes: closure.notes,
        }
      : null,
    canFinalize: !ws.financialSummary.isFinalized,
    blockingReasons: [],
  };
}

export async function fsFetchMessLedger(
  messId: string,
  month: string
): Promise<{ entries: LedgerEntry[]; summary: { totalDebit: number; totalCredit: number; entryCount: number } }> {
  const ws = await fsFetchWorkspaceData(messId, month);
  const entries: LedgerEntry[] = [];
  for (const d of ws.deposits.filter((x) => x.month === month)) {
    entries.push({
      id: `led_${d.id}`,
      messId,
      transactionId: d.receiptNumber,
      memberId: d.memberId,
      memberName: d.memberName,
      month,
      transactionType: 'deposit_received',
      debit: d.amount,
      credit: 0,
      amount: d.amount,
      date: d.date,
      description: `Deposit from ${d.memberName} (${d.paymentMethod})`,
      reference: d.receiptNumber,
      isReversal: false,
      createdByName: d.receivedBy,
      timestamp: d.date,
    });
  }
  for (const m of ws.marketPurchases.filter((x) => x.month === month)) {
    entries.push({
      id: `led_${m.id}`,
      messId,
      transactionId: m.id,
      memberId: m.purchasedByMemberId,
      memberName: m.purchasedByName,
      month,
      transactionType: 'market_purchase_paid',
      debit: 0,
      credit: m.totalPrice,
      amount: m.totalPrice,
      date: m.date,
      description: `Bazaar: ${m.productName} (${m.quantity} ${m.unit})`,
      isReversal: false,
      createdByName: m.purchasedByName,
      timestamp: m.date,
    });
  }
  for (const e of ws.expenses.filter((x) => x.month === month && x.approvalStatus === 'approved')) {
    entries.push({
      id: `led_${e.id}`,
      messId,
      transactionId: e.id,
      memberId: e.paidByMemberId,
      memberName: e.paidByName,
      month,
      transactionType: 'expense_paid',
      debit: 0,
      credit: e.amount,
      amount: e.amount,
      date: e.date,
      description: `${e.category}: ${e.description}`,
      isReversal: false,
      createdByName: e.paidByName,
      timestamp: e.date,
    });
  }
  const totalDebit = entries.reduce((acc, e) => acc + e.debit, 0);
  const totalCredit = entries.reduce((acc, e) => acc + e.credit, 0);
  return { entries, summary: { totalDebit, totalCredit, entryCount: entries.length } };
}

function tsToIsoString(val: unknown): string | undefined {
  if (!val) return undefined;
  if (typeof val === 'string') return val;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return undefined;
}

export async function fsFetchMessFeedbacks(messId: string): Promise<MessFeedbackItem[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'messes', messId, 'feedback'), where('messId', '==', messId), limit(150))
    );
    const items = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        messId: String(data.messId || messId),
        authorUid: String(data.authorUid || ''),
        authorMemberId: typeof data.authorMemberId === 'string' ? data.authorMemberId : undefined,
        authorName: String(data.authorName || 'Member'),
        authorRole: (data.authorRole as UserRole) || 'member',
        authorPhotoUrl: typeof data.authorPhotoUrl === 'string' ? data.authorPhotoUrl : undefined,
        rating: (data.rating === 'bad' ? 'bad' : 'good') as FeedbackRating,
        category: (data.category as FeedbackCategory) || 'General',
        message: String(data.message || ''),
        status: (data.status === 'resolved' ? 'resolved' : 'open') as 'open' | 'resolved',
        replies: Array.isArray(data.replies) ? (data.replies as MessFeedbackReply[]) : [],
        createdAt: tsToIsoString(data.createdAt),
        updatedAt: tsToIsoString(data.updatedAt),
      };
    });
    return items.sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `messes/${messId}/feedback`);
  }
}

export async function fsCreateMessFeedback(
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
  const id = generateId('fb');
  const cleanMessage = clampStr(data.message, 500);
  if (cleanMessage.length < 2) {
    throw new Error('Feedback message must be at least 2 characters.');
  }
  const allowedRole: UserRole = ['admin', 'owner', 'super_admin', 'manager', 'member'].includes(
    data.authorRole
  )
    ? data.authorRole
    : 'member';
  await setDoc(doc(db, 'messes', messId, 'feedback', id), {
    messId,
    authorUid: uid,
    ...(data.authorMemberId ? { authorMemberId: clampStr(data.authorMemberId, 128) } : {}),
    authorName: clampStr(data.authorName || 'Mess Member', FIELD_LIMITS.DISPLAY_NAME_MAX) || 'Member',
    authorRole: allowedRole,
    ...(data.authorPhotoUrl
      ? { authorPhotoUrl: clampStr(data.authorPhotoUrl, FIELD_LIMITS.PHOTO_URL_MAX) }
      : {}),
    rating: data.rating === 'bad' ? 'bad' : 'good',
    category: data.category,
    message: cleanMessage,
    status: 'open',
    replies: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function fsReplyMessFeedback(
  messId: string,
  feedbackId: string,
  reply: {
    senderUid: string;
    senderName: string;
    senderRole: UserRole;
    message: string;
  }
): Promise<void> {
  const ref = doc(db, 'messes', messId, 'feedback', feedbackId);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    throw new Error('Feedback thread not found.');
  }
  const existing = (snap.data().replies || []) as MessFeedbackReply[];
  if (existing.length >= 50) {
    throw new Error('Maximum replies reached for this thread.');
  }
  const nextReplies: MessFeedbackReply[] = [
    ...existing,
    {
      id: generateId('rpl'),
      senderUid: reply.senderUid,
      senderName: clampStr(reply.senderName || 'Member', FIELD_LIMITS.DISPLAY_NAME_MAX),
      senderRole: reply.senderRole || 'member',
      message: clampStr(reply.message, 500),
      createdAt: new Date().toISOString(),
    },
  ];
  await updateDoc(ref, {
    replies: nextReplies,
    updatedAt: serverTimestamp(),
  });
}

export async function fsUpdateMessFeedbackStatus(
  messId: string,
  feedbackId: string,
  status: 'open' | 'resolved'
): Promise<void> {
  await updateDoc(doc(db, 'messes', messId, 'feedback', feedbackId), {
    status,
    updatedAt: serverTimestamp(),
  });
}

export async function fsDeleteMessFeedback(
  messId: string,
  feedbackId: string
): Promise<void> {
  await deleteDoc(doc(db, 'messes', messId, 'feedback', feedbackId));
}

export async function fsFetchManagerRequests(
  messId: string,
  isAdminOrOwner: boolean
): Promise<ManagerRequest[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in.');
  try {
    const colRef = collection(db, 'messes', messId, 'managerRequests');
    const q = isAdminOrOwner
      ? query(colRef, where('messId', '==', messId), limit(100))
      : query(colRef, where('messId', '==', messId), where('applicantUid', '==', uid), limit(25));
    const snap = await getDocs(q);
    const list: ManagerRequest[] = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        messId: String(data.messId || messId),
        applicantUid: String(data.applicantUid || ''),
        applicantMemberId:
          typeof data.applicantMemberId === 'string' ? data.applicantMemberId : undefined,
        fullName: String(data.fullName || ''),
        phone: String(data.phone || ''),
        email: String(data.email || ''),
        reason: typeof data.reason === 'string' ? data.reason : '',
        status: (data.status as ManagerRequestStatus) || 'pending',
        reviewedByUid: typeof data.reviewedByUid === 'string' ? data.reviewedByUid : undefined,
        reviewNote: typeof data.reviewNote === 'string' ? data.reviewNote : undefined,
        createdAt: tsToIsoString(data.createdAt),
        updatedAt: tsToIsoString(data.updatedAt),
      };
    });
    return list.sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `messes/${messId}/managerRequests`);
  }
}

export async function fsSubmitManagerRequest(
  messId: string,
  uid: string,
  data: {
    applicantMemberId?: string;
    fullName: string;
    phone: string;
    email: string;
    reason?: string;
  }
): Promise<void> {
  const cleanName = clampStr(data.fullName, FIELD_LIMITS.DISPLAY_NAME_MAX);
  const cleanPhone = clampStr(data.phone, FIELD_LIMITS.PHONE_MAX);
  const cleanEmail = clampStr(data.email.toLowerCase(), FIELD_LIMITS.EMAIL_MAX);
  if (cleanName.length < 2) throw new Error('Full name must be at least 2 characters.');
  if (cleanPhone.length < 6) throw new Error('Phone number must be at least 6 characters.');
  if (cleanEmail.length < 3 || !cleanEmail.includes('@')) {
    throw new Error('A valid email address is required.');
  }

  const existingQ = query(
    collection(db, 'messes', messId, 'managerRequests'),
    where('messId', '==', messId),
    where('applicantUid', '==', uid),
    limit(10)
  );
  const existingSnap = await getDocs(existingQ);
  const pendingDoc = existingSnap.docs.find((d) => d.data()?.status === 'pending');

  const payload = {
    fullName: cleanName,
    phone: cleanPhone,
    email: cleanEmail,
    ...(data.reason?.trim() ? { reason: clampStr(data.reason, 400) } : {}),
    updatedAt: serverTimestamp(),
  };

  if (pendingDoc) {
    await updateDoc(pendingDoc.ref, payload);
    return;
  }

  const id = generateId('mgr');
  await setDoc(doc(db, 'messes', messId, 'managerRequests', id), {
    messId,
    applicantUid: uid,
    ...(data.applicantMemberId ? { applicantMemberId: clampStr(data.applicantMemberId, 128) } : {}),
    ...payload,
    status: 'pending',
    createdAt: serverTimestamp(),
  });
}

export async function fsReviewManagerRequest(
  messId: string,
  request: ManagerRequest,
  reviewerUid: string,
  decision: 'approved' | 'rejected',
  reviewNote?: string
): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'messes', messId, 'managerRequests', request.id), {
    status: decision,
    reviewedByUid: reviewerUid,
    ...(reviewNote?.trim() ? { reviewNote: clampStr(reviewNote, 300) } : {}),
    updatedAt: serverTimestamp(),
  });

  if (decision === 'approved') {
    batch.update(doc(db, 'messes', messId, 'access', request.applicantUid), {
      role: 'manager',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', request.applicantUid), {
      role: 'manager',
      updatedAt: serverTimestamp(),
    });
    if (request.applicantMemberId) {
      batch.update(doc(db, 'messes', messId, 'members', request.applicantMemberId), {
        role: 'manager',
        updatedAt: serverTimestamp(),
      });
      batch.set(
        doc(db, 'messes', messId, 'members', request.applicantMemberId, 'private', 'contact'),
        {
          messId,
          memberId: request.applicantMemberId,
          phone: clampStr(request.phone, FIELD_LIMITS.PHONE_MAX),
          email: clampStr(request.email, FIELD_LIMITS.EMAIL_MAX),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  }

  await batch.commit();
}

export async function fsCreateWorkspaceUser(
  messId: string,
  actorUid: string,
  actorName: string,
  data: {
    name: string;
    email: string;
    password: string;
    phone?: string;
    role: UserRole;
    createMemberRecord?: boolean;
  }
): Promise<{ uid: string; email: string; memberId?: string; verificationSent: boolean }> {
  const cleanName = clampStr(data.name, FIELD_LIMITS.DISPLAY_NAME_MAX);
  const cleanEmail = clampStr(data.email.toLowerCase(), FIELD_LIMITS.EMAIL_MAX);
  const cleanPhone = clampStr(data.phone, FIELD_LIMITS.PHONE_MAX);
  const normalizedRole: 'admin' | 'manager' | 'member' =
    data.role === 'owner' || data.role === 'admin' || data.role === 'super_admin'
      ? 'admin'
      : data.role === 'manager'
        ? 'manager'
        : 'member';

  const createdAuth = await createFirebaseUserWithEmailPassword({
    name: cleanName,
    email: cleanEmail,
    password: data.password,
  });

  let memberId: string | undefined;
  if (data.createMemberRecord !== false) {
    const existingSnap = await getDocs(
      query(collection(db, 'messes', messId, 'members'), where('messId', '==', messId))
    ).catch(() => null);
    const count = existingSnap ? existingSnap.size : 0;
    const memberCode = `MM-${1001 + count}`;
    const today = new Date().toISOString().slice(0, 10);
    const messSnap = await getDoc(doc(db, 'messes', messId)).catch(() => null);
    const defaultFixedCharge = Number(messSnap?.data()?.defaultFixedCharge) || 0;

    memberId = await fsAddMember(messId, actorUid, actorName, {
      memberCode,
      fullName: cleanName,
      status: 'active',
      role: normalizedRole,
      joiningDate: today,
      monthlyFixedCharge: defaultFixedCharge,
      previousBalance: 0,
      otherIndividualCharges: 0,
      phone: cleanPhone || 'Not provided',
      email: cleanEmail,
    });

    await updateDoc(doc(db, 'messes', messId, 'members', memberId), {
      linkedUid: createdAuth.uid,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
  }

  await setDoc(doc(db, 'messes', messId, 'access', createdAuth.uid), {
    uid: createdAuth.uid,
    messId,
    role: normalizedRole,
    ...(memberId ? { memberId } : {}),
    displayName: cleanName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'users', createdAuth.uid), {
    uid: createdAuth.uid,
    displayName: cleanName,
    role: normalizedRole,
    messId,
    ...(memberId ? { memberId } : {}),
    language: 'en',
    setupComplete: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);

  await setDoc(doc(db, 'users', createdAuth.uid, 'private', 'info'), {
    uid: createdAuth.uid,
    email: createdAuth.email,
    ...(cleanPhone ? { phone: cleanPhone } : {}),
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);

  if (normalizedRole === 'admin') {
    await grantFirebaseAdminAccess(createdAuth.uid, createdAuth.email).catch(() => undefined);
  }

  await logActivity(
    messId,
    actorUid,
    actorName,
    'User Management',
    `Created ${normalizedRole} account for ${cleanName}`,
    createdAuth.email
  );

  return {
    uid: createdAuth.uid,
    email: createdAuth.email,
    memberId,
    verificationSent: createdAuth.verificationSent,
  };
}

export async function fsFetchAdminOverview(messId: string): Promise<AdminOverviewResponse> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Not signed in.');

  const [
    usersSnap,
    messSnap,
    accessSnap,
    membersSnap,
    managerRequests,
    adminConfigRes,
  ] = await Promise.all([
    getDocs(collection(db, 'users')),
    getDoc(doc(db, 'messes', messId)),
    getDocs(query(collection(db, 'messes', messId, 'access'), where('messId', '==', messId))),
    getDocs(query(collection(db, 'messes', messId, 'members'), where('messId', '==', messId))),
    fsFetchManagerRequests(messId, true),
    getAdminAuthConfigIfAuthorized(),
  ]);

  const accessByUid = new Map<string, Partial<MessAccess>>();
  accessSnap.docs.forEach((d) => {
    accessByUid.set(d.id, d.data() as Partial<MessAccess>);
  });

  const membersList = membersSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<MessMember, 'id'>),
  }));
  const memberById = new Map(membersList.map((m) => [m.id, m]));

  const activeAdminUid = adminConfigRes.data?.activeAdminUid || currentUser.uid;
  const activeAdminEmail = adminConfigRes.data?.activeAdminEmail || currentUser.email || '';

  const users: AdminOverviewUser[] = await Promise.all(
    usersSnap.docs.map(async (d) => {
      const data = d.data() as Record<string, unknown>;
      const privSnap = await getDoc(doc(db, 'users', d.id, 'private', 'info')).catch(() => null);
      const privData = privSnap?.exists() ? (privSnap.data() as Record<string, unknown>) : {};
      const acc = accessByUid.get(d.id);
      const memberId =
        acc?.memberId || (typeof data.memberId === 'string' ? data.memberId : undefined);
      const linkedMember = memberId ? memberById.get(memberId) : undefined;
      const isPrimaryAdmin =
        d.id === activeAdminUid ||
        (typeof privData.email === 'string' &&
          privData.email.toLowerCase() === activeAdminEmail.toLowerCase());

      return {
        id: d.id,
        name: String(data.displayName || acc?.displayName || 'User'),
        email: String(privData.email || ''),
        phone: typeof privData.phone === 'string' ? privData.phone : undefined,
        profileImage: typeof data.photoUrl === 'string' ? data.photoUrl : undefined,
        globalRole: String(data.role || 'member'),
        role: isPrimaryAdmin ? 'owner' : ((acc?.role || data.role || 'member') as UserRole),
        accountStatus:
          typeof data.accountStatus === 'string'
            ? (data.accountStatus as AccountStatus)
            : 'active',
        memberId,
        memberCode: linkedMember?.memberCode,
        isPrimaryAdmin,
        createdAt: tsToIsoString(data.createdAt),
      };
    })
  );

  const mData = messSnap.exists() ? (messSnap.data() as Record<string, unknown>) : {};
  return {
    adminEmail: activeAdminEmail,
    hasAdminPasswordConfigured: true,
    defaultMess: {
      id: messId,
      name: String(mData.name || 'MessMate'),
      messCode: typeof mData.messCode === 'string' ? mData.messCode : undefined,
    },
    users,
    members: membersList.map((m) => ({
      id: m.id,
      messId: m.messId,
      userId: m.linkedUid,
      memberCode: m.memberCode,
      fullName: m.fullName,
      status: m.status,
      role: m.role,
      joiningDate: m.joiningDate,
      phone: m.phone,
      email: m.email,
      monthlyFixedCharge: m.monthlyFixedCharge,
      previousBalance: m.previousBalance,
    })),
    managerRequests,
  };
}

export async function fsUpdateUserAccountStatus(
  targetUid: string,
  accountStatus: AccountStatus
): Promise<void> {
  await updateDoc(doc(db, 'users', targetUid), {
    accountStatus,
    updatedAt: serverTimestamp(),
  });
}

export async function fsUpdateUserRoleInDefaultMess(
  messId: string,
  targetUid: string,
  role: 'member' | 'manager'
): Promise<void> {
  const userSnap = await getDoc(doc(db, 'users', targetUid));
  const accessRef = doc(db, 'messes', messId, 'access', targetUid);
  const accessSnap = await getDoc(accessRef);

  const batch = writeBatch(db);
  if (userSnap.exists()) {
    batch.update(doc(db, 'users', targetUid), {
      role,
      updatedAt: serverTimestamp(),
    });
  }
  if (accessSnap.exists()) {
    batch.update(accessRef, {
      role,
      updatedAt: serverTimestamp(),
    });
    const memberId = (accessSnap.data() as Partial<MessAccess>).memberId;
    if (memberId) {
      batch.update(doc(db, 'messes', messId, 'members', memberId), {
        role,
        updatedAt: serverTimestamp(),
      });
    }
  }
  await batch.commit();
}

export async function fsChangeFirebaseAdminCredentials(
  messId: string,
  params: { newEmail: string; newPassword: string }
): Promise<{ newEmail: string; verificationSent: boolean }> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Not signed in.');

  const cleanNewEmail = clampStr(params.newEmail.toLowerCase(), FIELD_LIMITS.EMAIL_MAX);
  if (!cleanNewEmail || !cleanNewEmail.includes('@')) {
    throw new Error('Please provide a valid Gmail / email address.');
  }
  if (!params.newPassword || params.newPassword.length < 8) {
    throw new Error('New Admin password must be at least 8 characters.');
  }

  const adminName = clampStr(currentUser.displayName || 'MessMate Admin', FIELD_LIMITS.DISPLAY_NAME_MAX);
  const created = await createFirebaseUserWithEmailPassword({
    name: adminName,
    email: cleanNewEmail,
    password: params.newPassword,
  });

  const oldAccessSnap = await getDoc(doc(db, 'messes', messId, 'access', currentUser.uid)).catch(
    () => null
  );
  const oldMemberId = oldAccessSnap?.exists()
    ? (oldAccessSnap.data() as Partial<MessAccess>).memberId
    : undefined;

  const batch = writeBatch(db);

  batch.set(doc(db, 'users', created.uid), {
    uid: created.uid,
    displayName: adminName,
    role: 'admin',
    accountStatus: 'active',
    messId,
    ...(oldMemberId ? { memberId: oldMemberId } : {}),
    language: 'en',
    setupComplete: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'users', created.uid, 'private', 'info'), {
    uid: created.uid,
    email: cleanNewEmail,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'messes', messId, 'access', created.uid), {
    uid: created.uid,
    messId,
    role: 'admin',
    ...(oldMemberId ? { memberId: oldMemberId } : {}),
    displayName: adminName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'admins', created.uid), {
    uid: created.uid,
    email: cleanNewEmail,
    createdAt: serverTimestamp(),
  });

  // Immediately revoke Admin privileges from the previous Admin account
  batch.update(doc(db, 'users', currentUser.uid), {
    role: 'member',
    updatedAt: serverTimestamp(),
  });

  if (oldAccessSnap?.exists()) {
    batch.update(doc(db, 'messes', messId, 'access', currentUser.uid), {
      role: 'member',
      updatedAt: serverTimestamp(),
    });
  }

  if (oldMemberId) {
    batch.update(doc(db, 'messes', messId, 'members', oldMemberId), {
      role: 'member',
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'appConfig', 'adminAuth'), {
    activeAdminEmail: cleanNewEmail,
    activeAdminUid: created.uid,
    updatedAt: serverTimestamp(),
  });

  await batch.commit();

  return {
    newEmail: cleanNewEmail,
    verificationSent: created.verificationSent,
  };
}

export async function fsTransferFirebaseAdminOwnership(
  messId: string,
  targetUid: string
): Promise<{ transferredToEmail: string; transferredToName: string }> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Not signed in.');
  if (!targetUid || targetUid === currentUser.uid) {
    throw new Error('Select a different active registered user to receive Admin ownership.');
  }

  const [
    targetUserSnap,
    targetPrivSnap,
    targetAccessSnap,
    oldAccessSnap,
    targetAdminSnap,
  ] = await Promise.all([
    getDoc(doc(db, 'users', targetUid)),
    getDoc(doc(db, 'users', targetUid, 'private', 'info')),
    getDoc(doc(db, 'messes', messId, 'access', targetUid)),
    getDoc(doc(db, 'messes', messId, 'access', currentUser.uid)),
    getDoc(doc(db, 'admins', targetUid)),
  ]);

  if (!targetUserSnap.exists()) {
    throw new Error('Selected user profile not found.');
  }
  const targetUserData = targetUserSnap.data() as Record<string, unknown>;
  if (targetUserData.accountStatus && targetUserData.accountStatus !== 'active') {
    throw new Error('Only an active user account can receive Admin ownership.');
  }

  const targetPrivData = targetPrivSnap.exists()
    ? (targetPrivSnap.data() as Record<string, unknown>)
    : {};
  const targetEmail = clampStr(
    String(targetPrivData.email || ''),
    FIELD_LIMITS.EMAIL_MAX
  ).toLowerCase();
  if (!targetEmail || !targetEmail.includes('@')) {
    throw new Error('Selected user must have a verified email address on record.');
  }

  const targetName = clampStr(
    String(targetUserData.displayName || 'MessMate Admin'),
    FIELD_LIMITS.DISPLAY_NAME_MAX
  );
  const targetMemberId =
    (targetAccessSnap.exists()
      ? (targetAccessSnap.data() as Partial<MessAccess>).memberId
      : undefined) ||
    (typeof targetUserData.memberId === 'string' ? targetUserData.memberId : undefined);
  const oldMemberId = oldAccessSnap.exists()
    ? (oldAccessSnap.data() as Partial<MessAccess>).memberId
    : undefined;

  const batch = writeBatch(db);

  batch.update(doc(db, 'users', targetUid), {
    role: 'admin',
    messId,
    ...(targetMemberId ? { memberId: targetMemberId } : {}),
    setupComplete: true,
    updatedAt: serverTimestamp(),
  });

  if (targetAccessSnap.exists()) {
    batch.update(doc(db, 'messes', messId, 'access', targetUid), {
      role: 'admin',
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(doc(db, 'messes', messId, 'access', targetUid), {
      uid: targetUid,
      messId,
      role: 'admin',
      ...(targetMemberId ? { memberId: targetMemberId } : {}),
      displayName: targetName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (targetMemberId) {
    batch.update(doc(db, 'messes', messId, 'members', targetMemberId), {
      role: 'admin',
      updatedAt: serverTimestamp(),
    });
  }

  if (!targetAdminSnap.exists()) {
    batch.set(doc(db, 'admins', targetUid), {
      uid: targetUid,
      email: targetEmail,
      createdAt: serverTimestamp(),
    });
  }

  batch.update(doc(db, 'messes', messId), {
    ownerUid: targetUid,
    updatedAt: serverTimestamp(),
  });

  // Immediately revoke Admin privileges from the previous Admin account
  batch.update(doc(db, 'users', currentUser.uid), {
    role: 'member',
    updatedAt: serverTimestamp(),
  });

  if (oldAccessSnap.exists()) {
    batch.update(doc(db, 'messes', messId, 'access', currentUser.uid), {
      role: 'member',
      updatedAt: serverTimestamp(),
    });
  }

  if (oldMemberId) {
    batch.update(doc(db, 'messes', messId, 'members', oldMemberId), {
      role: 'member',
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'appConfig', 'adminAuth'), {
    activeAdminEmail: targetEmail,
    activeAdminUid: targetUid,
    updatedAt: serverTimestamp(),
  });

  await batch.commit();

  return {
    transferredToEmail: targetEmail,
    transferredToName: targetName,
  };
}
