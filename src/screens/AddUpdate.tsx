import { CalendarX, ClipboardCheck, HelpCircle, Mic, MicOff, PackagePlus, Receipt, ShoppingBag, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../data/store';
import { SHOP_UNITS } from '../lib/categories';
import { effectiveStatus, formatQty, kgToGrams, type InvOp } from '../lib/inventory';
import { COMMAND_HELP, parseCommands, resolveAction, toProductQty, type Intent } from '../lib/nlp/parser';
import { displayName, stemTokens } from '../lib/normalize';
import { uid } from '../lib/queue';
import { STATUS_LABEL, type Product } from '../lib/types';
import { Button, Card, NumberInput, SectionTitle, Sheet, cx, inputCls } from '../ui/components';
import { Header, Page } from '../ui/Layout';
import { NewProductSheet, ProductPicker, stockSentence } from '../ui/product';
import { navigate, useRoute } from '../ui/router';

interface Draft {
  id: string;
  intent: Intent;
  phrase: string;
  productId: string | null;
  candidates: string[];
  ambiguous: boolean;
  /** quantity as the user sees it: count units, or kg for weight products, or shopping qty */
  qty: number | null;
  unit: string;
  note: string | null;
  remember: boolean;
  unknownPhrase: boolean;
}

const INTENT_LABEL: Record<Intent, string> = {
  out: 'סימון כנגמר',
  low: 'סימון כעומד להיגמר',
  enough: 'סימון "יש מספיק"',
  setQty: 'עדכון כמות',
  increase: 'הוספה למלאי',
  decrease: 'הפחתה מהמלאי',
  shopping: 'הוספה לרשימת הקניות',
  discard: 'רישום זריקה',
};

function needsQty(d: Draft, p: Product | undefined): boolean {
  if (!p) return false;
  if (d.intent === 'shopping') return true;
  if (p.tracking === 'status') return false;
  return d.intent === 'setQty' || d.intent === 'increase' || d.intent === 'decrease' || d.intent === 'discard';
}

function describe(d: Draft, p: Product): string {
  const unitTxt = p.tracking === 'weight' ? 'ק"ג' : p.unit;
  const q = d.qty;
  switch (d.intent) {
    case 'setQty': return p.tracking === 'status' ? `סימון כ"${q && q > 0 ? 'יש מספיק' : 'נגמר'}"` : `עדכון הכמות ל-${q ?? '?'} ${unitTxt}`;
    case 'increase': return p.tracking === 'status' ? 'סימון "יש מספיק"' : `הוספת ${q ?? '?'} ${unitTxt}`;
    case 'decrease': return p.tracking === 'status' ? 'סימון כעומד להיגמר' : `הפחתת ${q ?? '?'} ${unitTxt}`;
    case 'discard': return p.tracking === 'status' ? 'רישום זריקה' : `רישום זריקה של ${q ?? '?'} ${unitTxt}`;
    case 'shopping': return `הוספה לרשימת הקניות: ${q ?? '?'} ${d.unit}`;
    default: return INTENT_LABEL[d.intent];
  }
}

function validate(d: Draft, p: Product | undefined): string | null {
  if (!p) return d.ambiguous ? 'יש לבחור מוצר' : 'המוצר לא נמצא — יש לבחור או ליצור';
  if (needsQty(d, p) && (d.qty === null || d.qty <= 0) && !(d.intent === 'setQty' && d.qty === 0)) return 'יש להזין כמות';
  if (p.tracking === 'count' && d.intent !== 'shopping' && d.qty !== null && !Number.isInteger(d.qty)) return 'יש להזין מספר שלם';
  if ((d.intent === 'decrease' || d.intent === 'discard') && p.tracking !== 'status') {
    const amt = p.tracking === 'weight' ? kgToGrams(d.qty ?? 0)! : d.qty ?? 0;
    if (amt > p.total) return `במלאי יש רק ${formatQty(p, p.total)}`;
  }
  return null;
}

type SpeechCtor = new () => {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  start: () => void; stop: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function getSpeech(): SpeechCtor | null {
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function AddUpdateScreen() {
  const { products, productMap, runOp, addToShopping, updateProduct, showToast } = useStore();
  const route = useRoute();
  const [text, setText] = useState('');
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceErr, setVoiceErr] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [pickFor, setPickFor] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const recRef = useRef<InstanceType<SpeechCtor> | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (route.params.get('voice') === '1') {
      if (getSpeech()) startVoice();
      else taRef.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startVoice = () => {
    const S = getSpeech();
    setVoiceErr(null);
    if (!S) {
      setVoiceErr('זיהוי קולי אינו נתמך בדפדפן זה. אפשר ללחוץ על המיקרופון במקלדת ולהכתיב.');
      taRef.current?.focus();
      return;
    }
    try {
      const rec = new S();
      rec.lang = 'he-IL';
      rec.interimResults = false;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        let t = '';
        for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) t += e.results[i][0].transcript;
        if (t) setText((x) => (x ? `${x}, ${t}` : t));
      };
      rec.onerror = (e) => {
        setListening(false);
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setVoiceErr('אין הרשאה למיקרופון. אפשר לאשר בהגדרות הדפדפן, או להכתיב דרך המקלדת.');
        else if (e.error === 'no-speech') setVoiceErr('לא נשמע דיבור. נסו שוב.');
        else if (e.error === 'network') setVoiceErr('זיהוי הדיבור דורש חיבור לאינטרנט. אפשר להקליד או להכתיב דרך המקלדת.');
        else setVoiceErr('זיהוי הדיבור נכשל. אפשר להקליד או להכתיב דרך המקלדת.');
      };
      rec.onend = () => setListening(false);
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setVoiceErr('לא ניתן להפעיל זיהוי קולי. אפשר להכתיב דרך המקלדת.');
    }
  };

  const interpret = () => {
    const parsed = parseCommands(text, products);
    const ds: Draft[] = parsed.map((a) => {
      const r = resolveAction(a, products);
      const p = r.product;
      let qty: number | null = a.qty;
      let unit = a.unit?.unit ?? '';
      if (p) {
        if (a.intent === 'shopping') {
          unit = a.unit ? a.unit.unit : p.tracking === 'weight' ? 'ק"ג' : p.unit || 'יחידה';
        } else if (p.tracking !== 'status') {
          const conv = toProductQty(p, a.qty, a.unit);
          qty = conv.value === null ? null : p.tracking === 'weight' ? conv.value / 1000 : conv.value;
          if (qty === null && a.qty === null && a.intent === 'discard' && p.tracking === 'count') qty = 1;
          unit = p.tracking === 'weight' ? 'ק"ג' : p.unit;
          return { id: uid(), intent: a.intent, phrase: r.parsed.phrase, productId: p.id, candidates: [], ambiguous: false, qty, unit, note: conv.note, remember: false, unknownPhrase: false };
        }
      }
      return { id: uid(), intent: a.intent, phrase: r.parsed.phrase, productId: p?.id ?? null, candidates: r.candidates.map((c) => c.id), ambiguous: r.ambiguous, qty, unit, note: null, remember: false, unknownPhrase: !p && r.candidates.length === 0 };
    });
    setDrafts(ds);
  };

  const setDraft = (id: string, patch: Partial<Draft>) => setDrafts((ds) => ds?.map((d) => (d.id === id ? { ...d, ...patch } : d)) ?? null);

  const chooseProduct = (d: Draft, p: Product) => {
    const unit = d.intent === 'shopping' ? (d.unit && SHOP_UNITS.includes(d.unit) ? d.unit : p.tracking === 'weight' ? 'ק"ג' : p.unit || 'יחידה') : p.tracking === 'weight' ? 'ק"ג' : p.unit;
    let qty = d.qty;
    if (d.intent !== 'shopping' && p.tracking === 'count' && qty !== null && !Number.isInteger(qty)) qty = null;
    if (qty === null && d.intent === 'discard' && p.tracking === 'count') qty = 1;
    setDraft(d.id, { productId: p.id, unit, qty, ambiguous: false, remember: d.unknownPhrase });
  };

  const execute = () => {
    if (!drafts) return;
    let n = 0;
    for (const d of drafts) {
      const p = d.productId ? productMap.get(d.productId) : undefined;
      if (!p || validate(d, p)) continue;
      const grams = (v: number | null) => (p.tracking === 'weight' ? kgToGrams(v ?? 0)! : v ?? 0);
      let op: InvOp | null = null;
      switch (d.intent) {
        case 'out': op = { type: 'setStatus', productId: p.id, status: 'out' }; break;
        case 'low': op = { type: 'setStatus', productId: p.id, status: 'low' }; break;
        case 'enough': op = p.tracking === 'status' ? { type: 'setStatus', productId: p.id, status: 'enough' } : p.status === 'low' ? { type: 'setStatus', productId: p.id, status: null } : { type: 'verify', productId: p.id }; break;
        case 'setQty': op = p.tracking === 'status' ? { type: 'setStatus', productId: p.id, status: (d.qty ?? 0) > 0 ? 'enough' : 'out' } : { type: 'setQty', productId: p.id, qty: grams(d.qty), seenTotal: p.total }; break;
        case 'increase': op = p.tracking === 'status' ? { type: 'setStatus', productId: p.id, status: 'enough' } : { type: 'adjust', productId: p.id, delta: grams(d.qty) }; break;
        case 'decrease': op = p.tracking === 'status' ? { type: 'setStatus', productId: p.id, status: 'low' } : { type: 'adjust', productId: p.id, delta: -grams(d.qty) }; break;
        case 'discard': op = { type: 'discard', productId: p.id, qty: p.tracking === 'status' ? null : grams(d.qty), newStatus: p.tracking === 'status' ? 'out' : null }; break;
        case 'shopping': addToShopping(p.id, d.qty!, d.unit); break;
      }
      if (op) runOp(op);
      if (d.remember && d.phrase) {
        const alias = stemTokens(d.phrase).join(' ');
        if (alias && !p.aliases.includes(alias)) updateProduct(p.id, { aliases: [...p.aliases, alias].slice(-50) });
      }
      n++;
    }
    showToast(n ? `בוצעו ${n} פעולות` : 'לא בוצעו פעולות', { kind: n ? 'ok' : 'error' });
    setDrafts(null);
    setText('');
  };

  const allValid = drafts?.every((d) => !validate(d, d.productId ? productMap.get(d.productId) : undefined));

  return (
    <>
      <Header title="הוספה ועדכון" />
      <Page>
        <Card className="p-3 mt-1">
          <label htmlFor="cmd" className="font-medium block mb-2">מה השתנה בבית?</label>
          <textarea id="cmd" ref={taRef} rows={3} className={cx(inputCls, 'py-2 resize-none')} value={text} onChange={(e) => setText(e.target.value)} placeholder='לדוגמה: נגמר החלב, יש מספיק ביצים והשתמשנו בחצי קילו בשר טחון' />
          <div className="flex gap-2 mt-2">
            <Button variant={listening ? 'danger' : 'secondary'} onClick={() => (listening ? recRef.current?.stop() : startVoice())} aria-label={listening ? 'עצירת הקלטה' : 'עדכון קולי'}>
              {listening ? <><MicOff size={20} /> מקשיב…</> : <><Mic size={20} /> קולי</>}
            </Button>
            <Button variant="primary" className="flex-1" disabled={!text.trim()} onClick={interpret}><Wand2 size={18} /> פענוח הפקודה</Button>
            <Button variant="ghost" onClick={() => setHelp(true)} aria-label="אילו פקודות נתמכות"><HelpCircle size={20} /></Button>
          </div>
          {voiceErr && <p className="text-sm text-red-700 mt-2">{voiceErr}</p>}
        </Card>

        {drafts && (
          <>
            <SectionTitle>הפעולות שזוהו</SectionTitle>
            {drafts.length === 0 && (
              <Card className="p-4 text-sm text-stone-700">לא זוהו פעולות. נסו ניסוח מתוך <button type="button" className="text-brand-700 underline" onClick={() => setHelp(true)}>רשימת הפקודות הנתמכות</button>.</Card>
            )}
            <div className="space-y-2">
              {drafts.map((d) => {
                const p = d.productId ? productMap.get(d.productId) : undefined;
                const err = validate(d, p);
                return (
                  <Card key={d.id} className={cx('p-3', err && 'border-amber-300')}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1">
                        <p className="font-semibold">{p ? `${displayName(p)}: ${describe(d, p)}.` : `"${d.phrase}": ${INTENT_LABEL[d.intent]}`}</p>
                        {p && d.intent === 'shopping' && stockSentence(p) && <p className="text-xs text-amber-800 mt-1">{stockSentence(p)}</p>}
                        {p && d.intent !== 'shopping' && <p className="text-xs text-stone-500 mt-0.5">כרגע: {p.tracking === 'status' ? STATUS_LABEL[effectiveStatus(p)] : formatQty(p, p.total)}</p>}
                        {d.note && <p className="text-xs text-stone-500">{d.note}</p>}
                      </div>
                      <button type="button" aria-label="הסרת הפעולה" className="p-2 -m-1 text-stone-400" onClick={() => setDrafts((ds) => ds?.filter((x) => x.id !== d.id) ?? null)}><Trash2 size={18} /></button>
                    </div>
                    {!p && d.candidates.length > 0 && (
                      <div className="mt-2">
                        <p className="text-sm mb-1">לאיזה מוצר הכוונה?</p>
                        <div className="flex flex-wrap gap-1.5">
                          {d.candidates.map((cid) => {
                            const c = productMap.get(cid);
                            return c ? <Button key={cid} size="sm" onClick={() => chooseProduct(d, c)}>{displayName(c)}</Button> : null;
                          })}
                          <Button size="sm" variant="ghost" onClick={() => { setPickFor(d.id); setCreating(true); }}><PackagePlus size={16} /> יצירת מוצר חדש</Button>
                        </div>
                      </div>
                    )}
                    {!p && d.candidates.length === 0 && (
                      <div className="flex gap-1.5 mt-2">
                        <Button size="sm" onClick={() => setPickFor(d.id)}>בחירת מוצר קיים</Button>
                        <Button size="sm" variant="ghost" onClick={() => { setPickFor(d.id); setCreating(true); }}><PackagePlus size={16} /> יצירת מוצר "{d.phrase}"</Button>
                      </div>
                    )}
                    {p && (
                      <div className="flex items-center gap-2 mt-2 flex-wrap">
                        <select aria-label="סוג הפעולה" className={cx(inputCls, 'w-auto min-h-10 text-sm')} value={d.intent} onChange={(e) => setDraft(d.id, { intent: e.target.value as Intent, unit: e.target.value === 'shopping' ? (p.tracking === 'weight' ? 'ק"ג' : p.unit || 'יחידה') : p.tracking === 'weight' ? 'ק"ג' : p.unit })}>
                          {(Object.keys(INTENT_LABEL) as Intent[]).map((i) => <option key={i} value={i}>{INTENT_LABEL[i]}</option>)}
                        </select>
                        {needsQty(d, p) && (
                          <>
                            <NumberInput value={d.qty} onChange={(v) => setDraft(d.id, { qty: v })} step={p.tracking === 'weight' && d.intent !== 'shopping' ? 0.5 : d.unit === 'ק"ג' ? 0.5 : 1} decimal={(p.tracking === 'weight' && d.intent !== 'shopping') || d.unit === 'ק"ג' || d.unit === 'ליטר'} ariaLabel="כמות" />
                            {d.intent === 'shopping' ? (
                              <select aria-label="יחידה" className={cx(inputCls, 'w-28 min-h-10 text-sm')} value={d.unit} onChange={(e) => setDraft(d.id, { unit: e.target.value })}>{SHOP_UNITS.map((u) => <option key={u}>{u}</option>)}</select>
                            ) : <span className="text-sm">{p.tracking === 'weight' ? 'ק"ג' : p.unit}</span>}
                          </>
                        )}
                        <Button size="sm" variant="ghost" onClick={() => setPickFor(d.id)}>החלפת מוצר</Button>
                      </div>
                    )}
                    {p && d.phrase && !d.unknownPhrase && d.candidates.length > 1 && (
                      <label className="flex items-center gap-2 mt-2 text-sm text-stone-600">
                        <input type="checkbox" className="w-4 h-4 accent-brand-700" checked={d.remember} onChange={(e) => setDraft(d.id, { remember: e.target.checked })} />
                        לזכור ש"{d.phrase}" הוא {displayName(p)}
                      </label>
                    )}
                    {err && <p className="text-sm text-amber-800 mt-2">{err}</p>}
                  </Card>
                );
              })}
            </div>
            {drafts.length > 0 && (
              <div className="flex gap-2 mt-3">
                <Button variant="primary" className="flex-1" disabled={!allValid} onClick={execute}>אישור הכול</Button>
                <Button onClick={() => setDrafts(null)}>ביטול</Button>
              </div>
            )}
          </>
        )}

        <SectionTitle>פעולות נוספות</SectionTitle>
        <div className="grid grid-cols-2 gap-2">
          <Button size="lg" onClick={() => navigate('/receipt')}><Receipt size={20} /> סריקת קבלה</Button>
          <Button size="lg" onClick={() => navigate('/complete')}><ShoppingBag size={20} /> רישום קנייה</Button>
          <Button size="lg" onClick={() => setCreating(true)}><PackagePlus size={20} /> מוצר חדש</Button>
          <Button size="lg" onClick={() => navigate('/review')}><ClipboardCheck size={20} /> סקירת מלאי</Button>
          <Button size="lg" onClick={() => navigate('/dates')}><CalendarX size={20} /> תאריכים להשלמה</Button>
          <Button size="lg" onClick={() => navigate('/onboarding')}><Sparkles size={20} /> ספירה ראשונית</Button>
        </div>
      </Page>

      <Sheet open={help} onClose={() => setHelp(false)} title="פקודות נתמכות">
        <p className="text-sm text-stone-600 mb-3">הפענוח מתבצע במכשיר לפי כללים, ולא מבין כל ניסוח חופשי. כל פעולה מוצגת לאישור לפני ביצוע. אפשר לשלב כמה פקודות במשפט אחד, מופרדות בפסיק, "ו" או "אבל".</p>
        {COMMAND_HELP.map((g) => (
          <div key={g.title} className="mb-3">
            <p className="font-medium">{g.title}</p>
            <ul className="text-sm text-stone-700 list-disc pr-5">{g.examples.map((e) => <li key={e}><button type="button" className="text-right underline-offset-2 hover:underline" onClick={() => { setText(e); setHelp(false); }}>{e}</button></li>)}</ul>
          </div>
        ))}
        <p className="text-xs text-stone-500">מספרים: ספרות, מספרים במילים (אחד/אחת עד עשרים ועוד), חצי, רבע, "קילו וחצי". יחידות: קרטון, חבילה, קופסה, בקבוק, מגש, שקית, גביע, יחידה, ק"ג, גרם, ליטר.</p>
      </Sheet>
      {pickFor && !creating && (() => {
        const d = drafts?.find((x) => x.id === pickFor);
        return <ProductPicker title="בחירת מוצר" initialQuery={d?.phrase ?? ''} onClose={() => setPickFor(null)} onPick={(p) => { if (d) chooseProduct(d, p); setPickFor(null); }} />;
      })()}
      {creating && (
        <NewProductSheet initialName={drafts?.find((x) => x.id === pickFor)?.phrase ?? ''} onClose={() => { setCreating(false); setPickFor(null); }} onCreated={(p) => {
          const d = drafts?.find((x) => x.id === pickFor);
          if (d) chooseProduct({ ...d, unknownPhrase: true }, p);
          setCreating(false);
          setPickFor(null);
        }} />
      )}
    </>
  );
}
