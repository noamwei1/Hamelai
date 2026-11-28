// Generates firestore.rules from the template using the household member emails.
// Usage: node scripts/gen-rules.mjs [configPath]   (default: household.config.json)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const cfgPath = process.argv[2] ?? 'household.config.json';
if (!existsSync(cfgPath)) {
  console.error(`Missing ${cfgPath}. Create it with: {"members": ["you@gmail.com", "spouse@gmail.com"]}`);
  process.exit(1);
}
const { members } = JSON.parse(readFileSync(cfgPath, 'utf8'));
if (!Array.isArray(members) || members.length < 1 || members.length > 2 || members.some((m) => !/^[^@\s"']+@[^@\s"']+\.[^@\s"']+$/.test(m))) {
  console.error('household.config.json must list 1-2 valid email addresses in "members".');
  process.exit(1);
}
const list = '[' + members.map((m) => `'${m.toLowerCase()}'`).join(', ') + ']';
const out = readFileSync('firestore.rules.template', 'utf8').replace('__MEMBERS__', list);
writeFileSync(process.argv[3] ?? 'firestore.rules', out);
console.log(`firestore.rules generated for ${members.length} member(s).`);
