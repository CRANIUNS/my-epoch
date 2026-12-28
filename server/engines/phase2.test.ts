import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  ExperienceRecord,
  GoalRecord,
  KgEntityRecord,
  KgRelationRecord,
  MemoryRecord,
  PermissionRecord,
  PolicyRecord,
  SkillRecord,
  ToolExecutionTrace,
  WorkflowNode,
} from '../../src/types/epoch';
import {
  ALL_MEMORY_CATEGORIES,
  analyzeMemoryMaintenance,
  assembleCognitiveContext,
  BROWSER_AGENT_CAPABILITIES,
  buildDeterministicReflection,
  buildExperienceGuidance,
  computeVerifiableGoalProgress,
  detectGoalObstacles,
  evaluateWorkflowPermissions,
  findDuplicateEntities,
  hybridRetrieveMemories,
  intersectSubagentPermissions,
  normalizeEntityName,
  queryGraphNeighborhood,
  runDreamConsolidation,
  sanitizeResearchReport,
  selectRelevantExperiences,
  shouldTriggerReflection,
  validateWorkflowGraph,
} from './cognitiveEngine';
import {
  buildActionPreview,
  classifyDataSensitivity,
  evaluatePrivacyFirewall,
  sanitizeForModelOrExternal,
  simulatePermissionScenario,
  validateSnapshotRestore,
} from './privacyFirewall';

// ============================================================================
// 1. ADVANCED 8-CATEGORY MEMORY ENGINE & MAINTENANCE
// ============================================================================

test('ALL_MEMORY_CATEGORIES includes all 9 cognitive memory categories (prospective + preference)', () => {
  assert.equal(ALL_MEMORY_CATEGORIES.length, 9);
  assert.deepEqual(new Set(ALL_MEMORY_CATEGORIES), new Set([
    'episodic',
    'semantic',
    'procedural',
    'operational',
    'reflective',
    'preference',
    'relational',
    'prospective',
    'contextual',
  ]));
});

test('hybridRetrieveMemories skips archived records and ranks by relevance + KG entity boost', () => {
  const memories: MemoryRecord[] = [
    {
      id: 'm1',
      ownerId: 'u1',
      category: 'semantic',
      title: 'Arquitetura EPOCH',
      content: 'O projeto EPOCH usa Firestore e Gemini nativo no backend.',
      origin: 'owner',
      confirmed: true,
      sensitivity: 'low',
      relevance: 0.9,
      confidence: 0.95,
      retentionPolicy: 'permanent',
    },
    {
      id: 'm2',
      ownerId: 'u1',
      category: 'procedural',
      title: 'Arquitetura EPOCH (arquivada)',
      content: 'Memória antiga arquivada sobre EPOCH e Firestore.',
      origin: 'owner',
      confirmed: true,
      sensitivity: 'low',
      relevance: 0.8,
      confidence: 0.8,
      retentionPolicy: 'permanent',
      archived: true,
    },
    {
      id: 'm3',
      ownerId: 'u1',
      category: 'prospective',
      title: 'Lembrete de revisão trimestral',
      content: 'Revisar metas pessoais do trimestre.',
      origin: 'owner',
      confirmed: false,
      sensitivity: 'low',
      relevance: 0.5,
      confidence: 0.7,
      retentionPolicy: '1y',
    },
  ];

  const results = hybridRetrieveMemories('como funciona o Firestore no EPOCH', memories, {
    activeEntityNames: ['EPOCH'],
    maxItems: 5,
  });

  assert.equal(results.some((r) => r.id === 'm2'), false);
  assert.equal(results[0].id, 'm1');
  assert.equal(results[0].matchSignals.includes('graph_entity'), true);
});

