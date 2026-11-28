import { Camera, Loader2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { daysInMonth, formatExpiry, isValidExpiry, NO_EXPIRY } from '../lib/dates';
import { extractExpiryCandidates, type DateCandidate } from '../lib/expiryText';
import { DATE_TYPE_LABEL, type DateKind, type DateType, type Expiry } from '../lib/types';
import { Button, inputCls, Segmented, Sheet, cx } from './components';
import { ImageCropper, type CropResult } from './ImageCropper';

export function DateInput({ value, onChange, allowNone = true }: { value: Expiry; onChange: (e: Expiry) => void; allowNone?: boolean }) {
  const [photoOpen, setPhotoOpen] = useState(false);
  const year = new Date().getFullYear();
  const set = (patch: Partial<Expiry>) => onChange({ ...value, ...patch });
  const kindOpts: { value: DateKind; label: string }[] = [
    { value: 'day', label: 'תאריך מלא' },
    { value: 'month', label: 'חודש ושנה' },
    ...(allowNone ? [{ value: 'none' as DateKind, label: 'לא ידוע' }] : []),
  ];
  const numField = (label: string, v: number | null, k: 'd' | 'm' | 'y', max: number) => (
    <label className="flex-1">
      <span className="block text-xs text-stone-500 mb-1">{label}</span>
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        className={cx(inputCls, 'text-center ltr')}
        value={v ?? ''}
        placeholder={k === 'y' ? String(year) : ''}
        onChange={(e) => {
          const n = e.target.value.replace(/\D/g, '');
          if (n === '') return set({ [k]: null } as Partial<Expiry>);
          let num = Number(n);
          if (k === 'y' && n.length === 2) num = 2000 + num;
          if (num <= max || (k === 'y' && n.length < 4)) set({ [k]: num } as Partial<Expiry>);
        }}
      />
    </label>
  );
  const invalid = value.kind !== 'none' && !isValidExpiry(value) && value.y !== null && value.m !== null && (value.kind === 'month' || value.d !== null);
  return (
    <div>
      <Segmented
        ariaLabel="סוג תאריך"
        value={value.kind}
        options={kindOpts}
        onChange={(k) => onChange(k === 'none' ? { ...NO_EXPIRY, type: value.type } : { ...value, kind: k, d: k === 'month' ? null : value.d, y: value.y ?? year })}
      />
      {value.kind !== 'none' && (
        <div className="flex gap-2 mt-2" dir="rtl">
          {value.kind === 'day' && numField('יום', value.d, 'd', 31)}
          {numField('חודש', value.m, 'm', 12)}
          {numField('שנה', value.y, 'y', 2100)}
        </div>
      )}
      {invalid && <p className="text-sm text-red-700 mt-1">התאריך אינו תקין{value.y && value.m ? ` (בחודש זה ${daysInMonth(value.y, value.m)} ימים)` : ''}</p>}
      {value.kind !== 'none' && (
        <select aria-label="סוג התאריך על האריזה" className={cx(inputCls, 'mt-2')} value={value.type} onChange={(e) => set({ type: e.target.value as DateType })}>
          {(Object.keys(DATE_TYPE_LABEL) as DateType[]).map((t) => <option key={t} value={t}>{DATE_TYPE_LABEL[t]}</option>)}
        </select>
      )}
      <Button size="sm" variant="ghost" className="mt-2" onClick={() => setPhotoOpen(true)}>
        <Camera size={18} /> צילום התאריך מהאריזה
      </Button>
      {photoOpen && <DatePhotoSheet onClose={() => setPhotoOpen(false)} onPick={(e) => { onChange(e); setPhotoOpen(false); }} />}
    </div>
  );
}

function DatePhotoSheet({ onClose, onPick }: { onClose: () => void; onPick: (e: Expiry) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [crop, setCrop] = useState<CropResult>({ rotate: 0, crop: null });
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [cands, setCands] = useState<DateCandidate[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const run = async () => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    setCands(null);
    try {
      const ocr = await import('../lib/receipt/ocr');
      const img = await ocr.loadImage(file);
      const canvas = ocr.preprocess(img, { rotate: crop.rotate, crop: crop.crop }, 1400);
      const { text } = await ocr.ocrCanvas(canvas, 'eng', setProgress);
      const c = extractExpiryCandidates(text);
      setCands(c);
      if (c.length === 0) setErr('לא זוהה תאריך. נסו לחתוך את אזור התאריך בלבד, או הזינו ידנית.');
    } catch {
      setErr('זיהוי התאריך נכשל. אפשר להזין את התאריך ידנית.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title="צילום תאריך תפוגה">
      <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) { setFile(f); setCands(null); setErr(null); } }} />
      {!file ? (
        <div className="text-center py-6">
          <Button variant="primary" size="lg" onClick={() => fileRef.current?.click()}><Camera /> צילום או בחירת תמונה</Button>
          <p className="text-sm text-stone-500 mt-3">הזיהוי מתבצע במכשיר בלבד. התמונה אינה נשמרת.</p>
        </div>
      ) : (
        <>
          <ImageCropper file={file} onChange={setCrop} hint="סמנו את אזור התאריך בלבד לזיהוי מדויק יותר." />
          <div className="flex gap-2 mt-3">
            <Button variant="primary" className="flex-1" onClick={run} disabled={busy}>
              {busy ? <><Loader2 className="animate-spin" size={18} /> מזהה… {Math.round(progress * 100)}%</> : 'זיהוי תאריך'}
            </Button>
            <Button onClick={() => fileRef.current?.click()}>תמונה אחרת</Button>
          </div>
        </>
      )}
      {err && <p className="text-sm text-red-700 mt-3">{err}</p>}
      {cands && cands.length > 0 && (
        <div className="mt-4">
          <p className="font-medium mb-2">{cands.length > 1 ? 'זוהו כמה תאריכים. איזה מהם הוא תאריך התפוגה?' : 'זה התאריך שזוהה. נכון?'}</p>
          <div className="space-y-2">
            {cands.map((c, i) => (
              <Button key={i} className="w-full justify-between" onClick={() => onPick(c.expiry)}>
                <span className="num">{formatExpiry(c.expiry)}</span>
                <span className="text-xs text-stone-500">אישור</span>
              </Button>
            ))}
          </div>
          <p className="text-xs text-stone-500 mt-2">אחרי הבחירה אפשר עדיין לתקן ידנית. התאריך נשמר רק כשתאשרו את הטופס.</p>
        </div>
      )}
    </Sheet>
  );
}
