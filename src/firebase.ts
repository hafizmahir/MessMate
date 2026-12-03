import { deleteApp, getApp, getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export { firebaseConfig };

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const persistenceReady = setPersistence(auth, browserLocalPersistence).catch(() => undefined);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export async function waitForInitialFirebaseUser(): Promise<User | null> {
  await persistenceReady;
  if (auth.currentUser) return auth.currentUser;
  return new Promise((resolve) => {
    const unsubscribe = onAuthStateChanged(
      auth,
      (user) => {
        unsubscribe();
        resolve(user);
      },
      () => {
        unsubscribe();
        resolve(null);
      }
    );
  });
}

export async function signInWithGooglePopup(): Promise<{ user: User; idToken: string }> {
  await persistenceReady;
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    const idToken = await credential.user.getIdToken(true);
    return { user: credential.user, idToken };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/popup-closed-by-user') {
      throw new Error('Google sign-in popup was closed before completing login.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('Popup was blocked by your browser. Please allow popups for this site and try again.');
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error(
        `This domain (${window.location.hostname}) is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains.`
      );
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Google Sign-In is not enabled yet in Firebase Console -> Authentication -> Sign-in method.'
      );
    }
    throw err instanceof Error ? err : new Error('Google sign-in failed.');
  }
}

export async function signInWithFirebaseEmailPassword(
  email: string,
  password: string
): Promise<{ user: User; idToken: string }> {
  await persistenceReady;
  try {
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    if (!credential.user.emailVerified) {
      await sendEmailVerification(credential.user).catch(() => undefined);
      await signOut(auth);
      throw new Error(
        'Please verify your email address first using the verification link sent to your inbox, then sign in again.'
      );
    }
    const idToken = await credential.user.getIdToken(true);
    return { user: credential.user, idToken };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found'
    ) {
      throw new Error('Invalid email or password.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Email/Password sign-in is not enabled in Firebase Console -> Authentication -> Sign-in method.'
      );
    }
    throw err instanceof Error ? err : new Error('Sign-in failed.');
  }
}

export async function registerWithFirebaseEmailPassword(params: {
  name: string;
  email: string;
  password: string;
}): Promise<{ email: string; verificationSent: boolean }> {
  await persistenceReady;
  try {
    const cleanEmail = params.email.trim().toLowerCase();
    const credential = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
    await updateProfile(credential.user, {
      displayName: params.name.trim().slice(0, 80),
    }).catch(() => undefined);

    let verificationSent = false;
    try {
      await sendEmailVerification(credential.user);
      verificationSent = true;
    } catch {
      verificationSent = false;
    }

    await signOut(auth).catch(() => undefined);
    return { email: cleanEmail, verificationSent };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/email-already-in-use') {
      throw new Error('This email address is already registered. Please sign in instead.');
    }
    if (code === 'auth/weak-password') {
      throw new Error('Password is too weak. Use at least 8 characters.');
    }
    if (code === 'auth/invalid-email') {
      throw new Error('Please enter a valid email address.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Email/Password sign-in is not enabled in Firebase Console -> Authentication -> Sign-in method.'
      );
    }
    throw err instanceof Error ? err : new Error('Registration failed.');
  }
}

export async function createFirebaseUserWithEmailPassword(params: {
  name: string;
  email: string;
  password: string;
}): Promise<{ uid: string; email: string; verificationSent: boolean }> {
  const secondaryAppName = `messmate-admin-create-${Date.now()}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryAppName);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const credential = await createUserWithEmailAndPassword(
      secondaryAuth,
      params.email.trim().toLowerCase(),
      params.password
    );
    await updateProfile(credential.user, {
      displayName: params.name.trim().slice(0, 80),
    }).catch(() => undefined);

    let verificationSent = false;
    try {
      await sendEmailVerification(credential.user);
      verificationSent = true;
    } catch {
      verificationSent = false;
    }

    const uid = credential.user.uid;
    const email = (credential.user.email || params.email).trim().toLowerCase();
    await signOut(secondaryAuth).catch(() => undefined);
    return { uid, email, verificationSent };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/email-already-in-use') {
      throw new Error('This email address is already registered in Firebase Authentication.');
    }
    if (code === 'auth/weak-password') {
      throw new Error('Password is too weak. Use at least 8 characters.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Enable "Email/Password" in Firebase Console -> Authentication -> Sign-in method before creating password accounts.'
      );
    }
    throw err instanceof Error ? err : new Error('Unable to create Firebase user account.');
  } finally {
    await deleteApp(secondaryApp).catch(() => undefined);
  }
}

export async function sendFirebasePasswordResetEmail(email: string): Promise<void> {
  await persistenceReady;
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Please enter a valid email address.');
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    // Avoid user enumeration when email is not found
    if (code === 'auth/user-not-found') {
      return;
    }
    if (code === 'auth/invalid-email') {
      throw new Error('Please enter a valid email address.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Email/Password sign-in is not enabled in Firebase Console -> Authentication -> Sign-in method.'
      );
    }
    throw err instanceof Error ? err : new Error('Unable to send password reset email.');
  }
}

export async function signOutFirebase(): Promise<void> {
  try {
    await signOut(auth);
  } catch {
    // Ignore if already signed out
  }
}

export interface FirebaseAdminRecord {
  uid: string;
  email: string;
  createdAt?: unknown;
}

export interface FirebaseAdminAuthConfig {
  activeAdminEmail: string;
  activeAdminUid: string;
}

export async function getAdminAuthConfigIfAuthorized(): Promise<{
  exists: boolean;
  permissionDenied?: boolean;
  data?: FirebaseAdminAuthConfig;
}> {
  try {
    const snap = await getDoc(doc(db, 'appConfig', 'adminAuth'));
    if (!snap.exists()) {
      return { exists: false };
    }
    const raw = snap.data() as Partial<FirebaseAdminAuthConfig>;
    return {
      exists: true,
      data: {
        activeAdminEmail: String(raw.activeAdminEmail || '').trim().toLowerCase(),
        activeAdminUid: String(raw.activeAdminUid || '').trim(),
      },
    };
  } catch {
    return { exists: true, permissionDenied: true };
  }
}

export async function isFirebaseAdminDocPresent(uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function listFirebaseAdmins(): Promise<FirebaseAdminRecord[]> {
  const path = 'admins';
  try {
    const snap = await getDocs(collection(db, path));
    return snap.docs.map((d) => {
      const data = d.data() as Partial<FirebaseAdminRecord>;
      return {
        uid: data.uid || d.id,
        email: data.email || '',
        createdAt: data.createdAt,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function grantFirebaseAdminAccess(uid: string, email: string): Promise<void> {
  const cleanUid = uid.trim();
  const cleanEmail = email.trim().toLowerCase();
  const path = `admins/${cleanUid}`;
  try {
    await setDoc(doc(db, 'admins', cleanUid), {
      uid: cleanUid,
      email: cleanEmail,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function revokeFirebaseAdminAccess(uid: string): Promise<void> {
  const cleanUid = uid.trim();
  const path = `admins/${cleanUid}`;
  try {
    await deleteDoc(doc(db, 'admins', cleanUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
