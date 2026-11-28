import { ArrowDown, ArrowUp, LogOut, Pencil, Plus, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useStore } from '../data/store';
import { sortedCategories } from '../lib/categories';
import { formatTs } from '../lib/dates';
import type { InvOp } from '../lib/inventory';
import { displayName } from '../lib/normalize';
import type { Category } from '../lib/types';
import { Button, Card, ConfirmDialog, Field, NumberInput, SectionTitle, Sheet, StockText, inputCls } from '../ui/components';
import { Header, Page } from '../ui/Layout';

export function SettingsScreen() {
  const { categories, saveCategories, user, signOut, sync } = useStore();
  const [edit, setEdit] = useState<Category | null>(null);
  const [confirmOut, setConfirmOut] = useState(false);
  const cats = sortedCategories(categories);
  const move = (i: number, dir: -1 | 1) => {
    const arr = [...cats];
    const j = i + dir;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    saveCategories(arr.map((c, k) => ({ ...c, order: k + 1 })));
  };
  return (
    <>
      <Header title="הגדרות" showSearch={false} />
      <Page>
        <Card className="p-3 mt-1 flex items-center gap-3">
          {user?.photoURL ? <img src={user.photoURL} alt="" className="w-10 h-10 rounded-full" referrerPolicy="no-referrer" /> : <ShieldCheck />}
          <div className="flex-1 min-w-0">
            <p className="font-medium truncate">{user?.displayName}</p>
            <p className="text-sm text-stone-500 truncate ltr text-right">{user?.email}</p>
          </div>
          <Button variant="danger" size="sm" onClick={() => setConfirmOut(true)}><LogOut size={16} /> התנתקות</Button>
        </Card>

        <SectionTitle action={<Button size="sm" variant="ghost" onClick={() => setEdit({ id: `c_${Date.now().toString(36)}`, name: '', order: cats.length + 1, warnDays: 7, expiryDefault: false })}><Plus size={16} /> קטגוריה</Button>}>קטגוריות (לפי סדר המעבר בסופר)</SectionTitle>
        <div className="space-y-1.5">
          {cats.map((c, i) => (
            <Card key={c.id} className="px-3 py-1.5 flex items-center gap-2">
              <span className="flex-1">{c.name}<span className="block text-xs text-stone-500">התראת תפוגה: {c.warnDays} ימים לפני{c.expiryDefault ? ' · מעקב תאריכים כברירת מחדל' : ''}</span></span>
              <button type="button" className="p-2" aria-label={`הזזה למעלה: ${c.name}`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={18} className={i === 0 ? 'text-stone-300' : ''} /></button>
              <button type="button" className="p-2" aria-label={`הזזה למטה: ${c.name}`} disabled={i === cats.length - 1} onClick={() => move(i, 1)}><ArrowDown size={18} className={i === cats.length - 1 ? 'text-stone-300' : ''} /></button>
              <button type="button" className="p-2" aria-label={`עריכה: ${c.name}`} onClick={() => setEdit(c)}><Pencil size={18} /></button>
            </Card>
          ))}
        </div>

        <SectionTitle>התקנה בטלפון</SectionTitle>
        <Card className="p-3 text-sm text-stone-700 leading-relaxed">
          ב-Chrome באנדרואיד: תפריט ⋮ ← "הוספה למסך הבית" / "התקנת האפליקציה". האפליקציה תיפתח כמו אפליקציה רגילה ותעבוד גם בלי קליטה (לצפייה ולסימון קניות).
        </Card>

        <SectionTitle>מגבלות ידועות</SectionTitle>
        <Card className="p-3 text-sm text-stone-700 leading-relaxed space-y-1.5">
          <p>• זיהוי קבלות מתבצע במכשיר (Tesseract). דיוק הזיהוי בעברית מקבלות תרמיות מוגבל; תמיד יש מסך עריכה ואישור.</p>
          <p>• זיהוי קולי תלוי בדפדפן (Chrome) ובחיבור לאינטרנט. כחלופה: מיקרופון המקלדת או הקלדה.</p>
          <p>• פקודות טקסט מבוססות כללים ולא מבינות כל ניסוח חופשי. רשימת הפקודות הנתמכות זמינה במסך "הוספה ועדכון".</p>
          <p>• סיום קנייה וקליטת קבלה דורשים חיבור לאישור סופי. במצב לא מקוון הפעולה נשמרת במכשיר ונשלחת כשהחיבור חוזר.</p>
          <p>• אין התראות פוש — כל התזכורות מוצגות בתוך האפליקציה.</p>
        </Card>
        <p className="text-xs text-stone-500 text-center mt-4">{sync.pending ? `${sync.pending} שינויים ממתינים לסנכרון במכשיר הזה` : 'כל השינויים במכשיר הזה סונכרנו'}</p>
      </Page>
      {edit && <CategorySheet cat={edit} onClose={() => setEdit(null)} onSave={(c) => {
        const exists = categories.some((x) => x.id === c.id);
        saveCategories(exists ? categories.map((x) => (x.id === c.id ? c : x)) : [...categories, c]);
        setEdit(null);
      }} />}
      <ConfirmDialog open={confirmOut} danger title="להתנתק?" text={sync.pending ? `יש ${sync.pending} שינויים שעוד לא סונכרנו. התנתקות תמחק אותם מהמכשיר. מומלץ להתחבר לאינטרנט ולחכות לסנכרון לפני התנתקות.` : 'הנתונים השמורים במכשיר יימחקו מהדפדפן. הנתונים המשותפים נשמרים בענן.'} confirmLabel="התנתקות" onConfirm={() => void signOut()} onCancel={() => setConfirmOut(false)} />
    </>
  );
}

function CategorySheet({ cat, onClose, onSave }: { cat: Category; onClose: () => void; onSave: (c: Category) => void }) {
  const [name, setName] = useState(cat.name);
  const [warn, setWarn] = useState<number | null>(cat.warnDays);
  const [exp, setExp] = useState(cat.expiryDefault);
  return (
    <Sheet open onClose={onClose} title={cat.name ? 'עריכת קטגוריה' : 'קטגוריה חדשה'} footer={<div className="py-2"><Button variant="primary" className="w-full" disabled={!name.trim() || warn === null} onClick={() => onSave({ ...cat, name: name.trim(), warnDays: warn ?? 7, expiryDefault: exp })}>שמירה</Button></div>}>
      <Field label="שם"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} /></Field>
      <Field label="כמה ימים לפני התאריך להתריע"><NumberInput value={warn} onChange={setWarn} max={365} ariaLabel="ימים" /></Field>
      <label className="flex items-center gap-3 min-h-12"><input type="checkbox" className="w-5 h-5 accent-brand-700" checked={exp} onChange={(e) => setExp(e.target.checked)} /> מעקב תאריכים כברירת מחדל למוצרים חדשים</label>
    </Sheet>
  );
}

