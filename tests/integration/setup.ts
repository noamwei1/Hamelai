import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import type { Firestore } from 'firebase/firestore';

export const PROJECT = 'demo-hamlai';

export async function makeEnv(): Promise<RulesTestEnvironment> {
  return initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
}

export function member(env: RulesTestEnvironment, who: 'alice' | 'bob'): Firestore {
  return env.authenticatedContext(who, { email: `${who}@example.com`, email_verified: true }).firestore() as unknown as Firestore;
}
