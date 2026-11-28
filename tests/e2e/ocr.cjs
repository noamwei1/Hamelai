// Renders a synthetic Hebrew receipt on a canvas, runs the app's own OCR + parser in the browser.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  p.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
  await p.goto(process.env.BASE || 'http://localhost:5173/');
  const res = await p.evaluate(async () => {
    const lines = ['יוחננוף', 'תאריך 24/11/2026', 'חלב תנובה 3%      6.90', 'לחם אחיד      8.50', 'ביצים L 12      14.90', 'עגבניות 1.250 ק"ג      9.99', 'הנחה      -2.00', 'סה"כ לתשלום      38.29'];
    const c = document.createElement('canvas'); c.width = 900; c.height = 80 + lines.length * 60;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#111'; x.font = '34px "DejaVu Sans"'; x.direction = 'rtl'; x.textAlign = 'right';
    lines.forEach((l, i) => x.fillText(l, 860, 60 + i * 60));
    const ocr = await import('/src/lib/receipt/ocr.ts');
    const parse = await import('/src/lib/receipt/parse.ts');
    const t0 = performance.now();
    const pre = ocr.preprocess(c, { rotate: 0, crop: null });
    const { text, confidence } = await ocr.ocrCanvas(pre, 'heb+eng');
    const parsed = parse.parseReceiptText(text, Date.parse('2026-11-28'));
    return { ms: Math.round(performance.now() - t0), confidence, text, parsed };
  });
  console.log('OCR ms', res.ms, 'confidence', res.confidence);
  console.log('--- text ---\n' + res.text);
  console.log('--- parsed ---\n' + JSON.stringify({ store: res.parsed.store, date: res.parsed.date, total: res.parsed.totalAgorot, lines: res.parsed.lines.map((l) => [l.desc, l.qty, l.weightGrams, l.amountAgorot, l.discountAgorot]), unattr: res.parsed.unattributedDiscount, warnings: res.parsed.warnings }, null, 1));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
