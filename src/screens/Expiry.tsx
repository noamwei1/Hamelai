import { CalendarCheck, CalendarClock } from 'lucide-react';
import { qtyText } from '../lib/categories';
import { useMemo, useState } from 'react';
import { useDerived, type ExpiryItem } from '../data/derived';
import { useStore } from '../data/store';
import { formatExpiry, isValidExpiry, NO_EXPIRY, todayNumber } from '../lib/dates';
import { formatQty } from '../lib/inventory';
import { displayName } from '../lib/normalize';
import type { Expiry, Product } from '../lib/types';
import { DateInput } from '../ui/DateInput';
import { Button, Card, ConfirmDialog, Empty, ExpiryBadge, NumberInput, Sheet, cx } from '../ui/components';
import { Header, Page } from '../ui/Layout';
import { AddToShoppingSheet, EditDateSheet } from '../ui/product';
import { navigate, useRoute } from '../ui/router';

// ---------------- כדאי לנצל קודם ----------------

export function UseFirstScreen() {
  const d = useDerived();
  const route = useRoute();
  const onlyPassed = route.params.get('filter') === 'passed';
  const today = todayNumber();
  const items = (onlyPassed ? d.passed : d.expiring).map((e) => ({ ...e, snoozed: (e.product.snoozed?.[e.batch.id] ?? 0) >= today }));
  items.sort((a, b) => Number(a.snoozed) - Number(b.snoozed) || a.days - b.days);
  return (
    <>
      <Header title="כדאי לנצל קודם" />
      <Page>
        <div className="flex gap-1.5 mt-1">
          <button type="button" onClick={() => navigate('/use-first')} aria-pressed={!onlyPassed} className={cx('min-h-9 px-3 rounded-full text-sm border', !onlyPassed ? 'bg-brand-700 text-white border-brand-700' : 'bg-white border-stone-200')}>הכול ({d.expiring.length})</button>
          <button type="button" onClick={() => navigate('/use-first?filter=passed')} aria-pressed={onlyPassed} className={cx('min-h-9 px-3 rounded-full text-sm border', onlyPassed ? 'bg-brand-700 text-white border-brand-700' : 'bg-white border-stone-200')}>עבר התאריך ({d.passed.length})</button>
        </div>
        <p className="text-xs text-stone-500 mt-3 leading-relaxed">התאריכים הם התאריכים שנרשמו מהאריזה. האפליקציה אינה קובעת אם מוצר בטוח לאכילה. אין לצרוך מוצר אחרי תאריך "לשימוש עד". תאריך של חודש בלבד: ההתראה מתחילה לפי תחילת החודש, וה"עבר" נקבע רק אחרי סוף החודש.</p>
        {items.length === 0 ? (
          <Empty icon={<CalendarCheck size={40} />} title="אין מוצרים שהתאריך שלהם מתקרב" />
        ) : (
          <div className="space-y-2 mt-3">{items.map((e) => <ExpiryCard key={`${e.product.id}-${e.batch.id}`} e={e} snoozed={e.snoozed} />)}</div>
        )}
      </Page>
    </>
  );
}

