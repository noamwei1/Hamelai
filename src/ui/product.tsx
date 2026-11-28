import { Archive, ArchiveRestore, CalendarClock, Check, Pencil, Plus, Search, ShoppingCart, Star, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { repo, useStore } from '../data/store';
import { COUNT_UNITS, SHOP_UNITS, categoryName, qtyText, recommendTracking, sortedCategories } from '../lib/categories';
import { daysUntil, expiryState, formatExpiry, isValidExpiry, NO_EXPIRY } from '../lib/dates';
import { effectiveStatus, fifoOrder, formatQty, kgToGrams } from '../lib/inventory';
import { displayName, findProducts, matchScore } from '../lib/normalize';
import { STATUS_LABEL, TRACKING_LABEL, type Expiry, type Product, type StockStatus, type Tracking } from '../lib/types';
import { DateInput } from './DateInput';
import { Button, ConfirmDialog, ExpiryBadge, Field, inputCls, NumberInput, Segmented, Sheet, StatusBadge, StatusPicker, Stepper, StockText, cx } from './components';

// ---------- Product form (create / edit) ----------

export interface ProductFormValue {
  name: string;
  variant: string;
  category: string;
  tracking: Tracking;
  unit: string;
  packageSize: string;
  trackExpiry: boolean;
  favorite: boolean;
}

export function ProductFormFields({ v, set, isNew }: { v: ProductFormValue; set: (p: Partial<ProductFormValue>) => void; isNew: boolean }) {
  const { categories } = useStore();
  const [trackingTouched, setTrackingTouched] = useState(!isNew);
  return (
    <>
      <Field label="שם המוצר">
        <input className={inputCls} value={v.name} onChange={(e) => set({ name: e.target.value })} placeholder="לדוגמה: טונה" maxLength={80} />
      </Field>
      <Field label="סוג / גודל (לא חובה)" hint="רק כשיש הבדל מעשי, למשל: בשמן / במים, 1 ליטר / 2 ליטר. לא צריך מותג.">
        <input className={inputCls} value={v.variant} onChange={(e) => set({ variant: e.target.value })} placeholder="לדוגמה: בשמן" maxLength={60} />
      </Field>
      <Field label="קטגוריה">
        <select className={inputCls} value={v.category} onChange={(e) => {
          const cat = categories.find((c) => c.id === e.target.value);
          set({ category: e.target.value, ...(trackingTouched ? {} : { tracking: recommendTracking(e.target.value) }), ...(isNew ? { trackExpiry: cat?.expiryDefault ?? false } : {}) });
        }}>
          {sortedCategories(categories).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <Field label="אופן מעקב" hint={isNew && !trackingTouched ? 'הומלץ לפי הקטגוריה. אפשר לשנות.' : undefined}>
        <select className={inputCls} value={v.tracking} disabled={!isNew} onChange={(e) => { setTrackingTouched(true); set({ tracking: e.target.value as Tracking }); }}>
          {(Object.keys(TRACKING_LABEL) as Tracking[]).map((t) => <option key={t} value={t}>{TRACKING_LABEL[t]}</option>)}
        </select>
      </Field>
      {v.tracking === 'count' && (
        <Field label="יחידת ספירה">
          <select className={inputCls} value={v.unit} onChange={(e) => set({ unit: e.target.value })}>
            {COUNT_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </Field>
      )}
      <Field label="גודל אריזה (לא חובה)">
        <input className={inputCls} value={v.packageSize} onChange={(e) => set({ packageSize: e.target.value })} placeholder='לדוגמה: 500 גרם' maxLength={40} />
      </Field>
      <label className="flex items-center gap-3 min-h-12">
        <input type="checkbox" className="w-5 h-5 accent-brand-700" checked={v.trackExpiry} onChange={(e) => set({ trackExpiry: e.target.checked })} />
        <span>מעקב תאריכי תפוגה</span>
      </label>
      <label className="flex items-center gap-3 min-h-12">
        <input type="checkbox" className="w-5 h-5 accent-brand-700" checked={v.favorite} onChange={(e) => set({ favorite: e.target.checked })} />
        <span>מועדף (יוצג ראשון)</span>
      </label>
    </>
  );
}

export function emptyForm(name = '', category = 'other'): ProductFormValue {
  return { name, variant: '', category, tracking: recommendTracking(category), unit: 'יחידה', packageSize: '', trackExpiry: false, favorite: false };
}

export function NewProductSheet({ initialName = '', initialCategory, onClose, onCreated }: { initialName?: string; initialCategory?: string; onClose: () => void; onCreated: (p: Product) => void }) {
  const { createProduct, products, runOp, updateProduct, categories } = useStore();
  const [v, setV] = useState<ProductFormValue>(() => ({ ...emptyForm(initialName, initialCategory ?? 'other'), trackExpiry: categories.find((c) => c.id === initialCategory)?.expiryDefault ?? false }));
  const [qty, setQty] = useState<number | null>(null);
  const [status, setStatus] = useState<StockStatus>('enough');
  const [expiry, setExpiry] = useState<Expiry>({ ...NO_EXPIRY });
  const [dupOf, setDupOf] = useState<Product | null>(null);
  const set = (p: Partial<ProductFormValue>) => setV((x) => ({ ...x, ...p }));

  const doCreate = (force: boolean) => {
    if (!v.name.trim()) return;
    if (!force) {
      const sameUnitCandidates = products.filter((p) => matchScore(`${v.name} ${v.variant}`, p) >= 0.9 && (!v.variant || matchScore(v.variant, { ...p, name: p.variant || '-', variant: '' }) > 0.5 || !p.variant));
      if (sameUnitCandidates.length) {
        setDupOf(sameUnitCandidates[0]);
        return;
      }
    }
    const p = createProduct({ name: v.name, variant: v.variant, category: v.category, tracking: v.tracking, unit: v.unit, packageSize: v.packageSize, trackExpiry: v.trackExpiry, favorite: v.favorite });
    const invQty = v.tracking === 'weight' ? (qty !== null ? kgToGrams(qty) : null) : qty;
    if (v.tracking !== 'status' && invQty && invQty > 0) {
      runOp({ type: 'addBatch', productId: p.id, qty: invQty, expiry, needsDate: false });
    } else if (v.tracking === 'status') {
      runOp({ type: 'setStatus', productId: p.id, status });
      if (expiry.kind !== 'none') runOp({ type: 'addBatch', productId: p.id, qty: null, expiry });
    }
    onCreated(p);
  };

  return (
    <Sheet open onClose={onClose} title="מוצר חדש" footer={
      <div className="py-2"><Button variant="primary" className="w-full" disabled={!v.name.trim() || (v.trackExpiry && expiry.kind !== 'none' && !isValidExpiry(expiry))} onClick={() => doCreate(false)}>שמירה</Button></div>
    }>
      <ProductFormFields v={v} set={set} isNew />
      <div className="mt-2 p-3 rounded-2xl bg-white border border-stone-200">
        <p className="font-medium mb-2">מה יש בבית עכשיו? (לא חובה)</p>
        {v.tracking === 'status' ? (
          <StatusPicker value={status} onChange={setStatus} />
        ) : (
          <div className="flex items-center gap-2">
            <NumberInput value={qty} onChange={setQty} step={v.tracking === 'weight' ? 0.5 : 1} decimal={v.tracking === 'weight'} ariaLabel="כמות" />
            <span className="text-stone-600">{v.tracking === 'weight' ? 'ק"ג' : v.unit}</span>
          </div>
        )}
        {v.trackExpiry && (
          <div className="mt-3">
            <p className="text-sm font-medium text-stone-600 mb-1">תאריך תפוגה (אפשר להשלים אחר כך)</p>
            <DateInput value={expiry} onChange={setExpiry} />
          </div>
        )}
      </div>
      {dupOf && (
        <ConfirmDialog
          open
          title="ייתכן שהמוצר כבר קיים"
          text={<>כבר קיים מוצר דומה: <b>{displayName(dupOf)}</b>{dupOf.archived ? ' (בארכיון)' : ''}. להשתמש בו במקום ליצור מוצר כפול?</>}
          confirmLabel="להשתמש בקיים"
          onConfirm={() => { if (dupOf.archived) updateProduct(dupOf.id, { archived: false }); onCreated(dupOf); }}
          onCancel={() => { setDupOf(null); doCreate(true); }}
        />
      )}
    </Sheet>
  );
}

// ---------- Product picker ----------

export function ProductPicker({ title, onPick, onClose, initialQuery = '', hint }: { title: string; onPick: (p: Product) => void; onClose: () => void; initialQuery?: string; hint?: string }) {
  const { products, categories } = useStore();
  const [q, setQ] = useState(initialQuery);
  const [creating, setCreating] = useState(false);
  const results = useMemo(() => {
    if (!q.trim()) return [...products].filter((p) => !p.archived).sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.recent.length - a.recent.length).slice(0, 30);
    return products
      .map((p) => ({ p, s: Math.max(matchScore(q, p), displayName(p).includes(q.trim()) ? 0.95 : 0) }))
      .filter((x) => x.s >= 0.45)
      .sort((a, b) => b.s - a.s)
      .slice(0, 30)
      .map((x) => x.p);
  }, [q, products]);
  if (creating) return <NewProductSheet initialName={q} onClose={() => setCreating(false)} onCreated={onPick} />;
  return (
    <Sheet open onClose={onClose} title={title}>
      {hint && <p className="text-sm text-stone-600 mb-2">{hint}</p>}
      <div className="relative">
        <Search size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400" aria-hidden />
        <input autoFocus className={cx(inputCls, 'pr-10')} placeholder="חיפוש מוצר" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש מוצר" />
      </div>
      <div className="mt-3 space-y-1.5">
        {results.map((p) => (
          <button key={p.id} type="button" onClick={() => onPick(p)} className="w-full flex items-center justify-between gap-2 min-h-14 px-3 rounded-xl bg-white border border-stone-200 active:bg-stone-50 text-right">
            <span>
              <span className="font-medium">{displayName(p)}</span>
              <span className="block text-xs text-stone-500">{categoryName(categories, p.category)}{p.archived ? ' · בארכיון' : ''}</span>
            </span>
            <StockText p={p} />
          </button>
        ))}
        <Button variant="ghost" className="w-full" onClick={() => setCreating(true)}>
          <Plus size={18} /> {q.trim() ? `יצירת מוצר חדש: "${q.trim()}"` : 'יצירת מוצר חדש'}
        </Button>
      </div>
    </Sheet>
  );
}

// ---------- Add to shopping list (with non-blocking duplicate-purchase info) ----------

export function stockSentence(p: Product): string | null {
  const name = displayName(p);
  if (p.tracking === 'status') {
    return `מצב נוכחי של ${name}: ${STATUS_LABEL[effectiveStatus(p)]}.`;
  }
  if (p.total <= 0) return null;
  return `קיימות כרגע ${formatQty(p, p.total)} ${name} בבית.`;
}

export function AddToShoppingSheet({ product, onClose, onDone }: { product: Product; onClose: () => void; onDone?: () => void }) {
  const { shopping, addToShopping, showToast } = useStore();
  const existing = shopping.find((s) => s.id === product.id);
  const [qty, setQty] = useState<number | null>(existing?.desiredQty ?? null);
  const [unit, setUnit] = useState(existing?.unit ?? (product.tracking === 'weight' ? 'ק"ג' : product.unit || 'יחידה'));
  const [note, setNote] = useState(existing?.note ?? '');
  const sentence = stockSentence(product);
  const hasStock = product.tracking === 'status' ? effectiveStatus(product) === 'enough' : product.total > 0;
  const save = () => {
    if (!qty || qty <= 0) return;
    if (hasStock && !existing) void repo.countDuplicateWarning().catch(() => undefined);
    addToShopping(product.id, qty, unit, note.trim());
    showToast(existing ? 'הכמות ברשימה עודכנה' : `${displayName(product)} נוסף לרשימת הקניות`);
    onDone?.();
    onClose();
  };
  return (
    <Sheet open onClose={onClose} title={existing ? 'עדכון ברשימת הקניות' : 'הוספה לרשימת הקניות'} footer={
      <div className="py-2"><Button variant="primary" className="w-full" disabled={!qty || qty <= 0} onClick={save}>{existing ? 'עדכון הכמות' : hasStock ? 'להוסיף בכל זאת' : 'הוספה לרשימה'}</Button></div>
    }>
      <p className="text-lg font-semibold mb-2">{displayName(product)}</p>
      {sentence && (
        <div className={cx('rounded-xl p-3 mb-3 text-sm', hasStock ? 'bg-amber-50 text-amber-900 border border-amber-200' : 'bg-stone-100 text-stone-700')} role="note">
          {sentence}{hasStock && !existing ? ' להוסיף בכל זאת לרשימת הקניות?' : ''}
        </div>
      )}
      {existing && <div className="rounded-xl p-3 mb-3 text-sm bg-brand-50 text-brand-800">המוצר כבר ברשימה ({qtyText(existing.desiredQty, existing.unit)}). אפשר לעדכן את הכמות.</div>}
      <Field label="כמה לקנות?">
        <div className="flex items-center gap-2 flex-wrap">
          <NumberInput value={qty} onChange={setQty} step={unit === 'ק"ג' ? 0.5 : 1} decimal={unit === 'ק"ג' || unit === 'ליטר'} ariaLabel="כמות לקנייה" />
          <select aria-label="יחידה" className={cx(inputCls, 'w-32')} value={unit} onChange={(e) => setUnit(e.target.value)}>
            {SHOP_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
      </Field>
      <Field label="הערה (לא חובה)">
        <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="לדוגמה: רק במבצע" maxLength={120} />
      </Field>
    </Sheet>
  );
}

// ---------- Product detail sheet ----------

export function ProductSheet({ productId, onClose }: { productId: string; onClose: () => void }) {
  const { productMap, categories, runOp, updateProduct } = useStore();
  const p = productMap.get(productId);
  const [mode, setMode] = useState<null | 'edit' | 'shop' | 'discard' | 'addBatch' | 'tracking' | 'setQty' | { kind: 'date'; batchId: string } | { kind: 'split'; batchId: string } | { kind: 'askShop' }>(null);
  if (!p) return null;
  const warn = categories.find((c) => c.id === p.category)?.warnDays ?? 7;
  const step = p.tracking === 'weight' ? 500 : 1;
  const name = displayName(p);
  const batches = fifoOrder(p.batches);
  const setStatus = (s: StockStatus) => {
    runOp({ type: 'setStatus', productId: p.id, status: s }, { toast: `${name}: ${STATUS_LABEL[s]}` });
    if (s !== 'enough') setMode({ kind: 'askShop' });
  };

  if (mode === 'shop') return <AddToShoppingSheet product={p} onClose={() => setMode(null)} />;
  if (mode === 'edit') return <EditProductSheet product={p} onClose={() => setMode(null)} />;
  if (mode === 'discard') return <DiscardSheet product={p} onClose={() => setMode(null)} />;
  if (mode === 'addBatch') return <AddBatchSheet product={p} onClose={() => setMode(null)} />;
  if (mode === 'tracking') return <ChangeTrackingSheet product={p} onClose={() => setMode(null)} />;
  if (mode === 'setQty') return <SetQtySheet product={p} onClose={() => setMode(null)} />;
  if (mode && typeof mode === 'object' && mode.kind === 'date') {
    const b = p.batches.find((x) => x.id === mode.batchId);
    if (b) return <EditDateSheet product={p} batchId={b.id} initial={b.expiry} onClose={() => setMode(null)} />;
  }
  if (mode && typeof mode === 'object' && mode.kind === 'split') return <SplitBatchSheet product={p} batchId={mode.batchId} onClose={() => setMode(null)} />;

  return (
    <Sheet open onClose={onClose} title={name}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-sm text-stone-500">{categoryName(categories, p.category)}{p.packageSize ? ` · ${p.packageSize}` : ''}</span>
        <button type="button" onClick={() => updateProduct(p.id, { favorite: !p.favorite })} className="p-2 -m-1 rounded-full active:bg-stone-200" aria-label={p.favorite ? 'הסרה מהמועדפים' : 'הוספה למועדפים'} aria-pressed={p.favorite}>
          <Star size={22} className={p.favorite ? 'fill-amber-400 text-amber-500' : 'text-stone-400'} />
        </button>
      </div>
      {p.archived && <div className="rounded-xl p-3 mb-2 text-sm bg-stone-200">המוצר בארכיון.</div>}

      <div className="rounded-2xl bg-white border border-stone-200 p-4">
        {p.tracking === 'status' ? (
          <>
            <p className="text-sm text-stone-500 mb-2">מצב במלאי</p>
            <StatusPicker value={effectiveStatus(p)} onChange={setStatus} />
          </>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm text-stone-500">סה"כ בבית</p>
              <button type="button" onClick={() => setMode('setQty')} className="text-2xl font-bold num flex items-center gap-2" aria-label="עריכת כמות">
                {formatQty(p, p.total)} <Pencil size={16} className="text-stone-400" />
              </button>
              {p.status === 'low' && <StatusBadge status="low" small />}
            </div>
            <Stepper
              label={name}
              minusDisabled={p.total < step && p.total <= 0}
              onPlus={() => runOp({ type: 'adjust', productId: p.id, delta: step }, { toast: `${name}: +${p.tracking === 'weight' ? '0.5 ק"ג' : 1}` })}
              onMinus={() => runOp({ type: 'adjust', productId: p.id, delta: -Math.min(step, p.total) }, { toast: `${name}: −${p.tracking === 'weight' ? formatQty(p, Math.min(step, p.total)) : 1}` })}
            />
          </div>
        )}
        {p.tracking !== 'status' && (
          <div className="mt-3 flex gap-2">
            <Button size="sm" className="flex-1" onClick={() => runOp({ type: 'setStatus', productId: p.id, status: p.status === 'low' ? null : 'low' }, { toast: p.status === 'low' ? 'הסימון הוסר' : `${name}: עומד להיגמר` })}>
              {p.status === 'low' ? 'ביטול "עומד להיגמר"' : 'סימון "עומד להיגמר"'}
            </Button>
            <Button size="sm" className="flex-1" disabled={p.total <= 0} onClick={() => { runOp({ type: 'setStatus', productId: p.id, status: 'out' }, { toast: `${name}: נגמר` }); setMode({ kind: 'askShop' }); }}>נגמר</Button>
          </div>
        )}
      </div>

      {(p.batches.length > 0 || p.trackExpiry) && (
        <div className="mt-4">
          <p className="font-medium mb-2 flex items-center gap-2"><CalendarClock size={18} /> אצוות ותאריכים</p>
          {batches.length === 0 && <p className="text-sm text-stone-500">אין אצוות רשומות.</p>}
          <div className="space-y-2">
            {batches.map((b) => {
              const st = expiryState(b.expiry, warn);
              const du = daysUntil(b.expiry);
              return (
                <div key={b.id} className="rounded-xl bg-white border border-stone-200 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium num">{b.qty !== null ? formatQty(p, b.qty) : 'סימון תאריך'}</span>
                    <span className="text-sm num">{b.needsDate ? <span className="text-amber-700">חסר תאריך</span> : formatExpiry(b.expiry)}</span>
                  </div>
                  <div className="flex items-center justify-between mt-1 gap-2 flex-wrap">
                    <span className="flex gap-1 items-center flex-wrap">
                      <ExpiryBadge state={st} />
                      {b.expiry.kind === 'month' && st !== 'none' && <span className="text-xs text-stone-500">תאריך חודשי: ההתראה מחושבת מתחילת החודש</span>}
                      {du !== null && st === 'soon' && <span className="text-xs text-stone-500">{du <= 0 ? 'היום' : `בעוד ${du} ימים`}</span>}
                      {b.expiry.type !== 'unknown' && b.expiry.kind !== 'none' && <span className="text-xs text-stone-500">{b.expiry.type === 'use_by' ? 'לשימוש עד' : 'עדיף לפני'}</span>}
                    </span>
                    <span className="flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setMode({ kind: 'date', batchId: b.id })}>{b.needsDate ? 'הזנת תאריך' : 'תיקון תאריך'}</Button>
                      {p.tracking === 'count' && (b.qty ?? 0) > 1 && <Button size="sm" variant="ghost" onClick={() => setMode({ kind: 'split', batchId: b.id })}>פיצול</Button>}
                      {p.tracking !== 'status' && (b.qty ?? 0) > 0 && (
                        <Button size="sm" variant="ghost" onClick={() => runOp({ type: 'adjust', productId: p.id, delta: -Math.min(step, b.qty ?? 0), batchId: b.id }, { toast: `${name}: נצרך מהאצווה` })}>נצרך</Button>
                      )}
                      {p.tracking === 'status' && (
                        <Button size="sm" variant="ghost" onClick={() => runOp({ type: 'removeBatch', productId: p.id, batchId: b.id }, { toast: 'סימון התאריך הוסר' })}>הסרה</Button>
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 mt-4">
        <Button onClick={() => setMode('shop')}><ShoppingCart size={18} /> לרשימת הקניות</Button>
        <Button onClick={() => setMode('addBatch')}><Plus size={18} /> הוספת מלאי</Button>
        <Button onClick={() => setMode('discard')} disabled={p.tracking !== 'status' && p.total <= 0}><Trash2 size={18} /> נזרק</Button>
        <Button onClick={() => runOp({ type: 'verify', productId: p.id }, { toast: 'סומן כנבדק', noUndo: true })}><Check size={18} /> המלאי נכון</Button>
        <Button onClick={() => setMode('edit')}><Pencil size={18} /> עריכת מוצר</Button>
        <Button onClick={() => setMode('tracking')}>שינוי אופן מעקב</Button>
        <Button className="col-span-2" variant="ghost" onClick={() => updateProduct(p.id, { archived: !p.archived })}>
          {p.archived ? <><ArchiveRestore size={18} /> החזרה מהארכיון</> : <><Archive size={18} /> העברה לארכיון (לא רלוונטי יותר)</>}
        </Button>
      </div>

      {mode && typeof mode === 'object' && mode.kind === 'askShop' && (
        <ConfirmDialog open title="להוסיף לרשימת הקניות?" text={`${name} סומן כ${p.tracking === 'status' ? STATUS_LABEL[effectiveStatus(p)] : 'נגמר / עומד להיגמר'}. להוסיף אותו לרשימת הקניות?`}
          confirmLabel="כן, להוסיף" onConfirm={() => setMode('shop')} onCancel={() => setMode(null)} />
      )}
    </Sheet>
  );
}

function EditProductSheet({ product, onClose }: { product: Product; onClose: () => void }) {
  const { updateProduct } = useStore();
  const [v, setV] = useState<ProductFormValue>({ name: product.name, variant: product.variant, category: product.category, tracking: product.tracking, unit: product.unit, packageSize: product.packageSize, trackExpiry: product.trackExpiry, favorite: product.favorite });
  return (
    <Sheet open onClose={onClose} title="עריכת מוצר" footer={<div className="py-2"><Button variant="primary" className="w-full" disabled={!v.name.trim()} onClick={() => { updateProduct(product.id, { name: v.name.trim(), variant: v.variant.trim(), category: v.category, unit: product.tracking === 'count' ? v.unit : product.unit, packageSize: v.packageSize, trackExpiry: v.trackExpiry, favorite: v.favorite }); onClose(); }}>שמירה</Button></div>}>
      <ProductFormFields v={v} set={(x) => setV((o) => ({ ...o, ...x }))} isNew={false} />
      <p className="text-xs text-stone-500">שינוי אופן המעקב נעשה מכפתור נפרד, כדי לא לאבד מידע קיים.</p>
    </Sheet>
  );
}

function SetQtySheet({ product, onClose }: { product: Product; onClose: () => void }) {
  const { runOp } = useStore();
  const isW = product.tracking === 'weight';
  const [val, setVal] = useState<number | null>(isW ? product.total / 1000 : product.total);
  const save = () => {
    const q = isW ? kgToGrams(val ?? 0) : val;
    if (q === null || q < 0) return;
    runOp({ type: 'setQty', productId: product.id, qty: q, seenTotal: product.total }, { toast: `${displayName(product)}: עודכן ל-${formatQty(product, q)}` });
    onClose();
  };
  return (
    <Sheet open onClose={onClose} title="עדכון כמות" footer={<div className="py-2"><Button variant="primary" className="w-full" onClick={save} disabled={val === null}>שמירה</Button></div>}>
      <p className="mb-3">{displayName(product)}: כמה יש בבית עכשיו?</p>
      <div className="flex items-center gap-2">
        <NumberInput value={val} onChange={setVal} step={isW ? 0.5 : 1} decimal={isW} ariaLabel="כמות" max={isW ? 200 : 1000} />
        <span>{isW ? 'ק"ג' : product.unit}</span>
      </div>
      {product.batches.length > 1 && <p className="text-xs text-stone-500 mt-3">הפחתה תורד מהאצווה עם התאריך המוקדם ביותר. תוספת תירשם ללא תאריך.</p>}
    </Sheet>
  );
}

function DiscardSheet({ product, onClose }: { product: Product; onClose: () => void }) {
  const { runOp } = useStore();
  const isW = product.tracking === 'weight';
  const isS = product.tracking === 'status';
  const batches = fifoOrder(product.batches.filter((b) => isS || (b.qty ?? 0) > 0));
  const [batchId, setBatchId] = useState<string | null>(batches[0]?.id ?? null);
  const [val, setVal] = useState<number | null>(isW ? null : 1);
  const [newStatus, setNewStatus] = useState<StockStatus>('out');
  const [confirm, setConfirm] = useState(false);
  const amount = isS ? null : isW ? kgToGrams(val ?? 0) : val;
  const significant = !isS && amount !== null && (amount >= Math.max(isW ? 1000 : 3, product.total * 0.5));
  const go = () => {
    runOp({ type: 'discard', productId: product.id, qty: amount, batchId, newStatus: isS ? newStatus : null }, { toast: `נרשמה זריקה: ${displayName(product)}` });
    onClose();
  };
  const valid = isS || (amount !== null && amount > 0 && amount <= product.total);
  return (
    <Sheet open onClose={onClose} title="רישום מוצר שנזרק" footer={<div className="py-2"><Button variant="danger" className="w-full" disabled={!valid} onClick={() => (significant ? setConfirm(true) : go())}>רישום זריקה</Button></div>}>
      <p className="mb-3">{displayName(product)}</p>
      {!isS && (
        <Field label={`כמה נזרק? (${isW ? 'ק"ג' : product.unit})`}>
          <NumberInput value={val} onChange={setVal} step={isW ? 0.5 : 1} decimal={isW} ariaLabel="כמות שנזרקה" />
        </Field>
      )}
      {batches.length > 1 && (
        <Field label="מאיזו אצווה?">
          <select className={inputCls} value={batchId ?? ''} onChange={(e) => setBatchId(e.target.value)}>
            {batches.map((b) => <option key={b.id} value={b.id}>{b.qty !== null ? formatQty(product, b.qty) + ' · ' : ''}{b.needsDate ? 'חסר תאריך' : formatExpiry(b.expiry)}</option>)}
          </select>
        </Field>
      )}
      {isS && (
        <Field label="מה המצב אחרי הזריקה?">
          <StatusPicker value={newStatus} onChange={setNewStatus} />
        </Field>
      )}
      <p className="text-xs text-stone-500">הזריקה נרשמת בנפרד מצריכה רגילה. אם אין מחיר ידוע מקבלה, העלות תסומן כלא ידועה.</p>
      <ConfirmDialog open={confirm} danger title="לרשום זריקה של כמות גדולה?" text={`לרשום שנזרקו ${amount !== null ? formatQty(product, amount) : ''} של ${displayName(product)}?`} confirmLabel="כן, לרשום" onConfirm={go} onCancel={() => setConfirm(false)} />
    </Sheet>
  );
}

function AddBatchSheet({ product, onClose }: { product: Product; onClose: () => void }) {
  const { runOp } = useStore();
  const isW = product.tracking === 'weight';
  const isS = product.tracking === 'status';
  const [val, setVal] = useState<number | null>(null);
  const [expiry, setExpiry] = useState<Expiry>({ ...NO_EXPIRY });
  const amount = isS ? null : isW ? kgToGrams(val ?? 0) : val;
  const valid = (isS ? expiry.kind !== 'none' || true : amount !== null && amount > 0) && isValidExpiry(expiry);
  return (
    <Sheet open onClose={onClose} title="הוספת מלאי" footer={<div className="py-2"><Button variant="primary" className="w-full" disabled={!valid} onClick={() => { runOp({ type: 'addBatch', productId: product.id, qty: amount, expiry }, { toast: `${displayName(product)}: נוסף מלאי` }); onClose(); }}>הוספה</Button></div>}>
      <p className="mb-3">{displayName(product)}</p>
      {!isS && (
        <Field label={`כמות (${isW ? 'ק"ג' : product.unit})`}>
          <NumberInput value={val} onChange={setVal} step={isW ? 0.5 : 1} decimal={isW} ariaLabel="כמות" />
        </Field>
      )}
      {isS && <p className="text-sm text-stone-600 mb-2">המצב יסומן כ"יש מספיק". אפשר להוסיף תאריך תפוגה.</p>}
      <p className="text-sm font-medium text-stone-600 mb-1">תאריך תפוגה {product.trackExpiry ? '' : '(לא חובה)'}</p>
      <DateInput value={expiry} onChange={setExpiry} />
    </Sheet>
  );
}

export function EditDateSheet({ product, batchId, initial, onClose }: { product: Product; batchId: string; initial: Expiry; onClose: () => void }) {
  const { runOp } = useStore();
  const [expiry, setExpiry] = useState<Expiry>(initial.kind === 'none' ? { ...NO_EXPIRY, kind: 'day', y: new Date().getFullYear() } : initial);
  return (
    <Sheet open onClose={onClose} title="תאריך תפוגה" footer={<div className="py-2"><Button variant="primary" className="w-full" disabled={!isValidExpiry(expiry)} onClick={() => { runOp({ type: 'editBatch', productId: product.id, batchId, expiry }, { toast: 'התאריך נשמר' }); onClose(); }}>שמירה</Button></div>}>
      <p className="mb-3">{displayName(product)}</p>
      <DateInput value={expiry} onChange={setExpiry} />
    </Sheet>
  );
}

function SplitBatchSheet({ product, batchId, onClose }: { product: Product; batchId: string; onClose: () => void }) {
  const { runOp } = useStore();
  const b = product.batches.find((x) => x.id === batchId);
  const total = b?.qty ?? 0;
  const [first, setFirst] = useState<number | null>(Math.floor(total / 2) || 1);
  const [e1, setE1] = useState<Expiry>(b?.expiry ?? { ...NO_EXPIRY });
  const [e2, setE2] = useState<Expiry>({ ...NO_EXPIRY, kind: 'day', y: new Date().getFullYear() });
  if (!b) return null;
  const second = total - (first ?? 0);
  const valid = first !== null && first > 0 && second > 0 && isValidExpiry(e1) && isValidExpiry(e2);
  return (
    <Sheet open onClose={onClose} title="פיצול לאצוות" footer={<div className="py-2"><Button variant="primary" className="w-full" disabled={!valid} onClick={() => { runOp({ type: 'splitBatch', productId: product.id, batchId, parts: [{ qty: first!, expiry: e1 }, { qty: second, expiry: e2 }] }, { toast: 'האצווה פוצלה' }); onClose(); }}>שמירה</Button></div>}>
      <p className="mb-3">{displayName(product)}: {qtyText(total, product.unit)}</p>
      <Field label="כמות בחלק הראשון"><NumberInput value={first} onChange={setFirst} max={total - 1} ariaLabel="כמות בחלק הראשון" /></Field>
      <DateInput value={e1} onChange={setE1} />
      <p className="font-medium mt-4 mb-1">חלק שני: {qtyText(second > 0 ? second : 0, product.unit)}</p>
      <DateInput value={e2} onChange={setE2} />
    </Sheet>
  );
}

function ChangeTrackingSheet({ product, onClose }: { product: Product; onClose: () => void }) {
  const { runOp } = useStore();
  const [tracking, setTracking] = useState<Tracking>(product.tracking === 'status' ? 'count' : 'status');
  const [qty, setQty] = useState<number | null>(null);
  const [unit, setUnit] = useState(product.tracking === 'count' ? product.unit : 'יחידה');
  const [status, setStatus] = useState<StockStatus>(effectiveStatus(product));
  const opts = (['status', 'count', 'weight'] as Tracking[]).filter((t) => t !== product.tracking);
  const valid = tracking === 'status' || (qty !== null && qty >= 0);
  const go = () => {
    const q = tracking === 'weight' ? kgToGrams(qty ?? 0) : qty;
    runOp({ type: 'changeTracking', productId: product.id, tracking, unit: tracking === 'weight' ? 'ק"ג' : unit, qty: tracking === 'status' ? null : q, status: tracking === 'status' ? status : null }, { toast: 'אופן המעקב שונה', noUndo: true });
    onClose();
  };
  return (
    <Sheet open onClose={onClose} title="שינוי אופן מעקב" footer={<div className="py-2"><Button variant="primary" className="w-full" disabled={!valid} onClick={go}>שינוי</Button></div>}>
      <p className="text-sm text-stone-600 mb-3">מצב נוכחי: {TRACKING_LABEL[product.tracking]} · <StockText p={product} /></p>
      <Segmented ariaLabel="אופן מעקב חדש" value={tracking} onChange={setTracking} options={opts.map((t) => ({ value: t, label: t === 'status' ? 'מצב' : t === 'count' ? 'יחידות' : 'משקל' }))} />
      <div className="mt-4">
        {tracking === 'status' ? (
          <Field label="מה המצב עכשיו?"><StatusPicker value={status} onChange={setStatus} /></Field>
        ) : (
          <>
            <Field label={`כמה יש בבית עכשיו? (${tracking === 'weight' ? 'ק"ג' : unit})`} hint="יש להזין כמות במפורש. המערכת לא ממירה מצב לכמות באופן אוטומטי.">
              <NumberInput value={qty} onChange={setQty} step={tracking === 'weight' ? 0.5 : 1} decimal={tracking === 'weight'} ariaLabel="כמות" />
            </Field>
            {tracking === 'count' && (
              <Field label="יחידת ספירה">
                <select className={inputCls} value={unit} onChange={(e) => setUnit(e.target.value)}>{COUNT_UNITS.map((u) => <option key={u}>{u}</option>)}</select>
              </Field>
            )}
          </>
        )}
      </div>
      <p className="text-xs text-stone-500">תאריכי תפוגה קיימים נשמרים ככל האפשר.</p>
    </Sheet>
  );
}

export function useProductSearch(q: string): Product[] {
  const { products } = useStore();
  return useMemo(() => {
    if (!q.trim()) return [];
    const r = findProducts(q, products, { includeArchived: true });
    const direct = products.filter((p) => displayName(p).includes(q.trim()));
    const all = new Map<string, Product>();
    for (const p of [...direct, ...r.candidates]) all.set(p.id, p);
    for (const p of products) if (!all.has(p.id) && matchScore(q, p) >= 0.45) all.set(p.id, p);
    return [...all.values()].slice(0, 20);
  }, [q, products]);
}
