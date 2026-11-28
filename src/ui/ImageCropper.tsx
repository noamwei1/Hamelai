import { RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from './components';

export interface CropResult {
  rotate: 0 | 90 | 180 | 270;
  crop: { x: number; y: number; w: number; h: number } | null;
}

/** Simple touch cropper: drag a rectangle over the image; rotate in 90° steps. */
export function ImageCropper({ file, onChange, hint }: { file: Blob; onChange: (r: CropResult) => void; hint?: string }) {
  const [url, setUrl] = useState<string>('');
  const [rotate, setRotate] = useState<0 | 90 | 180 | 270>(0);
  const [sel, setSel] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // render the rotated image to a canvas so the selection maps exactly to what is shown
    let cancelled = false;
    const u = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const maxSide = 1200;
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = img.width * k, h = img.height * k;
      const rot = rotate === 90 || rotate === 270;
      const c = document.createElement('canvas');
      c.width = rot ? h : w;
      c.height = rot ? w : h;
      const ctx = c.getContext('2d')!;
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate((rotate * Math.PI) / 180);
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
      setUrl(c.toDataURL('image/jpeg', 0.8));
      URL.revokeObjectURL(u);
    };
    img.src = u;
    return () => { cancelled = true; };
  }, [file, rotate]);

  useEffect(() => {
    onChange({ rotate, crop: sel && sel.w > 0.03 && sel.h > 0.02 ? sel : null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rotate, sel]);

  const rel = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };

  return (
    <div>
      <div
        ref={box}
        className="relative mx-auto w-fit overflow-hidden rounded-xl bg-stone-200 touch-none select-none"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          start.current = rel(e);
          setSel({ ...start.current, w: 0, h: 0 });
        }}
        onPointerMove={(e) => {
          if (!start.current) return;
          const p = rel(e);
          const s = start.current;
          setSel({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
        }}
        onPointerUp={() => (start.current = null)}
      >
        {url && (
          <img src={url} alt="תמונה לזיהוי" draggable={false} className="max-w-full max-h-[55dvh] block pointer-events-none" />
        )}
        {sel && sel.w > 0 && (
          <div className="absolute border-2 border-brand-600 bg-brand-600/10" style={{ left: `${sel.x * 100}%`, top: `${sel.y * 100}%`, width: `${sel.w * 100}%`, height: `${sel.h * 100}%` }} />
        )}
      </div>
      <div className="flex items-center justify-between mt-2 gap-2">
        <p className="text-xs text-stone-500 flex-1">{hint ?? 'גררו מלבן סביב האזור הרלוונטי (לא חובה).'}</p>
        <Button size="sm" onClick={() => { setSel(null); setRotate(((rotate + 90) % 360) as 0 | 90 | 180 | 270); }} aria-label="סיבוב">
          <RotateCw size={16} /> סיבוב
        </Button>
        {sel && <Button size="sm" variant="ghost" onClick={() => setSel(null)}>ביטול בחירה</Button>}
      </div>
    </div>
  );
}

