import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  KgEntityRecord,
  KgRelationRecord,
  MemoryRecord,
  PermissionRequestRecord,
  TaskRecord,
  ToolExecutionTrace,
} from '../types/epoch';
import {
  buildFocusedGraphView,
  DEFAULT_UI_PREFERENCES,
  deriveHudState,
  formatToolTraceForHuman,
  mergeUnifiedNotice,
  normalizeUiPreferences,
  routeNotificationChannel,
  searchEpochIndex,
} from './uiExperience';

test('deriveHudState stays compact when idle and expands with specific human activity when executing or awaiting permission', () => {
  const idle = deriveHudState({
    isOnline: true,
    emergencyStop: false,
    isStreaming: false,
    activePhase: null,
    liveToolTraces: [],
    pendingRequests: [],
    tasks: [],
    schedules: [],
    dreamCycles: [],
    auditLogs: [],
  });
  assert.equal(idle.state, 'available');
  assert.equal(idle.compact, true);

  const traces: ToolExecutionTrace[] = [
    {
      id: 't1',
      toolId: 'google_calendar',
      operation: 'list_events',
      status: 'executed',
      summary: '3 compromissos encontrados',
      riskLevel: 'low',
      timestamp: new Date().toISOString(),
    },
  ];
  const running = deriveHudState({
    isOnline: true,
    emergencyStop: false,
    isStreaming: true,
    activePhase: 'Executando ferramentas',
    liveToolTraces: traces,
    pendingRequests: [],
    tasks: [],
    schedules: [],
    dreamCycles: [],
    auditLogs: [],
  });
  assert.equal(running.state, 'executing');
  assert.equal(running.compact, false);
  assert.equal(running.detail, 'Consultando sua agenda');
  assert.equal(running.verifiableStepText, '1 ação(ões) executada(s)');

  const req: PermissionRequestRecord = {
    id: 'pr1',
    ownerId: 'u1',
    toolId: 'gmail',
    operation: 'send_message',
    resource: 'cliente@exemplo.com',
    purpose: 'Enviar proposta',
    dataAccessed: 'Corpo do e-mail',
    possibleEffects: 'Envio externo',
    dataDestination: 'Gmail',
    riskLevel: 'high',
    status: 'pending',
  };
  const waiting = deriveHudState({
    isOnline: true,
    emergencyStop: false,
    isStreaming: false,
    activePhase: null,
    liveToolTraces: [],
    pendingRequests: [req],
    tasks: [],
    schedules: [],
    dreamCycles: [],
    auditLogs: [],
  });
  assert.equal(waiting.state, 'awaiting_permission');
  assert.equal(waiting.pendingApprovalsCount, 1);
  assert.match(waiting.detail, /Gmail/);

  const stopped = deriveHudState({
    isOnline: true,
    emergencyStop: true,
    isStreaming: true,
    activePhase: 'Executando',
    liveToolTraces: traces,
    pendingRequests: [req],
    tasks: [],
    schedules: [],
    dreamCycles: [],
    auditLogs: [],
  });
  assert.equal(stopped.state, 'suspended');
  assert.equal(stopped.severity, 'critical');
});

test('deriveHudState reports verifiable step progress for persistent background tasks without inventing percentages', () => {
  const bgTask: TaskRecord = {
    id: 'tsk1',
    ownerId: 'u1',
    title: 'Organizar documentos financeiros',
    objective: 'Classificar recibos do mês',
    status: 'running',
    priority: 'medium',
    attempts: 1,
    steps: [
      { id: 's1', title: 'Listar arquivos', description: 'Listar arquivos', dependsOn: [], status: 'completed' },
      { id: 's2', title: 'Classificar', description: 'Classificar', dependsOn: ['s1'], status: 'running' },
      { id: 's3', title: 'Gerar resumo', description: 'Gerar resumo', dependsOn: ['s2'], status: 'pending' },
    ],
  };

  const snap = deriveHudState({
    isOnline: true,
    emergencyStop: false,
    isStreaming: false,
    activePhase: null,
    liveToolTraces: [],
    pendingRequests: [],
    tasks: [bgTask],
    schedules: [],
    dreamCycles: [],
    auditLogs: [],
  });
  assert.equal(snap.state, 'automation');
  assert.equal(snap.verifiableStepText, 'Etapa 1/3');
});

test('formatToolTraceForHuman renders human-readable summary instead of raw JSON/internal keys', () => {
  const formatted = formatToolTraceForHuman({
    id: 't1',
    toolId: 'gmail',
    operation: 'list_messages',
    status: 'executed',
    summary: '12 mensagens consultadas',
    riskLevel: 'low',
    timestamp: new Date().toISOString(),
    argsPreview: '{"maxResults":12,"q":"is:unread"}',
  });
  assert.equal(formatted.serviceLabel, 'Gmail');
  assert.equal(formatted.compactSummary, 'Gmail — 12 mensagens consultadas');
  assert.equal(formatted.statusLabel, 'Concluído');
  assert.equal(formatted.tone, 'success');
});

