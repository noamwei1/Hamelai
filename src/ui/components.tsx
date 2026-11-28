import { AlertTriangle, Check, CircleSlash, CloudOff, Loader2, Minus, Plus, RefreshCw, X, CircleCheck, CircleAlert, CircleHelp } from 'lucide-react';
import { isValidElement, useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { useStore } from '../data/store';
import { expiryState, type ExpiryState } from '../lib/dates';
import { effectiveStatus, formatQty } from '../lib/inventory';
import type { Category, Product, StockStatus } from '../lib/types';
import { STATUS_LABEL } from '../lib/types';

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';

export function Button({ variant = 'secondary', size = 'md', className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' }) {
  const v: Record<Variant, string> = {
    primary: 'bg-brand-700 text-white active:bg-brand-800 disabled:bg-stone-300',
    secondary: 'bg-white text-stone-800 border border-stone-200 active:bg-stone-100 disabled:text-stone-400',
    ghost: 'bg-transparent text-brand-700 active:bg-brand-50',
    danger: 'bg-red-50 text-red-700 border border-red-200 active:bg-red-100',
    success: 'bg-emerald-600 text-white active:bg-emerald-700',
  };
  const s = { sm: 'min-h-10 px-3 text-sm rounded-xl', md: 'min-h-12 px-4 rounded-xl', lg: 'min-h-14 px-5 text-lg rounded-2xl' };
  return (
    <button type="button" className={cx('inline-flex items-center justify-center gap-2 font-medium transition-colors select-none disabled:cursor-not-allowed', v[variant], s[size], className)} {...rest}>
      {children}
    </button>
  );
}

export function Card({ children, className, onClick }: { children: ReactNode; className?: string; onClick?: () => void }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} onClick={onClick} className={cx('block w-full text-right bg-white rounded-2xl border border-stone-200/80 shadow-[0_1px_2px_rgba(0,0,0,0.04)]', onClick && 'active:bg-stone-50', className)}>
      {children}
    </Tag>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mt-5 mb-2 px-1">
      <h2 className="text-base font-semibold text-stone-700">{children}</h2>
      {action}
    </div>
  );
}

export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30" onClick={onClose} role="presentation">
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="anim-in w-full max-w-lg max-h-[92dvh] flex flex-col bg-stone-50 rounded-t-3xl outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="p-2 -m-2 rounded-full text-stone-500 active:bg-stone-200" aria-label="סגירה">
            <X size={22} />
          </button>
        </div>
        <div className="overflow-y-auto px-4 pb-4 flex-1">{children}</div>
        {footer && <div className="px-4 pt-2 safe-bottom border-t border-stone-200 bg-white rounded-b-none">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, title, text, confirmLabel, danger, onConfirm, onCancel }: { open: boolean; title: string; text: ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Sheet open={open} onClose={onCancel} title={title} footer={
      <div className="flex gap-2 py-2">
        <Button variant={danger ? 'danger' : 'primary'} className="flex-1" onClick={onConfirm}>{confirmLabel}</Button>
        <Button className="flex-1" onClick={onCancel}>ביטול</Button>
      </div>
    }>
      <div className="text-stone-700 leading-relaxed">{text}</div>
    </Sheet>
  );
}

export function StatusBadge({ status, small }: { status: StockStatus; small?: boolean }) {
  const map = {
    enough: { cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', Icon: CircleCheck },
    low: { cls: 'bg-amber-50 text-amber-800 border-amber-200', Icon: CircleAlert },
    out: { cls: 'bg-red-50 text-red-700 border-red-200', Icon: CircleSlash },
  }[status];
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full border font-medium', small ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-sm', map.cls)}>
      <map.Icon size={small ? 12 : 14} aria-hidden />
      {STATUS_LABEL[status]}
    </span>
  );
}

export function ExpiryBadge({ state, label }: { state: ExpiryState; label?: string }) {
  if (state === 'none' || state === 'ok') return null;
  return state === 'passed' ? (
    <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 text-red-700 px-2 py-0.5 text-xs font-medium">
      <AlertTriangle size={12} aria-hidden />
      {label ?? 'עבר התאריך'}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 text-amber-800 px-2 py-0.5 text-xs font-medium">
      <AlertTriangle size={12} aria-hidden />
      {label ?? 'תאריך מתקרב'}
    </span>
  );
}

