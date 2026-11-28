import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import {
  collection,
  connectFirestoreEmulator,
  doc,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';

const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FB_API_KEY ?? 'demo-key',
  authDomain: env.VITE_FB_AUTH_DOMAIN ?? 'demo-hamlai.firebaseapp.com',
  projectId: env.VITE_FB_PROJECT_ID ?? 'demo-hamlai',
  appId: env.VITE_FB_APP_ID ?? 'demo-app',
};

export const isConfigured = !!env.VITE_FB_PROJECT_ID || env.VITE_USE_EMULATOR === '1';
export const useEmulator = env.VITE_USE_EMULATOR === '1';

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

function makeDb(): Firestore {
  try {
    return initializeFirestore(app, {
      ignoreUndefinedProperties: true,
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch {
    // e.g. IndexedDB unavailable (private mode): fall back to memory cache
    return initializeFirestore(app, { ignoreUndefinedProperties: true, localCache: memoryLocalCache() });
  }
}

export const db = makeDb();

if (useEmulator) {
  const host = env.VITE_EMULATOR_HOST ?? '127.0.0.1';
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
}

/** Single shared household. Access is enforced by Firestore security rules. */
export const HOUSEHOLD_ID = 'main';

export const col = (name: string) => collection(db, 'households', HOUSEHOLD_ID, name);
export const ref = (name: string, id: string) => doc(db, 'households', HOUSEHOLD_ID, name, id);