test('analyzeMemoryMaintenance detects duplicates, polarity contradictions, and expired retention', () => {
  const nowMs = Date.UTC(2026, 6, 1);
  const oldDate = new Date(nowMs - 45 * 24 * 60 * 60 * 1000).toISOString();

  const memories: MemoryRecord[] = [
    {
      id: 'dup1',
      ownerId: 'u1',
      category: 'semantic',
      title: 'Preferência de idioma',
      content: 'Responder sempre em português do Brasil.',
      origin: 'owner',
      confirmed: true,
      sensitivity: 'low',
      relevance: 0.8,
      confidence: 0.9,
      retentionPolicy: 'permanent',
      createdAt: oldDate,
    },
    {
      id: 'dup2',
      ownerId: 'u1',
      category: 'semantic',
      title: 'Preferência de idioma',
      content: 'Responder sempre em português do Brasil.',
      origin: 'agent_learning',
      confirmed: false,
      sensitivity: 'low',
      relevance: 0.7,
      confidence: 0.7,
      retentionPolicy: 'permanent',
      createdAt: oldDate,
    },
    {
      id: 'pol1',
      ownerId: 'u1',
      category: 'contextual',
      title: 'Notificações noturnas',
      content: 'Eu gosto de receber notificações noturnas sempre.',
      origin: 'owner',
      confirmed: true,
      sensitivity: 'low',
      relevance: 0.8,
      confidence: 0.9,
      retentionPolicy: 'permanent',
    },
    {
      id: 'pol2',
      ownerId: 'u1',
      category: 'contextual',
      title: 'Notificações noturnas',
      content: 'Eu nunca quero receber notificações noturnas.',
      origin: 'owner',
      confirmed: true,
      sensitivity: 'low',
      relevance: 0.8,
      confidence: 0.9,
      retentionPolicy: 'permanent',
    },
    {
      id: 'exp1',
      ownerId: 'u1',
      category: 'episodic',
      title: 'Nota temporária 30d',
      content: 'Contexto temporário de viagem.',
      origin: 'owner',
      confirmed: false,
      sensitivity: 'low',
      relevance: 0.5,
      confidence: 0.7,
      retentionPolicy: '30d',
      createdAt: oldDate,
    },
  ];

  const maint = analyzeMemoryMaintenance(memories, nowMs);
  assert.equal(maint.duplicateGroups.length >= 1, true);
  assert.equal(maint.contradictions.length >= 1, true);
  assert.equal(maint.expiredIds.includes('exp1'), true);
});

// ============================================================================
// 2. EXPERIENCE ENGINE & ADAPTIVE SELF-REFLECTION ENGINE
// ============================================================================

test('shouldTriggerReflection skips trivial chats and triggers on tool use or multi-iteration', () => {
  const trivial = shouldTriggerReflection({
    prompt: 'Oi, tudo bem?',
    responseText: 'Olá! Tudo certo por aqui.',
    toolEvents: [],
    iterations: 1,
  });
  assert.equal(trivial.shouldReflect, false);

  const toolRun = shouldTriggerReflection({
    prompt: 'Liste meus eventos de hoje no Calendar',
    responseText: 'Você tem 2 eventos hoje.',
    toolEvents: [
      {
        id: 't1',
        toolId: 'google_calendar',
        operation: 'list_events',
        status: 'executed',
        summary: '2 eventos retornados',
        riskLevel: 'low',
        timestamp: new Date().toISOString(),
      },
    ],
    iterations: 2,
  });
  assert.equal(toolRun.shouldReflect, true);
});

test('buildDeterministicReflection separates agentAssessment from tool-verified verifiedOutcome', () => {
  const traces: ToolExecutionTrace[] = [
    {
      id: 't1',
      toolId: 'gmail',
      operation: 'list_messages',
      status: 'executed',
      summary: '5 mensagens lidas',
      riskLevel: 'low',
      timestamp: new Date().toISOString(),
    },
    {
      id: 't2',
      toolId: 'gmail',
      operation: 'send_message',
      status: 'denied',
      summary: 'Permissão negada pelo usuário',
      riskLevel: 'high',
      timestamp: new Date().toISOString(),
    },
  ];

  const res = buildDeterministicReflection({
    prompt: 'Leia e responda o e-mail do fornecedor',
    responseText: 'Li os e-mails, mas o envio foi bloqueado por permissão.',
    toolEvents: traces,
    iterations: 2,
  });

  assert.equal(res.experience.outcome, 'partial');
  assert.equal(res.reflection.verifiedByToolEvidence, true);
  assert.equal(res.experience.errorsEncountered?.length, 1);
  assert.notEqual(res.experience.agentAssessment, res.experience.verifiedOutcome);
});