test('searchEpochIndex searches across commands and domain records while respecting emergencyStop safety', () => {
  const mem: MemoryRecord = {
    id: 'm1',
    ownerId: 'u1',
    category: 'semantic',
    title: 'Preferência de relatório executivo',
    content: 'Sempre incluir tabela comparativa de prazos.',
    origin: 'owner',
    confirmed: true,
    sensitivity: 'low',
    relevance: 0.9,
    confidence: 0.9,
    retentionPolicy: 'permanent',
  };

  const res = searchEpochIndex('relatório executivo', {
    conversations: [],
    files: [],
    memories: [mem],
    skills: [],
    tasks: [],
    goals: [],
    workflows: [],
    agents: [],
    integrations: [],
    emergencyStop: true,
  });

  assert.equal(res.some((r) => r.kind === 'memory' && r.entityId === 'm1'), true);

  const calCmd = searchEpochIndex('agenda', {
    conversations: [],
    files: [],
    memories: [],
    skills: [],
    tasks: [],
    goals: [],
    workflows: [],
    agents: [],
    integrations: [],
    emergencyStop: true,
  }).find((r) => r.commandId === 'check_calendar');

  assert.ok(calCmd);
  assert.equal(calCmd.requiresConfirmation, true);
  assert.ok(calCmd.disabledReason);
});

test('unified notification router assigns one channel per event and deduplicates repeated notices', () => {
  assert.equal(routeNotificationChannel('authorization', 'important_only'), 'permission_contextual');
  assert.equal(routeNotificationChannel('critical_failure', 'critical_only'), 'critical_alert');
  assert.equal(routeNotificationChannel('simple_action', 'critical_only'), 'none');
  assert.equal(routeNotificationChannel('simple_action', 'important_only'), 'none');
  assert.equal(routeNotificationChannel('simple_action', 'all'), 'subtle_feedback');

  let list = mergeUnifiedNotice(
    [],
    {
      dedupeKey: 'save-doc',
      title: 'Documento salvo no Workspace',
      severity: 'info',
      kind: 'simple_action',
    },
    'all',
    1000
  );
  list = mergeUnifiedNotice(
    list,
    {
      dedupeKey: 'save-doc',
      title: 'Documento salvo no Workspace',
      severity: 'info',
      kind: 'simple_action',
    },
    'all',
    2000
  );

  assert.equal(list.length, 1);
  assert.equal(list[0].count, 2);
  assert.equal(list[0].channel, 'subtle_feedback');
});

test('normalizeUiPreferences falls back safely on invalid values and preserves valid choices', () => {
  assert.deepEqual(normalizeUiPreferences(null), DEFAULT_UI_PREFERENCES);
  const custom = normalizeUiPreferences({
    accent: 'cobalt',
    fontScale: 'lg',
    density: 'compact',
    hudBehavior: 'minimal',
    navCollapsed: true,
    showSecondaryMeta: true,
    notifications: 'all',
  });
  assert.equal(custom.accent, 'cobalt');
  assert.equal(custom.density, 'compact');
  assert.equal(custom.hudBehavior, 'minimal');

  const invalid = normalizeUiPreferences({ accent: 'neon-pink', density: 'extreme' });
  assert.equal(invalid.accent, 'graphite');
  assert.equal(invalid.density, 'adaptive');
});

test('buildFocusedGraphView expands progressively around focused entity instead of dumping unrelated nodes', () => {
  const entities: KgEntityRecord[] = [
    { id: 'e1', ownerId: 'u1', name: 'EPOCH', normalizedName: 'epoch', entityType: 'project', summary: 'Core', origin: 'owner', confidence: 0.9, sensitivity: 'low' },
    { id: 'e2', ownerId: 'u1', name: 'Firestore', normalizedName: 'firestore', entityType: 'technology', summary: 'DB', origin: 'owner', confidence: 0.9, sensitivity: 'low' },
    { id: 'e3', ownerId: 'u1', name: 'Gemini', normalizedName: 'gemini', entityType: 'technology', summary: 'AI', origin: 'owner', confidence: 0.9, sensitivity: 'low' },
    { id: 'e4', ownerId: 'u1', name: 'Viagem Férias', normalizedName: 'viagem ferias', entityType: 'event', summary: 'Unrelated', origin: 'owner', confidence: 0.9, sensitivity: 'low' },
  ];
  const relations: KgRelationRecord[] = [
    { id: 'r1', ownerId: 'u1', sourceEntityId: 'e1', targetEntityId: 'e2', relationType: 'uses', origin: 'owner', confidence: 0.9, sensitivity: 'low' },
    { id: 'r2', ownerId: 'u1', sourceEntityId: 'e2', targetEntityId: 'e3', relationType: 'related_to', origin: 'owner', confidence: 0.9, sensitivity: 'low' },
  ];

  const hop1 = buildFocusedGraphView({
    entities,
    relations,
    focusEntityId: 'e1',
    depth: 1,
  });
  assert.equal(hop1.focusEntity?.id, 'e1');
  assert.deepEqual(
    hop1.visibleEntities.map((e) => e.id).sort(),
    ['e1', 'e2']
  );
  assert.equal(hop1.hiddenCount, 2);

  const hop2 = buildFocusedGraphView({
    entities,
    relations,
    focusEntityId: 'e1',
    depth: 2,
  });
  assert.deepEqual(
    hop2.visibleEntities.map((e) => e.id).sort(),
    ['e1', 'e2', 'e3']
  );
  assert.equal(hop2.hiddenCount, 1);
});
