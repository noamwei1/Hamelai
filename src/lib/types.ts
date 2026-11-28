// Core domain types. All quantities are integers:
// - count tracking: number of units/packages
// - weight tracking: grams
// Money is stored in agorot (integer).

export type Tracking = 'status' | 'count' | 'weight';
export type StockStatus = 'enough' | 'low' | 'out';
export type DateKind = 'day' | 'month' | 'none';
export type DateType = 'use_by' | 'best_before' | 'unknown';

export interface Expiry {
  kind: DateKind;
  y: number | null;
  m: number | null; // 1-12
  d: number | null; // 1-31, only for kind 'day'
  type: DateType;
}

export interface Batch {
  id: string;
  /** units (count) or grams (weight); null for status-tracked products (date mark only) */
  qty: number | null;
  expiry: Expiry;
  /** batch created by a purchase and its expiry date was not entered yet */
  needsDate: boolean;
  /** agorot per unit (count) or per kg (weight); null when unknown */
  costPerUnit: number | null;
  addedAt: number;
  sessionId: string | null;
}

export interface Product {
  id: string;
  name: string;
  variant: string;
  category: string;
  tracking: Tracking;
  /** display unit for count tracking, e.g. "קרטון" */
  unit: string;
  packageSize: string;
  trackExpiry: boolean;
  favorite: boolean;
  archived: boolean;
  status: StockStatus | null;
  batches: Batch[];
  /** sum of batch quantities (validated >= 0 by security rules) */
  total: number;
  aliases: string[];
  norm: string;
  lastVerifiedAt: number | null;
  /** timestamps of recent user activity on this product (max 20) */
  recent: number[];
  /** timestamps of recent purchases (max 12) */
  purchaseLog: number[];
  purchaseCount: number;
  rev: number;
  /** ids of the most recent operations applied (dedupe for optimistic view) */
  lastOps: string[];
  createdAt: number;
  updatedAt: number;
  updatedBy: string;
  /** batchId -> day number until which expiry reminders are snoozed ("עדיין במלאי" / "לבדיקה מאוחר יותר") */
  snoozed?: Record<string, number>;
}

export interface Category {
  id: string;
  name: string;
  order: number;
  /** warning threshold in days for approaching expiry */
  warnDays: number;
  /** whether new products in this category track expiry by default */
  expiryDefault: boolean;
}

export interface ShoppingItem {
  /** equals productId: guarantees one row per product */
  id: string;
  productId: string;
  desiredQty: number;
  unit: string;
  note: string;
  purchased: boolean;
  purchasedQty: number | null;
  addedBy: string;
  createdAt: number;
  updatedAt: number;
}

export type SessionKind = 'major' | 'supplementary';

export interface SessionItem {
  productId: string;
  name: string;
  category: string;
  /** purchased quantity in shopping unit */
  qty: number;
  unit: string;
  /** quantity added to inventory, in product units (units or grams); null for status products */
  invQty: number | null;
  /** final line amount in agorot when known from a receipt */
  lineAgorot: number | null;
}

export interface ShoppingSession {
  id: string;
  date: string; // YYYY-MM-DD, Asia/Jerusalem
  at: number;
  store: string;
  kind: SessionKind;
  totalAgorot: number | null;
  items: SessionItem[];
  /** confirmed category expenditure from receipt lines (agorot) */
  categorySpend: Record<string, number>;
  /** discounts that could not be attributed to a category (agorot, positive number) */
  unattributedDiscount: number;
  receiptFingerprints: string[];
  completedBy: string;
  completedByName: string;
}

export interface WasteEvent {
  id: string;
  productId: string;
  name: string;
  category: string;
  qty: number | null;
  tracking: Tracking;
  unit: string;
  at: number;
  date: string;
  /** agorot, null = unknown (never zero by default) */
  costAgorot: number | null;
  by: string;
}

export interface ReviewDoc {
  id: string;
  status: 'in_progress' | 'done';
  startedAt: number;
  completedAt: number | null;
  done: Record<string, string>;
}

export interface OnboardingDoc {
  done: boolean;
  step: number;
  addedNames: string[];
  updatedAt: number;
}

export interface ReceiptMapping {
  text: string;
  productId: string;
  updatedAt: number;
}

export const STATUS_LABEL: Record<StockStatus, string> = {
  enough: 'יש מספיק',
  low: 'עומד להיגמר',
  out: 'נגמר',
};

export const TRACKING_LABEL: Record<Tracking, string> = {
  status: 'מצב (יש / עומד להיגמר / נגמר)',
  count: 'כמות יחידות / אריזות',
  weight: 'משקל (ק"ג)',
};

export const DATE_TYPE_LABEL: Record<DateType, string> = {
  use_by: 'לשימוש עד',
  best_before: 'עדיף להשתמש לפני',
  unknown: 'סוג תאריך לא ידוע',
};
