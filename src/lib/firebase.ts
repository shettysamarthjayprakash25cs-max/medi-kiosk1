import { initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import firebaseAppletConfig from '../../firebase-applet-config.json';

const resolvedFirebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || firebaseAppletConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || firebaseAppletConfig.authDomain,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || firebaseAppletConfig.projectId,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || firebaseAppletConfig.storageBucket,
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || firebaseAppletConfig.messagingSenderId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || firebaseAppletConfig.appId,
  firestoreDatabaseId:
    import.meta.env.VITE_FIREBASE_DATABASE_ID || firebaseAppletConfig.firestoreDatabaseId,
};

const app = initializeApp(resolvedFirebaseConfig);

export const db = getFirestore(app, resolvedFirebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = resolvedFirebaseConfig.projectId;
export const BOOTSTRAPPED_ADMIN_EMAIL = 'shettysamarthjayprakash.25cs@saividya.ac.in';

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
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration: client is offline.');
      return false;
    }
    return true;
  }
}

export function normalizeAuthIdentifier(identifier: string): {
  authEmail: string;
  isMobile: boolean;
  displayValue: string;
} {
  const trimmed = identifier.trim();
  if (trimmed.includes('@')) {
    return {
      authEmail: trimmed.toLowerCase(),
      isMobile: false,
      displayValue: trimmed.toLowerCase(),
    };
  }
  const digits = trimmed.replace(/\D/g, '');
  const normalizedDigits = digits.length >= 10 ? digits.slice(-10) : digits;
  return {
    authEmail: `phone_${normalizedDigits}@mobile.medikiosk.app`,
    isMobile: true,
    displayValue: trimmed,
  };
}

export async function signInWithEmailOrMobile(
  identifier: string,
  password: string
): Promise<User> {
  const { authEmail } = normalizeAuthIdentifier(identifier);
  const cred = await signInWithEmailAndPassword(auth, authEmail, password);
  return cred.user;
}

export async function registerWithEmailOrMobile(
  identifier: string,
  password: string
): Promise<User> {
  const { authEmail } = normalizeAuthIdentifier(identifier);
  const cred = await createUserWithEmailAndPassword(auth, authEmail, password);
  return cred.user;
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

export async function getFreshIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to perform this action.');
  }
  return user.getIdToken();
}

export async function sendAdminVerificationEmail(): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('No signed-in user found.');
  }
  await sendEmailVerification(user);
}

export async function reloadCurrentUser(): Promise<User | null> {
  const user = auth.currentUser;
  if (!user) return null;
  await user.reload();
  await user.getIdToken(true);
  return auth.currentUser;
}

export async function updateDoctorVerificationStatus(
  doctor: {
    uid: string;
    fullName: string;
    qualification: string;
    specialisation: string;
    hospitalName: string;
  },
  status: 'verified' | 'rejected'
): Promise<void> {
  try {
    const publicRef = doc(db, 'doctors_public', doctor.uid);
    const publicSnap = await getDoc(publicRef);

    const batch = writeBatch(db);
    batch.update(doc(db, 'doctors', doctor.uid), {
      verificationStatus: status,
      updatedAt: serverTimestamp(),
    });

    if (publicSnap.exists()) {
      batch.update(publicRef, {
        verificationStatus: status,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(publicRef, {
        uid: doctor.uid,
        fullName: doctor.fullName,
        qualification: doctor.qualification,
        specialisation: doctor.specialisation,
        hospitalName: doctor.hospitalName,
        verificationStatus: status,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `doctors/${doctor.uid}`);
  }
}

export function formatFirestoreDate(val: unknown): string {
  if (!val) return 'Just now';
  if (typeof val === 'string') {
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? val : parsed.toLocaleString();
  }
  if (typeof val === 'object' && val !== null && 'toDate' in val) {
    const ts = val as Timestamp;
    return ts.toDate().toLocaleString();
  }
  return 'Just now';
}
