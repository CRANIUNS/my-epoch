import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
const firebaseConfig = {
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || '',
  firestoreDatabaseId: import.meta.env.VITE_FIREBASE_DATABASE_ID || '(default)',
};

export const ALLOWED_OWNER_EMAIL = (import.meta.env.VITE_EPOCH_OWNER_EMAIL || '')
  .trim()
  .toLowerCase();

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

// In-memory only OAuth access token cache with expiry tracking (never written to localStorage/sessionStorage)
let cachedGoogleAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;
let cachedGrantedScopes: Set<string> = new Set();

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

/**
 * Primary private sign-in: requests ONLY identity (no Workspace scopes on initial login).
 */
export async function signInWithGooglePrivate(): Promise<{ user: User }> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  const email = (result.user.email || '').toLowerCase();
  if (!ALLOWED_OWNER_EMAIL || email !== ALLOWED_OWNER_EMAIL || !result.user.emailVerified) {
    await signOut(auth);
    cachedGoogleAccessToken = null;
    cachedGrantedScopes.clear();
    throw new Error(
      'Acesso negado: esta instância do EPOCH é privada e restrita ao proprietário autorizado.'
    );
  }
  return { user: result.user };
}

/**
 * Incremental Google Workspace OAuth consent: requests ONLY the scopes needed for a specific service.
 */
export async function authorizeWorkspaceScopes(
  scopes: string[],
  options?: { forceConsent?: boolean }
): Promise<{
  accessToken: string;
  grantedScopes: string[];
}> {
  const provider = new GoogleAuthProvider();
  const merged = new Set([...cachedGrantedScopes, ...scopes]);
  for (const s of merged) {
    provider.addScope(s);
  }
  provider.setCustomParameters({
    include_granted_scopes: 'true',
    ...(ALLOWED_OWNER_EMAIL ? { login_hint: ALLOWED_OWNER_EMAIL } : {}),
    ...(options?.forceConsent ? { prompt: 'consent' } : {}),
  });

  const result = await signInWithPopup(auth, provider);
  const email = (result.user.email || '').toLowerCase();
  if (!ALLOWED_OWNER_EMAIL || email !== ALLOWED_OWNER_EMAIL || !result.user.emailVerified) {
    await signOut(auth);
    clearWorkspaceAccessToken();
    throw new Error('Conta Google divergente do proprietário autorizado.');
  }
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Não foi possível obter o token OAuth temporário do Google.');
  }
  cachedGoogleAccessToken = credential.accessToken;
  // Google OAuth access tokens typically expire in 3600s; use 55-minute conservative TTL
  cachedTokenExpiresAt = Date.now() + 55 * 60_000;
  cachedGrantedScopes = merged;
  return {
    accessToken: cachedGoogleAccessToken,
    grantedScopes: Array.from(cachedGrantedScopes),
  };
}

export function getWorkspaceAccessToken(): string | null {
  if (!cachedGoogleAccessToken) return null;
  if (cachedTokenExpiresAt > 0 && Date.now() >= cachedTokenExpiresAt) {
    cachedGoogleAccessToken = null;
    cachedTokenExpiresAt = 0;
    return null;
  }
  return cachedGoogleAccessToken;
}

export function getWorkspaceTokenRemainingSeconds(): number | null {
  if (!getWorkspaceAccessToken() || cachedTokenExpiresAt <= 0) return null;
  return Math.max(0, Math.round((cachedTokenExpiresAt - Date.now()) / 1000));
}

export function getCachedGrantedScopes(): string[] {
  return Array.from(cachedGrantedScopes);
}

export function clearWorkspaceAccessToken() {
  cachedGoogleAccessToken = null;
  cachedTokenExpiresAt = 0;
  cachedGrantedScopes.clear();
}

export async function signOutOwner() {
  clearWorkspaceAccessToken();
  await signOut(auth);
}

export async function getFreshIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Usuário não autenticado.');
  return user.getIdToken();
}