export function SyncScreen() {
  const { sync, productMap, resolveConflict } = useStore();
  return (
    <>
      <Header title="סנכרון" showSearch={false} />
      <Page>
        <Card className="p-3 mt-1 text-sm">
          <p>{sync.online ? 'מחובר לאינטרנט' : 'אין חיבור לאינטרנט — השינויים נשמרים במכשיר ויישלחו כשהחיבור יחזור.'}</p>
          <p className="mt-1">{sync.pending ? `${sync.pending} פעולות ממתינות לאישור השרת` : 'אין פעולות ממתינות'}{sync.firestorePending ? ' · עדכוני רשימה ממתינים' : ''}</p>
        </Card>
        {sync.conflicts.length > 0 && (
          <>
            <SectionTitle>נדרש טיפול</SectionTitle>
            <div className="space-y-2">
              {sync.conflicts.map((c) => {
                const op = c.op.op as InvOp & { productId?: string };
                const p = op.productId ? productMap.get(op.productId) : undefined;
                const retry: InvOp | null = op.type === 'setQty' ? { ...op, seenTotal: null } : null;
                return (
                  <Card key={c.op.id} className="p-3">
                    <p className="font-medium">{p ? displayName(p) : (op.type as string) === 'completeSession' ? 'סיום קנייה' : (op.type as string) === 'reconcile' ? 'קליטת קבלה' : 'פעולה'}</p>
                    <p className="text-sm text-stone-700 mt-1">{c.message}</p>
                    {p && <p className="text-xs text-stone-500 mt-1 flex items-center gap-1">מצב נוכחי: <StockText p={p} /> · {formatTs(c.at)}</p>}
                    <div className="flex gap-2 mt-2">
                      {retry && <Button size="sm" variant="primary" onClick={() => resolveConflict(c.op.id, retry)}>להחיל את הערך שלי בכל זאת</Button>}
                      <Button size="sm" onClick={() => resolveConflict(c.op.id, null)}>{retry ? 'להשאיר את המצב הנוכחי' : 'הבנתי'}</Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          </>
        )}
      </Page>
    </>
  );
}
