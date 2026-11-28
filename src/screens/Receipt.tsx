import { getDoc, getDocs } from 'firebase/firestore';
import { AlertTriangle, ArrowRight, Camera, Check, FileUp, Loader2, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { repo, useStore } from '../data/store';
import { categoryName } from '../lib/categories';
import { formatISO, isoToDayNumber, todayISO } from '../lib/dates';
import { formatQty, kgToGrams } from '../lib/inventory';
import { formatAgorot, parseShekels } from '../lib/money';
import { displayName, findProducts } from '../lib/normalize';
import { uid } from '../lib/queue';
import { mappingKey, parseReceiptText, receiptFingerprint, RETAILERS, sha256, type ParsedReceipt } from '../lib/receipt/parse';
import { diffAgainstSession, type DraftItem, type ReconcileDraft, type SessionDraft } from '../lib/session';
import type { Product, SessionKind, ShoppingSession } from '../lib/types';
import { Button, Card, ConfirmDialog, Field, NumberInput, Segmented, cx, inputCls } from '../ui/components';
import { ImageCropper, type CropResult } from '../ui/ImageCropper';
import { ProductPicker } from '../ui/product';
import { navigate, useRoute } from '../ui/router';

interface LineDraft {
  key: string;
  desc: string;
  productId: string | null;
  qty: number | null;
  /** inventory quantity in product terms; kg for weight products in the UI */
  invQty: number | null;
  amount: string;
  include: boolean;
  lowConfidence: boolean;
  fromMapping: boolean;
  isReturn: boolean;
}

type Stage = 'pick' | 'crop' | 'processing' | 'review' | 'done';

export function ReceiptScreen() {
  const route = useRoute();
  const linkedParam = route.params.get('session');
  const { productMap, products, recentSessions, reconcile, completeSession, categories } = useStore();
  const [stage, setStage] = useState<Stage>('pick');
  const [files, setFiles] = useState<File[]>([]);
  const [crops, setCrops] = useState<CropResult[]>([]);
  const [progress, setProgress] = useState<{ label: string; p: number }>({ label: '', p: 0 });
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedReceipt | null>(null);
  const [fingerprint, setFingerprint] = useState('');
  const [duplicateOf, setDuplicateOf] = useState<{ date?: string; store?: string } | null>(null);
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [store, setStore] = useState('');
  const [date, setDate] = useState(todayISO());
  const [total, setTotal] = useState('');
  const [kind, setKind] = useState<SessionKind>('major');
  const [linkTo, setLinkTo] = useState<string | 'new' | null>(linkedParam);
  const [pickFor, setPickFor] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [newSessionId] = useState(() => uid());
  const cancelled = useRef(false);
  const camRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => { void import('../lib/receipt/ocr').then((m) => m.terminateOcr()); }, []);

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    const arr = [...list];
    const pdf = arr.find((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    if (pdf) {
      setFiles([pdf]);
      setCrops([{ rotate: 0, crop: null }]);
      void process([pdf], [{ rotate: 0, crop: null }]);
      return;
    }
    const imgs = arr.filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) {
      setError('סוג קובץ לא נתמך. אפשר להעלות תמונה או PDF.');
      return;
    }
    setFiles((f) => [...f, ...imgs]);
    setCrops((c) => [...c, ...imgs.map(() => ({ rotate: 0 as const, crop: null }))]);
    setStage('crop');
  };

  const process = async (fs: File[], cs: CropResult[]) => {
    cancelled.current = false;
    setStage('processing');
    setError(null);
    try {
      const ocr = await import('../lib/receipt/ocr');
      const bufs = await Promise.all(fs.map((f) => f.arrayBuffer()));
      const joined = new Uint8Array(bufs.reduce((s, b) => s + b.byteLength, 0));
      let off = 0;
      for (const b of bufs) { joined.set(new Uint8Array(b), off); off += b.byteLength; }
      const fileHash = await sha256(joined.buffer);
      let text = '';
      if (fs.length === 1 && (fs[0].type === 'application/pdf' || fs[0].name.toLowerCase().endsWith('.pdf'))) {
        setProgress({ label: 'קריאת טקסט מה-PDF', p: 0 });
        const r = await ocr.pdfToText(bufs[0], (p) => setProgress({ label: 'קריאת טקסט מה-PDF', p }));
        text = r.text;
        if (r.needsOcr) {
          const pages = await ocr.pdfPagesToCanvases(bufs[0]);
          text = '';
          for (let i = 0; i < pages.length; i++) {
            if (cancelled.current) return;
            const canvas = ocr.preprocess(pages[i], { rotate: 0, crop: null }, 2000);
            const res = await ocr.ocrCanvas(canvas, 'heb+eng', (p) => setProgress({ label: `זיהוי עמוד ${i + 1} מתוך ${pages.length}`, p }));
            text += res.text + '\n';
          }
        }
      } else {
        for (let i = 0; i < fs.length; i++) {
          if (cancelled.current) return;
          setProgress({ label: `טעינת תמונה ${i + 1}`, p: 0 });
          const img = await ocr.loadImage(fs[i]);
          const canvas = ocr.preprocess(img, { rotate: cs[i]?.rotate ?? 0, crop: cs[i]?.crop ?? null }, 2000);
          const res = await ocr.ocrCanvas(canvas, 'heb+eng', (p) => setProgress({ label: `זיהוי טקסט${fs.length > 1 ? ` (תמונה ${i + 1} מתוך ${fs.length})` : ''}`, p }));
          text += res.text + '\n';
        }
      }
      if (cancelled.current) return;
      const pr = parseReceiptText(text);
      const fp = await receiptFingerprint(pr, fileHash);
      setFingerprint(fp);
      // duplicate check (server or cache)
      try {
        const snap = await getDoc(repo.r('receipts', fp));
        if (snap.exists()) setDuplicateOf({ date: snap.data().date, store: snap.data().store });
      } catch { /* offline: transaction will re-check */ }
      // known mappings approved earlier
      const mappings = new Map<string, string>();
      try {
        const ms = await getDocs(repo.c('mappings'));
        ms.forEach((d) => mappings.set(d.id, d.data().productId as string));
      } catch { /* ignore */ }
      setParsed(pr);
      setStore(pr.store ?? '');
      setDate(pr.date ?? todayISO());
      setTotal(pr.totalAgorot !== null ? (pr.totalAgorot / 100).toFixed(2) : '');
      setLines(pr.lines.map((l, i) => {
        const mapped = mappings.get(mappingKey(l.desc));
        const prod = mapped && productMap.get(mapped) ? productMap.get(mapped)! : findProducts(l.desc, products).best;
        return {
          key: `l${i}`,
          desc: l.desc,
          productId: prod?.id ?? null,
          qty: Math.abs(l.qty),
          invQty: prod ? defaultInv(prod, Math.abs(l.qty), l.weightGrams) : null,
          amount: l.amountAgorot !== null ? (Math.abs(l.amountAgorot) / 100).toFixed(2) : '',
          include: !l.isReturn,
          lowConfidence: l.confidence === 'low' || !prod,
          fromMapping: !!mapped,
          isReturn: l.isReturn,
        };
      }));
      if (!linkedParam) {
        const near = recentSessions.filter((s) => pr.date && Math.abs(isoToDayNumber(s.date) - isoToDayNumber(pr.date)) <= 1 && s.receiptFingerprints.length === 0);
        setLinkTo(near.length === 1 ? near[0].id : null);
      }
      setStage('review');
    } catch (e) {
      console.error(e);
      setError('עיבוד הקבלה נכשל. אפשר לנסות תמונה ברורה יותר, לחתוך את הקבלה, או להזין את הקנייה ידנית.');
      setStage(files.length ? 'crop' : 'pick');
    }
  };

  const linkedSession: ShoppingSession | undefined = useMemo(() => (linkTo && linkTo !== 'new' ? recentSessions.find((s) => s.id === linkTo) : undefined), [linkTo, recentSessions]);
  const setLine = (key: string, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const included = lines.filter((l) => l.include);
  const lineProblems = included.filter((l) => {
    const p = l.productId ? productMap.get(l.productId) : undefined;
    if (!p) return true;
    if (!l.qty || l.qty <= 0) return true;
    if (p.tracking !== 'status' && (l.invQty === null || l.invQty <= 0)) return true;
    if (l.amount.trim() && parseShekels(l.amount) === null) return true;
    return false;
  });
  const totalAgorot = total.trim() ? parseShekels(total) : null;

  const categorySpend = useMemo(() => {
    const m: Record<string, number> = {};
    for (const l of included) {
      const p = l.productId ? productMap.get(l.productId) : undefined;
      const a = parseShekels(l.amount);
      if (p && a !== null) m[p.category] = (m[p.category] ?? 0) + a;
    }
    return m;
  }, [included, productMap]);

  const diffs = useMemo(() => {
    if (!linkedSession) return new Map<string, ReturnType<typeof diffAgainstSession>[number]>();
    const arr = diffAgainstSession(linkedSession, included.filter((l) => l.productId).map((l) => {
      const p = productMap.get(l.productId!)!;
      return { productId: p.id, invQty: p.tracking === 'status' ? null : p.tracking === 'weight' ? kgToGrams(l.invQty ?? 0) : l.invQty, qty: l.qty ?? 0 };
    }));
    return new Map(arr.map((d) => [d.productId, d]));
  }, [linkedSession, included, productMap]);

  const apply = () => {
    const unattributed = parsed?.unattributedDiscount ?? 0;
    for (const l of included) {
      if (l.productId && !l.fromMapping) void repo.saveMapping(mappingKey(l.desc), l.desc, l.productId).catch(() => undefined);
    }
    if (linkedSession) {
      const draft: ReconcileDraft = {
        sessionId: linkedSession.id,
        fingerprint,
        totalAgorot,
        categorySpend,
        unattributedDiscount: unattributed,
        lines: included.filter((l) => l.productId).map((l) => {
          const p = productMap.get(l.productId!)!;
          const d = diffs.get(p.id);
          return {
            productId: p.id,
            name: displayName(p),
            category: p.category,
            receiptInvQty: d?.receipt ?? null,
            receiptQty: l.qty ?? 0,
            unit: p.tracking === 'weight' ? 'ק"ג' : p.unit,
            lineAgorot: parseShekels(l.amount),
            addInvQty: d?.extra ?? null,
            apply: true,
          };
        }),
      };
      reconcile(draft);
    } else {
      const items: DraftItem[] = included.filter((l) => l.productId).map((l) => {
        const p = productMap.get(l.productId!)!;
        return {
          productId: p.id,
          name: displayName(p),
          category: p.category,
          qty: l.qty ?? 0,
          unit: p.tracking === 'weight' ? 'ק"ג' : p.unit || 'יחידה',
          invQty: p.tracking === 'status' ? null : p.tracking === 'weight' ? kgToGrams(l.invQty ?? 0) : l.invQty,
          expiry: null,
          leftover: 'drop',
          lineAgorot: parseShekels(l.amount),
        };
      });
      // merge duplicate lines of the same product
      const merged = new Map<string, DraftItem>();
      for (const it of items) {
        const e = merged.get(it.productId);
        if (e) merged.set(it.productId, { ...e, qty: e.qty + it.qty, invQty: e.invQty === null ? null : e.invQty + (it.invQty ?? 0), lineAgorot: e.lineAgorot === null || it.lineAgorot === null ? null : e.lineAgorot + it.lineAgorot });
        else merged.set(it.productId, it);
      }
      const draft: SessionDraft = { id: newSessionId, date, store: store.trim(), kind, totalAgorot, items: [...merged.values()], categorySpend, unattributedDiscount: unattributed, receiptFingerprint: fingerprint };
      completeSession(draft);
    }
    setConfirm(false);
    setStage('done');
  };

  // ---------------- render ----------------
  const header = (
    <header className="sticky top-0 z-30 bg-white border-b border-stone-200 px-3 py-2 flex items-center gap-2">
      <button type="button" onClick={() => history.back()} className="p-2.5 rounded-full active:bg-stone-100" aria-label="חזרה"><ArrowRight size={24} /></button>
      <h1 className="text-lg font-bold flex-1">סריקת קבלה</h1>
    </header>
  );

  if (stage === 'done') {
    return (
      <div className="min-h-dvh max-w-lg mx-auto px-4 py-10 text-center">
        <div className="mx-auto w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center"><Check size={36} /></div>
        <h1 className="text-xl font-bold mt-4">הקבלה נקלטה</h1>
        <p className="text-stone-600 mt-2">{linkedSession ? 'הנתונים הושוו לקנייה שכבר נרשמה. רק הפרשים שאישרתם נוספו למלאי.' : 'נוצרה קנייה חדשה מהקבלה.'}</p>
        <div className="flex flex-col gap-2 mt-6">
          {!linkedSession && <Button variant="primary" size="lg" onClick={() => navigate(`/dates?session=${newSessionId}`)}>השלמת תאריכי תפוגה</Button>}
          <Button variant="ghost" onClick={() => navigate('/')}>חזרה לבית</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#f6f6f3]">
      {header}
      <main className="max-w-lg mx-auto px-4 pb-32">
        <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
        <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
        {error && <div className="mt-3 rounded-xl bg-red-50 border border-red-200 text-red-800 p-3 text-sm">{error}</div>}

        {stage === 'pick' && (
          <div className="mt-6 space-y-3">
            <Button variant="primary" size="lg" className="w-full" onClick={() => camRef.current?.click()}><Camera /> צילום קבלה</Button>
            <Button size="lg" className="w-full" onClick={() => fileRef.current?.click()}><FileUp /> העלאת תמונה או PDF</Button>
            <Card className="p-3 text-sm text-stone-600 leading-relaxed">
              הזיהוי מתבצע במכשיר בלבד. הקבלה עצמה לא נשמרת — נשמרים רק הנתונים שתאשרו. קבלה ארוכה אפשר לצלם בכמה תמונות.
              {linkedParam && <p className="mt-2 font-medium text-stone-800">הקבלה תושווה לקנייה שסיימתם, כדי שמוצרים לא ייספרו פעמיים.</p>}
              <p className="mt-2">זיהוי טקסט בעברית מקבלות מודפסות אינו מושלם. תמיד תוצג רשימה לעריכה ולאישור לפני שמשהו משתנה.</p>
            </Card>
          </div>
        )}

        {stage === 'crop' && (
          <div className="mt-3 space-y-4">
            {files.map((f, i) => (
              <Card key={i} className="p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-medium">תמונה {i + 1}</span>
                  <button type="button" aria-label="הסרת תמונה" className="p-2 text-stone-400" onClick={() => { setFiles((fs) => fs.filter((_, j) => j !== i)); setCrops((cs) => cs.filter((_, j) => j !== i)); if (files.length === 1) setStage('pick'); }}><Trash2 size={18} /></button>
                </div>
                <ImageCropper file={f} onChange={(r) => setCrops((cs) => cs.map((c, j) => (j === i ? r : c)))} hint="אפשר לחתוך את שולי הקבלה ולסובב אם צריך." />
              </Card>
            ))}
            <Button className="w-full" onClick={() => camRef.current?.click()}><Plus size={18} /> צילום המשך הקבלה</Button>
          </div>
        )}

        {stage === 'processing' && (
          <div className="mt-12 text-center" role="status" aria-live="polite">
            <Loader2 size={40} className="animate-spin mx-auto text-brand-700" />
            <p className="mt-3 font-medium">{progress.label || 'מעבד…'}</p>
            <div className="h-2 bg-stone-200 rounded-full mt-3 overflow-hidden"><div className="h-full bg-brand-600 transition-all" style={{ width: `${Math.round(progress.p * 100)}%` }} /></div>
            <p className="text-xs text-stone-500 mt-2">בפעם הראשונה נטען מודל זיהוי העברית (כמה מגה-בייט). זה עשוי לקחת דקה.</p>
            <Button className="mt-6" onClick={() => { cancelled.current = true; void import('../lib/receipt/ocr').then((m) => m.terminateOcr()); setStage(files.length ? 'crop' : 'pick'); }}><X size={18} /> ביטול</Button>
          </div>
        )}

        {stage === 'review' && parsed && (
          <div className="mt-3">
            {duplicateOf && (
              <div className="rounded-xl bg-red-50 border border-red-200 text-red-800 p-3 text-sm mb-3 flex gap-2">
                <AlertTriangle size={18} className="shrink-0" />
                <span>נראה שהקבלה הזו כבר נקלטה בעבר{duplicateOf.date ? ` (${formatISO(duplicateOf.date)}${duplicateOf.store ? `, ${duplicateOf.store}` : ''})` : ''}. קליטה חוזרת חסומה כדי למנוע כפילויות.</span>
              </div>
            )}
            {parsed.warnings.length > 0 && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 text-amber-900 p-3 text-sm mb-3">
                <p className="font-medium mb-1">כדאי לבדוק:</p>
                <ul className="list-disc pr-5">{parsed.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
              </div>
            )}

            <Card className="p-3">
              <p className="font-semibold mb-2">שיוך הקבלה</p>
              <div className="space-y-1.5">
                {recentSessions.slice(0, 6).map((s) => (
                  <label key={s.id} className={cx('flex items-center gap-2 min-h-12 px-3 rounded-xl border', linkTo === s.id ? 'border-brand-600 bg-brand-50' : 'border-stone-200')}>
                    <input type="radio" name="link" className="accent-brand-700" checked={linkTo === s.id} onChange={() => setLinkTo(s.id)} />
                    <span className="text-sm">קנייה שנרשמה: {formatISO(s.date)}{s.store ? ` · ${s.store}` : ''} · {s.items.length} מוצרים{s.receiptFingerprints.length ? ' · כבר יש קבלה' : ''}</span>
                  </label>
                ))}
                <label className={cx('flex items-center gap-2 min-h-12 px-3 rounded-xl border', linkTo === 'new' ? 'border-brand-600 bg-brand-50' : 'border-stone-200')}>
                  <input type="radio" name="link" className="accent-brand-700" checked={linkTo === 'new'} onChange={() => setLinkTo('new')} />
                  <span className="text-sm">קנייה חדשה מהקבלה (לא נרשמה קודם)</span>
                </label>
              </div>
            </Card>

            <Card className="p-3 mt-3">
              {linkTo === 'new' && (
                <Field label="רשת">
                  <div className="flex flex-wrap gap-1.5 mb-2">{RETAILERS.map((r) => <button key={r.name} type="button" aria-pressed={store === r.name} onClick={() => setStore(r.name)} className={cx('min-h-9 px-3 rounded-full text-sm border', store === r.name ? 'bg-brand-700 text-white border-brand-700' : 'bg-white border-stone-200')}>{r.name}</button>)}</div>
                  <input className={inputCls} value={store} onChange={(e) => setStore(e.target.value)} maxLength={60} />
                </Field>
              )}
              {linkTo === 'new' && <Field label="תאריך"><input type="date" className={inputCls} value={date} max={todayISO()} onChange={(e) => setDate(e.target.value || todayISO())} /></Field>}
              {linkTo === 'new' && <Field label="סוג הקנייה"><Segmented ariaLabel="סוג הקנייה" value={kind} onChange={setKind} options={[{ value: 'major', label: 'גדולה' }, { value: 'supplementary', label: 'משלימה' }]} /></Field>}
              <Field label="סכום לתשלום">
                <input className={cx(inputCls, 'ltr text-left')} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="₪" />
              </Field>
              {(parsed.unattributedDiscount > 0) && <p className="text-xs text-stone-600">הנחות שלא שויכו למוצר מסוים: {formatAgorot(parsed.unattributedDiscount)}. הן לא יחולקו בין קטגוריות.</p>}
            </Card>

            <p className="font-semibold mt-4 mb-2">שורות שזוהו ({lines.length})</p>
            {lines.length === 0 && <p className="text-sm text-stone-600">לא זוהו שורות מוצרים. אפשר להוסיף ידנית.</p>}
            <div className="space-y-2">
              {lines.map((l) => {
                const p = l.productId ? productMap.get(l.productId) : undefined;
                const d = p ? diffs.get(p.id) : undefined;
                return (
                  <Card key={l.key} className={cx('p-3', !l.include && 'opacity-60', l.include && (l.lowConfidence || !p) && 'border-amber-300')}>
                    <div className="flex items-start gap-2">
                      <input type="checkbox" aria-label="לכלול שורה" className="w-5 h-5 mt-1 accent-brand-700" checked={l.include} onChange={(e) => setLine(l.key, { include: e.target.checked })} />
                      <div className="flex-1 min-w-0">
                        <input aria-label="תיאור בקבלה" className="w-full text-sm text-stone-600 bg-transparent border-b border-dashed border-stone-300 pb-0.5" value={l.desc} onChange={(e) => setLine(l.key, { desc: e.target.value })} />
                        {l.isReturn && <p className="text-xs text-red-700">שורת החזרה/זיכוי — לא נכללת כברירת מחדל</p>}
                        <button type="button" onClick={() => setPickFor(l.key)} className={cx('mt-1 font-semibold text-right', p ? 'text-stone-900' : 'text-amber-800 underline')}>
                          {p ? `${displayName(p)}${l.fromMapping ? ' ✓' : ''}` : 'בחירת מוצר…'}
                        </button>
                        {p && <span className="text-xs text-stone-500 mr-2">{categoryName(categories, p.category)}</span>}
                        {l.include && p && (
                          <div className="flex flex-wrap items-end gap-2 mt-2">
                            <label className="text-xs text-stone-500">כמות בקבלה<NumberInput value={l.qty} onChange={(v) => setLine(l.key, { qty: v, invQty: p.tracking === 'count' ? v : l.invQty })} ariaLabel="כמות" decimal={p.tracking === 'weight'} /></label>
                            {p.tracking === 'weight' && <label className="text-xs text-stone-500">ק"ג למלאי<NumberInput value={l.invQty} onChange={(v) => setLine(l.key, { invQty: v })} step={0.5} decimal ariaLabel='ק"ג למלאי' /></label>}
                            <label className="text-xs text-stone-500">סכום (₪)<input className={cx(inputCls, 'w-24 ltr text-left min-h-11')} inputMode="decimal" value={l.amount} onChange={(e) => setLine(l.key, { amount: e.target.value })} /></label>
                          </div>
                        )}
                        {linkedSession && p && d && l.include && (
                          <p className={cx('text-xs mt-2', d.status === 'same' ? 'text-emerald-700' : d.status === 'new' ? 'text-brand-700' : 'text-amber-800')}>
                            {d.status === 'same' && 'כבר נרשם בקנייה — לא יתווסף שוב'}
                            {d.status === 'more' && `נרשמו ${formatQty(p, d.recorded ?? 0)}, בקבלה ${formatQty(p, d.receipt ?? 0)} — יתווסף ההפרש (${formatQty(p, d.extra ?? 0)})`}
                            {d.status === 'less' && `בקבלה פחות ממה שנרשם (${formatQty(p, d.receipt ?? 0)} לעומת ${formatQty(p, d.recorded ?? 0)}). המלאי לא יופחת אוטומטית — אפשר לתקן ידנית.`}
                            {d.status === 'new' && 'לא נרשם בקנייה — יתווסף למלאי'}
                          </p>
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
            <Button variant="ghost" className="w-full mt-2" onClick={() => setLines((ls) => [...ls, { key: `m${Date.now()}`, desc: 'שורה ידנית', productId: null, qty: 1, invQty: null, amount: '', include: true, lowConfidence: true, fromMapping: false, isReturn: false }])}><Plus size={18} /> הוספת שורה</Button>
            {Object.keys(categorySpend).length > 0 && (
              <Card className="p-3 mt-3 text-sm">
                <p className="font-medium mb-1">פירוט לפי קטגוריה (מסכומי השורות שאושרו)</p>
                {Object.entries(categorySpend).map(([c, a]) => <div key={c} className="flex justify-between"><span>{categoryName(categories, c)}</span><span className="num">{formatAgorot(a)}</span></div>)}
              </Card>
            )}
          </div>
        )}
      </main>

      {(stage === 'crop' || stage === 'review') && (
        <div className="fixed bottom-0 inset-x-0 bg-white border-t border-stone-200 p-3 safe-bottom z-30">
          <div className="max-w-lg mx-auto flex gap-2">
            {stage === 'crop' && <Button variant="primary" size="lg" className="flex-1" disabled={!files.length} onClick={() => process(files, crops)}>זיהוי הקבלה</Button>}
            {stage === 'review' && (
              <Button variant="primary" size="lg" className="flex-1" disabled={!!duplicateOf || !linkTo || lineProblems.length > 0 || included.length === 0 || (total.trim() !== '' && totalAgorot === null)} onClick={() => setConfirm(true)}>
                {lineProblems.length ? `יש ${lineProblems.length} שורות לתיקון` : !linkTo ? 'יש לבחור שיוך' : 'אישור וקליטה'}
              </Button>
            )}
            <Button size="lg" onClick={() => navigate('/')}>ביטול</Button>
          </div>
        </div>
      )}
      <ConfirmDialog open={confirm} title="לקלוט את הקבלה?" text={linkedSession ? 'הקבלה תקושר לקנייה שנרשמה. יתווספו למלאי רק מוצרים חסרים והפרשי כמויות שמוצגים למעלה.' : `תיווצר קנייה חדשה עם ${included.length} שורות, והמוצרים יתווספו למלאי.`} confirmLabel="אישור" onConfirm={apply} onCancel={() => setConfirm(false)} />
      {pickFor && (
        <ProductPicker title="למה מתאימה השורה?" hint="הבחירה תיזכר לקבלות הבאות." initialQuery={lines.find((l) => l.key === pickFor)?.desc.split(' ').slice(0, 2).join(' ') ?? ''} onClose={() => setPickFor(null)} onPick={(p) => {
          const l = lines.find((x) => x.key === pickFor);
          if (l) setLine(l.key, { productId: p.id, invQty: defaultInv(p, l.qty ?? 1, null), lowConfidence: false, fromMapping: false });
          setPickFor(null);
        }} />
      )}
    </div>
  );
}

function defaultInv(p: Product, qty: number, weightGrams: number | null): number | null {
  if (p.tracking === 'status') return null;
  if (p.tracking === 'weight') return weightGrams ? weightGrams / 1000 : null;
  return Number.isInteger(qty) ? qty : null;
}
