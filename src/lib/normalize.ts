// Hebrew text normalization and fuzzy product matching (local, rule-based).

const NIQQUD = /[֑-ׇ]/g;
const FINALS: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };

export function normalizeText(s: string): string {
  return s
    .replace(NIQQUD, '')
    .replace(/[״"׳'`]/g, '')
    .replace(/[^֐-׿a-zA-Z0-9.\s]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Very light Hebrew stemming for matching: final letters, plural/construct suffixes, definite article. */
export function stemWord(w: string): string {
  let s = w.replace(/[ךםןףץ]/g, (c) => FINALS[c]);
  if (s.length > 3 && s.startsWith('ה')) s = s.slice(1);
  if (s.length > 4 && (s.endsWith('ימ') || s.endsWith('ות'))) s = s.slice(0, -2);
  else if (s.length > 3 && (s.endsWith('י') || s.endsWith('ת') || s.endsWith('ה'))) s = s.slice(0, -1);
  return s;
}

export function tokens(s: string): string[] {
  return normalizeText(s).split(' ').filter(Boolean);
}

export function stemTokens(s: string): string[] {
  return tokens(s).map(stemWord);
}

export function productNorm(name: string, variant: string): string {
  return stemTokens(`${name} ${variant}`).join(' ');
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

function tokenSim(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a))) return 0.85;
  const d = levenshtein(a, b);
  const m = Math.max(a.length, b.length);
  const sim = 1 - d / m;
  return m >= 4 && sim >= 0.7 ? sim * 0.9 : 0;
}

export interface Matchable {
  id: string;
  name: string;
  variant: string;
  aliases: string[];
  archived?: boolean;
}

/**
 * Score how well a query phrase matches a product.
 * Returns {score 0..1, coverage}: score rewards query tokens found in the product,
 * and penalises product tokens (e.g. variant) not mentioned in the query.
 */
export function matchScore(query: string, p: Matchable): number {
  const q = stemTokens(query);
  if (q.length === 0) return 0;
  const qNorm = q.join(' ');
  for (const a of p.aliases) {
    if (a === qNorm) return 1;
  }
  const base = stemTokens(p.name);
  const full = stemTokens(`${p.name} ${p.variant}`);
  let hit = 0;
  for (const t of q) {
    let best = 0;
    for (const f of full) best = Math.max(best, tokenSim(t, f));
    hit += best;
  }
  const qCover = hit / q.length;
  // name tokens must be covered
  let nameHit = 0;
  for (const b of base) {
    let best = 0;
    for (const t of q) best = Math.max(best, tokenSim(t, b));
    nameHit += best;
  }
  const nameCover = base.length ? nameHit / base.length : 0;
  if (nameCover < 0.6 && qCover < 0.8) return 0;
  const extra = Math.max(0, full.length - q.length);
  return Math.max(0, qCover * 0.6 + nameCover * 0.4 - extra * 0.05);
}

export interface MatchResult<T> {
  best: T | null;
  candidates: T[];
  ambiguous: boolean;
}

/**
 * Find products matching a phrase. A match is ambiguous when several products
 * score similarly (e.g. "טונה" vs "טונה בשמן"/"טונה במים") — we never guess between variants.
 */
export function findProducts<T extends Matchable>(query: string, products: T[], opts: { includeArchived?: boolean } = {}): MatchResult<T> {
  const scored = products
    .filter((p) => opts.includeArchived || !p.archived)
    .map((p) => ({ p, s: matchScore(query, p) }))
    .filter((x) => x.s >= 0.5)
    .sort((a, b) => b.s - a.s);
  if (scored.length === 0) return { best: null, candidates: [], ambiguous: false };
  const top = scored[0];
  const close = scored.filter((x) => top.s - x.s < 0.12);
  if (top.s >= 0.99 && (close.length === 1 || close[1].s < 0.99)) {
    return { best: top.p, candidates: [top.p], ambiguous: false };
  }
  if (close.length > 1) return { best: null, candidates: close.map((x) => x.p), ambiguous: true };
  if (top.s >= 0.7) return { best: top.p, candidates: [top.p], ambiguous: false };
  return { best: null, candidates: scored.slice(0, 4).map((x) => x.p), ambiguous: true };
}

export function displayName(p: { name: string; variant: string }): string {
  return p.variant ? `${p.name} ${p.variant}` : p.name;
}
