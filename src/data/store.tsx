import { GoogleAuthProvider, onAuthStateChanged, signInWithCredential, signInWithPopup, signInWithRedirect, signOut as fbSignOut, type User } from 'firebase/auth';
import { clearIndexedDbPersistence, getDoc, getDocFromServer, onSnapshot, query, setDoc, terminate, where } from 'firebase/firestore';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DEFAULT_CATEGORIES } from '../lib/categories';
import { jerusalemParts, dayNumber, reviewPeriodId, todayISO, todayNumber } from '../lib/dates';
import { auth, db, useEmulator } from '../lib/firebase';
import { applyOp, buildRestore, newProduct, type InvOp, type NewProductInput, type OpEnvelope } from '../lib/inventory';
import { productNorm } from '../lib/normalize';
import { OpQueue, uid as newId, type Conflict } from '../lib/queue';
import { createRepo, type QueuedOp, type RunResult } from '../lib/repo';
import { applySession, type ReconcileDraft, type SessionDraft } from '../lib/session';
import type { Category, OnboardingDoc, Product, ReviewDoc, ShoppingItem, ShoppingSession } from '../lib/types';

export const repo = createRepo(db);

// Test-only hook: with the local Auth emulator, sign in with a fake Google identity.
// Never active in production builds (useEmulator is false there).
if (useEmulator && typeof window !== 'undefined') {
  (window as unknown as { __testSignIn: (email: string) => Promise<unknown> }).__testSignIn = (email: string) =>
    signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true, name: email.split('@')[0] })));
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'deadline-exceeded' })), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

const safeStorage = {
  getItem: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  setItem: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage full or blocked */ } },
  removeItem: (k: string) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

export const queue = new OpQueue((op: QueuedOp): Promise<RunResult> => withTimeout(repo.run(op), 25000), safeStorage, () => navigator.onLine);

export type AuthState = 'loading' | 'signedOut' | 'checking' | 'authorized' | 'denied' | 'error';

export interface Toast {
  id: string;
  text: string;
  undoOpId?: string;
  kind?: 'ok' | 'error' | 'info';
}

export interface Settings {
  lastReviewCompletedAt: number | null;
}

interface StoreValue {
  user: User | null;
  authState: AuthState;
  authError: string | null;
  loaded: boolean;
  products: Product[];
  productMap: Map<string, Product>;
  shopping: ShoppingItem[];
  categories: Category[];
  settings: Settings;
  onboarding: OnboardingDoc | null;
  review: ReviewDoc | null;
  recentSessions: ShoppingSession[];
  sync: { online: boolean; pending: number; conflicts: Conflict[]; firestorePending: boolean; processing: boolean };
  toast: Toast | null;
  showToast: (text: string, opts?: Partial<Toast>) => void;
  dismissToast: () => void;
  runOp: (op: InvOp, opts?: { toast?: string; noUndo?: boolean }) => string;
  undo: (opId: string) => void;
  completeSession: (draft: SessionDraft) => void;
  reconcile: (draft: ReconcileDraft) => void;
  createProduct: (input: Omit<NewProductInput, 'id'>) => Product;
  updateProduct: (id: string, fields: Partial<Product>) => void;
  addToShopping: (productId: string, qty: number, unit: string, note?: string) => void;
  updateShopping: (id: string, fields: Partial<ShoppingItem>) => void;
  removeShopping: (id: string) => void;
  saveCategories: (list: Category[]) => void;
  setSettings: (s: Partial<Settings>) => void;
  setOnboarding: (o: Partial<OnboardingDoc>) => void;
  setReview: (r: Partial<ReviewDoc>) => void;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  resolveConflict: (opId: string, retry?: InvOp | null) => void;
  envelope: <O>(op: O) => OpEnvelope<O>;
}

const Ctx = createContext<StoreValue | null>(null);

export function useStore(): StoreValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('store missing');
  return v;
}

function useQueueVersion(): number {
  const ver = useRef(0);
  return useSyncExternalStore(
    (cb) => queue.subscribe(() => { ver.current++; cb(); }),
    () => ver.current,
  );
}

