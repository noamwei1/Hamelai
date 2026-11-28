import { ArrowRight, Check, CheckCircle2, Circle, Pencil, Plus, ShoppingBag, Store, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useStore } from '../data/store';
import { SHOP_UNITS, qtyText, sortedCategories, unitFor } from '../lib/categories';
import { effectiveStatus, formatQty } from '../lib/inventory';
import { displayName } from '../lib/normalize';
import type { Product, ShoppingItem } from '../lib/types';
import { Button, Empty, Field, NumberInput, SectionTitle, Sheet, StockText, cx, inputCls } from '../ui/components';
import { Header, Page } from '../ui/Layout';
import { AddToShoppingSheet, ProductPicker } from '../ui/product';
import { navigate } from '../ui/router';

/** Group shopping items by category in the household's shopping order. */
function useGrouped() {
  const { shopping, productMap, categories } = useStore();
  return useMemo(() => {
    const groups = sortedCategories(categories).map((c) => ({
      c,
      items: shopping
        .filter((s) => (productMap.get(s.productId)?.category ?? 'other') === c.id)
        .sort((a, b) => displayName(productMap.get(a.productId) ?? { name: '', variant: '' }).localeCompare(displayName(productMap.get(b.productId) ?? { name: '', variant: '' }), 'he')),
    }));
    const known = new Set(categories.map((c) => c.id));
    const orphan = shopping.filter((s) => !known.has(productMap.get(s.productId)?.category ?? 'other'));
    if (orphan.length) groups.push({ c: { id: '_', name: 'אחר', order: 99, warnDays: 7, expiryDefault: false }, items: orphan });
    return groups.filter((g) => g.items.length);
  }, [shopping, productMap, categories]);
}

/** Projected stock after purchase, only when it can be computed accurately. */
export function projection(p: Product, qty: number, unit: string): string | null {
  if (p.tracking === 'status') return null;
  let add: number | null = null;
  if (p.tracking === 'count' && unit === p.unit) add = qty;
  if (p.tracking === 'weight' && unit === 'ק"ג') add = Math.round(qty * 1000);
  if (p.tracking === 'weight' && unit === 'גרם') add = Math.round(qty);
  if (add === null || p.total <= 0) return null;
  return `בבית יש ${formatQty(p, p.total)}. לאחר רכישת ${p.tracking === 'weight' ? formatQty(p, add) : add} נוספות יהיו בבית ${formatQty(p, p.total + add)}.`;
}

function EditItemSheet({ item, product, onClose }: { item: ShoppingItem; product: Product; onClose: () => void }) {
  const { updateShopping, removeShopping, showToast } = useStore();
  const [qty, setQty] = useState<number | null>(item.desiredQty);
  const [unit, setUnit] = useState(item.unit);
  const [note, setNote] = useState(item.note);
  const [pq, setPq] = useState<number | null>(item.purchasedQty);
  return (
    <Sheet open onClose={onClose} title={displayName(product)} footer={
      <div className="flex gap-2 py-2">
        <Button variant="primary" className="flex-1" disabled={!qty} onClick={() => { updateShopping(item.id, { desiredQty: qty!, unit, note: note.trim(), purchasedQty: item.purchased ? pq : null }); onClose(); }}>שמירה</Button>
        <Button variant="danger" onClick={() => { removeShopping(item.id); showToast('הוסר מהרשימה'); onClose(); }}><Trash2 size={18} /> הסרה</Button>
      </div>
    }>
      <div className="mb-3 text-sm text-stone-600 flex items-center gap-2">בבית: <StockText p={product} /></div>
      <Field label="כמות לקנייה">
        <div className="flex gap-2 flex-wrap items-center">
          <NumberInput value={qty} onChange={setQty} step={unit === 'ק"ג' ? 0.5 : 1} decimal={unit === 'ק"ג' || unit === 'ליטר'} ariaLabel="כמות לקנייה" />
          <select aria-label="יחידה" className={cx(inputCls, 'w-32')} value={unit} onChange={(e) => setUnit(e.target.value)}>{SHOP_UNITS.map((u) => <option key={u}>{u}</option>)}</select>
        </div>
      </Field>
      {item.purchased && (
        <Field label="כמות שנקנתה בפועל">
          <NumberInput value={pq} onChange={setPq} step={unit === 'ק"ג' ? 0.5 : 1} decimal={unit === 'ק"ג' || unit === 'ליטר'} ariaLabel="כמות שנקנתה" />
        </Field>
      )}
      <Field label="הערה"><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="לדוגמה: ללא סוכר" maxLength={120} /></Field>
    </Sheet>
  );
}