export function productExpiryState(p: Product, cats: Category[]): ExpiryState {
  const warn = cats.find((c) => c.id === p.category)?.warnDays ?? 7;
  let worst: ExpiryState = 'none';
  for (const b of p.batches) {
    if (p.tracking !== 'status' && !(b.qty && b.qty > 0)) continue;
    const s = expiryState(b.expiry, warn);
    if (s === 'passed') return 'passed';
    if (s === 'soon') worst = 'soon';
    else if (s === 'ok' && worst === 'none') worst = 'ok';
  }
  return worst;
}

export function StockText({ p }: { p: Product }) {
  if (p.tracking === 'status') return <StatusBadge status={effectiveStatus(p)} small />;
  const st = effectiveStatus(p);
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cx('num font-semibold', st === 'out' ? 'text-red-700' : 'text-stone-800')}>{formatQty(p, p.total)}</span>
      {st !== 'enough' && <StatusBadge status={st} small />}
    </span>
  );
}

export function Stepper({ onMinus, onPlus, minusDisabled, label }: { onMinus: () => void; onPlus: () => void; minusDisabled?: boolean; label: string }) {
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={label}>
      <button type="button" onClick={onPlus} aria-label={`הוספה: ${label}`} className="w-12 h-12 rounded-xl bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center active:bg-brand-100">
        <Plus size={22} />
      </button>
      <button type="button" onClick={onMinus} disabled={minusDisabled} aria-label={`הפחתה: ${label}`} className="w-12 h-12 rounded-xl bg-stone-100 text-stone-700 border border-stone-200 flex items-center justify-center active:bg-stone-200 disabled:opacity-35">
        <Minus size={22} />
      </button>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  const id = useId();
  // A native <label> only wraps a single native control; composite controls (chips, steppers, radios)
  // get a labelled group instead, so each inner button keeps its own accessible name.
  const single = isValidElement(children) && typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type);
  if (single) {
    return (
      <label className="block mb-3">
        <span className="block text-sm font-medium text-stone-600 mb-1">{label}</span>
        {children}
        {hint && <span className="block text-xs text-stone-500 mt-1">{hint}</span>}
      </label>
    );
  }
  return (
    <div className="block mb-3" role="group" aria-labelledby={id}>
      <span id={id} className="block text-sm font-medium text-stone-600 mb-1">{label}</span>
      {children}
      {hint && <span className="block text-xs text-stone-500 mt-1">{hint}</span>}
    </div>
  );
}

export const inputCls = 'w-full min-h-12 px-3 rounded-xl border border-stone-300 bg-white focus:outline-none focus:ring-2 focus:ring-brand-600/40 focus:border-brand-600';

export function Segmented<T extends string>({ value, options, onChange, ariaLabel }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; ariaLabel: string }) {
  return (
    <div className="flex gap-1 p-1 bg-stone-100 rounded-xl" role="radiogroup" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx('flex-1 min-h-10 px-2 rounded-lg text-sm font-medium', value === o.value ? 'bg-white shadow-sm text-stone-900' : 'text-stone-600')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function StatusPicker({ value, onChange }: { value: StockStatus | null; onChange: (s: StockStatus) => void }) {
  const opts: { v: StockStatus; cls: string }[] = [
    { v: 'enough', cls: 'border-emerald-300 bg-emerald-50 text-emerald-800' },
    { v: 'low', cls: 'border-amber-300 bg-amber-50 text-amber-800' },
    { v: 'out', cls: 'border-red-300 bg-red-50 text-red-700' },
  ];
  return (
    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="מצב מלאי">
      {opts.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)}
          className={cx('min-h-12 rounded-xl border text-sm font-medium px-1', value === o.v ? o.cls + ' ring-2 ring-offset-1 ring-stone-400' : 'border-stone-200 bg-white text-stone-700')}>
          {value === o.v && <Check size={14} className="inline ml-1" aria-hidden />}
          {STATUS_LABEL[o.v]}
        </button>
      ))}
    </div>
  );
}

