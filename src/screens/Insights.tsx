import { getDocs, query, where } from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { repo, useStore } from '../data/store';
import { categoryName } from '../lib/categories';
import { formatISO, monthLabel } from '../lib/dates';
import { categorySpend, lastMonths, monthStats, topPurchased, wasteSummary, weeklySpend } from '../lib/insights';
import { formatAgorot } from '../lib/money';
import type { ReviewDoc, ShoppingSession, WasteEvent } from '../lib/types';
import { Card, Empty, SectionTitle, Segmented } from '../ui/components';
import { Header, Page } from '../ui/Layout';

export function InsightsScreen() {
  const { categories } = useStore();
  const [sessions, setSessions] = useState<ShoppingSession[] | null>(null);
  const [waste, setWaste] = useState<WasteEvent[]>([]);
  const [reviews, setReviews] = useState<ReviewDoc[]>([]);
  const [dups, setDups] = useState<Record<string, number>>({});
  const [err, setErr] = useState(false);
  const [range, setRange] = useState<'month' | 'prev'>('month');
  const months = useMemo(() => lastMonths(6), []);

  useEffect(() => {
    const since = Date.now() - 200 * 86400000;
    (async () => {
      try {
        const [s, w, r, st] = await Promise.all([
          getDocs(query(repo.c('sessions'), where('at', '>=', since))),
          getDocs(query(repo.c('waste'), where('at', '>=', since))),
          getDocs(repo.c('reviews')),
          getDocs(repo.c('stats')),
        ]);
        setSessions(s.docs.map((d) => d.data() as ShoppingSession));
        setWaste(w.docs.map((d) => d.data() as WasteEvent));
        setReviews(r.docs.map((d) => ({ id: d.id, ...d.data() }) as ReviewDoc));
        const m: Record<string, number> = {};
        st.forEach((d) => { m[d.id] = (d.data().dupWarnings as number) ?? 0; });
        setDups(m);
      } catch {
        setErr(true);
        setSessions([]);
      }
    })();
  }, []);

  if (!sessions) {
    return (<><Header title="תובנות" /><Page><div className="py-16 text-center"><Loader2 className="animate-spin mx-auto" /></div></Page></>);
  }

  const cur = months[months.length - 1];
  const prev = months[months.length - 2];
  const curStats = monthStats(cur, sessions, waste);
  const prevStats = monthStats(prev, sessions, waste);
  const selMonth = range === 'month' ? cur : prev;
  const selSessions = sessions.filter((s) => s.date.startsWith(selMonth));
  const selWaste = waste.filter((w) => w.date.startsWith(selMonth));
  const cats = categorySpend(selSessions);
  const ws = wasteSummary(selWaste);
  const weeks = weeklySpend(sessions, 6);
  const maxWeek = Math.max(1, ...weeks.map((w) => w.spendAgorot));
  const top = topPurchased(sessions.filter((s) => months.slice(-3).some((m) => s.date.startsWith(m))));
  const recentReviews = reviews.filter((r) => r.id.startsWith('w-')).sort((a, b) => b.id.localeCompare(a.id)).slice(0, 8);
  const reviewDone = recentReviews.filter((r) => r.status === 'done').length;
  const hasData = sessions.length > 0 || waste.length > 0;

  const rows: { label: string; prev: string; cur: string }[] = [
    { label: 'הוצאות שנרשמו', prev: formatAgorot(prevStats.spendAgorot), cur: formatAgorot(curStats.spendAgorot) },
    { label: 'קניות ללא סכום', prev: String(prevStats.sessionsWithoutTotal), cur: String(curStats.sessionsWithoutTotal) },
    { label: 'מספר קניות', prev: String(prevStats.trips), cur: String(curStats.trips) },
    { label: 'קניות גדולות', prev: String(prevStats.major), cur: String(curStats.major) },
    { label: 'קניות משלימות', prev: String(prevStats.supplementary), cur: String(curStats.supplementary) },
    { label: 'אירועי זריקה', prev: String(prevStats.disposals), cur: String(curStats.disposals) },
    { label: 'התראות על קנייה כפולה', prev: String(dups[prev] ?? 0), cur: String(dups[cur] ?? 0) },
  ];

  return (
    <>
      <Header title="תובנות" />
      <Page>
        {err && <p className="text-sm text-red-700 mt-2">לא ניתן לטעון את כל הנתונים (ייתכן שאין חיבור).</p>}
        {!hasData ? (
          <Empty title="עדיין אין נתונים" text="התובנות נבנות רק מנתונים אמיתיים: קניות שנרשמו, קבלות וזריקות. אחרי כמה קניות יופיעו כאן השוואות." />
        ) : (
          <>
            <SectionTitle>סיכום חודשי</SectionTitle>
            <Card className="p-0 overflow-hidden">
              <table className="w-full text-sm">
                <caption className="sr-only">השוואה בין החודש הקודם לחודש הנוכחי</caption>
                <thead className="bg-stone-50 text-stone-600">
                  <tr><th className="text-right font-medium p-2.5">מדד</th><th className="text-right font-medium p-2.5">{monthLabel(prev)}</th><th className="text-right font-medium p-2.5">{monthLabel(cur)}*</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.label} className="border-t border-stone-100"><td className="p-2.5">{r.label}</td><td className="p-2.5 num">{r.prev}</td><td className="p-2.5 num font-medium">{r.cur}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="text-xs text-stone-500 p-2.5 border-t border-stone-100">* החודש הנוכחי חלקי (עד היום). קניות ללא סכום אינן נספרות בהוצאות. התראה על קנייה כפולה אינה בהכרח חיסכון בכסף, ושינוי בהוצאות אינו בהכרח תוצאה של האפליקציה.</p>
            </Card>

            <SectionTitle>הוצאות שבועיות (שבוע מתחיל ביום ראשון)</SectionTitle>
            <Card className="p-3">
              <div className="flex items-end gap-2 h-32" role="img" aria-label="גרף הוצאות שבועיות">
                {weeks.map((w) => (
                  <div key={w.weekStart} className="flex-1 flex flex-col items-center justify-end h-full">
                    <span className="text-[10px] text-stone-600 num mb-1">{w.spendAgorot ? Math.round(w.spendAgorot / 100) : ''}</span>
                    <div className="w-full rounded-t-md bg-brand-600/80" style={{ height: `${(w.spendAgorot / maxWeek) * 80}%`, minHeight: w.spendAgorot ? 4 : 1 }} />
                    <span className="text-[10px] text-stone-500 mt-1 num">{formatISO(w.weekStart).slice(0, 5)}</span>
                  </div>
                ))}
              </div>
              <ul className="sr-only">{weeks.map((w) => <li key={w.weekStart}>{formatISO(w.weekStart)}: {formatAgorot(w.spendAgorot)}, {w.trips} קניות</li>)}</ul>
            </Card>

            <div className="mt-5"><Segmented ariaLabel="חודש" value={range} onChange={setRange} options={[{ value: 'month', label: monthLabel(cur) }, { value: 'prev', label: monthLabel(prev) }]} /></div>

            <SectionTitle>הוצאות לפי קטגוריה</SectionTitle>
            <Card className="p-3 text-sm">
              {Object.keys(cats.byCategory).length === 0 && cats.unspecified === 0 && <p className="text-stone-500">אין הוצאות רשומות בחודש זה.</p>}
              {Object.entries(cats.byCategory).sort((a, b) => b[1] - a[1]).map(([c, a]) => (
                <div key={c} className="flex justify-between py-1"><span>{categoryName(categories, c)}</span><span className="num">{formatAgorot(a)}</span></div>
              ))}
              {cats.unspecified > 0 && <div className="flex justify-between py-1 text-stone-600 border-t border-stone-100 mt-1 pt-2"><span>הוצאה ללא פירוט קטגוריות</span><span className="num">{formatAgorot(cats.unspecified)}</span></div>}
              {cats.unattributedDiscount > 0 && <p className="text-xs text-stone-500 mt-1">הנחות בסך {formatAgorot(cats.unattributedDiscount)} לא שויכו לקטגוריה; סכומי הקטגוריות לפניהן.</p>}
              <p className="text-xs text-stone-500 mt-2">פירוט קטגוריות מגיע רק משורות קבלה שאושרו. לא מתבצעת הערכה ללא נתונים.</p>
            </Card>

            <SectionTitle>זריקות</SectionTitle>
            <Card className="p-3 text-sm">
              <div className="flex justify-between"><span>אירועי זריקה</span><span className="num font-medium">{ws.events}</span></div>
              <div className="flex justify-between"><span>עלות משוערת (רק אירועים עם עלות ידועה)</span><span className="num font-medium">{ws.knownCount ? formatAgorot(ws.knownCostAgorot) : 'לא ידוע'}</span></div>
              <div className="flex justify-between text-stone-600"><span>אירועים עם עלות ידועה</span><span className="num">{ws.knownCount} מתוך {ws.events}</span></div>
              {ws.byProduct.length > 0 && (
                <div className="mt-2 border-t border-stone-100 pt-2">
                  {ws.byProduct.slice(0, 8).map((w) => <div key={w.name} className="flex justify-between py-0.5"><span>{w.name}</span><span className="num text-stone-600">{w.count} פעמים · {w.qtyText}</span></div>)}
                </div>
              )}
              <p className="text-xs text-stone-500 mt-2">עלות זריקה היא הערכה לפי מחיר הקנייה מקבלה, ונפרדת מההוצאות בפועל. ללא מחיר ידוע העלות מסומנת כלא ידועה ולא כאפס.</p>
            </Card>

            <SectionTitle>ניהול מלאי</SectionTitle>
            <Card className="p-3 text-sm">
              <div className="flex justify-between"><span>סקירות שבועיות שהושלמו (8 שבועות)</span><span className="num">{reviewDone} מתוך {Math.max(recentReviews.length, 1) > 8 ? 8 : recentReviews.length}</span></div>
              {top.length > 0 && (
                <div className="mt-2 border-t border-stone-100 pt-2">
                  <p className="text-stone-600 mb-1">הנקנים ביותר (3 חודשים)</p>
                  {top.map((t) => <div key={t.name} className="flex justify-between py-0.5"><span>{t.name}</span><span className="num text-stone-600">{t.count} קניות</span></div>)}
                </div>
              )}
            </Card>
          </>
        )}
      </Page>
    </>
  );
}