test('selectRelevantExperiences prioritizes matching failures for avoidance guidance', () => {
  const experiences: ExperienceRecord[] = [
    {
      id: 'e1',
      ownerId: 'u1',
      objective: 'Sincronizar planilha financeira no Google Sheets',
      contextSummary: 'Leitura de planilha',
      strategy: 'Usar google_sheets:read_range',
      toolsUsed: ['google_sheets:read_range'],
      outcome: 'failed',
      errorsEncountered: ['Token OAuth expirado'],
      solutionsApplied: ['Renovar consentimento OAuth antes de ler'],
      learnings: ['Verificar escopo do Sheets antes de consultar'],
      agentAssessment: 'Falha na leitura',
      verifiedOutcome: 'Erro 401 retornado pela API',
      relevance: 0.9,
      confidence: 0.9,
      archived: false,
    },
  ];

  const selected = selectRelevantExperiences('ler planilha financeira no Sheets', experiences, 3);
  assert.equal(selected.length, 1);
  const guidance = buildExperienceGuidance(selected);
  assert.match(guidance, /EVITAR REPETIÇÃO DE ERRO/i);
});

// ============================================================================
// 3. KNOWLEDGE GRAPH & COGNITIVE ENGINE CONTEXT ASSEMBLY
// ============================================================================

test('Knowledge Graph normalizes names, detects duplicates, and queries 1-hop neighborhood', () => {
  assert.equal(normalizeEntityName('  Projeto  ÉPOCA! '), 'projeto epoca');

  const entities: KgEntityRecord[] = [
    {
      id: 'k1',
      ownerId: 'u1',
      name: 'Projeto Época',
      normalizedName: 'projeto epoca',
      entityType: 'project',
      summary: 'Agente pessoal',
      origin: 'owner',
      confidence: 0.95,
      sensitivity: 'low',
    },
    {
      id: 'k2',
      ownerId: 'u1',
      name: 'projeto epoca',
      normalizedName: 'projeto epoca',
      entityType: 'project',
      summary: 'Duplicata',
      origin: 'dream_engine',
      confidence: 0.7,
      sensitivity: 'low',
    },
    {
      id: 'k3',
      ownerId: 'u1',
      name: 'Firestore',
      normalizedName: 'firestore',
      entityType: 'technology',
      summary: 'Banco NoSQL',
      origin: 'owner',
      confidence: 0.9,
      sensitivity: 'low',
    },
  ];
  const relations: KgRelationRecord[] = [
    {
      id: 'r1',
      ownerId: 'u1',
      sourceEntityId: 'k1',
      targetEntityId: 'k3',
      relationType: 'uses',
      origin: 'owner',
      confidence: 0.9,
      sensitivity: 'low',
    },
  ];

  const dups = findDuplicateEntities(entities);
  assert.equal(dups.length, 1);
  assert.equal(dups[0].entityIds.length, 2);

  const hood = queryGraphNeighborhood('Como o Projeto Época armazena dados?', entities, relations);
  assert.equal(hood.entities.some((e) => e.id === 'k1'), true);
  assert.equal(hood.entities.some((e) => e.id === 'k3'), true);
  assert.equal(hood.relations.length, 1);
});