export function ShoppingScreen() {
  const groups = useGrouped();
  const { productMap, updateShopping, shopping, loaded } = useStore();
  const [edit, setEdit] = useState<ShoppingItem | null>(null);
  const [picking, setPicking] = useState(false);
  const [addFor, setAddFor] = useState<Product | null>(null);
  const purchased = shopping.filter((s) => s.purchased).length;
  return (
    <>
      <Header title="רשימת קניות" />
      <Page>
        <div className="flex gap-2 mt-1">
          <Button variant="primary" size="lg" className="flex-1" onClick={() => navigate('/super')}><Store size={22} /> אני בסופר</Button>
          <Button size="lg" onClick={() => setPicking(true)} aria-label="הוספת מוצר לרשימה"><Plus size={22} /> הוספה</Button>
        </div>
        {purchased > 0 && (
          <Button variant="success" className="w-full mt-2" onClick={() => navigate('/complete')}><Check size={20} /> סיימתי לקנות ({purchased} סומנו)</Button>
        )}
        {loaded && shopping.length === 0 && (
          <Empty icon={<ShoppingBag size={40} />} title="הרשימה ריקה" text="הוסיפו מוצרים מכאן, מהמלאי, או בפקודה קולית." action={<Button variant="ghost" onClick={() => navigate('/complete')}>רישום קנייה ללא רשימה</Button>} />
        )}
        {groups.map(({ c, items }) => (
          <section key={c.id}>
            <SectionTitle>{c.name}</SectionTitle>
            <div className="space-y-2">
              {items.map((s) => {
                const p = productMap.get(s.productId);
                if (!p) return null;
                return (
                  <div key={s.id} className={cx('flex items-center gap-2 bg-white rounded-2xl border px-3 py-2', s.purchased ? 'border-emerald-200 bg-emerald-50/40' : 'border-stone-200')}>
                    <button type="button" aria-label={s.purchased ? 'ביטול סימון נקנה' : 'סימון כנקנה'} aria-pressed={s.purchased} className="p-1" onClick={() => updateShopping(s.id, { purchased: !s.purchased, purchasedQty: !s.purchased ? s.desiredQty : null })}>
                      {s.purchased ? <CheckCircle2 size={30} className="text-emerald-600" /> : <Circle size={30} className="text-stone-300" />}
                    </button>
                    <button type="button" className="flex-1 text-right min-h-12 min-w-0" onClick={() => setEdit(s)}>
                      <span className={cx('font-semibold block', s.purchased && 'text-stone-500')}>{displayName(p)}</span>
                      <span className="text-sm text-stone-600 flex gap-2 flex-wrap items-center">
                        <span className="num font-medium text-stone-800">{s.purchased && s.purchasedQty !== null && s.purchasedQty !== s.desiredQty ? `${s.purchasedQty} מתוך ${qtyText(s.desiredQty, s.unit)}` : qtyText(s.desiredQty, s.unit)}</span>
                        <span className="text-stone-400">·</span>
                        <span className="text-xs">בבית: {p.tracking === 'status' ? effectiveStatus(p) === 'enough' ? 'יש מספיק' : effectiveStatus(p) === 'low' ? 'עומד להיגמר' : 'נגמר' : formatQty(p, p.total)}</span>
                        {s.note && <span className="text-xs text-brand-700">· {s.note}</span>}
                      </span>
                    </button>
                    <Pencil size={16} className="text-stone-300" aria-hidden />
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </Page>
      {edit && productMap.get(edit.productId) && <EditItemSheet item={edit} product={productMap.get(edit.productId)!} onClose={() => setEdit(null)} />}
      {picking && <ProductPicker title="הוספה לרשימת הקניות" onClose={() => setPicking(false)} onPick={(p) => { setPicking(false); setAddFor(p); }} />}
      {addFor && <AddToShoppingSheet product={addFor} onClose={() => setAddFor(null)} />}
    </>
  );
}

// ---------------- Supermarket mode ----------------

function BuyQtySheet({ item, product, onClose }: { item: ShoppingItem; product: Product; onClose: () => void }) {
  const { updateShopping } = useStore();
  const [q, setQ] = useState<number | null>(item.purchasedQty ?? item.desiredQty);
  const proj = q ? projection(product, q, item.unit) : null;
  return (
    <Sheet open onClose={onClose} title={displayName(product)} footer={
      <div className="py-2"><Button variant="success" size="lg" className="w-full" disabled={!q} onClick={() => { updateShopping(item.id, { purchased: true, purchasedQty: q }); onClose(); }}><Check /> נקנה</Button></div>
    }>
      <p className="text-sm text-stone-600 mb-2">מתוכנן: {qtyText(item.desiredQty, item.unit)}</p>
      <Field label={`כמה נקנה בפועל? (${item.unit})`}>
        <NumberInput value={q} onChange={setQ} step={item.unit === 'ק"ג' ? 0.5 : 1} decimal={item.unit === 'ק"ג' || item.unit === 'ליטר'} ariaLabel="כמות שנקנתה" />
      </Field>
      {proj && <p className="text-sm bg-stone-100 rounded-xl p-3">{proj}</p>}
      {product.tracking === 'status' && <p className="text-sm bg-stone-100 rounded-xl p-3">מצב בבית: {effectiveStatus(product) === 'enough' ? 'יש מספיק' : effectiveStatus(product) === 'low' ? 'עומד להיגמר' : 'נגמר'}</p>}
    </Sheet>
  );
}

export function SupermarketScreen() {
  const groups = useGrouped();
  const { productMap, updateShopping, shopping, addToShopping, sync } = useStore();
  const [qtyFor, setQtyFor] = useState<ShoppingItem | null>(null);
  const [picking, setPicking] = useState(false);
  const [addFor, setAddFor] = useState<Product | null>(null);
  const done = shopping.filter((s) => s.purchased).length;
  return (
    <div className="min-h-dvh bg-[#f6f6f3]">
      <header className="sticky top-0 z-30 bg-white border-b border-stone-200 px-3 py-2 flex items-center gap-2">
        <button type="button" onClick={() => navigate('/shopping')} className="p-2.5 rounded-full active:bg-stone-100" aria-label="יציאה ממצב סופר"><ArrowRight size={24} /></button>
        <div className="flex-1">
          <h1 className="text-lg font-bold">אני בסופר</h1>
          <p className="text-xs text-stone-500 num">{done} מתוך {shopping.length} נקנו{!sync.online ? ' · ללא חיבור, השינויים יסונכרנו בהמשך' : ''}</p>
        </div>
        <Button size="sm" onClick={() => setPicking(true)}><Plus size={18} /> מוצר</Button>
      </header>
      <main className="max-w-lg mx-auto px-3 pb-32">
        {shopping.length === 0 && <Empty title="הרשימה ריקה" text="אפשר להוסיף מוצרים שנקנו גם בלי רשימה." />}
        {groups.map(({ c, items }) => (
          <section key={c.id}>
            <h2 className="text-sm font-semibold text-stone-500 mt-4 mb-1.5 px-1">{c.name}</h2>
            <div className="space-y-2">
              {items.map((s) => {
                const p = productMap.get(s.productId);
                if (!p) return null;
                return (
                  <div key={s.id} className={cx('flex items-stretch rounded-2xl border overflow-hidden', s.purchased ? 'bg-emerald-50 border-emerald-200' : 'bg-white border-stone-200')}>
                    <button type="button" aria-pressed={s.purchased} aria-label={`${displayName(p)}: ${s.purchased ? 'ביטול סימון' : 'סימון כנקנה'}`}
                      onClick={() => updateShopping(s.id, { purchased: !s.purchased, purchasedQty: s.purchased ? null : s.desiredQty })}
                      className={cx('w-20 flex items-center justify-center shrink-0', s.purchased ? 'bg-emerald-600 text-white' : 'bg-stone-50 text-stone-300')}>
                      {s.purchased ? <Check size={36} strokeWidth={3} /> : <Circle size={36} />}
                    </button>
                    <button type="button" className="flex-1 text-right p-3 min-h-20" onClick={() => setQtyFor(s)}>
                      <span className={cx('text-lg font-semibold block leading-tight', s.purchased && 'text-emerald-900')}>{displayName(p)}</span>
                      <span className="block text-base num mt-0.5">
                        {s.purchased ? <>נקנו <b>{s.purchasedQty ?? s.desiredQty}</b> {unitFor(s.purchasedQty ?? s.desiredQty, s.unit)}{s.purchasedQty !== null && s.purchasedQty !== s.desiredQty ? ` (מתוכנן ${s.desiredQty})` : ''}</> : <><b>{s.desiredQty}</b> {unitFor(s.desiredQty, s.unit)}</>}
                      </span>
                      <span className="block text-xs text-stone-500 mt-0.5">בבית: {p.tracking === 'status' ? (effectiveStatus(p) === 'enough' ? 'יש מספיק' : effectiveStatus(p) === 'low' ? 'עומד להיגמר' : 'נגמר') : formatQty(p, p.total)}{s.note ? ` · ${s.note}` : ''}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </main>
      <div className="fixed bottom-0 inset-x-0 bg-white border-t border-stone-200 p-3 safe-bottom z-30">
        <div className="max-w-lg mx-auto">
          <Button variant="success" size="lg" className="w-full" onClick={() => navigate('/complete')}><Check /> סיימתי לקנות</Button>
        </div>
      </div>
      {qtyFor && productMap.get(qtyFor.productId) && <BuyQtySheet item={qtyFor} product={productMap.get(qtyFor.productId)!} onClose={() => setQtyFor(null)} />}
      {picking && <ProductPicker title="הוספת מוצר שנקנה" hint="מוצר שלא היה ברשימה יתווסף לקנייה הנוכחית." onClose={() => setPicking(false)} onPick={(p) => { setPicking(false); setAddFor(p); }} />}
      {addFor && <AddUnlistedSheet product={addFor} onClose={() => setAddFor(null)} onSave={(q, u) => { addToShopping(addFor.id, q, u); setTimeout(() => updateShopping(addFor.id, { purchased: true, purchasedQty: q }), 0); setAddFor(null); }} />}
    </div>
  );
}

function AddUnlistedSheet({ product, onClose, onSave }: { product: Product; onClose: () => void; onSave: (q: number, unit: string) => void }) {
  const [q, setQ] = useState<number | null>(null);
  const [unit, setUnit] = useState(product.tracking === 'weight' ? 'ק"ג' : product.unit || 'יחידה');
  const proj = q ? projection(product, q, unit) : null;
  return (
    <Sheet open onClose={onClose} title={displayName(product)} footer={<div className="py-2"><Button variant="success" className="w-full" disabled={!q} onClick={() => onSave(q!, unit)}><Check /> נקנה</Button></div>}>
      <Field label="כמה נקנה?">
        <div className="flex gap-2 flex-wrap items-center">
          <NumberInput value={q} onChange={setQ} step={unit === 'ק"ג' ? 0.5 : 1} decimal={unit === 'ק"ג' || unit === 'ליטר'} ariaLabel="כמות שנקנתה" />
          <select aria-label="יחידה" className={cx(inputCls, 'w-32')} value={unit} onChange={(e) => setUnit(e.target.value)}>{SHOP_UNITS.map((u) => <option key={u}>{u}</option>)}</select>
        </div>
      </Field>
      {proj && <p className="text-sm bg-stone-100 rounded-xl p-3">{proj}</p>}
    </Sheet>
  );
}
