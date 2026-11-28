import { ArrowRight, Check, Plus, Receipt, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../data/store';
import { categoryName, qtyText } from '../lib/categories';
import { todayISO } from '../lib/dates';
import { formatQty, kgToGrams } from '../lib/inventory';
import { formatAgorot, parseShekels } from '../lib/money';
import { displayName } from '../lib/normalize';
import { uid } from '../lib/queue';
import { RETAILERS } from '../lib/receipt/parse';
import type { DraftItem, SessionDraft } from '../lib/session';
import type { Product, SessionKind } from '../lib/types';
import { SHOP_UNITS } from '../lib/categories';
import { Button, Card, ConfirmDialog, Field, NumberInput, Segmented, cx, inputCls } from '../ui/components';
import { ProductPicker } from '../ui/product';
import { navigate } from '../ui/router';

const DRAFT_KEY = 'hamlai.completeDraft';

interface Row {
  productId: string;
  qty: number | null;
  unit: string;
  invQty: number | null; // in product units: count units or KG (UI), converted on save
  leftover: 'keep' | 'drop';
  fromList: boolean;
  desired: number | null;
}

/** Convert a purchased quantity to inventory units when it can be done exactly. */
export function autoInv(p: Product, qty: number | null, unit: string): number | null {
  if (qty === null) return null;
  if (p.tracking === 'count' && unit === p.unit) return qty;
  if (p.tracking === 'count' && (unit === 'יחידה' || p.unit === 'יחידה') && Number.isInteger(qty)) return qty;
  if (p.tracking === 'weight' && unit === 'ק"ג') return qty;
  if (p.tracking === 'weight' && unit === 'גרם') return qty / 1000;
  return null;
}

function loadDraft(): { sessionId: string; rows: Row[]; store: string; kind: SessionKind; total: string; date: string } | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function CompleteScreen() {
  const { shopping, productMap, categories, completeSession, recentSessions } = useStore();
  const saved = useMemo(loadDraft, []);
  const [sessionId] = useState(() => saved?.sessionId ?? uid());
  const [rows, setRows] = useState<Row[]>(() => {
    if (saved?.rows?.length) return saved.rows;
    return shopping.filter((s) => s.purchased).map((s) => {
      const p = productMap.get(s.productId);
      const q = s.purchasedQty ?? s.desiredQty;
      return { productId: s.productId, qty: q, unit: s.unit, invQty: p ? autoInv(p, q, s.unit) : null, leftover: 'keep' as const, fromList: true, desired: s.desiredQty };
    });
  });
  const [store, setStore] = useState(saved?.store ?? '');
  const [kind, setKind] = useState<SessionKind>(saved?.kind ?? 'major');
  const [total, setTotal] = useState(saved?.total ?? '');
  const [date, setDate] = useState(saved?.date ?? todayISO());
  const [picking, setPicking] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState(false);
  const alreadyDone = recentSessions.some((s) => s.id === sessionId);

  // keep the draft (with its stable session id) across refreshes, so a retry never creates a second session
  useEffect(() => {
    if (done) return;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ sessionId, rows, store, kind, total, date })); } catch { /* ignore */ }
  }, [sessionId, rows, store, kind, total, date, done]);

  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => {
    if (j !== i) return r;
    const n = { ...r, ...patch };
    const p = productMap.get(n.productId);
    if (p && (patch.qty !== undefined || patch.unit !== undefined)) {
      const a = autoInv(p, n.qty, n.unit);
      if (a !== null) n.invQty = a;
    }
    return n;
  }));

  const totalAgorot = total.trim() ? parseShekels(total) : null;
  const invalidTotal = total.trim() !== '' && totalAgorot === null;
  const rowsValid = rows.every((r) => {
    const p = productMap.get(r.productId);
    if (!p || !r.qty || r.qty <= 0) return false;
    if (p.tracking === 'status') return true;
    if (r.invQty === null || r.invQty <= 0) return false;
    return p.tracking === 'weight' || Number.isInteger(r.invQty);
  });

  const finish = () => {
    const items: DraftItem[] = rows.map((r) => {
      const p = productMap.get(r.productId)!;
      return {
        productId: p.id,
        name: displayName(p),
        category: p.category,
        qty: r.qty!,
        unit: r.unit,
        invQty: p.tracking === 'status' ? null : p.tracking === 'weight' ? kgToGrams(r.invQty!) : r.invQty,
        expiry: null,
        leftover: r.leftover,
        lineAgorot: null,
      };
    });
    const draft: SessionDraft = { id: sessionId, date, store: store.trim(), kind, totalAgorot, items, categorySpend: {}, unattributedDiscount: 0, receiptFingerprint: null };
    completeSession(draft);
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
    setDone(true);
    setConfirm(false);
  };

  if (done || alreadyDone) {
    const needDates = rows.some((r) => productMap.get(r.productId)?.trackExpiry);
    return (
      <div className="min-h-dvh max-w-lg mx-auto px-4 py-10 text-center">
        <div className="mx-auto w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center"><Check size={36} /></div>
        <h1 className="text-xl font-bold mt-4">הקנייה נרשמה</h1>
        <p className="text-stone-600 mt-2">המוצרים הועברו למלאי. פריטים שלא נקנו נשארו ברשימה.</p>
        <div className="flex flex-col gap-2 mt-6">
          {needDates && <Button variant="primary" size="lg" onClick={() => navigate(`/dates?session=${sessionId}`)}>השלמת תאריכי תפוגה</Button>}
          <Button size="lg" onClick={() => navigate(`/receipt?session=${sessionId}`)}><Receipt size={20} /> סריקת הקבלה של הקנייה הזו</Button>
          <Button variant="ghost" onClick={() => navigate('/')}>חזרה לבית</Button>
        </div>
        <p className="text-xs text-stone-500 mt-4">סריקת קבלה לאחר מכן לא תוסיף שוב מוצרים שכבר נרשמו.</p>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#f6f6f3]">
      <header className="sticky top-0 z-30 bg-white border-b border-stone-200 px-3 py-2 flex items-center gap-2">
        <button type="button" onClick={() => history.back()} className="p-2.5 rounded-full active:bg-stone-100" aria-label="חזרה"><ArrowRight size={24} /></button>
        <h1 className="text-lg font-bold">סיימתי לקנות</h1>
      </header>
      <main className="max-w-lg mx-auto px-4 pb-32">
        <h2 className="font-semibold mt-4 mb-2">1. מה נקנה בפועל</h2>
        {rows.length === 0 && <p className="text-sm text-stone-500 mb-2">לא סומנו מוצרים ברשימה. אפשר להוסיף כאן מוצרים שנקנו.</p>}
        <div className="space-y-2">
          {rows.map((r, i) => {
            const p = productMap.get(r.productId);
            if (!p) return null;
            const partial = r.fromList && r.desired !== null && r.qty !== null && r.qty < r.desired;
            const needsInv = p.tracking !== 'status' && autoInv(p, r.qty, r.unit) === null;
            return (
              <Card key={r.productId} className="p-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">{displayName(p)}</p>
                    <p className="text-xs text-stone-500">{categoryName(categories, p.category)}{r.desired !== null ? ` · מתוכנן ${qtyText(r.desired, r.unit)}` : ' · לא היה ברשימה'}</p>
                  </div>
                  <button type="button" className="p-2 text-stone-400" aria-label="הסרה מהקנייה" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Trash2 size={18} /></button>
                </div>
                <div className="flex items-center gap-2 mt-2 flex-wrap">
                  <NumberInput value={r.qty} onChange={(v) => setRow(i, { qty: v })} step={r.unit === 'ק"ג' ? 0.5 : 1} decimal={r.unit === 'ק"ג' || r.unit === 'ליטר'} ariaLabel="כמות שנקנתה" />
                  <select aria-label="יחידה" className={cx(inputCls, 'w-28')} value={r.unit} onChange={(e) => setRow(i, { unit: e.target.value })}>{SHOP_UNITS.map((u) => <option key={u}>{u}</option>)}</select>
                </div>
                {p.tracking === 'status' ? (
                  <p className="text-xs text-stone-500 mt-2">המצב במלאי יסומן "יש מספיק" (ללא כמות מדויקת).</p>
                ) : needsInv ? (
                  <div className="mt-2 p-2 rounded-xl bg-amber-50 border border-amber-200">
                    <p className="text-sm text-amber-900 mb-1">כמה להוסיף למלאי ({p.tracking === 'weight' ? 'ק"ג' : p.unit})?</p>
                    <NumberInput value={r.invQty} onChange={(v) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, invQty: v } : x)))} step={p.tracking === 'weight' ? 0.5 : 1} decimal={p.tracking === 'weight'} ariaLabel="כמות למלאי" />
                  </div>
                ) : (
                  <p className="text-xs text-stone-500 mt-2">יתווסף למלאי: {formatQty(p, p.tracking === 'weight' ? kgToGrams(r.invQty ?? 0)! : r.invQty ?? 0)}</p>
                )}
                {partial && (
                  <div className="mt-2">
                    <p className="text-sm text-stone-600 mb-1">נקנו פחות מהמתוכנן. מה לעשות עם היתרה ({qtyText((r.desired ?? 0) - (r.qty ?? 0), r.unit)})?</p>
                    <Segmented ariaLabel="יתרה" value={r.leftover} onChange={(v) => setRow(i, { leftover: v })} options={[{ value: 'keep', label: 'להשאיר ברשימה' }, { value: 'drop', label: 'כבר לא צריך' }]} />
                  </div>
                )}
              </Card>
            );
          })}
        </div>
        <Button variant="ghost" className="w-full mt-2" onClick={() => setPicking(true)}><Plus size={18} /> הוספת מוצר שנקנה</Button>

        <h2 className="font-semibold mt-5 mb-2">2. פרטי הקנייה</h2>
        <Card className="p-3">
          <Field label="רשת / חנות (לא חובה)">
            <div className="flex flex-wrap gap-1.5 mb-2">
              {RETAILERS.map((r) => (
                <button key={r.name} type="button" onClick={() => setStore(r.name)} aria-pressed={store === r.name} className={cx('min-h-9 px-3 rounded-full text-sm border', store === r.name ? 'bg-brand-700 text-white border-brand-700' : 'bg-white border-stone-200')}>{r.name}</button>
              ))}
            </div>
            <input className={inputCls} value={store} onChange={(e) => setStore(e.target.value)} placeholder="או שם אחר" maxLength={60} />
          </Field>
          <Field label="סוג הקנייה">
            <Segmented ariaLabel="סוג הקנייה" value={kind} onChange={setKind} options={[{ value: 'major', label: 'קנייה גדולה' }, { value: 'supplementary', label: 'קנייה משלימה' }]} />
          </Field>
          <Field label="סכום ששולם (לא חובה)" hint="אם לא תזינו סכום, הקנייה תיספר בלי סכום — לא כאפס.">
            <input className={cx(inputCls, 'ltr text-left')} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="₪" />
            {invalidTotal && <span className="text-sm text-red-700">סכום לא תקין</span>}
          </Field>
          <Field label="תאריך">
            <input type="date" className={inputCls} value={date} max={todayISO()} onChange={(e) => setDate(e.target.value || todayISO())} />
          </Field>
        </Card>
        <p className="text-xs text-stone-500 mt-3">יש קבלה? אחרי הסיום אפשר לסרוק אותה ולהשלים פירוט קטגוריות, בלי שהמוצרים יתווספו פעמיים.</p>
      </main>
      <div className="fixed bottom-0 inset-x-0 bg-white border-t border-stone-200 p-3 safe-bottom z-30">
        <div className="max-w-lg mx-auto">
          <Button variant="success" size="lg" className="w-full" disabled={rows.length === 0 || !rowsValid || invalidTotal} onClick={() => setConfirm(true)}>
            <Check /> סיום והעברה למלאי
          </Button>
        </div>
      </div>
      <ConfirmDialog open={confirm} title="לסיים את הקנייה?" text={<>{rows.length} מוצרים יועברו למלאי{totalAgorot !== null ? `, סכום ${formatAgorot(totalAgorot)}` : ''}. מוצרים שלא נקנו יישארו ברשימה.</>} confirmLabel="סיום" onConfirm={finish} onCancel={() => setConfirm(false)} />
      {picking && <ProductPicker title="הוספת מוצר שנקנה" onClose={() => setPicking(false)} onPick={(p) => {
        setPicking(false);
        if (rows.some((r) => r.productId === p.id)) return;
        const unit = p.tracking === 'weight' ? 'ק"ג' : p.unit || 'יחידה';
        setRows((rs) => [...rs, { productId: p.id, qty: null, unit, invQty: null, leftover: 'drop', fromList: !!shopping.find((s) => s.id === p.id), desired: shopping.find((s) => s.id === p.id)?.desiredQty ?? null }]);
      }} />}
    </div>
  );
}
