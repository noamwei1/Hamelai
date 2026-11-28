# המלאי שלנו — household inventory & shopping PWA

Hebrew RTL PWA for one household (two Google accounts). React 19 + TypeScript + Vite, Tailwind v4,
Firebase Auth (Google) + Firestore + Hosting on the **Spark (free) plan only**. No Cloud Functions, no billing.

## Commands
| | |
|---|---|
| `npm run dev` | dev server (needs `.env.local` with `VITE_FB_*`) |
| `npm test` | unit tests (parser, dates, insights, receipt) |
| `npm run test:rules` | Firestore rules + transaction tests on the emulator |
| `node tests/e2e/run.cjs` | UI end-to-end (needs emulators + `vite --mode emulator`) |
| `node tests/e2e/ocr.cjs` | receipt OCR pipeline on a synthetic Hebrew receipt (needs dev server) |
| `npm run deploy` | generates rules from `household.config.json`, builds, deploys rules/indexes/hosting |

## Setup (one time)
1. Firebase console: create project (no Analytics), Authentication → Google enabled,
   Firestore in production mode (region `me-west1`), register a Web app and copy its config.
2. `.env.production` (not committed):
   `VITE_FB_API_KEY, VITE_FB_AUTH_DOMAIN, VITE_FB_PROJECT_ID, VITE_FB_STORAGE_BUCKET, VITE_FB_MESSAGING_SENDER_ID, VITE_FB_APP_ID`
3. `household.config.json` (not committed): `{ "members": ["a@gmail.com", "b@gmail.com"] }`.
   Access is enforced by the generated `firestore.rules`; changing members = edit this file and redeploy.
4. `npx firebase use <project-id>` then `npm run deploy`.

## Design notes
- Single household path `households/main/...`. Every inventory change is an operation with an id, applied by
  one pure reducer (`src/lib/inventory.ts`) inside a Firestore transaction; a create-only `applied/{opId}` marker
  makes retries idempotent. Undo = a compensating operation, never a raw overwrite.
- Offline: Firestore persistent cache + a durable local queue (`src/lib/queue.ts`); stale edits become conflicts.
- Receipts: OCR runs in the browser (Tesseract.js, self-hosted Hebrew/English data under `/ocr`); nothing is uploaded or stored.
  Receipt fingerprints are create-only docs, so the same receipt cannot be applied twice.

## Known limitations (honest)
- **Receipt OCR is assistive, not reliable.** On a clean synthetic receipt Hebrew text was read well (confidence ~91),
  but lines mixing Hebrew with Latin/percent/numbers were sometimes scrambled and dropped; the app then warns that lines
  don't add up to the total and every line is reviewed before applying. Not yet tested on real thermal-paper photos.
- **Voice input** uses the browser's Web Speech API (Chrome/Android, Safari partly); it needs a network connection and
  is unavailable in Firefox. Typing always works.
- **Idempotency without Cloud Functions** is enforced by client transactions plus create-only rule backstops. A modified
  client run by an authorised member could still write bad data; acceptable for a two-person household app.
- Rules validate field types for the first 10 batches of a product only (Firestore rules have no loops).
- Reminders are in-app only (no push notifications on the free, function-less stack).
- Main bundle ~1.1 MB (≈330 KB gzipped); OCR (~24 MB) loads only when a receipt or packaging photo is scanned, then is cached.
