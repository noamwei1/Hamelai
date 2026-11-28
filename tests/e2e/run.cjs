// End-to-end browser tests against the local Firebase emulators.
// Prereqs: emulators running (firestore:8080, auth:9099) with test rules, and the app served at BASE
// (npm run e2e does this). Uses the preinstalled Playwright/Chromium.
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:5173';
const SHOTS = process.env.SHOTS || 'test-results/shots';
const PROJECT = 'demo-hamlai';
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
};

async function resetEmulators() {
  await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
}

async function newUser(browser, email, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(BASE + '/');
  await page.waitForFunction(() => typeof window.__testSignIn === 'function');
  await page.evaluate((e) => window.__testSignIn(e), email);
  return { ctx, page };
}

const go = async (page, hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(400); };
const text = (page) => page.evaluate(() => document.body.innerText);
const waitText = async (page, s, timeout = 8000) => { try { await page.getByText(s, { exact: false }).first().waitFor({ timeout }); return true; } catch { return false; } };
const row = (page, name) => page.locator('div.bg-white.rounded-2xl').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}`) }) }).first();

async function suggestion(page, name, fill) {
  const card = page.locator('div.rounded-2xl').filter({ hasText: new RegExp(`^${name}`) }).filter({ hasNot: page.locator('div.rounded-2xl') }).first();
  await card.getByRole('button', { name: 'יש / לעקוב' }).click();
  if (fill.tracking) await card.getByRole('radio', { name: fill.tracking }).click();
  if (fill.qty !== undefined) await card.getByLabel('כמות בבית', { exact: true }).fill(String(fill.qty));
  if (fill.status) await card.getByRole('radio', { name: fill.status }).click();
  await card.getByRole('button', { name: /שמירה|לעקוב \(כמות 0\)/ }).click();
  await page.waitForTimeout(300);
}

async function nextCategory(page, times = 1) {
  for (let i = 0; i < times; i++) { await page.getByRole('button', { name: /^הבא:/ }).click(); await page.waitForTimeout(300); }
}

let DEBUG_PAGES = [];
(async () => {
  await resetEmulators();
  const browser = await chromium.launch();
  const A = await newUser(browser, 'alice@example.com');
  const a = A.page;
  DEBUG_PAGES.push(a);
  check('Alice signs in and sees the home screen', await waitText(a, 'ברשימת הקניות'));
  await a.screenshot({ path: `${SHOTS}/home-empty.png` });

  // Test 22 (UI): unauthorized account
  const E = await newUser(browser, 'eve@gmail.com');
  check('Test 22: unauthorized Google account is blocked', await waitText(E.page, 'החשבון אינו מורשה'));
  await E.ctx.close();

  // Test 24: initial setup, shared by both users, no fictional records
  const t0 = await text(a);
  check('Test 24: no inventory exists before setup (no demo data)', t0.includes('בואו נתחיל'));
  await go(a, '/onboarding');
  await nextCategory(a, 2); // -> dairy
  check('Onboarding reached dairy', await waitText(a, 'מוצרי חלב'));
  await suggestion(a, 'חלב 1 ליטר', { qty: 4 });
  await suggestion(a, 'ביצים', { status: 'יש מספיק' });
  const B = await newUser(browser, 'bob@example.com');
  const b = B.page;
  await waitText(b, 'ברשימת הקניות');
  await go(b, '/onboarding');
  check('Test 24: Bob sees the shared onboarding progress (same category)', await waitText(b, 'מוצרי חלב'));
  check('Test 24: Bob sees products Alice added', await waitText(b, 'חלב 1 ליטר'));
  await suggestion(b, 'יוגורט', { qty: 3 });
  await nextCategory(b, 1); // meat_fresh
  await suggestion(b, 'בשר טחון', { qty: 2 });
  await nextCategory(b, 2); // dry
  await suggestion(b, 'פסטה', { qty: 4 });
  await nextCategory(b, 1); // canned
  await suggestion(b, 'טונה בשמן', { qty: 6 });
  await suggestion(b, 'טונה במים', { qty: 2 });
  check('Test 24: Alice sees onboarding step advanced by Bob', await (async () => { await a.waitForTimeout(800); return (await text(a)).includes('שימורים'); })());
  await b.screenshot({ path: `${SHOTS}/onboarding.png`, fullPage: true });

  // Test 2: variants
  await go(a, '/inventory');
  const inv = await text(a);
  check('Test 2: tuna in oil and tuna in water are separate products', inv.includes('טונה בשמן') && inv.includes('טונה במים'));
  await a.screenshot({ path: `${SHOTS}/inventory.png`, fullPage: true });

  // Test 3: qualitative eggs
  const eggs = row(a, 'ביצים');
  await eggs.getByRole('radio', { name: 'עומד להיגמר' }).click();
  check('Test 3: app asks whether to add eggs to the shopping list', await waitText(a, 'להוסיף לרשימת הקניות?'));
  await a.getByRole('button', { name: 'כן, לבחור כמות' }).click();
  await a.getByLabel('כמות לקנייה', { exact: true }).fill('2');
  const unitSel = await a.getByLabel('יחידה', { exact: true }).inputValue();
  await a.getByRole('button', { name: /הוספה לרשימה|להוסיף בכל זאת/ }).click();
  await a.waitForTimeout(500);
  const eggsRowText = await row(a, 'ביצים').innerText();
  check('Test 3: no invented egg count in inventory', !/\d/.test(eggsRowText), JSON.stringify(eggsRowText));
  await go(a, '/shopping');
  check('Test 3: eggs on list with 2 trays', (await text(a)).includes('2 מגשים') && unitSel === 'מגש');

  // Test 1: real-time sync (Bob sees milk Alice adds)
  await go(b, '/shopping');
  await go(a, '/inventory');
  await row(a, 'חלב 1 ליטר').getByRole('button', { name: /^חלב 1 ליטר/ }).click();
  await a.getByRole('button', { name: 'לרשימת הקניות' }).click();
  check('Duplicate-purchase info shown for milk', await waitText(a, 'קיימות כרגע 4 קרטונים חלב 1 ליטר בבית'));
  await a.getByLabel('כמות לקנייה', { exact: true }).fill('3');
  await a.getByRole('button', { name: 'להוסיף בכל זאת' }).click();
  await a.keyboard.press('Escape');
  check('Test 1: Bob sees milk on the shopping list without refreshing', await waitText(b, 'חלב 1 ליטר', 6000));

  // Test 8: duplicate purchase warning for pasta (non-blocking)
  await go(a, '/inventory');
  await row(a, 'פסטה').getByRole('button', { name: /^פסטה/ }).click();
  await a.getByRole('button', { name: 'לרשימת הקניות' }).click();
  check('Test 8: shows "קיימות כרגע 4 חבילות פסטה בבית"', await waitText(a, 'קיימות כרגע 4 חבילות פסטה בבית'));
  await a.getByLabel('כמות לקנייה', { exact: true }).fill('2');
  await a.getByRole('button', { name: 'להוסיף בכל זאת' }).click();
  await a.keyboard.press('Escape');
  await go(a, '/shopping');
  check('Test 8: user could proceed; pasta is on the list', (await text(a)).includes('פסטה'));

  // Test 4: quantitative + undo
  await go(a, '/inventory');
  await a.getByRole('button', { name: 'הפחתה: חלב 1 ליטר' }).first().click();
  await a.waitForTimeout(400);
  check('Test 4: 4 cartons minus one = 3', (await row(a, 'חלב 1 ליטר').innerText()).includes('3 קרטונים'));
  await a.getByRole('button', { name: 'ביטול הפעולה האחרונה' }).click();
  await a.waitForTimeout(1200);
  check('Test 4: undo restores 4', (await row(a, 'חלב 1 ליטר').innerText()).includes('4 קרטונים'));

  // Test 5: weight
  await a.getByRole('button', { name: 'הפחתה: בשר טחון' }).first().click();
  await a.waitForTimeout(400);
  check('Test 5: 2 kg minus 500 g = 1.5 kg', (await row(a, 'בשר טחון').innerText()).includes('1.5 ק"ג'));

  // Test 6: batches — add 2 cartons expiring 04/12/2026, consume one: earliest batch is reduced
  await row(a, 'חלב 1 ליטר').getByRole('button', { name: /^חלב 1 ליטר/ }).click();
  await a.getByRole('button', { name: 'הוספת מלאי' }).click();
  await a.getByLabel('כמות', { exact: true }).fill('2');
  await a.getByRole('radio', { name: 'תאריך מלא' }).click();
  await a.getByLabel('יום', { exact: true }).fill('4');
  await a.getByLabel('חודש', { exact: true }).fill('12');
  await a.getByLabel('שנה', { exact: true }).fill('2026');
  await a.getByRole('button', { name: 'הוספה', exact: true }).click();
  await a.waitForTimeout(500);
  await a.keyboard.press('Escape');
  await a.getByRole('button', { name: 'הפחתה: חלב 1 ליטר' }).first().click();
  await a.waitForTimeout(600);
  await row(a, 'חלב 1 ליטר').getByRole('button', { name: /^חלב 1 ליטר/ }).click();
  await a.waitForTimeout(300);
  const sheet = await a.getByRole('dialog').innerText();
  check('Test 6: earliest-expiring batch reduced first (04/12/2026 now 1, undated still 4)', /1 קרטון\s*04\/12\/2026/.test(sheet) && sheet.includes('4 קרטונים'), JSON.stringify(sheet.slice(0, 300)));
  await a.screenshot({ path: `${SHOTS}/product-sheet.png` });
  await a.keyboard.press('Escape');

  // Test 7: passed date stays in inventory and appears in "use first"
  await row(a, 'יוגורט').getByRole('button', { name: /^יוגורט/ }).click();
  await a.getByRole('button', { name: 'הוספת מלאי' }).click();
  await a.getByLabel('כמות', { exact: true }).fill('1');
  await a.getByRole('radio', { name: 'תאריך מלא' }).click();
  await a.getByLabel('יום', { exact: true }).fill('1');
  await a.getByLabel('חודש', { exact: true }).fill('11');
  await a.getByLabel('שנה', { exact: true }).fill('2026');
  await a.getByRole('button', { name: 'הוספה', exact: true }).click();
  await a.waitForTimeout(500);
  await a.keyboard.press('Escape');
  await go(a, '/use-first');
  const uf = await text(a);
  check('Test 7: expired product appears on the expiration screen', uf.includes('יוגורט') && uf.includes('עבר התאריך'));
  await a.screenshot({ path: `${SHOTS}/use-first.png`, fullPage: true });
  await go(a, '/inventory');
  check('Test 7: expired product is not removed from inventory', (await row(a, 'יוגורט').innerText()).includes('4 גביעים'));

  // Test 15 + 14: commands
  await go(a, '/add');
  await a.locator('#cmd').fill('נגמר החלב, יש מספיק ביצים והשתמשנו בחצי קילו בשר טחון');
  await a.getByRole('button', { name: 'פענוח הפקודה' }).click();
  await a.waitForTimeout(300);
  const cmd = await text(a);
  check('Test 15: three operations identified for confirmation',
    cmd.includes('חלב 1 ליטר: סימון כנגמר') && cmd.includes('ביצים: סימון "יש מספיק"') && cmd.includes('בשר טחון: הפחתת 0.5 ק"ג'));
  await a.screenshot({ path: `${SHOTS}/commands.png`, fullPage: true });
  await a.getByRole('button', { name: 'ביטול', exact: true }).click();
  await a.locator('#cmd').fill('נגמרה הטונה');
  await a.getByRole('button', { name: 'פענוח הפקודה' }).click();
  await a.waitForTimeout(300);
  const amb = await text(a);
  check('Test 14: asks to choose between tuna in oil and tuna in water', amb.includes('לאיזה מוצר הכוונה?') && amb.includes('טונה בשמן') && amb.includes('טונה במים'));
  await a.getByRole('button', { name: 'ביטול', exact: true }).click();

  // Tests 9, 10: supermarket + completion
  await go(a, '/inventory');
  await row(a, 'טונה בשמן').getByRole('button', { name: /^טונה בשמן/ }).click();
  await a.getByRole('button', { name: 'לרשימת הקניות' }).click();
  await a.getByLabel('כמות לקנייה', { exact: true }).fill('4');
  await a.getByRole('button', { name: 'להוסיף בכל זאת' }).click();
  await a.keyboard.press('Escape');
  await go(a, '/super');
  await a.getByRole('button', { name: /^טונה בשמן \d/ }).click();
  await a.getByLabel('כמות שנקנתה', { exact: true }).fill('6');
  check('Projected quantity text', await waitText(a, 'יהיו בבית 12 קופסאות', 3000));
  await a.getByRole('button', { name: 'נקנה', exact: true }).click();
  await a.getByRole('button', { name: 'ביצים: סימון כנקנה' }).click();
  await a.waitForTimeout(300);
  await a.screenshot({ path: `${SHOTS}/supermarket.png`, fullPage: true });
  await a.getByRole('button', { name: 'סיימתי לקנות' }).click();
  await a.waitForTimeout(400);
  await a.getByRole('button', { name: 'אושר עד' }).click();
  await a.locator('input[placeholder="₪"]').fill('123.45');
  await a.screenshot({ path: `${SHOTS}/complete.png`, fullPage: true });
  await a.getByRole('button', { name: 'סיום והעברה למלאי' }).click();
  await a.getByRole('button', { name: 'סיום', exact: true }).click();
  check('Session completed', await waitText(a, 'הקנייה נרשמה'));
  await a.waitForTimeout(1500);
  await go(a, '/inventory');
  check('Test 9: inventory increased by 6 (actual, not planned 4)', (await row(a, 'טונה בשמן').innerText()).includes('12 קופסאות'));
  await go(a, '/shopping');
  const sh = await text(a);
  check('Test 10: unpurchased items stay on the list; purchased removed', sh.includes('חלב 1 ליטר') && sh.includes('פסטה') && !sh.includes('טונה בשמן') && !/ביצים[\s\S]{0,20}2 מגשים/.test(sh), JSON.stringify(sh.slice(0, 400)));
  await go(a, '/inventory');
  check('Qualitative purchase sets eggs to "יש מספיק"', (await row(a, 'ביצים').getByRole('radio', { name: 'יש מספיק' }).getAttribute('aria-checked')) === 'true');
  await go(a, '/');
  check('Home shows month spending from the recorded session', (await text(a)).includes('123.45'));

  // Test 16: offline shopping (Bob)
  await go(b, '/super');
  await waitText(b, 'פסטה');
  await B.ctx.setOffline(true);
  await b.waitForTimeout(500);
  await b.getByRole('button', { name: 'פסטה: סימון כנקנה' }).click();
  await b.waitForTimeout(300);
  const offTxt = await text(b);
  check('Test 16: Bob can mark items purchased while offline', offTxt.includes('ללא חיבור'));
  await go(b, '/inventory');
  await b.getByRole('button', { name: 'הפחתה: טונה במים' }).first().click();
  await b.waitForTimeout(400);
  check('Test 16: offline inventory change is queued (pending indicator)', (await text(b)).includes('ממתינים'));
  await go(a, '/shopping');
  const beforeSync = await a.getByRole('button', { name: 'ביטול סימון נקנה' }).count();
  await B.ctx.setOffline(false);
  await b.evaluate(() => window.dispatchEvent(new Event('online')));
  await a.waitForTimeout(6000);
  const afterSync = await a.getByRole('button', { name: 'ביטול סימון נקנה' }).count();
  check('Test 16: changes synchronize after connectivity returns', beforeSync === 0 && afterSync === 1, `before=${beforeSync} after=${afterSync}`);
  await go(a, '/inventory');
  check('Test 16: queued offline consumption applied once', (await row(a, 'טונה במים').innerText()).includes('1 קופסה'));

  // Test 17: concurrent consumption by both users
  await go(b, '/inventory');
  await Promise.all([
    a.getByRole('button', { name: 'הפחתה: חלב 1 ליטר' }).first().click(),
    b.getByRole('button', { name: 'הפחתה: חלב 1 ליטר' }).first().click(),
  ]);
  await a.waitForTimeout(3000);
  check('Test 17: both concurrent consumptions preserved (5 -> 3)', (await row(a, 'חלב 1 ליטר').innerText()).includes('3 קרטונים'), await row(a, 'חלב 1 ליטר').innerText());

  // Test 19: weekly review (today is Tue–Sat in Jerusalem when run on such a day)
  const dow = await a.evaluate(() => new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', weekday: 'short' }).format(new Date()));
  await go(a, '/onboarding');
  await a.getByRole('button', { name: /השהיה/ }).click();
  await go(a, '/');
  const pendingExpected = !['Sun', 'Mon'].includes(dow);
  check(`Test 19: review shown as pending on ${dow}`, (await text(a)).includes('ממתינה') === pendingExpected);
  await go(a, '/review');
  await a.getByRole('button', { name: /התחלת סקירה/ }).click();
  await a.getByRole('button', { name: 'המלאי נכון' }).click();
  await a.waitForTimeout(300);
  await a.screenshot({ path: `${SHOTS}/review.png`, fullPage: true });
  await a.getByRole('button', { name: 'סיום הסקירה' }).click();
  await a.waitForTimeout(800);
  const home = await text(a);
  check('Test 19: completion removes the pending reminder', !home.includes('סקירת המלאי השבועית ממתינה') && home.includes('בוצעה'));

  // Insights render with real data only
  await go(a, '/insights');
  await waitText(a, 'סיכום חודשי');
  const ins = await text(a);
  check('Insights show recorded spending and waste-cost honesty', ins.includes('123.45') && ins.includes('הוצאה ללא פירוט קטגוריות'));
  await a.screenshot({ path: `${SHOTS}/insights.png`, fullPage: true });

  // Test 23: responsive layout at common Android sizes, no horizontal overflow
  for (const vp of [{ width: 360, height: 740 }, { width: 412, height: 915 }]) {
    await a.setViewportSize(vp);
    for (const h of ['/', '/inventory', '/shopping', '/add', '/super', '/insights']) {
      await go(a, h);
      await a.waitForTimeout(300);
      const overflow = await a.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 1) check(`Test 23: no horizontal overflow ${vp.width}px ${h}`, false, `overflow ${overflow}px`);
      await a.screenshot({ path: `${SHOTS}/w${vp.width}${h.replace(/\//g, '_') || '_home'}.png` });
    }
  }
  check('Test 23: screens fit 360px and 412px widths without horizontal scrolling', !results.some((r) => r.name.startsWith('Test 23: no horizontal') && !r.ok));
  check('Test 23: document is RTL Hebrew', await a.evaluate(() => document.documentElement.dir === 'rtl' && document.documentElement.lang === 'he'));

  const pageErrors = [...a.errors, ...b.errors];
  check('No uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch(async (e) => {
  console.error(e);
  for (const [i, p] of DEBUG_PAGES.entries()) { try { await p.screenshot({ path: `${SHOTS}/FAIL-${i}.png`, fullPage: true }); } catch { /* ignore */ } }
  process.exit(2);
});