test('assembleCognitiveContext stays within token budget and includes active goals', () => {
  const goal: GoalRecord = {
    id: 'g1',
    ownerId: 'u1',
    title: 'Lançar Fase II do EPOCH',
    horizon: 'project',
    description: 'Evolução cognitiva completa',
    priority: 'high',
    completionCriteria: 'Todos os testes verdes',
    progressPercent: 50,
    status: 'active',
    milestones: [
      { id: 'ms1', title: 'Motores backend', completed: true },
      { id: 'ms2', title: 'Verificação UI', completed: false },
    ],
  };

  const ctx = assembleCognitiveContext({
    prompt: 'Qual o próximo passo da Fase II do EPOCH?',
    memories: [],
    experiences: [],
    kgEntities: [],
    kgRelations: [],
    goals: [goal],
    tasks: [],
    skills: [],
    maxTotalChars: 2400,
  });

  assert.equal(ctx.stats.activeGoalsUsed, 1);
  assert.equal(ctx.contextBlock.length <= 2500, true);
  assert.match(ctx.contextBlock, /Lançar Fase II do EPOCH/);
});

// ============================================================================
// 4. GOAL ENGINE (VERIFIABLE PROGRESS & OBSTACLE DETECTION)
// ============================================================================

test('Goal Engine computes strictly milestone-verified progress and flags overdue/blocked goals', () => {
  const g: GoalRecord = {
    id: 'g1',
    ownerId: 'u1',
    title: 'Estudar arquitetura distribuída',
    horizon: 'medium_term',
    description: 'Completar 4 módulos',
    priority: 'medium',
    completionCriteria: '4 marcos concluídos',
    progressPercent: 0,
    status: 'active',
    deadline: '2026-01-10',
    milestones: [
      { id: '1', title: 'Módulo 1', completed: true },
      { id: '2', title: 'Módulo 2', completed: true },
      { id: '3', title: 'Módulo 3', completed: false },
      { id: '4', title: 'Módulo 4', completed: false },
    ],
  };

  assert.equal(computeVerifiableGoalProgress(g), 50);

  const obstacles = detectGoalObstacles([g], Date.UTC(2026, 2, 1));
  assert.equal(obstacles.length, 1);
  assert.equal(obstacles[0].severity, 'urgent');
});

// ============================================================================
// 5. DREAM ENGINE (ZERO-COST SKIP, DEDUP, SKILL PROPOSAL, MAX-OPS BOUND)
// ============================================================================

test('Dream Engine skips with zero cost when workspace has no memories or experiences', () => {
  const res = runDreamConsolidation({
    mode: 'idle',
    memories: [],
    experiences: [],
    kgEntities: [],
    skills: [],
  });
  assert.equal(res.record.status, 'skipped_no_content');
  assert.equal(res.record.tokensUsed, 0);
  assert.equal(res.record.operationsCount, 0);
});

test('Dream Engine deduplicates memories, proposes recurring instructional skill, and respects maxOps', () => {
  const memories: MemoryRecord[] = [
    {
      id: 'm1',
      ownerId: 'u1',
      category: 'semantic',
      title: 'Padrão de relatório semanal',
      content: 'Usar tabela com métricas verificadas.',
      origin: 'owner',
      confirmed: true,
      sensitivity: 'low',
      relevance: 0.8,
      confidence: 0.9,
      retentionPolicy: 'permanent',
    },
    {
      id: 'm2',
      ownerId: 'u1',
      category: 'semantic',
      title: 'Padrão de relatório semanal',
      content: 'Usar tabela com métricas verificadas.',
      origin: 'agent_learning',
      confirmed: false,
      sensitivity: 'low',
      relevance: 0.7,
      confidence: 0.7,
      retentionPolicy: 'permanent',
    },
  ];
  const experiences: ExperienceRecord[] = [
    {
      id: 'e1',
      ownerId: 'u1',
      objective: 'Gerar resumo semanal 1',
      contextSummary: 'c1',
      strategy: 's1',
      toolsUsed: ['google_calendar:list_events', 'gmail:list_messages'],
      outcome: 'success',
      agentAssessment: 'ok',
      verifiedOutcome: 'ok',
      relevance: 0.8,
      confidence: 0.9,
      archived: false,
    },
    {
      id: 'e2',
      ownerId: 'u1',
      objective: 'Gerar resumo semanal 2',
      contextSummary: 'c2',
      strategy: 's2',
      toolsUsed: ['google_calendar:list_events', 'gmail:list_messages'],
      outcome: 'success',
      agentAssessment: 'ok',
      verifiedOutcome: 'ok',
      relevance: 0.8,
      confidence: 0.9,
      archived: false,
    },
  ];

  const res = runDreamConsolidation({
    mode: 'manual',
    memories,
    experiences,
    kgEntities: [],
    skills: [] as SkillRecord[],
    limits: { maxOps: 10 },
  });

  assert.equal(res.record.status, 'completed');
  assert.equal(res.memoriesToArchive.includes('m2'), true);
  assert.equal(res.proposedSkills.length >= 1, true);
  assert.equal(res.record.operationsCount <= 10, true);
  assert.equal(res.record.rollbackAvailable, true);
});