function ExpiryCard({ e, snoozed }: { e: ExpiryItem; snoozed: boolean }) {
  const { runOp, updateProduct } = useStore();
  const p = e.product;
  const b = e.batch;
  const [mode, setMode] = useState<null | 'discard' | 'shop' | 'date'>(null);
  const name = displayName(p);
  const today = todayNumber();
  const snooze = (days: number, text: string) => {
    updateProduct(p.id, { snoozed: { ...(p.snoozed ?? {}), [b.id]: today + days } });
    runOp({ type: 'verify', productId: p.id }, { toast: text, noUndo: true });
  };
  const consumed = () => {
    if (p.tracking === 'status') runOp({ type: 'removeBatch', productId: p.id, batchId: b.id }, { toast: `${name}: נצרך` });
    else runOp({ type: 'adjust', productId: p.id, delta: -(b.qty ?? 0), batchId: b.id }, { toast: `${name}: נצרך` });
  };
  return (
    <Card className={cx('p-3', snoozed && 'opacity-70')}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{name}</p>
          <p className="text-sm text-stone-600 num">{b.qty !== null ? formatQty(p, b.qty) + ' · ' : ''}{formatExpiry(b.expiry)}</p>
        </div>
        <div className="text-left">
          <ExpiryBadge state={e.state} />
          <p className="text-xs text-stone-500 mt-1">{e.state === 'passed' ? `לפני ${Math.abs(e.days)} ימים` : e.days <= 0 ? 'היום' : `בעוד ${e.days} ימים`}</p>
          {b.expiry.type !== 'unknown' && <p className="text-xs text-stone-500">{b.expiry.type === 'use_by' ? 'לשימוש עד' : 'עדיף להשתמש לפני'}</p>}
        </div>
      </div>
      {snoozed && <p className="text-xs text-stone-500 mt-1">סומן לבדיקה מאוחר יותר</p>}
      <div className="grid grid-cols-3 gap-1.5 mt-2">
        <Button size="sm" onClick={consumed}>נצרך</Button>
        <Button size="sm" onClick={() => setMode('discard')}>נזרק</Button>
        <Button size="sm" onClick={() => snooze(e.state === 'passed' ? 3 : Math.max(1, e.days), 'סומן: עדיין במלאי')}>עדיין במלאי</Button>
        <Button size="sm" onClick={() => snooze(2, 'נבדוק שוב בעוד יומיים')}>לבדיקה מאוחר יותר</Button>
        <Button size="sm" onClick={() => setMode('shop')}>לרשימת הקניות</Button>
        <Button size="sm" onClick={() => setMode('date')}>תיקון תאריך</Button>
      </div>
      {mode === 'discard' && <QuickDiscard product={p} batchId={b.id} max={b.qty} onClose={() => setMode(null)} />}
      {mode === 'shop' && <AddToShoppingSheet product={p} onClose={() => setMode(null)} />}
      {mode === 'date' && <EditDateSheet product={p} batchId={b.id} initial={b.expiry} onClose={() => setMode(null)} />}
    </Card>
  );
}

function QuickDiscard({ product, batchId, max, onClose }: { product: Product; batchId: string; max: number | null; onClose: () => void }) {
  const { runOp } = useStore();
  const isW = product.tracking === 'weight';
  const [val, setVal] = useState<number | null>(max === null ? null : isW ? max / 1000 : max);
  const [confirm, setConfirm] = useState(false);
  const amount = product.tracking === 'status' ? null : isW ? Math.round((val ?? 0) * 1000) : val;
  const go = () => {
    runOp({ type: 'discard', productId: product.id, qty: amount, batchId, newStatus: product.tracking === 'status' ? 'out' : null }, { toast: `נרשמה זריקה: ${displayName(product)}` });
    onClose();
  };
  const significant = amount !== null && amount >= (isW ? 1000 : 3);
  return (
    <Sheet open onClose={onClose} title="רישום זריקה" footer={<div className="py-2"><Button variant="danger" className="w-full" disabled={product.tracking !== 'status' && (!amount || amount <= 0 || (max !== null && amount > max))} onClick={() => (significant ? setConfirm(true) : go())}>רישום זריקה</Button></div>}>
      <p className="mb-3">{displayName(product)}</p>
      {product.tracking !== 'status' && <NumberInput value={val} onChange={setVal} step={isW ? 0.5 : 1} decimal={isW} ariaLabel="כמות שנזרקה" max={max === null ? 1000 : isW ? max / 1000 : max} />}
      {product.tracking === 'status' && <p className="text-sm text-stone-600">סימון התאריך יוסר והמצב יסומן "נגמר".</p>}
      <ConfirmDialog open={confirm} danger title="לרשום זריקה?" text={`לרשום שנזרקו ${amount !== null ? formatQty(product, amount) : ''}?`} confirmLabel="כן" onConfirm={go} onCancel={() => setConfirm(false)} />
    </Sheet>
  );
}

// ---------------- תאריכי תפוגה להשלמה ----------------

