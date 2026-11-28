// Durable local operation queue. Operations are persisted (localStorage) before
// being sent, replayed in order when connectivity returns, and are idempotent on
// the server (each carries a unique id checked inside the transaction).

import type { Effect } from './inventory';
import type { QueuedOp, RunResult } from './repo';

export interface Conflict {
  op: QueuedOp;
  conflict: string;
  message: string;
  at: number;
}

export interface KVStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

type Listener = () => void;

const NETWORK_CODES = new Set(['unavailable', 'deadline-exceeded', 'cancelled', 'resource-exhausted', 'aborted', 'internal', 'unknown']);

export class OpQueue {
  items: QueuedOp[] = [];
  conflicts: Conflict[] = [];
  /** effects of ops applied by this device (for undo) */
  effects = new Map<string, Effect>();
  /** ops that were acknowledged in the latest run, used by the UI to drop optimistic copies */
  processing = false;
  lastError: string | null = null;
  private listeners = new Set<Listener>();
  private key = '';
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private backoff = 1000;

  private runner: (op: QueuedOp) => Promise<RunResult>;
  private store: KVStore;
  private isOnline: () => boolean;

  constructor(runner: (op: QueuedOp) => Promise<RunResult>, store: KVStore, isOnline: () => boolean = () => true) {
    this.runner = runner;
    this.store = store;
    this.isOnline = isOnline;
  }

  load(uid: string): void {
    this.key = `hamlai.queue.${uid}`;
    try {
      const raw = this.store.getItem(this.key);
      const data = raw ? JSON.parse(raw) : null;
      this.items = Array.isArray(data?.items) ? data.items : [];
      this.conflicts = Array.isArray(data?.conflicts) ? data.conflicts : [];
    } catch {
      this.items = [];
      this.conflicts = [];
    }
    this.emit();
  }

  private persist(): void {
    if (!this.key) return;
    this.store.setItem(this.key, JSON.stringify({ items: this.items, conflicts: this.conflicts }));
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  enqueue(op: QueuedOp): void {
    if (this.items.some((x) => x.id === op.id)) return; // repeated taps with the same id
    this.items = [...this.items, op];
    this.persist();
    this.emit();
    void this.process();
  }

  /** Remove a not-yet-sent op (used by undo when the op has not reached the server). */
  cancel(id: string): boolean {
    if (this.processing && this.items[0]?.id === id) return false;
    const before = this.items.length;
    this.items = this.items.filter((x) => x.id !== id);
    if (this.items.length !== before) {
      this.persist();
      this.emit();
      return true;
    }
    return false;
  }

  dismissConflict(id: string): void {
    this.conflicts = this.conflicts.filter((c) => c.op.id !== id);
    this.persist();
    this.emit();
  }

  clear(): void {
    this.items = [];
    this.conflicts = [];
    if (this.key) this.store.removeItem(this.key);
    this.emit();
  }

  async process(): Promise<void> {
    if (this.processing) return;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.processing = true;
    this.emit();
    try {
      while (this.items.length > 0) {
        if (!this.isOnline()) {
          this.scheduleRetry();
          break;
        }
        const op = this.items[0];
        let res: RunResult;
        try {
          res = await this.runner(op);
        } catch (e) {
          const code = (e as { code?: string })?.code ?? '';
          if (NETWORK_CODES.has(code) || code === '' || /network|offline/i.test(String(e))) {
            this.lastError = 'network';
            this.scheduleRetry();
            break;
          }
          // rejected by security rules or invalid: surface to user, never drop silently
          res = { kind: 'conflict', conflict: code || 'error', message: code === 'permission-denied' ? 'השינוי נדחה על ידי השרת' : 'שגיאה בשמירת השינוי' };
        }
        this.backoff = 1000;
        this.lastError = null;
        if (res.kind === 'conflict') {
          this.conflicts = [...this.conflicts, { op, conflict: res.conflict, message: res.message, at: Date.now() }];
        } else if (res.effect) {
          this.effects.set(op.id, res.effect);
        }
        this.items = this.items.filter((x) => x.id !== op.id);
        this.persist();
        this.emit();
      }
    } finally {
      this.processing = false;
      this.emit();
    }
  }

  private scheduleRetry(): void {
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.process();
    }, this.backoff);
    this.backoff = Math.min(this.backoff * 2, 30000);
  }
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}
