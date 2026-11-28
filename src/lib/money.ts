const fmt = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 2, minimumFractionDigits: 0 });

export function formatAgorot(a: number | null): string {
  if (a === null) return 'לא ידוע';
  return fmt.format(a / 100);
}

/** Parse a shekel amount ("123.45", "123,45", "₪99") into agorot. */
export function parseShekels(s: string): number | null {
  const clean = s.replace(/[₪\s]/g, '').replace(',', '.');
  if (!clean) return null;
  const n = Number(clean);
  if (!Number.isFinite(n) || n < 0 || n > 100000) return null;
  return Math.round(n * 100);
}
