// Self-hosts Tesseract.js worker, WASM core and Hebrew/English language data under public/ocr,
// so OCR works without third-party CDNs and can be cached for offline use.
import { cpSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
const out = 'public/ocr';
mkdirSync(`${out}/core`, { recursive: true });
mkdirSync(`${out}/lang`, { recursive: true });
cpSync('node_modules/tesseract.js/dist/worker.min.js', `${out}/worker.min.js`);
for (const f of readdirSync('node_modules/tesseract.js-core')) {
  if (/^tesseract-core.*(lstm)\.(wasm|wasm\.js|js)$/.test(f)) cpSync(`node_modules/tesseract.js-core/${f}`, `${out}/core/${f}`);
}
for (const l of ['heb', 'eng']) {
  const src = `node_modules/@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`;
  if (!existsSync(src)) throw new Error(`missing ${src}`);
  cpSync(src, `${out}/lang/${l}.traineddata.gz`);
}
console.log('OCR assets copied to public/ocr');
