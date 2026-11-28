import { PackageOpen, Plus, Search, Star } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useStore } from '../data/store';
import { sortedCategories } from '../lib/categories';
import { effectiveStatus, formatQty } from '../lib/inventory';
import { frequencyScore } from '../lib/insights';
import { displayName, matchScore } from '../lib/normalize';
import { STATUS_LABEL, type Product, type StockStatus } from '../lib/types';
import { Button, ConfirmDialog, Empty, ExpiryBadge, SectionTitle, Stepper, StatusBadge, cx, inputCls, productExpiryState } from '../ui/components';
import { Header, Page, useUi } from '../ui/Layout';
import { AddToShoppingSheet, NewProductSheet } from '../ui/product';
import { navigate, useRoute } from '../ui/router';

type Filter = 'all' | 'low' | 'out' | 'fav' | 'archived' | 'instock';

export function InventoryRow({ p, compact }: { p: Product; compact?: boolean }) {
  const { runOp, categories } = useStore();
  const { openProduct } = useUi();
  const [ask, setAsk] = useState<StockStatus | null>(null);
  const [shop, setShop] = useState(false);
  const exp = productExpiryState(p, categories);
  const name = displayName(p);
  const step = p.tracking === 'weight' ? 500 : 1;
  const st = effectiveStatus(p);
  const setStatus = (s: StockStatus) => {
    if (s === st) return;
    runOp({ type: 'setStatus', productId: p.id, status: s }, { toast: `${name}: ${STATUS_LABEL[s]}` });
    if (s !== 'enough') setAsk(s);
  };
  return (
    <div className={cx('bg-white rounded-2xl border border-stone-200 px-3', compact ? 'py-2' : 'py-2.5')}>
      <div className="flex items-center gap-2">
        <button type="button" className="flex-1 text-right min-h-12 min-w-0" onClick={() => openProduct(p.id)}>
          <span className="font-semibold block truncate">{p.favorite && <Star size={14} className="inline ml-1 fill-amber-400 text-amber-500" aria-label="מועדף" />}{name}</span>
          <span className="flex items-center gap-1.5 flex-wrap mt-0.5">
            {p.tracking === 'status' ? null : (
              <span className={cx('num text-sm font-semibold', st === 'out' ? 'text-red-700' : 'text-stone-700')}>{formatQty(p, p.total)}</span>
            )}
            {p.tracking !== 'status' && st !== 'enough' && <StatusBadge status={st} small />}
            <ExpiryBadge state={exp} />
            {p.batches.some((b) => b.needsDate) && <span className="text-xs text-amber-700">חסר תאריך</span>}
          </span>
        </button>
        {p.tracking === 'status' ? (
          <div className="flex gap-1" role="radiogroup" aria-label={`מצב: ${name}`}>
            {(['enough', 'low', 'out'] as StockStatus[]).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={st === s} onClick={() => setStatus(s)} aria-label={STATUS_LABEL[s]}
                className={cx('h-12 px-2 rounded-xl text-xs font-medium border min-w-12', st === s
                  ? s === 'enough' ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : s === 'low' ? 'bg-amber-50 border-amber-300 text-amber-800' : 'bg-red-50 border-red-300 text-red-700'
                  : 'bg-white border-stone-200 text-stone-500')}>
                {s === 'enough' ? 'יש' : s === 'low' ? 'מעט' : 'נגמר'}
              </button>
            ))}
          </div>
        ) : (
          <Stepper
            label={name}
            minusDisabled={p.total <= 0}
            onPlus={() => runOp({ type: 'adjust', productId: p.id, delta: step }, { toast: `${name}: ${formatQty(p, p.total + step)}` })}
            onMinus={() => {
              const d = Math.min(step, p.total);
              runOp({ type: 'adjust', productId: p.id, delta: -d }, { toast: `${name}: ${formatQty(p, p.total - d)}` });
              if (p.total - d === 0) setAsk('out');
            }}
          />
        )}
      </div>
      {ask && (
        <ConfirmDialog open title="להוסיף לרשימת הקניות?" text={`${name} ${ask === 'out' ? 'נגמר' : 'עומד להיגמר'}. להוסיף לרשימת הקניות?`} confirmLabel="כן, לבחור כמות"
          onConfirm={() => { setAsk(null); setShop(true); }} onCancel={() => setAsk(null)} />
      )}
      {shop && <AddToShoppingSheet product={p} onClose={() => setShop(false)} />}
    </div>
  );
}

