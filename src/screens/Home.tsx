import { AlertTriangle, CalendarClock, CalendarX, ClipboardCheck, CircleAlert, CircleSlash, Mic, Receipt, ShoppingBasket, ShoppingCart, Store, Wallet, PackageCheck, Sparkles, X } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useDerived } from '../data/derived';
import { useStore } from '../data/store';
import { jerusalemParts, monthKey, monthLabel } from '../lib/dates';
import { verificationSuggestions } from '../lib/insights';
import { formatAgorot } from '../lib/money';
import { Card, SectionTitle, cx } from '../ui/components';
import { Header, Page, useUi } from '../ui/Layout';
import { AddToShoppingSheet, ProductPicker } from '../ui/product';
import { navigate } from '../ui/router';
import type { Product } from '../lib/types';

function StatCard({ icon, label, value, tone, href, sub }: { icon: ReactNode; label: string; value: ReactNode; tone: 'neutral' | 'green' | 'amber' | 'red'; href: string; sub?: string }) {
  const tones = {
    neutral: 'text-stone-700 bg-stone-100',
    green: 'text-emerald-700 bg-emerald-50',
    amber: 'text-amber-700 bg-amber-50',
    red: 'text-red-700 bg-red-50',
  };
  return (
    <Card onClick={() => navigate(href)} className="p-3 min-h-24">
      <div className="flex items-start justify-between gap-2">
        <span className={cx('p-2 rounded-xl', tones[tone])} aria-hidden>{icon}</span>
        <span className="text-2xl font-bold num">{value}</span>
      </div>
      <p className="mt-2 text-sm font-medium text-stone-700 leading-tight">{label}</p>
      {sub && <p className="text-xs text-stone-500 mt-0.5">{sub}</p>}
    </Card>
  );
}