export function MissingDatesScreen() {
  const { missingDates } = useDerived();
  const route = useRoute();
  const session = route.params.get('session');
  const list = useMemo(() => {
    const l = session ? missingDates.filter((m) => m.batch.sessionId === session || m.batch.id.startsWith(`s_${session}_`)) : missingDates;
    return l.length ? l : missingDates;
  }, [missingDates, session]);
  return (
    <>
      <Header title="תאריכי תפוגה להשלמה" />
      <Page>
        <p className="text-sm text-stone-600 mt-1">אפשר להזין תאריך אחד לכל הכמות, לפצל לכמה תאריכים, או לדלג. לא חובה להשלים עכשיו.</p>
        {list.length === 0 ? (
          <Empty icon={<CalendarCheck size={40} />} title="כל התאריכים הושלמו" action={<Button variant="ghost" onClick={() => navigate('/')}>חזרה לבית</Button>} />
        ) : (
          <div className="space-y-2 mt-3">{list.map((m) => <MissingDateCard key={`${m.product.id}-${m.batch.id}`} product={m.product} batchId={m.batch.id} qty={m.batch.qty} />)}</div>
        )}
      </Page>
    </>
  );
}

function MissingDateCard({ product, batchId, qty }: { product: Product; batchId: string; qty: number | null }) {
  const { runOp } = useStore();
  const [open, setOpen] = useState(false);
  const [split, setSplit] = useState(false);
  const [expiry, setExpiry] = useState<Expiry>({ ...NO_EXPIRY, kind: 'day', y: new Date().getFullYear() });
  const [first, setFirst] = useState<number | null>(qty && qty > 1 ? Math.floor(qty / 2) : null);
  const [e2, setE2] = useState<Expiry>({ ...NO_EXPIRY, kind: 'day', y: new Date().getFullYear() });
  const name = displayName(product);
  const canSplit = product.tracking === 'count' && (qty ?? 0) > 1;
  const second = (qty ?? 0) - (first ?? 0);
  return (
    <Card className="p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="font-semibold">{name}</p>
          <p className="text-sm text-stone-600 num">{qty !== null ? formatQty(product, qty) : 'מוצר במעקב מצב'}</p>
        </div>
        {!open && <Button size="sm" variant="primary" onClick={() => setOpen(true)}><CalendarClock size={16} /> הזנת תאריך</Button>}
      </div>
      {open && (
        <div className="mt-3">
          <p className="text-sm font-medium mb-1">{split ? `חלק ראשון` : qty && qty > 1 ? `תאריך אחד לכל ה-${qty}` : 'תאריך'}</p>
          {split && <div className="mb-2"><NumberInput value={first} onChange={setFirst} max={(qty ?? 2) - 1} ariaLabel="כמות בחלק הראשון" /></div>}
          <DateInput value={expiry} onChange={setExpiry} allowNone={false} />
          {split && (
            <>
              <p className="text-sm font-medium mt-3 mb-1">חלק שני: {qtyText(second, product.unit)}</p>
              <DateInput value={e2} onChange={setE2} allowNone={false} />
            </>
          )}
          <div className="flex gap-2 mt-3 flex-wrap">
            <Button variant="primary" className="flex-1" disabled={!isValidExpiry(expiry) || (split && (!first || second <= 0 || !isValidExpiry(e2)))} onClick={() => {
              if (split) runOp({ type: 'splitBatch', productId: product.id, batchId, parts: [{ qty: first!, expiry }, { qty: second, expiry: e2 }] }, { toast: 'התאריכים נשמרו' });
              else runOp({ type: 'editBatch', productId: product.id, batchId, expiry }, { toast: 'התאריך נשמר' });
            }}>שמירה</Button>
            {canSplit && <Button onClick={() => setSplit(!split)}>{split ? 'תאריך אחד לכולם' : 'תאריכים שונים'}</Button>}
            <Button variant="ghost" onClick={() => runOp({ type: 'editBatch', productId: product.id, batchId, expiry: { ...NO_EXPIRY } }, { toast: 'סומן ללא תאריך' })}>ללא תאריך</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