function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => { setOnline(true); void queue.process(); };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    const vis = () => { if (document.visibilityState === 'visible') void queue.process(); };
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);
  return online;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authState, setAuthState] = useState<AuthState>('loading');
  const [authError, setAuthError] = useState<string | null>(null);
  const [serverProducts, setServerProducts] = useState<Product[] | null>(null);
  const [serverShopping, setServerShopping] = useState<ShoppingItem[] | null>(null);
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORIES);
  const [settings, setSettingsState] = useState<Settings>({ lastReviewCompletedAt: null });
  const [onboarding, setOnboardingState] = useState<OnboardingDoc | null>(null);
  const [review, setReviewState] = useState<ReviewDoc | null>(null);
  const [recentSessions, setRecentSessions] = useState<ShoppingSession[]>([]);
  const [pendingWrites, setPendingWrites] = useState({ p: false, s: false });
  const [toast, setToast] = useState<Toast | null>(null);
  const [periodId, setPeriodId] = useState(reviewPeriodId());
  const qv = useQueueVersion();
  const online = useOnline();

  // ---- auth ----
  useEffect(() => {
    return onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (!u) {
        setAuthState('signedOut');
        return;
      }
      setAuthState('checking');
      queue.load(u.uid);
      const flag = `hamlai.authorized.${u.uid}`;
      try {
        const catRef = repo.r('meta', 'categories');
        let snap;
        try {
          snap = await withTimeout(getDocFromServer(catRef), 8000);
        } catch (e) {
          const code = (e as { code?: string }).code;
          if (code === 'permission-denied') throw e;
          snap = await getDoc(catRef); // offline: use cache
        }
        if (!snap.exists()) {
          await setDoc(catRef, { list: DEFAULT_CATEGORIES, updatedAt: Date.now() });
        }
        safeStorage.setItem(flag, '1');
        setAuthState('authorized');
        void queue.process();
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === 'permission-denied') {
          safeStorage.removeItem(flag);
          setAuthState('denied');
        } else if (safeStorage.getItem(flag)) {
          setAuthState('authorized'); // previously verified on this device; working offline
        } else {
          setAuthError('לא ניתן לאמת את ההרשאה. בדקו את החיבור לאינטרנט ונסו שוב.');
          setAuthState('error');
        }
      }
    });
  }, []);

  // review period changes at midnight / on resume
  useEffect(() => {
    const t = setInterval(() => setPeriodId(reviewPeriodId()), 60000);
    return () => clearInterval(t);
  }, []);

  // ---- subscriptions ----
  useEffect(() => {
    if (authState !== 'authorized') return;
    const unsubs: (() => void)[] = [];
    const onErr = (e: Error) => {
      if ((e as { code?: string }).code === 'permission-denied') setAuthState('denied');
    };
    unsubs.push(onSnapshot(repo.c('products'), { includeMetadataChanges: true }, (snap) => {
      setServerProducts(snap.docs.map((d) => d.data() as Product));
      setPendingWrites((w) => ({ ...w, p: snap.metadata.hasPendingWrites }));
    }, onErr));
    unsubs.push(onSnapshot(repo.c('shopping'), { includeMetadataChanges: true }, (snap) => {
      setServerShopping(snap.docs.map((d) => d.data() as ShoppingItem));
      setPendingWrites((w) => ({ ...w, s: snap.metadata.hasPendingWrites }));
    }, onErr));
    unsubs.push(onSnapshot(repo.r('meta', 'categories'), (snap) => {
      const list = snap.data()?.list as Category[] | undefined;
      if (list?.length) setCategories(list);
    }, onErr));
    unsubs.push(onSnapshot(repo.r('meta', 'settings'), (snap) => {
      const d = snap.data();
      setSettingsState({ lastReviewCompletedAt: (d?.lastReviewCompletedAt as number) ?? null });
    }, onErr));
    unsubs.push(onSnapshot(repo.r('meta', 'onboarding'), (snap) => {
      setOnboardingState(snap.exists() ? (snap.data() as OnboardingDoc) : { done: false, step: 0, addedNames: [], updatedAt: 0 });
    }, onErr));
    unsubs.push(onSnapshot(repo.r('reviews', periodId), (snap) => {
      setReviewState(snap.exists() ? ({ id: snap.id, ...snap.data() } as ReviewDoc) : null);
    }, onErr));
    const p = jerusalemParts();
    const monthStart = Date.UTC(p.y, p.m - 1, 1) - 3 * 3600000;
    const since = Math.min(monthStart, Date.now() - 21 * 86400000);
    unsubs.push(onSnapshot(query(repo.c('sessions'), where('at', '>=', since)), (snap) => {
      setRecentSessions(snap.docs.map((d) => d.data() as ShoppingSession).sort((a, b) => b.at - a.at));
    }, onErr));
    return () => unsubs.forEach((u) => u());
  }, [authState, periodId]);

  // ---- optimistic view: server state + pending local operations ----
  const { products, shopping } = useMemo(() => {
    const pmap = new Map((serverProducts ?? []).map((p) => [p.id, p]));
    const smap = new Map((serverShopping ?? []).map((s) => [s.id, s]));
    for (const env of queue.items) {
      const op = env.op;
      if (op.type === 'completeSession') {
        const d = op.draft;
        if (d.items.some((i) => pmap.get(i.productId)?.lastOps.includes(`sess_${d.id}`))) continue;
        try {
          const res = applySession(d, pmap, smap, env.at, env.by, env.byName);
          for (const p of res.products) pmap.set(p.id, p);
          for (const id of res.shoppingDeletes) smap.delete(id);
          for (const u of res.shoppingUpdates) {
            const s = smap.get(u.id);
            if (s) smap.set(u.id, { ...s, desiredQty: u.desiredQty, purchased: false, purchasedQty: null });
          }
        } catch { /* missing product: will surface as a conflict */ }
        continue;
      }
      if (op.type === 'reconcile') continue;
      const p = pmap.get(op.productId);
      if (!p || p.lastOps.includes(env.id)) continue;
      const r = applyOp(p, env as OpEnvelope<InvOp>);
      if (r.ok) pmap.set(p.id, r.product);
    }
    return { products: [...pmap.values()], shopping: [...smap.values()] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverProducts, serverShopping, qv]);

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  // ---- actions ----
  const envelope = useCallback(<O,>(op: O): OpEnvelope<O> => ({
    id: newId(),
    at: Date.now(),
    by: auth.currentUser?.uid ?? 'unknown',
    byName: auth.currentUser?.displayName ?? auth.currentUser?.email ?? '',
    op,
  }), []);

  const showToast = useCallback((text: string, opts: Partial<Toast> = {}) => {
    setToast({ id: newId(), text, kind: 'ok', ...opts });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  const runOp = useCallback((op: InvOp, opts: { toast?: string; noUndo?: boolean } = {}) => {
    const env = envelope(op);
    queue.enqueue(env);
    if (opts.toast) showToast(opts.toast, { undoOpId: opts.noUndo ? undefined : env.id });
    return env.id;
  }, [envelope, showToast]);

  const undo = useCallback((opId: string) => {
    if (queue.cancel(opId)) {
      showToast('הפעולה בוטלה', { kind: 'info' });
      return;
    }
    const attempt = (n: number) => {
      const effect = queue.effects.get(opId);
      const pid = undoTargets.get(opId);
      if (effect && pid) {
        // compensating operation: reverses only this change, never overwrites the partner's newer changes
        queue.enqueue(envelope(buildRestore(pid, effect)));
        queue.effects.delete(opId);
        showToast('הפעולה בוטלה', { kind: 'info' });
        return;
      }
      if (n < 20 && queue.items.some((x) => x.id === opId)) {
        setTimeout(() => attempt(n + 1), 300); // still in flight
        return;
      }
      showToast('לא ניתן לבטל את הפעולה הזו', { kind: 'error' });
    };
    attempt(0);
  }, [envelope, showToast]);

  const completeSession = useCallback((draft: SessionDraft) => {
    queue.enqueue({ ...envelope({ type: 'completeSession' as const, draft }), id: `sess_${draft.id}` });
  }, [envelope]);

  const reconcile = useCallback((draft: ReconcileDraft) => {
    queue.enqueue({ ...envelope({ type: 'reconcile' as const, draft }), id: `rec_${draft.fingerprint}` });
  }, [envelope]);

  const createProduct = useCallback((input: Omit<NewProductInput, 'id'>) => {
    const p = newProduct({ ...input, id: newId() }, auth.currentUser?.uid ?? '', Date.now());
    void repo.createProduct(p).catch(() => showToast('שמירת המוצר נכשלה', { kind: 'error' }));
    return p;
  }, [showToast]);

  const updateProduct = useCallback((id: string, fields: Partial<Product>) => {
    const f = { ...fields };
    const cur = productMap.get(id);
    if (cur && (fields.name !== undefined || fields.variant !== undefined)) {
      f.norm = productNorm(fields.name ?? cur.name, fields.variant ?? cur.variant);
    }
    void repo.updateProduct(id, f).catch(() => showToast('העדכון נכשל', { kind: 'error' }));
  }, [productMap, showToast]);

  const addToShopping = useCallback((productId: string, qty: number, unit: string, note = '') => {
    const now = Date.now();
    const existing = shopping.find((s) => s.id === productId);
    const item: ShoppingItem = existing
      ? { ...existing, desiredQty: qty, unit, note: note || existing.note, updatedAt: now }
      : { id: productId, productId, desiredQty: qty, unit, note, purchased: false, purchasedQty: null, addedBy: auth.currentUser?.uid ?? '', createdAt: now, updatedAt: now };
    void repo.setShopping(item).catch(() => showToast('ההוספה לרשימה נכשלה', { kind: 'error' }));
  }, [shopping, showToast]);

  const updateShopping = useCallback((id: string, fields: Partial<ShoppingItem>) => {
    void repo.updateShopping(id, fields).catch(() => showToast('העדכון נכשל', { kind: 'error' }));
  }, [showToast]);

  const removeShopping = useCallback((id: string) => {
    void repo.deleteShopping(id).catch(() => showToast('המחיקה נכשלה', { kind: 'error' }));
  }, [showToast]);

  const value: StoreValue = {
    user,
    authState,
    authError,
    loaded: serverProducts !== null && serverShopping !== null,
    products,
    productMap,
    shopping,
    categories,
    settings,
    onboarding,
    review,
    recentSessions,
    sync: { online, pending: queue.items.length, conflicts: queue.conflicts, firestorePending: pendingWrites.p || pendingWrites.s, processing: queue.processing },
    toast,
    showToast,
    dismissToast,
    runOp: (op, opts) => {
      const id = runOp(op, opts);
      undoTargets.set(id, op.productId);
      return id;
    },
    undo,
    completeSession,
    reconcile,
    createProduct,
    updateProduct,
    addToShopping,
    updateShopping,
    removeShopping,
    saveCategories: (list) => { setCategories(list); void repo.saveCategories(list); },
    setSettings: (s) => { void repo.setMeta('settings', s as Record<string, unknown>); },
    setOnboarding: (o) => { void repo.setMeta('onboarding', { ...o, updatedAt: Date.now() }); },
    setReview: (r) => { void repo.setReview(periodId, r as Record<string, unknown>); },
    signIn: async () => {
      setAuthError(null);
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try {
        await signInWithPopup(auth, provider);
      } catch (e) {
        const code = (e as { code?: string }).code ?? '';
        if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
          await signInWithRedirect(auth, provider);
        } else if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
          setAuthError('ההתחברות נכשלה. נסו שוב.');
        }
      }
    },
    signOut: async () => {
      queue.clear();
      try { await fbSignOut(auth); } catch { /* ignore */ }
      try { await terminate(db); await clearIndexedDbPersistence(db); } catch { /* ignore */ }
      try {
        for (const k of Object.keys(localStorage)) if (k.startsWith('hamlai.')) localStorage.removeItem(k);
      } catch { /* ignore */ }
      location.hash = '';
      location.reload();
    },
    resolveConflict: (opId, retry) => {
      queue.dismissConflict(opId);
      if (retry) runOp(retry);
    },
    envelope,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** op id -> product id, for building compensating undo operations */
const undoTargets = new Map<string, string>();

export function todayInfo() {
  const p = jerusalemParts();
  return { iso: todayISO(), num: todayNumber(), monthStartNum: dayNumber(p.y, p.m, 1) };
}