export function HomeScreen() {
  const d = useDerived();
  const { onboarding, products, sync } = useStore();
  const { openProduct } = useUi();
  const [picking, setPicking] = useState(false);
  const [shopFor, setShopFor] = useState<Product | null>(null);
  const suggestions = useMemo(() => verificationSuggestions(products), [products]);
  const [hiddenMonth, setHiddenMonth] = useState(() => { try { return localStorage.getItem('hamlai.monthSummarySeen'); } catch { return null; } });
  const p = jerusalemParts();
  const prevMonth = (() => { const m = p.m === 1 ? 12 : p.m - 1; const y = p.m === 1 ? p.y - 1 : p.y; return `${y}-${String(m).padStart(2, '0')}`; })();
  const showMonthSummary = p.d <= 7 && hiddenMonth !== monthKey();

  const reminders: { key: string; icon: ReactNode; text: string; href?: string; onDismiss?: () => void; tone: 'amber' | 'red' | 'neutral' }[] = [];
  if (onboarding && !onboarding.done) reminders.push({ key: 'onb', icon: <PackageCheck size={20} />, text: products.length === 0 ? 'בואו נתחיל: ספירת מלאי ראשונית לפי קטגוריות' : 'ספירת המלאי הראשונית עוד לא הושלמה — אפשר להמשיך מאיפה שעצרתם', href: '/onboarding', tone: 'neutral' });
  if (sync.conflicts.length) reminders.push({ key: 'conf', icon: <AlertTriangle size={20} />, text: `${sync.conflicts.length} שינויים דורשים טיפול בהתנגשות`, href: '/sync', tone: 'red' });
  if (d.reviewPending && onboarding?.done) reminders.push({ key: 'rev', icon: <ClipboardCheck size={20} />, text: 'סקירת המלאי השבועית ממתינה', href: '/review', tone: 'amber' });
  if (d.oldMissing.length) reminders.push({ key: 'dates', icon: <CalendarX size={20} />, text: `נשארו ${d.oldMissing.length} תאריכי תפוגה להשלמה מהקניות האחרונות`, href: '/dates', tone: 'amber' });
  if (d.passed.length) reminders.push({ key: 'passed', icon: <AlertTriangle size={20} />, text: `${d.passed.length} פריטים שעבר התאריך הרשום שלהם`, href: '/use-first', tone: 'red' });
  if (showMonthSummary) reminders.push({ key: 'month', icon: <Sparkles size={20} />, text: `סיכום ${monthLabel(prevMonth)} מוכן`, href: '/insights', tone: 'neutral', onDismiss: () => { try { localStorage.setItem('hamlai.monthSummarySeen', monthKey()); } catch { /* ignore */ } setHiddenMonth(monthKey()); } });

  return (
    <>
      <Header title="המלאי שלנו" />
      <Page>
        <div className="grid grid-cols-5 gap-2 mt-1">
          {[
            { label: 'עדכון קולי', Icon: Mic, on: () => navigate('/add?voice=1') },
            { label: 'הוספה לקניות', Icon: ShoppingCart, on: () => setPicking(true) },
            { label: 'סריקת קבלה', Icon: Receipt, on: () => navigate('/receipt') },
            { label: 'עדכון מלאי', Icon: ShoppingBasket, on: () => navigate('/inventory?multi=1') },
            { label: 'אני בסופר', Icon: Store, on: () => navigate('/super') },
          ].map(({ label, Icon, on }) => (
            <button key={label} type="button" onClick={on} className="flex flex-col items-center gap-1.5 py-3 rounded-2xl bg-white border border-stone-200 active:bg-stone-50 min-h-20">
              <span className="p-2 rounded-xl bg-brand-50 text-brand-700"><Icon size={22} aria-hidden /></span>
              <span className="text-[11px] font-medium text-stone-700 text-center leading-tight">{label}</span>
            </button>
          ))}
        </div>

        {reminders.length > 0 && (
          <div className="mt-4 space-y-2" aria-label="תזכורות">
            {reminders.map((r) => (
              <div key={r.key} className={cx('flex items-center gap-3 rounded-2xl px-3 py-2.5 border', r.tone === 'red' ? 'bg-red-50 border-red-200 text-red-800' : r.tone === 'amber' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-white border-stone-200 text-stone-800')}>
                <span aria-hidden>{r.icon}</span>
                <a href={r.href ? `#${r.href}` : undefined} className="flex-1 text-sm font-medium min-h-10 flex items-center">{r.text}</a>
                {r.onDismiss && <button type="button" onClick={r.onDismiss} className="p-2 -m-1" aria-label="הסתרה"><X size={18} /></button>}
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 mt-4">
          <StatCard icon={<ShoppingCart size={20} />} label="ברשימת הקניות" value={d.shoppingOpen} tone="neutral" href="/shopping" />
          <StatCard icon={<CircleAlert size={20} />} label="עומדים להיגמר" value={d.low.length} tone={d.low.length ? 'amber' : 'green'} href="/inventory?filter=low" />
          <StatCard icon={<CircleSlash size={20} />} label="נגמרו" value={d.out.length} tone={d.out.length ? 'red' : 'green'} href="/inventory?filter=out" />
          <StatCard icon={<CalendarClock size={20} />} label="תאריך מתקרב" value={d.soon.length} tone={d.soon.length ? 'amber' : 'green'} href="/use-first" />
          <StatCard icon={<AlertTriangle size={20} />} label="עבר התאריך הרשום" value={d.passed.length} tone={d.passed.length ? 'red' : 'green'} href="/use-first?filter=passed" />
          <StatCard icon={<CalendarX size={20} />} label="תאריכים להשלמה" value={d.missingDates.length} tone={d.missingDates.length ? 'amber' : 'green'} href="/dates" />
          <StatCard icon={<Wallet size={20} />} label="הוצאות קניות החודש" value={<span className="text-lg">{formatAgorot(d.monthSpend)}</span>} tone="neutral" href="/insights" sub={d.monthMissingTotals ? `${d.monthMissingTotals} קניות ללא סכום` : `${d.monthSessions.length} קניות רשומות`} />
          <StatCard icon={<ClipboardCheck size={20} />} label="סקירת מלאי שבועית" value={<span className="text-base">{d.reviewPending ? 'ממתינה' : 'בוצעה'}</span>} tone={d.reviewPending ? 'amber' : 'green'} href="/review" />
        </div>

        {suggestions.length > 0 && (
          <>
            <SectionTitle>כדאי לבדוק</SectionTitle>
            <div className="space-y-2">
              {suggestions.map((s) => (
                <Card key={s.product.id} onClick={() => openProduct(s.product.id)} className="p-3">
                  <p className="font-medium">{s.text}</p>
                  <p className="text-xs text-stone-500 mt-1">{s.basis}</p>
                </Card>
              ))}
            </div>
          </>
        )}
      </Page>
      {picking && <ProductPicker title="הוספה לרשימת הקניות" onClose={() => setPicking(false)} onPick={(pr) => { setPicking(false); setShopFor(pr); }} />}
      {shopFor && <AddToShoppingSheet product={shopFor} onClose={() => setShopFor(null)} />}
    </>
  );
}
