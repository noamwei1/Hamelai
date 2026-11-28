import { Check, ClipboardCheck, Pause, PackagePlus, SkipForward } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useStore } from '../data/store';
import { COUNT_UNITS, SUGGESTIONS, categoryName, sortedCategories, type Suggestion } from '../lib/categories';
import { NO_EXPIRY, formatTs, isValidExpiry, reviewPeriodId } from '../lib/dates';
import { effectiveStatus, kgToGrams } from '../lib/inventory';
import { displayName, matchScore } from '../lib/normalize';
import { reviewOrder } from '../lib/review';
import { STATUS_LABEL, type Expiry, type Product, type StockStatus, type Tracking } from '../lib/types';
import { DateInput } from '../ui/DateInput';
import { Button, Card, NumberInput, Segmented, StatusPicker, StockText, cx, inputCls } from '../ui/components';
import { Header, Page } from '../ui/Layout';
import { AddToShoppingSheet, NewProductSheet } from '../ui/product';
import { InventoryRow } from './Inventory';
import { navigate } from '../ui/router';

// ---------------- Weekly / on-demand inventory review ----------------

export function ReviewScreen() {
  const { products, categories, review, setReview, setSettings, settings, runOp, updateProduct } = useStore();
  const [shopFor, setShopFor] = useState<Product | null>(null);
  const [editQty, setEditQty] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const order = useMemo(() => reviewOrder(products, categories), [products, categories]);
  const done = review?.status === 'in_progress' ? review.done ?? {} : {};
  const remaining = order.filter((p) => !(p.id in done));
  const total = order.length + Object.keys(done).filter((id) => !order.some((p) => p.id === id)).length;
  const current = remaining[0];

  const mark = (p: Product, action: string) => {
    setReview({ done: { [p.id]: action } } as never);
    setEditing(false);
    setEditQty(null);
  };
  const finish = () => {
    const now = Date.now();
    setReview({ status: 'done', completedAt: now });
    setSettings({ lastReviewCompletedAt: now });
    navigate('/');
  };

  if (!review || review.status !== 'in_progress') {
    return (
      <>
        <Header title="סקירת מלאי" />
        <Page>
          <Card className="p-5 mt-2 text-center">
            <ClipboardCheck size={40} className="mx-auto text-brand-700" />
            <p className="font-semibold text-lg mt-2">סקירה מודרכת של המלאי</p>
            <p className="text-sm text-stone-600 mt-1">מעבר מהיר על המוצרים, מהחשובים לבדיקה ועד השאר. אפשר לעצור ולהמשיך בכל שלב — גם מהטלפון השני.</p>
            <p className="text-xs text-stone-500 mt-2">{settings.lastReviewCompletedAt ? `סקירה אחרונה הושלמה: ${formatTs(settings.lastReviewCompletedAt)}` : 'עדיין לא בוצעה סקירה'}</p>
            <Button variant="primary" size="lg" className="w-full mt-4" disabled={order.length === 0} onClick={() => setReview({ id: reviewPeriodId(), status: 'in_progress', startedAt: Date.now(), completedAt: null, done: {} })}>התחלת סקירה ({order.length} מוצרים)</Button>
            {order.length === 0 && <p className="text-sm text-stone-500 mt-2">אין עדיין מוצרים במלאי.</p>}
          </Card>
        </Page>
      </>
    );
  }

  const doneCount = total - remaining.length;
  return (
    <>
      <Header title="סקירת מלאי" showSearch={false} />
      <Page>
        <div className="mt-1">
          <div className="flex justify-between text-sm text-stone-600"><span>התקדמות</span><span className="num">{doneCount} / {total}</span></div>
          <div className="h-2 bg-stone-200 rounded-full mt-1 overflow-hidden"><div className="h-full bg-brand-600" style={{ width: `${total ? (doneCount / total) * 100 : 0}%` }} /></div>
        </div>
        {current ? (
          <Card className="p-4 mt-4">
            <p className="text-xs text-stone-500">{categoryName(categories, current.category)}</p>
            <p className="text-xl font-bold mt-0.5">{displayName(current)}</p>
            <div className="mt-2 flex items-center gap-2 text-sm">רשום כעת: <StockText p={current} /></div>
            {current.lastVerifiedAt && <p className="text-xs text-stone-500 mt-1">נבדק לאחרונה: {formatTs(current.lastVerifiedAt)}</p>}
            {editing ? (
              <div className="mt-3">
                {current.tracking === 'status' ? (
                  <StatusPicker value={effectiveStatus(current)} onChange={(s) => { runOp({ type: 'setStatus', productId: current.id, status: s }); mark(current, 'status'); }} />
                ) : (
                  <div className="flex items-center gap-2">
                    <NumberInput value={editQty} onChange={setEditQty} step={current.tracking === 'weight' ? 0.5 : 1} decimal={current.tracking === 'weight'} ariaLabel="כמות" />
                    <span>{current.tracking === 'weight' ? 'ק"ג' : current.unit}</span>
                    <Button variant="primary" disabled={editQty === null} onClick={() => {
                      const q = current.tracking === 'weight' ? kgToGrams(editQty!)! : editQty!;
                      runOp({ type: 'setQty', productId: current.id, qty: q, seenTotal: current.total });
                      mark(current, 'qty');
                    }}>שמירה</Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 mt-4">
                <Button variant="success" className="col-span-2" size="lg" onClick={() => { runOp({ type: 'verify', productId: current.id }); mark(current, 'ok'); }}><Check /> המלאי נכון</Button>
                <Button onClick={() => { setEditing(true); setEditQty(current.tracking === 'weight' ? current.total / 1000 : current.total); }}>עדכון {current.tracking === 'status' ? 'מצב' : 'כמות'}</Button>
                <Button onClick={() => { runOp({ type: 'setStatus', productId: current.id, status: 'out' }); mark(current, 'out'); }}>{STATUS_LABEL.out}</Button>
                <Button onClick={() => { runOp({ type: 'setStatus', productId: current.id, status: 'low' }); mark(current, 'low'); }}>{STATUS_LABEL.low}</Button>
                <Button onClick={() => setShopFor(current)}>הוספה לקניות</Button>
                <Button variant="ghost" onClick={() => mark(current, 'skip')}><SkipForward size={18} /> דילוג</Button>
                <Button variant="ghost" onClick={() => { updateProduct(current.id, { archived: true }); mark(current, 'archived'); }}>לא רלוונטי יותר</Button>
              </div>
            )}
          </Card>
        ) : (
          <Card className="p-5 mt-4 text-center">
            <Check size={36} className="mx-auto text-emerald-600" />
            <p className="font-semibold mt-2">עברתם על כל המוצרים</p>
          </Card>
        )}
        <div className="flex gap-2 mt-4">
          <Button variant="primary" className="flex-1" onClick={finish}>סיום הסקירה</Button>
          <Button onClick={() => navigate('/')}><Pause size={18} /> השהיה</Button>
        </div>
        {remaining.length > 1 && (
          <p className="text-xs text-stone-500 mt-3">הבאים בתור: {remaining.slice(1, 5).map((p) => displayName(p)).join(', ')}{remaining.length > 5 ? '…' : ''}</p>
        )}
      </Page>
      {shopFor && <AddToShoppingSheet product={shopFor} onClose={() => setShopFor(null)} onDone={() => mark(shopFor, 'shop')} />}
    </>
  );
}

// ---------------- Initial household setup ----------------

export function OnboardingScreen() {
  const { categories, onboarding, setOnboarding, products } = useStore();
  const cats = sortedCategories(categories);
  const step = Math.min(onboarding?.step ?? 0, cats.length - 1);
  const cat = cats[step];
  const [adding, setAdding] = useState(false);
  if (!cat) return null;
  const inCat = products.filter((p) => p.category === cat.id && !p.archived);
  const suggestions = SUGGESTIONS.filter((s) => s.category === cat.id && !products.some((p) => matchScore(`${s.name} ${s.variant ?? ''}`, p) >= 0.95 && (p.variant || '') === (s.variant ?? '')));
  const go = (n: number) => setOnboarding({ step: Math.max(0, Math.min(cats.length - 1, n)) });
  return (
    <>
      <Header title="ספירת מלאי ראשונית" showSearch={false} />
      <Page>
        <div className="mt-1">
          <div className="flex justify-between text-sm text-stone-600"><span>קטגוריה {step + 1} מתוך {cats.length}</span><span>{inCat.length} מוצרים</span></div>
          <div className="h-2 bg-stone-200 rounded-full mt-1 overflow-hidden"><div className="h-full bg-brand-600" style={{ width: `${((step + 1) / cats.length) * 100}%` }} /></div>
        </div>
        <h2 className="text-xl font-bold mt-4">{cat.name}</h2>
        <p className="text-sm text-stone-600">סמנו מה יש בבית או מה תרצו לעקוב אחריו. אלה הצעות בלבד — רק מה שתאשרו יישמר. ההתקדמות משותפת לשניכם.</p>

        {inCat.length > 0 && (
          <>
            <p className="font-medium mt-4 mb-2">במלאי</p>
            <div className="space-y-2">{inCat.map((p) => <InventoryRow key={p.id} p={p} compact />)}</div>
          </>
        )}
        {suggestions.length > 0 && (
          <>
            <p className="font-medium mt-4 mb-2">הצעות</p>
            <div className="space-y-2">{suggestions.map((s) => <SuggestionRow key={`${s.name}-${s.variant ?? ''}`} s={s} />)}</div>
          </>
        )}
        <Button variant="ghost" className="w-full mt-3" onClick={() => setAdding(true)}><PackagePlus size={18} /> מוצר אחר ב{cat.name}</Button>

        <div className="flex gap-2 mt-6">
          {step > 0 && <Button onClick={() => go(step - 1)}>הקודם</Button>}
          {step < cats.length - 1 ? (
            <Button variant="primary" className="flex-1" onClick={() => go(step + 1)}>הבא: {cats[step + 1].name}</Button>
          ) : (
            <Button variant="success" className="flex-1" onClick={() => { setOnboarding({ done: true }); navigate('/'); }}><Check /> סיום הספירה</Button>
          )}
        </div>
        <Button variant="ghost" className="w-full mt-2" onClick={() => navigate('/')}><Pause size={18} /> השהיה — אפשר להמשיך אחר כך</Button>
        {onboarding?.done && <p className="text-xs text-stone-500 text-center mt-2">הספירה הראשונית כבר סומנה כהושלמה. אפשר להמשיך להוסיף מוצרים.</p>}
      </Page>
      {adding && <NewProductSheet initialCategory={cat.id} onClose={() => setAdding(false)} onCreated={() => setAdding(false)} />}
    </>
  );
}

function SuggestionRow({ s }: { s: Suggestion }) {
  const { createProduct, runOp, categories } = useStore();
  const [open, setOpen] = useState(false);
  const [tracking, setTracking] = useState<Tracking>(s.tracking);
  const [unit, setUnit] = useState(s.unit === 'ק"ג' ? 'יחידה' : s.unit);
  const [qty, setQty] = useState<number | null>(null);
  const [status, setStatus] = useState<StockStatus>('enough');
  const [expiry, setExpiry] = useState<Expiry>({ ...NO_EXPIRY });
  const cat = categories.find((c) => c.id === s.category);
  const trackExpiry = cat?.expiryDefault ?? false;
  const name = s.variant ? `${s.name} ${s.variant}` : s.name;
  const save = () => {
    const p = createProduct({ name: s.name, variant: s.variant ?? '', category: s.category, tracking, unit, trackExpiry });
    if (tracking === 'status') {
      runOp({ type: 'setStatus', productId: p.id, status });
      if (expiry.kind !== 'none') runOp({ type: 'addBatch', productId: p.id, qty: null, expiry });
    } else {
      const q = tracking === 'weight' ? kgToGrams(qty ?? 0) : qty;
      if (q && q > 0) runOp({ type: 'addBatch', productId: p.id, qty: q, expiry });
    }
    setOpen(false);
  };
  return (
    <Card className="p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{name}</span>
        {!open && <Button size="sm" onClick={() => setOpen(true)}>יש / לעקוב</Button>}
      </div>
      {open && (
        <div className="mt-3 space-y-3">
          <Segmented ariaLabel="אופן מעקב" value={tracking} onChange={setTracking} options={[{ value: 'status', label: 'מצב' }, { value: 'count', label: 'יחידות' }, { value: 'weight', label: 'משקל' }]} />
          {tracking === 'status' ? <StatusPicker value={status} onChange={setStatus} /> : (
            <div className="flex items-center gap-2 flex-wrap">
              <NumberInput value={qty} onChange={setQty} step={tracking === 'weight' ? 0.5 : 1} decimal={tracking === 'weight'} ariaLabel="כמות בבית" />
              {tracking === 'count' ? (
                <select aria-label="יחידה" className={cx(inputCls, 'w-28')} value={unit} onChange={(e) => setUnit(e.target.value)}>{COUNT_UNITS.map((u) => <option key={u}>{u}</option>)}</select>
              ) : <span>ק"ג</span>}
            </div>
          )}
          {trackExpiry && (
            <div>
              <p className="text-sm text-stone-600 mb-1">תאריך תפוגה (אפשר לדלג)</p>
              <DateInput value={expiry} onChange={setExpiry} />
            </div>
          )}
          <div className="flex gap-2">
            <Button variant="primary" className="flex-1" disabled={!isValidExpiry(expiry)} onClick={save}>{tracking !== 'status' && !qty ? 'לעקוב (כמות 0)' : 'שמירה'}</Button>
            <Button onClick={() => setOpen(false)}>ביטול</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

