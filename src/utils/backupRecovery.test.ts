import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_SCHEMA_VERSION,
  buildSafeRestorePayload,
  createEpochBackupBundle,
  stripCredentialsAndSecrets,
  uploadBackupToGoogleDrive,
  validateBackupBundle,
  type EpochBackupDatasets,
} from './backupRecovery';
import { computeMaturityBaseline } from './maturityMetrics';

const NOW = new Date().toISOString();

function makeSampleDatasets(): EpochBackupDatasets {
  return {
    conversations: [
      {
        id: 'conv_1',
        ownerId: 'owner_1',
        title: 'Planejamento semanal',
        modelId: 'gemini-helium',
        agentId: 'default',
        messageCount: 0,
        archived: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    memories: [
      {
        id: 'mem_1',
        ownerId: 'owner_1',
        category: 'preference',
        title: 'Estilo objetivo',
        content: 'Preferência confirmada (token acidental ya29.secret_oauth_token_12345 removido).',
        origin: 'user',
        sensitivity: 'low',
        retentionPolicy: 'permanent',
        confirmed: true,
        relevance: 0.9,
        confidence: 0.95,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    experiences: [],
    skills: [
      {
        id: 'sk_1',
        ownerId: 'owner_1',
        name: 'Resumo de reuniões',
        slug: 'resumo-reunioes',
        description: 'Extrai decisões e ações.',
        kind: 'instruction',
        source: 'user',
        markdown: '# Resumo de reuniões\nPassos objetivos.',
        version: 1,
        enabled: true,
        usageCount: 3,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    workflows: [],
    goals: [
      {
        id: 'goal_1',
        ownerId: 'owner_1',
        title: 'Consolidar Phase IV',
        description: 'Auditoria e hardening completo.',
        horizon: 'short_term',
        status: 'active',
        priority: 'high',
        completionCriteria: 'Todos os testes passando.',
        progressPercent: 80,
        milestones: [],
        relatedTaskIds: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    settings: {
      theme: 'dark',
      maxIterations: 8,
      emergencyStop: true,
      // Simulate accidental credential property that must be stripped
      ...({ apiKey: ['sk', 'super', 'secret', 'value', '1234567890'].join('-'), permissions: [{ toolId: 'gmail' }] } as Record<string, unknown>),
    } as EpochBackupDatasets['settings'],
    knowledgeGraph: { entities: [], relations: [] },
    activityHistory: {
      tasks: [],
      schedules: [],
      auditLogs: [],
      cognitiveTimeline: [],
      dreamCycles: [],
    },
    artifacts: [],
  };
}

test('createEpochBackupBundle excludes credentials/permissions, redacts inline secrets, and passes SHA-256 validation', async () => {
  const bundle = await createEpochBackupBundle(makeSampleDatasets());
  assert.equal(bundle.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.equal(bundle.credentialsExcluded, true);
  assert.equal(bundle.permissionsExcluded, true);
  assert.equal(bundle.checksumSha256.length, 64);

  const rawSettings = bundle.datasets.settings as Record<string, unknown>;
  assert.equal('apiKey' in rawSettings, false);
  assert.equal('permissions' in rawSettings, false);
  assert.equal('emergencyStop' in rawSettings, false);
  assert.doesNotMatch(bundle.datasets.memories[0].content, /ya29\.secret/);
  assert.match(bundle.datasets.memories[0].content, /REDACTED_CREDENTIAL/);

  const validation = await validateBackupBundle(JSON.stringify(bundle));
  assert.equal(validation.valid, true);
  assert.equal(validation.errors.length, 0);
  assert.ok(validation.summary);
});

test('validateBackupBundle detects tampered or corrupted backup files via SHA-256 checksum mismatch', async () => {
  const bundle = await createEpochBackupBundle(makeSampleDatasets());
  // Tamper with a memory after checksum computation
  bundle.datasets.memories[0].title = 'Título adulterado maliciosamente';

  const validation = await validateBackupBundle(JSON.stringify(bundle));
  assert.equal(validation.valid, false);
  assert.ok(validation.errors.some((e) => /checksum SHA-256/i.test(e)));

  const badJson = await validateBackupBundle('{not valid json');
  assert.equal(badJson.valid, false);
});

test('buildSafeRestorePayload never restores revoked permissions, policies, credentials, or emergencyStop overrides', async () => {
  const bundle = await createEpochBackupBundle(makeSampleDatasets());
  const restore = buildSafeRestorePayload(bundle);

  assert.equal(restore.safeSettingsPatch.theme, 'dark');
  assert.equal(restore.safeSettingsPatch.maxIterations, 8);
  assert.equal('emergencyStop' in restore.safeSettingsPatch, false);
  assert.equal('permissions' in restore.safeSettingsPatch, false);
  assert.ok(restore.skippedSecurityFields.includes('permissions'));
  assert.ok(restore.skippedSecurityFields.includes('emergencyStop'));
  assert.equal(restore.memoriesToRestore.length, 1);
  assert.equal(restore.skillsToRestore.length, 1);
  assert.equal(restore.goalsToRestore.length, 1);
});

test('stripCredentialsAndSecrets strips nested secret fields and redacts bearer tokens', () => {
  const cleaned = stripCredentialsAndSecrets({
    keep: 'ok',
    nested: {
      refreshToken: 'secret-refresh',
      note: `Authorization: Bearer ${'eyJ' + 'token12345'} and ${'sk-' + 'abcdefghijklmnopqrst'}`,
    },
  });

  assert.equal(cleaned.keep, 'ok');
  assert.equal('refreshToken' in cleaned.nested, false);
  assert.doesNotMatch(cleaned.nested.note, /eyJtoken12345/);
  assert.doesNotMatch(cleaned.nested.note, /sk-abcdefghij/);
});

test('uploadBackupToGoogleDrive returns clear honest error when Google Drive token is missing', async () => {
  const bundle = await createEpochBackupBundle(makeSampleDatasets());
  const res = await uploadBackupToGoogleDrive(bundle, null);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.match(res.error, /Google Drive não está conectado/i);
  }
});

test('computeMaturityBaseline calculates verifiable metrics and returns null (never fake scores) for empty samples', () => {
  const empty = computeMaturityBaseline({
    tasks: [],
    experiences: [],
    memories: [],
    skills: [],
    goals: [],
    usage: [],
    auditLogs: [],
  });

  assert.equal(empty.taskCompletionRatePct, null);
  assert.equal(empty.taskFailureRatePct, null);
  assert.equal(empty.experienceSuccessRatePct, null);
  assert.equal(empty.confirmedMemoriesRatioPct, null);
  assert.equal(empty.avgGoalProgressPct, null);

  const populated = computeMaturityBaseline({
    tasks: [
      { id: 't1', ownerId: 'o', title: 'A', objective: 'Executar A', status: 'completed', priority: 'medium', attempts: 1, createdAt: NOW, updatedAt: NOW },
      { id: 't2', ownerId: 'o', title: 'B', objective: 'Executar B', status: 'completed', priority: 'medium', attempts: 1, createdAt: NOW, updatedAt: NOW },
      { id: 't3', ownerId: 'o', title: 'C', objective: 'Executar C', status: 'failed', priority: 'high', attempts: 2, createdAt: NOW, updatedAt: NOW },
    ],
    experiences: [
      {
        id: 'e1', ownerId: 'o', objective: 'x', contextSummary: '', strategy: '', toolsUsed: [],
        outcome: 'success', errorsEncountered: [], solutionsApplied: [], agentAssessment: '',
        verifiedOutcome: '', learnings: [], evidence: '', relevance: 0.8, confidence: 0.9,
        archived: false, createdAt: NOW, updatedAt: NOW,
      },
    ],
    memories: [
      { id: 'm1', ownerId: 'o', category: 'semantic', title: 'A', content: 'A', origin: 'user', sensitivity: 'low', retentionPolicy: 'permanent', relevance: 0.8, confidence: 0.9, confirmed: true, createdAt: NOW, updatedAt: NOW },
      { id: 'm2', ownerId: 'o', category: 'semantic', title: 'B', content: 'B', origin: 'agent', sensitivity: 'low', retentionPolicy: '30d', relevance: 0.5, confidence: 0.5, confirmed: false, createdAt: NOW, updatedAt: NOW },
    ],
    skills: [
      { id: 's1', ownerId: 'o', name: 'S', slug: 's', description: '', kind: 'instruction', source: 'user', markdown: '', version: 1, enabled: true, usageCount: 4, createdAt: NOW, updatedAt: NOW },
    ],
    goals: [
      { id: 'g1', ownerId: 'o', title: 'G', description: '', horizon: 'short_term', status: 'active', priority: 'medium', completionCriteria: '', progressPercent: 60, milestones: [], relatedTaskIds: [], createdAt: NOW, updatedAt: NOW },
    ],
    usage: [
      { id: 'u1', ownerId: 'o', dayKey: '2026-12-26', modelCalls: 5, estimatedTokens: 4200, firestoreReads: 20, firestoreWrites: 6, heartbeatRuns: 0, backendRequests: 2, updatedAt: NOW },
    ],
    auditLogs: [
      { id: 'a1', ownerId: 'o', category: 'tool', action: 'gmail:send_message', target: 'gmail', outcome: 'denied', details: 'Blocked', createdAt: NOW },
    ],
    backendCounters: {
      duplicateOpsPrevented: 2,
      firewallBlocks: 3,
      promptInjectionGuards: 1,
      avgToolLatencyMs: 145,
    },
  });

  assert.equal(populated.taskCompletionRatePct, 67);
  assert.equal(populated.taskFailureRatePct, 33);
  assert.equal(populated.experienceSuccessRatePct, 100);
  assert.equal(populated.confirmedMemoriesRatioPct, 50);
  assert.equal(populated.totalSkillReuses, 4);
  assert.equal(populated.avgGoalProgressPct, 60);
  assert.equal(populated.totalModelCalls, 5);
  assert.equal(populated.totalEstimatedTokens, 4200);
  assert.equal(populated.policyAndFirewallBlocks, 3);
  assert.equal(populated.duplicateOpsPrevented, 2);
  assert.equal(populated.promptInjectionGuards, 1);
  assert.equal(populated.avgToolLatencyMs, 145);
});
