import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();
const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const blueprint = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'firebase-blueprint.json'), 'utf8')
) as {
  entities: Record<string, { required: string[] }>;
  firestore: Record<string, { schema: { $ref: string } }>;
};

test('firestore.rules uses rules_version 2 and global default-deny fallback', () => {
  assert.match(rules, /rules_version\s*=\s*'2'/);
  assert.match(rules, /match\s+\/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('firestore.rules contains no wildcard unauthenticated reads or writes', () => {
  assert.doesNotMatch(rules, /allow\s+(read|write)\s*:\s*if\s+true/);
  assert.doesNotMatch(rules, /allow\s+list\s*:\s*if\s+isSignedIn\(\)\s*;/);
});

test('admin privilege check requires email_verified or server-managed /admins doc', () => {
  assert.match(rules, /request\.auth\.token\.email_verified\s*==\s*true/);
  assert.match(rules, /dharanishankar202007@gmail\.com/);
  assert.match(rules, /exists\(\/databases\/\$\(database\)\/documents\/admins\/\$\(request\.auth\.uid\)\)/);
  assert.match(rules, /match \/admins\/\{userId\}[\s\S]*?allow list, create, update, delete: if false;/);
});

test('all blueprint collections have explicit match blocks in firestore.rules', () => {
  const paths = Object.keys(blueprint.firestore);
  assert.ok(paths.length >= 10);

  for (const fullPath of paths) {
    const segments = fullPath.split('/').filter(Boolean);
    const tail = segments.slice(-2).join('/');
    assert.ok(
      rules.includes(`match /${fullPath}`) || rules.includes(`match /${tail}`),
      `Expected firestore.rules to include a match block for ${fullPath}`
    );
  }
});

test('PII, wallet, ledger, and stock paths block destructive deletes and enforce invariants', () => {
  // Immutable ledger & idempotency keys
  assert.match(rules, /match \/transactions\/\{txId\}[\s\S]*?allow update, delete: if false;/);
  assert.match(rules, /match \/idempotency\/\{idempotencyKey\}[\s\S]*?allow update, delete: if false;/);

  // User/wallet/stock/ticket records cannot be deleted from client
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*?allow delete: if false;/);
  assert.match(rules, /match \/wallets\/\{userId\}[\s\S]*?allow delete: if false;/);
  assert.match(rules, /match \/stocks\/\{symbol\}[\s\S]*?allow delete: if false;/);
  assert.match(rules, /match \/tickets\/\{ticketId\}[\s\S]*?allow delete: if false;/);

  // Server timestamps enforced on creation
  assert.match(rules, /incoming\(\)\.createdAt\s*==\s*request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt\s*==\s*request\.time/);
  assert.match(rules, /incoming\(\)\.addedAt\s*==\s*request\.time/);

  // Non-admins cannot self-escalate role on create or update
  assert.match(rules, /incoming\(\)\.role\s*==\s*'USER'\s*\|\|\s*\(incoming\(\)\.role\s*==\s*'ADMIN'\s*&&\s*isAdmin\(\)\)/);
  assert.match(rules, /isOwner\(userId\)\s*&&\s*incoming\(\)\.role\s*==\s*existing\(\)\.role/);

  // Initial wallet creation requires exactly 100000 virtual INR
  assert.match(rules, /incoming\(\)\.balance\s*==\s*100000/);
  assert.match(rules, /incoming\(\)\.initialBalance\s*==\s*100000/);
  assert.match(rules, /incoming\(\)\.realizedPnL\s*==\s*0/);
  assert.match(rules, /existsAfter\(\/databases\/\$\(database\)\/documents\/users\/\$\(userId\)\)/);

  // New tickets must start as Open
  assert.match(rules, /incoming\(\)\.status\s*==\s*'Open'/);

  // User listing & wallet listing strictly restricted to admins
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*?allow list: if isAdmin\(\);/);
  assert.match(rules, /match \/wallets\/\{userId\}[\s\S]*?allow list: if isAdmin\(\);/);
});

test('every blueprint required field appears in firestore.rules validation checks', () => {
  for (const [entityName, entity] of Object.entries(blueprint.entities)) {
    if (entityName === 'AdminMarker') continue;
    for (const field of entity.required) {
      assert.ok(
        rules.includes(`'${field}'`) || rules.includes(`.${field}`),
        `Expected ${entityName}.${field} to be validated in firestore.rules`
      );
    }
  }
});