export function SyncIndicator() {
  const { sync } = useStore();
  let icon = <Check size={14} />;
  let text = 'מסונכרן';
  let cls = 'text-emerald-700 bg-emerald-50';
  if (sync.conflicts.length) {
    icon = <AlertTriangle size={14} />;
    text = 'נדרש טיפול בהתנגשות';
    cls = 'text-red-700 bg-red-50';
  } else if (!sync.online) {
    icon = <CloudOff size={14} />;
    text = sync.pending || sync.firestorePending ? 'ללא חיבור · שינויים ממתינים' : 'ללא חיבור לאינטרנט';
    cls = 'text-stone-700 bg-stone-200';
  } else if (sync.pending || sync.firestorePending) {
    icon = sync.processing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />;
    text = 'שינויים ממתינים לסנכרון';
    cls = 'text-amber-800 bg-amber-50';
  }
  return (
    <a href="#/sync" className={cx('inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium', cls)} role="status" aria-live="polite">
      {icon}
      <span>{text}</span>
    </a>
  );
}

export function Toast() {
  const { toast, dismissToast, undo } = useStore();
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(dismissToast, toast.undoOpId ? 6000 : 3000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast?.id]);
  if (!toast) return null;
  return (
    <div className="fixed inset-x-0 bottom-20 z-[60] flex justify-center px-3 pointer-events-none" role="status" aria-live="polite">
      <div className={cx('anim-in pointer-events-auto flex items-center gap-3 rounded-2xl px-4 py-3 shadow-lg max-w-md w-full', toast.kind === 'error' ? 'bg-red-700 text-white' : 'bg-stone-900 text-white')}>
        <span className="flex-1 text-sm">{toast.text}</span>
        {toast.undoOpId && (
          <button type="button" aria-label="ביטול הפעולה האחרונה" className="font-semibold text-amber-300 px-2 min-h-10" onClick={() => { undo(toast.undoOpId!); }}>
            ביטול
          </button>
        )}
      </div>
    </div>
  );
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="text-center py-10 px-6 text-stone-500">
      <div className="flex justify-center mb-3 text-stone-400">{icon ?? <CircleHelp size={36} />}</div>
      <p className="font-medium text-stone-700">{title}</p>
      {text && <p className="text-sm mt-1">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function NumberInput({ value, onChange, step = 1, min = 0, max = 1000, ariaLabel, decimal }: { value: number | null; onChange: (v: number | null) => void; step?: number; min?: number; max?: number; ariaLabel: string; decimal?: boolean }) {
  return (
    <div className="flex items-center gap-1.5">
      <button type="button" aria-label={`הקטנה: ${ariaLabel}`} className="w-11 h-11 rounded-xl bg-stone-100 border border-stone-200 flex items-center justify-center active:bg-stone-200" onClick={() => onChange(Math.max(min, Math.round(((value ?? 0) - step) * 1000) / 1000))}>
        <Minus size={18} />
      </button>
      <input
        type="text"
        inputMode={decimal ? 'decimal' : 'numeric'}
        aria-label={ariaLabel}
        className={cx(inputCls, 'w-20 text-center ltr min-h-11')}
        value={value === null ? '' : String(value)}
        onChange={(e) => {
          const s = e.target.value.replace(',', '.');
          if (s === '') return onChange(null);
          const n = Number(s);
          if (Number.isFinite(n) && n >= 0 && n <= max) onChange(decimal ? n : Math.round(n));
        }}
      />
      <button type="button" aria-label={`הגדלה: ${ariaLabel}`} className="w-11 h-11 rounded-xl bg-brand-50 border border-brand-100 text-brand-700 flex items-center justify-center active:bg-brand-100" onClick={() => onChange(Math.min(max, Math.round(((value ?? 0) + step) * 1000) / 1000))}>
        <Plus size={18} />
      </button>
    </div>
  );
}
