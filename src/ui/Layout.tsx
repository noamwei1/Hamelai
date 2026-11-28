import { BarChart3, Home, Package, PlusCircle, Search, Settings, ShoppingCart, X } from 'lucide-react';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useStore } from '../data/store';
import { categoryName } from '../lib/categories';
import { displayName } from '../lib/normalize';
import { cx, inputCls, StockText, SyncIndicator } from './components';
import { AddToShoppingSheet, ProductSheet, useProductSearch } from './product';

interface UiCtx {
  openProduct: (id: string) => void;
}
const Ui = createContext<UiCtx>({ openProduct: () => undefined });
export const useUi = () => useContext(Ui);

export function UiProvider({ children }: { children: ReactNode }) {
  const [pid, setPid] = useState<string | null>(null);
  return (
    <Ui.Provider value={{ openProduct: setPid }}>
      {children}
      {pid && <ProductSheet productId={pid} onClose={() => setPid(null)} />}
    </Ui.Provider>
  );
}

const NAV = [
  { path: '/', label: 'בית', Icon: Home },
  { path: '/inventory', label: 'המלאי שלנו', Icon: Package },
  { path: '/shopping', label: 'רשימת קניות', Icon: ShoppingCart },
  { path: '/add', label: 'הוספה ועדכון', Icon: PlusCircle },
  { path: '/insights', label: 'תובנות', Icon: BarChart3 },
];

export function BottomNav({ current }: { current: string }) {
  const { shopping } = useStore();
  const open = shopping.filter((s) => !s.purchased).length;
  return (
    <nav className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-stone-200 safe-bottom" aria-label="ניווט ראשי">
      <ul className="flex max-w-lg mx-auto">
        {NAV.map(({ path, label, Icon }) => {
          const active = current === path;
          return (
            <li key={path} className="flex-1">
              <a href={`#${path}`} aria-current={active ? 'page' : undefined} className={cx('relative flex flex-col items-center justify-center gap-0.5 pt-2 pb-1 min-h-14 text-[11px] leading-tight', active ? 'text-brand-700 font-semibold' : 'text-stone-500')}>
                <Icon size={22} strokeWidth={active ? 2.4 : 1.8} aria-hidden />
                <span>{label}</span>
                {path === '/shopping' && open > 0 && (
                  <span className="absolute top-1 left-1/2 -translate-x-[calc(50%+14px)] min-w-5 h-5 px-1 rounded-full bg-brand-700 text-white text-[11px] flex items-center justify-center num">{open}</span>
                )}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function Header({ title, showSearch = true, extra }: { title: string; showSearch?: boolean; extra?: ReactNode }) {
  const [searching, setSearching] = useState(false);
  return (
    <header className="sticky top-0 z-30 bg-[#f6f6f3]/95 backdrop-blur px-4 pt-3 pb-2">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-stone-900">{title}</h1>
        <div className="flex items-center gap-1">
          <SyncIndicator />
          {showSearch && (
            <button type="button" className="p-2.5 rounded-full active:bg-stone-200" aria-label="חיפוש מוצר" onClick={() => setSearching(true)}>
              <Search size={22} />
            </button>
          )}
          <a href="#/settings" className="p-2.5 rounded-full active:bg-stone-200" aria-label="הגדרות"><Settings size={22} /></a>
        </div>
      </div>
      {extra}
      {searching && <GlobalSearch onClose={() => setSearching(false)} />}
    </header>
  );
}

function GlobalSearch({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const results = useProductSearch(q);
  const { categories, shopping, runOp } = useStore();
  const { openProduct } = useUi();
  const [shopFor, setShopFor] = useState<string | null>(null);
  const { productMap } = useStore();
  return (
    <div className="fixed inset-0 z-50 bg-[#f6f6f3] flex flex-col" role="dialog" aria-modal="true" aria-label="חיפוש מוצר">
      <div className="flex items-center gap-2 p-3 border-b border-stone-200 bg-white">
        <div className="relative flex-1">
          <Search size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400" aria-hidden />
          <input autoFocus className={cx(inputCls, 'pr-10')} placeholder="מה יש בבית? חיפוש מוצר…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש" />
        </div>
        <button type="button" className="p-2.5 rounded-full active:bg-stone-200" onClick={onClose} aria-label="סגירת חיפוש"><X size={22} /></button>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {q.trim() && results.length === 0 && <p className="text-center text-stone-500 py-8">לא נמצא מוצר בשם הזה.</p>}
        {results.map((p) => {
          const onList = shopping.find((s) => s.id === p.id);
          return (
            <div key={p.id} className="bg-white rounded-2xl border border-stone-200 p-3">
              <button type="button" className="w-full text-right flex items-center justify-between gap-2" onClick={() => openProduct(p.id)}>
                <span>
                  <span className="font-semibold">{displayName(p)}</span>
                  <span className="block text-xs text-stone-500">{categoryName(categories, p.category)}{p.archived ? ' · בארכיון' : ''}{onList ? ` · ברשימה: ${onList.desiredQty} ${onList.unit}` : ''}</span>
                </span>
                <StockText p={p} />
              </button>
              <div className="flex gap-2 mt-2">
                {p.tracking !== 'status' && (
                  <button type="button" className="flex-1 min-h-10 rounded-xl bg-stone-100 text-sm" disabled={p.total <= 0} onClick={() => runOp({ type: 'adjust', productId: p.id, delta: -Math.min(p.tracking === 'weight' ? 500 : 1, p.total) }, { toast: `${displayName(p)}: הופחת` })}>הפחתה</button>
                )}
                <button type="button" className="flex-1 min-h-10 rounded-xl bg-brand-50 text-brand-800 text-sm" onClick={() => setShopFor(p.id)}>{onList ? 'עדכון ברשימה' : 'לרשימת הקניות'}</button>
              </div>
            </div>
          );
        })}
      </div>
      {shopFor && productMap.get(shopFor) && <AddToShoppingSheet product={productMap.get(shopFor)!} onClose={() => setShopFor(null)} />}
    </div>
  );
}

export function Page({ children }: { children: ReactNode }) {
  return <main className="max-w-lg mx-auto px-4 pb-28">{children}</main>;
}
