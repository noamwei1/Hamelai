// Local, in-browser OCR (Tesseract.js) and PDF text extraction (PDF.js).
// Nothing is uploaded; images and PDFs are processed in memory and never stored.
// This module is loaded lazily so it does not slow down app start.

import type { Worker } from 'tesseract.js';

const OCR_BASE = `${import.meta.env.BASE_URL}ocr`;

let workerPromise: Promise<Worker> | null = null;
let currentLangs = '';

export async function getWorker(langs: 'heb+eng' | 'eng', onProgress?: (p: number) => void): Promise<Worker> {
  const { createWorker } = await import('tesseract.js');
  if (workerPromise && currentLangs === langs) return workerPromise;
  if (workerPromise) {
    (await workerPromise).terminate();
  }
  currentLangs = langs;
  workerPromise = createWorker(langs.split('+'), 1, {
    workerPath: `${OCR_BASE}/worker.min.js`,
    corePath: `${OCR_BASE}/core`,
    langPath: `${OCR_BASE}/lang`,
    gzip: true,
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'recognizing text') onProgress?.(m.progress);
    },
  });
  return workerPromise;
}

export interface ImageAdjust {
  rotate: 0 | 90 | 180 | 270;
  /** crop rectangle in relative coordinates 0..1 */
  crop?: { x: number; y: number; w: number; h: number } | null;
}

export async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/**
 * Preprocess: crop, rotate, scale to a width OCR handles well, grayscale and contrast stretch.
 */
export function preprocess(source: CanvasImageSource & { width: number; height: number }, adj: ImageAdjust, targetWidth = 1800): HTMLCanvasElement {
  // 1. rotate the full image
  const rot = adj.rotate === 90 || adj.rotate === 270;
  const r = document.createElement('canvas');
  r.width = rot ? source.height : source.width;
  r.height = rot ? source.width : source.height;
  const rctx = r.getContext('2d')!;
  rctx.translate(r.width / 2, r.height / 2);
  rctx.rotate((adj.rotate * Math.PI) / 180);
  rctx.drawImage(source, -source.width / 2, -source.height / 2);
  // 2. crop (relative to the rotated image) and scale
  const c = adj.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const cx = Math.round(c.x * r.width), cy = Math.round(c.y * r.height);
  const cw = Math.max(1, Math.round(c.w * r.width)), ch = Math.max(1, Math.round(c.h * r.height));
  const scale = Math.min(3, targetWidth / cw);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(cw * scale);
  canvas.height = Math.round(ch * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(r, cx, cy, cw, ch, 0, 0, canvas.width, canvas.height);
  // 3. grayscale + contrast stretch
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  let min = 255, max = 0;
  const gray = new Uint8ClampedArray(d.length / 4);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    gray[j] = g;
    if (g < min) min = g;
    if (g > max) max = g;
  }
  const range = Math.max(1, max - min);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const v = ((gray[j] - min) / range) * 255;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export async function ocrCanvas(canvas: HTMLCanvasElement, langs: 'heb+eng' | 'eng', onProgress?: (p: number) => void): Promise<{ text: string; confidence: number }> {
  const w = await getWorker(langs, onProgress);
  const res = await w.recognize(canvas);
  return { text: res.data.text, confidence: res.data.confidence };
}

export async function terminateOcr(): Promise<void> {
  if (workerPromise) {
    (await workerPromise).terminate();
    workerPromise = null;
    currentLangs = '';
  }
}

// ---- PDF ----

export async function pdfToText(buf: ArrayBuffer, onProgress?: (p: number) => void): Promise<{ text: string; needsOcr: boolean; pages: number }> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: buf.slice(0) }).promise;
  const lines: string[] = [];
  let chars = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const it of content.items as { str: string; transform: number[] }[]) {
      if (!it.str?.trim()) continue;
      const y = Math.round(it.transform[5] / 3) * 3;
      const arr = rows.get(y) ?? [];
      arr.push({ x: it.transform[4], s: it.str });
      rows.set(y, arr);
      chars += it.str.length;
    }
    // top-to-bottom; within a row right-to-left (Hebrew)
    for (const y of [...rows.keys()].sort((a, b) => b - a)) {
      lines.push(rows.get(y)!.sort((a, b) => b.x - a.x).map((x) => x.s).join(' '));
    }
    onProgress?.(i / doc.numPages);
  }
  return { text: lines.join('\n'), needsOcr: chars < 40 * doc.numPages, pages: doc.numPages };
}

export async function pdfPagesToCanvases(buf: ArrayBuffer, maxPages = 6): Promise<HTMLCanvasElement[]> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: buf.slice(0) }).promise;
  const out: HTMLCanvasElement[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 2.5 });
    const canvas = document.createElement('canvas');
    canvas.width = vp.width;
    canvas.height = vp.height;
    await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
    out.push(canvas);
  }
  return out;
}