// ============================================================================
// 6. WORKFLOW ENGINE, MULTI-AGENT DELEGATION & RESEARCH SANITIZER
// ============================================================================

test('Workflow Engine rejects cyclic graphs and enforces Zero Trust permissions per tool node', () => {
  const cyclicNodes: WorkflowNode[] = [
    { id: 'n1', kind: 'trigger', label: 'Início', configSummary: 'manual', nextIds: ['n2'] },
    { id: 'n2', kind: 'model_step', label: 'Resumo', configSummary: 'resumo', nextIds: ['n1'] },
  ];
  const cyclicValidation = validateWorkflowGraph(cyclicNodes);
  assert.equal(cyclicValidation.valid, false);

  const validNodes: WorkflowNode[] = [
    { id: 'n1', kind: 'trigger', label: 'Início', configSummary: 'manual', nextIds: ['n2'] },
    {
      id: 'n2',
      kind: 'tool_action',
      label: 'Enviar e-mail',
      toolId: 'gmail',
      operation: 'send_message',
      configSummary: 'enviar relatorio',
      nextIds: [],
    },
  ];
  assert.equal(validateWorkflowGraph(validNodes).valid, true);

  const permCheck = evaluateWorkflowPermissions({
    workflow: { name: 'Relatório diário', nodes: validNodes },
    emergencyStop: false,
    permissions: [],
    policies: [],
  });
  assert.equal(permCheck.allAllowed, false);
  assert.equal(permCheck.nodeResults[1].status, 'requires_approval');
});

test('intersectSubagentPermissions never grants permissions beyond active owner grants', () => {
  const ownerPerms: PermissionRecord[] = [
    {
      id: 'p1',
      ownerId: 'u1',
      toolId: 'google_drive',
      operation: 'list_files',
      resourcePattern: '*',
      decision: 'allow_permanent',
      riskLevel: 'low',
      active: true,
    },
    {
      id: 'p2',
      ownerId: 'u1',
      toolId: 'gmail',
      operation: 'send_message',
      resourcePattern: '*',
      decision: 'allow_permanent',
      riskLevel: 'high',
      active: false, // revoked!
    },
  ];

  // Empty allowedTools => zero privileges
  assert.equal(intersectSubagentPermissions(ownerPerms, []).length, 0);
  // Requesting revoked gmail + active drive => only drive granted
  const granted = intersectSubagentPermissions(ownerPerms, ['google_drive', 'gmail']);
  assert.equal(granted.length, 1);
  assert.equal(granted[0].toolId, 'google_drive');
});

