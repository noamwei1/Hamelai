// Extract candidate expiry dates from OCR text of a package label.
// Candidates are only suggestions; the user must confirm or correct them.

import { daysInMonth } from './dates';
import type { Expiry } from './types';

export interface DateCandidate {
  expiry: Expiry;
  source: string;
}

export function extractExpiryCandidates(text: string, nowYear: number = new Date().getFullYear()): DateCandidate[] {
  const t = text
    .replace(/[oOםס]/g, '0')
    .replace(/[lI|]/g, '1')
    .replace(/[,]/g, '.');
  const out: DateCandidate[] = [];
  const seen = new Set<string>();
  const add = (e: Expiry, src: string) => {
    const k = `${e.kind}-${e.y}-${e.m}-${e.d}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ expiry: e, source: src });
    }
  };
  const type: Expiry['type'] = /(לשימוש\s*עד|use\s*by)/i.test(text) ? 'use_by' : /(עדיף|best\s*before|bb)/i.test(text) ? 'best_before' : 'unknown';
  const okYear = (y: number) => y >= nowYear - 2 && y <= nowYear + 10;
  // dd/mm/yyyy, dd.mm.yy, dd-mm-yy
  const full = /(?<!\d)(\d{1,2})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{4}|\d{2})(?!\d)/g;
  const used: [number, number][] = [];
  for (const m of t.matchAll(full)) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (mo >= 1 && mo <= 12 && okYear(y) && d >= 1 && d <= daysInMonth(y, mo)) {
      add({ kind: 'day', y, m: mo, d, type }, m[0]);
      used.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
    }
  }
  // ddmmyy written without separators (e.g. 041226)
  for (const m of t.matchAll(/(?<!\d)(\d{2})(\d{2})(\d{2})(?!\d)/g)) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = 2000 + Number(m[3]);
    if (mo >= 1 && mo <= 12 && okYear(y) && d >= 1 && d <= daysInMonth(y, mo)) add({ kind: 'day', y, m: mo, d, type }, m[0]);
  }
  // mm/yyyy or mm/yy (month only) — skip spans already used by full dates
  for (const m of t.matchAll(/(?<![\d/.\-])(\d{1,2})\s*[/.\-]\s*(\d{4}|\d{2})(?![\d/.\-])/g)) {
    const start = m.index ?? 0;
    if (used.some(([a, b]) => start >= a && start < b)) continue;
    const mo = Number(m[1]);
    let y = Number(m[2]);
    if (y < 100) y += 2000;
    if (mo >= 1 && mo <= 12 && okYear(y)) add({ kind: 'month', y, m: mo, d: null, type }, m[0]);
  }
  return out;
}