export function InventoryScreen() {
  const { products, categories, loaded } = useStore();
  const route = useRoute();
  const filter = (route.params.get('filter') as Filter) || 'all';
  const multi = route.params.get('multi') === '1';
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>('all');
  const [creating, setCreating] = useState(false);
  const setFilter = (f: Filter) => navigate(`/inventory${f === 'all' ? '' : `?filter=${f}`}`);

  const list = useMemo(() => {
    let l = products.filter((p) => (filter === 'archived' ? p.archived : !p.archived));
    if (filter === 'low') l = l.filter((p) => effectiveStatus(p) === 'low');
    if (filter === 'out') l = l.filter((p) => effectiveStatus(p) === 'out');
    if (filter === 'fav') l = l.filter((p) => p.favorite);
    if (filter === 'instock') l = l.filter((p) => effectiveStatus(p) !== 'out');
    if (cat !== 'all') l = l.filter((p) => p.category === cat);
    if (q.trim()) l = l.filter((p) => displayName(p).includes(q.trim()) || matchScore(q, p) >= 0.5);
    return l.sort((a, b) => a.name.localeCompare(b.name, 'he') || a.variant.localeCompare(b.variant, 'he'));
  }, [products, filter, cat, q]);

  const top = useMemo(() => {
    if (q.trim() || filter !== 'all' || cat !== 'all') return [];
    const now = Date.now();
    return [...list]
      .filter((p) => p.favorite || frequencyScore(p, now) >= 3)
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || frequencyScore(b, now) - frequencyScore(a, now))
      .slice(0, multi ? 20 : 8);
  }, [list, q, filter, cat, multi]);

  const byCat = useMemo(() => {
    const topIds = new Set(top.map((p) => p.id));
    return sortedCategories(categories)
      .map((c) => ({ c, items: list.filter((p) => p.category === c.id && !topIds.has(p.id)) }))
      .concat([{ c: { id: '_', name: 'ללא קטגוריה', order: 99, warnDays: 7, expiryDefault: false }, items: list.filter((p) => !categories.some((c) => c.id === p.category) && !topIds.has(p.id)) }])
      .filter((g) => g.items.length);
  }, [list, categories, top]);

  const chips: { f: Filter; label: string }[] = [
    { f: 'all', label: 'הכול' },
    { f: 'instock', label: 'יש בבית' },
    { f: 'low', label: 'עומדים להיגמר' },
    { f: 'out', label: 'נגמרו' },
    { f: 'fav', label: 'מועדפים' },
    { f: 'archived', label: 'ארכיון' },
  ];

  return (
    <>
      <Header title="המלאי שלנו" showSearch={false} extra={
        <div className="mt-2">
          <div className="relative">
            <Search size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400" aria-hidden />
            <input className={cx(inputCls, 'pr-10')} placeholder="חיפוש במלאי" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש במלאי" />
          </div>
          <div className="flex gap-1.5 overflow-x-auto mt-2 pb-1 -mx-4 px-4 no-scrollbar">
            {chips.map((c) => (
              <button key={c.f} type="button" onClick={() => setFilter(c.f)} aria-pressed={filter === c.f} className={cx('shrink-0 min-h-9 px-3 rounded-full text-sm border', filter === c.f ? 'bg-brand-700 text-white border-brand-700' : 'bg-white border-stone-200 text-stone-700')}>{c.label}</button>
            ))}
            <select aria-label="קטגוריה" value={cat} onChange={(e) => setCat(e.target.value)} className="shrink-0 min-h-9 px-2 rounded-full text-sm border border-stone-200 bg-white">
              <option value="all">כל הקטגוריות</option>
              {sortedCategories(categories).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>
      } />
      <Page>
        {multi && <p className="text-sm text-stone-600 bg-brand-50 rounded-xl p-3 mt-1">עדכון מהיר של כמה מוצרים: כל לחיצה נשמרת מיד, ואפשר לבטל מההודעה שמופיעה למטה.</p>}
        {loaded && products.length === 0 ? (
          <Empty icon={<PackageOpen size={40} />} title="המלאי ריק" text="אפשר להתחיל בספירת מלאי ראשונית לפי קטגוריות, או להוסיף מוצר בודד." action={
            <div className="flex flex-col gap-2 items-center"><Button variant="primary" onClick={() => navigate('/onboarding')}>ספירת מלאי ראשונית</Button><Button onClick={() => setCreating(true)}><Plus size={18} /> מוצר חדש</Button></div>
          } />
        ) : (
          <>
            {top.length > 0 && (
              <>
                <SectionTitle>מועדפים ובשימוש תדיר</SectionTitle>
                <div className="space-y-2">{top.map((p) => <InventoryRow key={p.id} p={p} />)}</div>
              </>
            )}
            {byCat.map(({ c, items }) => (
              <section key={c.id}>
                <SectionTitle>{c.name} <span className="text-stone-400 font-normal text-sm">({items.length})</span></SectionTitle>
                <div className="space-y-2">{items.map((p) => <InventoryRow key={p.id} p={p} compact />)}</div>
              </section>
            ))}
            {list.length === 0 && loaded && <Empty title="לא נמצאו מוצרים" text={q ? 'נסו חיפוש אחר' : undefined} />}
            <Button variant="ghost" className="w-full mt-4" onClick={() => setCreating(true)}><Plus size={18} /> מוצר חדש</Button>
          </>
        )}
      </Page>
      {creating && <NewProductSheet onClose={() => setCreating(false)} onCreated={() => setCreating(false)} />}
    </>
  );
}
