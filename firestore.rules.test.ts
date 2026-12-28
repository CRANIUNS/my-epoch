import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const repoPath = path.resolve(process.cwd(), 'src/services/firestoreRepo.ts');

function getRuleFunctionBlock(rules: string, fnName: string): string {
  const start = rules.indexOf(`function ${fnName}(`);
  assert.ok(start !== -1, `Missing rules function ${fnName}`);
  const end = rules.indexOf('\n    }', start);
  return rules.slice(start, end);
}

function getMatchBlock(rules: string, colName: string): string {
  const marker = `match /${colName}/{`;
  const start = rules.indexOf(marker);
  assert.ok(start !== -1, `Missing match block for /${colName}`);
  const nextMatch = rules.indexOf('\n    match /', start + marker.length);
  return nextMatch === -1 ? rules.slice(start) : rules.slice(start, nextMatch);
}

test('firestore.rules covers all 34 collections in firebase-blueprint.json', () => {
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const collections = Object.keys(blueprint.firestore).map((p) => p.split('/')[1]);

  assert.equal(collections.length, 34);
  for (const col of collections) {
    assert.ok(
      rules.includes(`match /${col}/{`),
      `Missing match block for collection /${col}`
    );
  }
});

test('Dirty Dozen and v2.0 hardening invariants are enforced in firestore.rules', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');

  // 1. Default deny catch-all
  assert.ok(rules.includes('match /{document=**} {\n      allow read, write: if false;'));

  // 2 & 3. Single-owner Google provider + email allowlist + verified email check
  const authFn = getRuleFunctionBlock(rules, 'isAuthorizedOwner');
  assert.ok(authFn.includes("request.auth.token.firebase.sign_in_provider == 'google.com'"));
  assert.ok(authFn.includes("request.auth.token.email == 'owner@example.com'"));
  assert.ok(authFn.includes('request.auth.token.email_verified == true'));

  // 4 & 5. Identity binding + strict hasAll/hasOnly schema guards
  assert.ok(rules.includes('data.ownerId == request.auth.uid'));
  assert.ok(rules.includes('data.keys().hasAll('));
  assert.ok(rules.includes('data.keys().hasOnly('));

  // 6. Path variable ID poisoning guard
  assert.ok(rules.includes("id.matches('^[a-zA-Z0-9_\\\\-]+$')"));

  // 7. Temporal integrity using request.time
  assert.ok(rules.includes('data.createdAt == request.time'));
  assert.ok(rules.includes('incoming().updatedAt == request.time'));

  // 8. Immutable audit/history collections forbid delete & update as appropriate
  const immutableNoDelete = [
    'audit_logs',
    'cognitive_timeline',
    'state_snapshots',
    'reflections',
    'task_checkpoints',
    'skill_versions',
    'task_runs',
    'dream_cycles',
  ];
  for (const col of immutableNoDelete) {
    const block = getMatchBlock(rules, col);
    assert.ok(block.includes('allow delete: if false;'), `Expected allow delete: if false on /${col}`);
  }
  assert.ok(getMatchBlock(rules, 'audit_logs').includes('allow update: if false;'));
  assert.ok(getMatchBlock(rules, 'cognitive_timeline').includes('allow update: if false;'));
  assert.ok(getMatchBlock(rules, 'state_snapshots').includes('allow update: if false;'));

  // 9. New categories ('backup' in audit_logs, 'preference' + 'prospective' in memories)
  const memFn = getRuleFunctionBlock(rules, 'isValidMemory');
  assert.ok(memFn.includes("'prospective'"));
  assert.ok(memFn.includes("'preference'"));
  const auditFn = getRuleFunctionBlock(rules, 'isValidAuditLog');
  assert.ok(auditFn.includes("'backup'"));

  // 10. Tightened lifecycle & integrity constraints
  assert.ok(getRuleFunctionBlock(rules, 'isValidPermission').includes("data.decision != 'allow_timed' || ('expiresAt' in data"));
  assert.ok(getMatchBlock(rules, 'permissions').includes("'deny_permanent'"));
  assert.ok(getMatchBlock(rules, 'data_lineage').includes('existing().deleted == false'));
  assert.ok(getMatchBlock(rules, 'dream_cycles').includes('incoming().rolledBack == true'));
  assert.ok(getRuleFunctionBlock(rules, 'isValidSkill').includes('data.successCount <= data.usageCount'));
  assert.ok(getMatchBlock(rules, 'usage').includes('>= existing().modelCalls'));
  assert.ok(getMatchBlock(rules, 'messages').includes('!existsAfter(/databases/$(database)/documents/conversations/'));
  assert.ok(getMatchBlock(rules, 'permission_requests').includes("existing().status == 'pending'"));

  // 11. HTTPS checks on external URLs (MCP and providers)
  assert.ok(getRuleFunctionBlock(rules, 'isValidMcpServer').includes('isHttpsUrl(data.endpointUrl'));
  assert.ok(getRuleFunctionBlock(rules, 'isValidProviderConfig').includes("data.baseUrl.matches('^https://.+')"));

  // 12. Existence checks on deterministic bootstrap collections & no list on users
  assert.ok(getMatchBlock(rules, 'users').includes('allow list: if false;'));
  assert.ok(getMatchBlock(rules, 'settings').includes('resource == null || existing().ownerId == request.auth.uid'));
  assert.ok(getMatchBlock(rules, 'usage').includes('resource == null || existing().ownerId == request.auth.uid'));
  assert.ok(getMatchBlock(rules, 'integrations').includes('resource == null || existing().ownerId == request.auth.uid'));

  // 13. Terminal state locks & parent existence checks
  assert.ok(rules.includes("!(existing().status in ['completed', 'cancelled'])"));
  assert.ok(rules.includes('exists(/databases/$(database)/documents/conversations/$(incoming().conversationId))'));
  assert.ok(rules.includes('exists(/databases/$(database)/documents/skills/$(incoming().skillId))'));
  assert.ok(rules.includes('exists(/databases/$(database)/documents/tasks/$(incoming().taskId))'));
  assert.ok(rules.includes('exists(/databases/$(database)/documents/kg_entities/$(incoming().sourceEntityId))'));
});