test('sanitizeResearchReport strips fabricated URLs and downgrades ungrounded facts', () => {
  const ungrounded = sanitizeResearchReport(
    'Teste',
    {
      summary: 'Resumo',
      findings: [
        {
          claim: 'Fato sem fonte real',
          kind: 'fact',
          evidence: 'inventado',
          sourceUrl: 'https://fake-hallucinated.example/123',
        },
      ],
    },
    []
  );
  assert.equal(ungrounded.findings[0].sourceUrl, undefined);
  assert.equal(ungrounded.findings[0].kind, 'hypothesis');
  assert.equal(BROWSER_AGENT_CAPABILITIES.some((c) => c.status === 'external_runtime'), true);
});

// ============================================================================
// 7. PRIVACY FIREWALL, PERMISSION SIMULATOR, ACTION PREVIEW & TIME MACHINE
// ============================================================================

test('Privacy Firewall classifies 6 tiers, redacts secrets, and blocks external secret exfiltration', () => {
  const secretText = `Minha chave é ${'sk-' + '1234567890abcdefghijklmnopqr'}`;
  assert.equal(classifyDataSensitivity(secretText).classification, 'secret');
  assert.equal(classifyDataSensitivity(`CPF: ${'123.' + '456.789-00'}`).classification, 'confidential');
  assert.equal(classifyDataSensitivity('E-mail: pessoa@dominio.com').classification, 'personal');

  const sanitized = sanitizeForModelOrExternal(secretText);
  assert.equal(sanitized.redactedCount >= 1, true);
  assert.equal(sanitized.sanitizedText.includes('sk-1234567890'), false);

  const extBlock = evaluatePrivacyFirewall({
    content: secretText,
    origin: 'user',
    purpose: 'test',
    destination: 'mcp-externo',
    destinationType: 'mcp',
  });
  assert.equal(extBlock.allowed, false);
  assert.equal(extBlock.action, 'block');
});

test('Permission Simulator evaluates Zero Trust + Firewall + Action Preview without executing', () => {
  const preview = buildActionPreview({
    toolId: 'gmail',
    operation: 'send_message',
    resource: 'fornecedor@empresa.com',
    dataAccessed: 'Corpo do e-mail',
    possibleEffects: 'Enviar mensagem externa',
    dataDestination: 'gmail',
    recipient: 'fornecedor@empresa.com',
  });
  assert.equal(preview.reversibility, 'irreversible_external');

  const policies: PolicyRecord[] = [];
  const sim = simulatePermissionScenario({
    emergencyStop: false,
    permissions: [],
    policies,
    toolId: 'gmail',
    operation: 'send_message',
    resource: 'cliente@empresa.com',
    dataDestination: 'gmail',
    riskLevel: 'high',
    recipient: 'cliente@empresa.com',
  });
  assert.equal(sim.executed, false);
  assert.equal(sim.finalDecision, 'requires_approval');
});

test('Time Machine validateSnapshotRestore strips security/permission fields and rejects irreversible snapshots', () => {
  const irreversible = validateSnapshotRestore({
    targetType: 'settings',
    targetId: 'owner_settings',
    payloadJson: '{"theme":"dark"}',
    reversible: false,
  });
  assert.equal(irreversible.ok, false);

  const tampered = validateSnapshotRestore({
    targetType: 'settings',
    targetId: 'owner_settings',
    reversible: true,
    payloadJson: JSON.stringify({
      theme: 'light',
      maxIterations: 5,
      permissions: [{ id: 'revoked', active: true }],
      policies: [],
      emergencyStop: false,
      ownerId: 'attacker',
    }),
  });
  assert.equal(tampered.ok, true);
  if (tampered.ok) {
    assert.equal(tampered.sanitizedPayload.theme, 'light');
    assert.equal('permissions' in tampered.sanitizedPayload, false);
    assert.equal('policies' in tampered.sanitizedPayload, false);
    assert.equal('emergencyStop' in tampered.sanitizedPayload, false);
    assert.equal('ownerId' in tampered.sanitizedPayload, false);
    assert.equal(tampered.strippedSecurityFields.includes('permissions'), true);
    assert.equal(tampered.strippedSecurityFields.includes('emergencyStop'), true);
  }
});
