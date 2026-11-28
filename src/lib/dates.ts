import type { Expiry } from './types';

export const TZ = 'Asia/Jerusalem';
const DAY = 86400000;

/** Calendar date parts in Asia/Jerusalem for a timestamp. */
export function jerusalemParts(ts: number = Date.now()): { y: number; m: number; d: number; dow: number } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  });
  const parts = fmt.formatToParts(new Date(ts));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const dowMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { y: Number(get('year')), m: Number(get('month')), d: Number(get('day')), dow: dowMap[get('weekday')] ?? 0 };
}

/** Day number (days since epoch) of a civil date; timezone-free arithmetic. */
export function dayNumber(y: number, m: number, d: number): number {
  return Math.floor(Date.UTC(y, m - 1, d) / DAY);
}

export function todayNumber(ts: number = Date.now()): number {
  const p = jerusalemParts(ts);
  return dayNumber(p.y, p.m, p.d);
}

export function dayNumberToISO(n: number): string {
  const dt = new Date(n * DAY);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function isoToDayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return dayNumber(y, m, d);
}

export function todayISO(ts: number = Date.now()): string {
  return dayNumberToISO(todayNumber(ts));
}

export function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** DD/MM/YYYY */
export function formatISO(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function formatTs(ts: number): string {
  return formatISO(dayNumberToISO(todayNumber(ts)));
}

export const NO_EXPIRY: Expiry = { kind: 'none', y: null, m: null, d: null, type: 'unknown' };

export function isValidExpiry(e: Expiry): boolean {
  if (e.kind === 'none') return true;
  if (!e.y || !e.m || e.y < 2000 || e.y > 2100 || e.m < 1 || e.m > 12) return false;
  if (e.kind === 'month') return e.d === null;
  return !!e.d && e.d >= 1 && e.d <= daysInMonth(e.y, e.m);
}

export function formatExpiry(e: Expiry): string {
  if (e.kind === 'none') return 'ללא תאריך';
  if (e.kind === 'month') return `${pad(e.m!)}/${e.y} (חודש בלבד)`;
  return `${pad(e.d!)}/${pad(e.m!)}/${e.y}`;
}

/**
 * Conservative interpretation of an expiry date.
 * - Full date: warning and "passed" are computed from the exact day.
 * - Month only: the warning window is computed from the FIRST day of the month
 *   (earliest plausible date, so we warn early), but the date is only treated as
 *   passed after the LAST day of the month (we never claim a date passed when it may not have).
 */
export function expiryBounds(e: Expiry): { early: number; late: number } | null {
  if (e.kind === 'none' || !e.y || !e.m) return null;
  if (e.kind === 'month') {
    return { early: dayNumber(e.y, e.m, 1), late: dayNumber(e.y, e.m, daysInMonth(e.y, e.m)) };
  }
  const n = dayNumber(e.y, e.m, e.d!);
  return { early: n, late: n };
}

export type ExpiryState = 'none' | 'ok' | 'soon' | 'passed';

export function expiryState(e: Expiry, warnDays: number, today: number = todayNumber()): ExpiryState {
  const b = expiryBounds(e);
  if (!b) return 'none';
  if (today > b.late) return 'passed';
  if (b.early - today <= warnDays) return 'soon';
  return 'ok';
}

/** Days until the (early) expiry bound; negative when passed. Used for sorting by urgency. */
export function daysUntil(e: Expiry, today: number = todayNumber()): number | null {
  const b = expiryBounds(e);
  if (!b) return null;
  if (today > b.late) return b.late - today;
  return b.early - today;
}

/** Sort key: earliest known expiry first, unknown last. */
export function expirySortKey(e: Expiry): number {
  const b = expiryBounds(e);
  return b ? b.early : Number.MAX_SAFE_INTEGER;
}

// ---- Weekly review periods (Israeli week: Sunday..Saturday) ----

/** Day number of the Sunday starting the week containing `today`. */
export function weekStart(today: number = todayNumber()): number {
  // 1970-01-01 was a Thursday (dow 4)
  const dow = (((today + 4) % 7) + 7) % 7;
  return today - dow;
}

export function dayOfWeek(n: number): number {
  return (((n + 4) % 7) + 7) % 7;
}

export function reviewPeriodId(today: number = todayNumber()): string {
  return `w-${dayNumberToISO(weekStart(today))}`;
}

/**
 * Weekly review is pending from Tuesday onwards when no review was completed
 * during the current Sunday-Saturday week (a review done Sunday/Monday before
 * a major shopping trip satisfies that week's Tuesday review).
 */
export function isReviewPending(lastCompletedAt: number | null, now: number = Date.now()): boolean {
  const today = todayNumber(now);
  if (dayOfWeek(today) < 2) return false;
  if (lastCompletedAt === null) return true;
  return todayNumber(lastCompletedAt) < weekStart(today);
}

export function monthKey(ts: number = Date.now()): string {
  const p = jerusalemParts(ts);
  return `${p.y}-${pad(p.m)}`;
}

export const HEB_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return `${HEB_MONTHS[m - 1]} ${y}`;
}