test('FIRESTORE_LIMITS in firestoreRepo.ts stay <= caps defined in firestore.rules', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const repoSrc = fs.readFileSync(repoPath, 'utf8');

  const limitsMatch = repoSrc.match(/export const FIRESTORE_LIMITS = \{([\s\S]*?)\n\} as const;/);
  assert.ok(limitsMatch, 'Could not locate FIRESTORE_LIMITS in firestoreRepo.ts');
  const limitsBody = limitsMatch[1];

  const colToRuleFn: Record<string, string> = {
    experiences: 'isValidExperience',
    reflections: 'isValidReflection',
    kg_entities: 'isValidKgEntity',
    kg_relations: 'isValidKgRelation',
    goals: 'isValidGoal',
    workflows: 'isValidWorkflow',
    cognitive_timeline: 'isValidCognitiveEvent',
  };

  for (const [colName, ruleFnName] of Object.entries(colToRuleFn)) {
    const colBlockMatch = limitsBody.match(new RegExp(`${colName}: \\{([\\s\\S]*?)\\},`));
    assert.ok(colBlockMatch, `Missing ${colName} in FIRESTORE_LIMITS`);
    const fnBlock = getRuleFunctionBlock(rules, ruleFnName);

    const fieldMatches = [...colBlockMatch[1].matchAll(/(\w+):\s*(\d+)/g)];
    assert.ok(fieldMatches.length > 0, `No field limits found for ${colName}`);

    for (const [, field, repoLimitStr] of fieldMatches) {
      const repoLimit = Number(repoLimitStr);
      const ruleLimitMatch = fnBlock.match(new RegExp(`is(?:NonEmpty)?Str\\(data\\.${field},\\s*(\\d+)\\)`));
      assert.ok(ruleLimitMatch, `Missing string cap for ${ruleFnName}.${field} in firestore.rules`);
      const ruleLimit = Number(ruleLimitMatch[1]);
      assert.ok(
        repoLimit <= ruleLimit,
        `${colName}.${field}: repo limit (${repoLimit}) exceeds firestore.rules cap (${ruleLimit})`
      );
    }
  }
});
