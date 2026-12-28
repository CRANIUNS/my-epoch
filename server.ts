import 'dotenv/config';
import http from 'node:http';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import {
  ALLOWED_OWNER_EMAIL,
  createRateLimiter,
  getObservabilitySnapshot,
  recordObservabilityEvent,
  redactSecrets,
  requireOwnerAuth,
  securityHeadersMiddleware,
  verifyHeartbeatSecret,
  verifyOwnerBearerHeader,
} from './server/security';
import {
  buildAppsScriptSnippet,
  HeartbeatCoordinator,
  isWithinQuietHours,
  OPENCODE_COMPATIBILITY_MATRIX,
  parseAndValidateSkillMd,
  parseOpenCodeJsonc,
} from './server/engines/plannerEngine';
import { discoverMcpServer } from './server/engines/mcpManager';
import { EPOCH_TOOL_CATALOG } from './server/engines/toolEngine';
import {
  compileNaturalLanguagePolicy,
  compileWorkflowWithGemini,
  embedTexts,
  generateTaskPlan,
  getServerProviderStatus,
  runAgentLoop,
  runBoundedSubagentWithGemini,
  runGroundedResearchWithGemini,
  runWorkflowModelStepWithGemini,
  synthesizeSpeechWithGemini,
} from './server/engines/providerManager';
import {
  auditKnowledgeQuality,
  BROWSER_AGENT_CAPABILITIES,
  buildDeterministicReflection,
  computeVerifiableGoalProgress,
  detectGoalObstacles,
  evaluateProactivityDecision,
  evaluateWorkflowPermissions,
  findDuplicateEntities,
  runDreamConsolidation,
  shouldTriggerReflection,
} from './server/engines/cognitiveEngine';
import {
  buildActionPreview,
  evaluatePrivacyFirewall,
  simulatePermissionScenario,
  validateSnapshotRestore,
} from './server/engines/privacyFirewall';
import { validateSkillPrivilegeBoundary } from './server/engines/permissionEngine';
import { executeWorkflowDag } from './server/engines/workflowExecutor';
import {
  evaluateEnvironmentDiagnostics,
  sharedProviderVault,
} from './server/engines/providerVault';
import {
  buildGoogleEcosystemDiagnostics,
  GOOGLE_CORE_SERVICES,
  probeGoogleService,
  revokeGoogleAccessToken,
  type GoogleServiceId,
} from './server/engines/googleIntegrationLayer';
import type { InteractionStyleConfig } from './server/engines/cognitiveEngine';
import type {
  AgentLoopLimits,
  DreamCycleRecord,
  ExperienceRecord,
  GoalRecord,
  IntegrationRecord,
  KgEntityRecord,
  KgRelationRecord,
  McpServerRecord,
  MemoryRecord,
  MessageAttachment,
  PermissionRecord,
  PolicyRecord,
  RiskLevel,
  SkillRecord,
  TaskRecord,
  ToolExecutionTrace,
  WorkflowNode,
  WorkflowRecord,
} from './src/types/epoch';

const PORT = Number(process.env.PORT || 3000);
const heartbeatCoordinator = new HeartbeatCoordinator();
const recentHeartbeats: Array<{
  id: string;
  trigger: string;
  timestamp: string;
  workFound: boolean;
  llmCalled: boolean;
  summary: string;
}> = [];

async function bootstrap() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);
  app.use(express.json({ limit: '6mb' }));

  // Public health endpoint (no sensitive internals exposed)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'EPOCH',
      privateMode: true,
      timestamp: new Date().toISOString(),
    });
  });

  // ---------------------------------------------------------------------------
  // Internal Heartbeat Endpoint (Google Apps Script 5-minute Cloud Run Wakeup)
  // ---------------------------------------------------------------------------
  const pushHeartbeat = (entry: {
    id: string;
    trigger: string;
    timestamp: string;
    workFound: boolean;
    llmCalled: boolean;
    summary: string;
  }) => {
    recentHeartbeats.unshift(entry);
    if (recentHeartbeats.length > 30) recentHeartbeats.length = 30;
  };

  app.post('/api/internal/heartbeat', createRateLimiter(30, 60_000, 'heartbeat'), async (req, res) => {
    try {
      const providedSecret = req.header('x-epoch-heartbeat-secret');
      const expectedSecret = process.env.EPOCH_HEARTBEAT_SECRET;
      const authHeader = req.header('authorization');

      let authorizedVia: 'apps_script_secret' | 'owner_token' | null = null;
      if (verifyHeartbeatSecret(providedSecret, expectedSecret)) {
        authorizedVia = 'apps_script_secret';
      } else if (authHeader?.startsWith('Bearer ')) {
        const check = await verifyOwnerBearerHeader(authHeader);
        if (!check.ok) {
          res.status(check.status).json({ error: check.reason });
          return;
        }
        authorizedVia = 'owner_token';
      }

      if (!authorizedVia) {
        res.status(401).json({
          error:
            'Heartbeat não autorizado. Configure EPOCH_HEARTBEAT_SECRET nas variáveis do servidor ou execute autenticado como proprietário.',
        });
        return;
      }

      const idempotencyKey =
        req.header('x-idempotency-key') ||
        `hb-${new Date().toISOString().slice(0, 16)}`;

      const lock = heartbeatCoordinator.acquireLock(idempotencyKey);
      if (!lock.acquired) {
        res.status(200).json({
          status: 'skipped',
          reason: lock.reason,
          workFound: false,
          llmCalled: false,
        });
        return;
      }

      try {
        const body = (req.body || {}) as {
          trigger?: string;
          emergencyStop?: boolean;
          quietHoursStart?: string;
          quietHoursEnd?: string;
          pendingTasksCount?: number;
          dueSchedulesCount?: number;
          timezone?: string;
        };

        if (body.emergencyStop) {
          const entry = {
            id: idempotencyKey,
            trigger: body.trigger || authorizedVia,
            timestamp: new Date().toISOString(),
            workFound: false,
            llmCalled: false,
            summary: 'Suspenso pelo interruptor de emergência.',
          };
          pushHeartbeat(entry);
          res.json({ status: 'suspended', ...entry });
          return;
        }

        const tz = body.timezone || process.env.EPOCH_TIMEZONE || 'America/Sao_Paulo';
        if (isWithinQuietHours(new Date(), body.quietHoursStart, body.quietHoursEnd, tz)) {
          const entry = {
            id: idempotencyKey,
            trigger: body.trigger || authorizedVia,
            timestamp: new Date().toISOString(),
            workFound: false,
            llmCalled: false,
            summary: 'Dentro do horário de silêncio configurado; ciclo encerrado sem consumir modelo.',
          };
          pushHeartbeat(entry);
          res.json({ status: 'quiet_hours', ...entry });
          return;
        }

        const workFound =
          (Number(body.pendingTasksCount) || 0) > 0 || (Number(body.dueSchedulesCount) || 0) > 0;
        const proactivity = evaluateProactivityDecision({
          emergencyStop: Boolean(body.emergencyStop),
          proactivityEnabled: true,
          inQuietHours: false,
          quotaNearLimit: false,
          relevanceScore: workFound ? 0.75 : 0.1,
          urgency: workFound ? 'medium' : 'low',
          recentProactiveAlertsLastHour: 0,
          hasPermissionToAct: false,
        });

        // Zero-LLM short-circuit: never call AI models if no actual work exists
        const entry = {
          id: idempotencyKey,
          trigger: body.trigger || authorizedVia,
          timestamp: new Date().toISOString(),
          workFound,
          llmCalled: false,
          summary: workFound
            ? `Trabalho detectado (${body.pendingTasksCount || 0} tarefas, ${body.dueSchedulesCount || 0} agendamentos). Proatividade: ${proactivity.action}.`
            : 'Nenhuma tarefa pendente ou agendamento vencido. Ciclo encerrado com custo zero.',
        };
        pushHeartbeat(entry);
        recordObservabilityEvent({
          kind: 'heartbeat',
          label: `heartbeat:${entry.trigger}`,
          status: 'ok',
          detail: entry.summary,
        });

        res.json({ status: 'ok', proactivity, ...entry });
      } finally {
        heartbeatCoordinator.releaseLock();
      }
    } catch (err) {
      res.status(500).json({
        error: redactSecrets(err instanceof Error ? err.message : 'Erro interno no heartbeat.'),
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Protected Owner API Router (All routes strictly enforce EPOCH_OWNER_EMAIL)
  // ---------------------------------------------------------------------------
  const api = express.Router();
  api.use(requireOwnerAuth);
  api.use(createRateLimiter(120, 60_000, 'api_global'));

  api.get('/auth/me', (req, res) => {
    res.json({
      owner: req.owner,
      allowedEmail: ALLOWED_OWNER_EMAIL,
      sessionVerifiedAt: new Date().toISOString(),
    });
  });

  api.get('/system/capabilities', (_req, res) => {
    const envDiag = evaluateEnvironmentDiagnostics();
    res.json({
      providers: getServerProviderStatus(),
      environment: envDiag,
      tools: EPOCH_TOOL_CATALOG,
      opencodeMatrix: OPENCODE_COMPATIBILITY_MATRIX,
      browserCapabilities: BROWSER_AGENT_CAPABILITIES,
      heartbeatSecretConfigured: envDiag.heartbeatSecret.valid,
      appsScriptSnippet: buildAppsScriptSnippet(process.env.APP_URL || ''),
      recentHeartbeats: recentHeartbeats.slice(0, 15),
    });
  });

  api.get('/system/observability', (_req, res) => {
    res.json({
      ...getObservabilitySnapshot(),
      recentHeartbeats: recentHeartbeats.slice(0, 10),
    });
  });

  // Google Ecosystem Integration Layer: Diagnostics, Non-Destructive Probes & Revocation
  api.get('/google/diagnostics', async (req, res) => {
    try {
      const wsToken = req.header('x-google-access-token') || undefined;
      const diagnostics = await buildGoogleEcosystemDiagnostics(wsToken);
      res.json(diagnostics);
    } catch (err) {
      res.status(500).json({
        error: redactSecrets(
          err instanceof Error ? err.message : 'Falha ao consultar diagnóstico Google.'
        ),
      });
    }
  });

  api.post('/google/test/:serviceId', createRateLimiter(25, 60_000, 'google_test'), async (req, res) => {
    try {
      const rawId = String(req.params.serviceId || '').trim().toLowerCase();
      const wsToken = req.header('x-google-access-token') || undefined;

      if (rawId === 'all') {
        const settled = await Promise.allSettled(
          GOOGLE_CORE_SERVICES.map((svc) => probeGoogleService(svc.id, wsToken))
        );
        const results = settled
          .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof probeGoogleService>>> => r.status === 'fulfilled')
          .map((r) => r.value);
        const diagnostics = await buildGoogleEcosystemDiagnostics(wsToken);
        res.json({ results, diagnostics });
        return;
      }

      const validIds = new Set<string>(GOOGLE_CORE_SERVICES.map((s) => s.id));
      if (!validIds.has(rawId)) {
        res.status(400).json({ error: `Serviço Google inválido: ${rawId}` });
        return;
      }
      const result = await probeGoogleService(rawId as GoogleServiceId, wsToken);
      const diagnostics = await buildGoogleEcosystemDiagnostics(wsToken);
      res.json({ result, diagnostics });
    } catch (err) {
      res.status(500).json({
        error: redactSecrets(
          err instanceof Error ? err.message : 'Falha ao testar integração Google.'
        ),
      });
    }
  });

  api.post('/google/revoke', async (req, res) => {
    try {
      const wsToken = req.header('x-google-access-token') || undefined;
      const outcome = await revokeGoogleAccessToken(wsToken);
      res.json(outcome);
    } catch (err) {
      res.status(500).json({
        ok: false,
        revokedRemote: false,
        message: redactSecrets(
          err instanceof Error ? err.message : 'Falha ao revogar autorização Google.'
        ),
      });
    }
  });

  // Protected write-only backend vault for optional external AI providers
  api.get('/providers/status', (_req, res) => {
    res.json({
      providers: getServerProviderStatus(),
      environment: evaluateEnvironmentDiagnostics(),
    });
  });

  api.put('/providers/credentials/:providerId', (req, res) => {
    const providerId = String(req.params.providerId || '').trim().toLowerCase();
    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : undefined;
    const baseUrl = typeof req.body?.baseUrl === 'string' ? req.body.baseUrl : undefined;
    const clearApiKey = Boolean(req.body?.clearApiKey);
    const clearBaseUrl = Boolean(req.body?.clearBaseUrl);

    const result = sharedProviderVault.setCredential(providerId, {
      apiKey,
      baseUrl,
      clearApiKey,
      clearBaseUrl,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      provider: result.status,
      providers: getServerProviderStatus(),
    });
  });

  api.delete('/providers/credentials/:providerId', (req, res) => {
    const providerId = String(req.params.providerId || '').trim().toLowerCase();
    const result = sharedProviderVault.removeCredential(providerId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      providers: getServerProviderStatus(),
    });
  });

  // Streaming Agentic Loop via SSE
  api.post('/agent/stream', async (req, res) => {
    const rawPrompt = String(req.body?.prompt || '').trim();
    if (!rawPrompt || rawPrompt.length > 32000) {
      res.status(400).json({ error: 'Mensagem inválida ou excede o limite de 32000 caracteres.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abortController.abort();
    });

    const sendSse = (event: { type: string; payload: Record<string, unknown> }) => {
      if (res.writableEnded) return;
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n\n`);
    };

    try {
      const body = req.body as {
        prompt?: string;
        history?: Array<{ role: 'user' | 'assistant'; content: string }>;
        attachments?: MessageAttachment[];
        modelId?: string;
        providerType?: string;
        customBaseUrl?: string;
        providerAllowsSensitiveData?: boolean;
        enableWebGrounding?: boolean;
        agentsMd?: string;
        activeAgentInstructions?: string;
        interactionStyle?: Partial<InteractionStyleConfig>;
        memories?: MemoryRecord[];
        experiences?: ExperienceRecord[];
        kgEntities?: KgEntityRecord[];
        kgRelations?: KgRelationRecord[];
        goals?: GoalRecord[];
        tasks?: TaskRecord[];
        skills?: SkillRecord[];
        workflows?: WorkflowRecord[];
        integrations?: IntegrationRecord[];
        permissions?: PermissionRecord[];
        policies?: PolicyRecord[];
        mcpServers?: McpServerRecord[];
        emergencyStop?: boolean;
        limits?: AgentLoopLimits;
      };

      const prompt = rawPrompt;
      const googleAccessToken = req.header('x-google-access-token') || undefined;

      await runAgentLoop({
        prompt,
        history: Array.isArray(body.history) ? body.history : [],
        attachments: Array.isArray(body.attachments) ? body.attachments : [],
        modelId: String(body.modelId || 'gemini-helium'),
        providerType: String(body.providerType || 'gemini'),
        customBaseUrl: typeof body.customBaseUrl === 'string' ? body.customBaseUrl : undefined,
        providerAllowsSensitiveData: Boolean(body.providerAllowsSensitiveData),
        enableWebGrounding: Boolean(body.enableWebGrounding),
        agentsMd: typeof body.agentsMd === 'string' ? body.agentsMd : undefined,
        activeAgentInstructions:
          typeof body.activeAgentInstructions === 'string' ? body.activeAgentInstructions : undefined,
        interactionStyle:
          body.interactionStyle && typeof body.interactionStyle === 'object'
            ? body.interactionStyle
            : undefined,
        memories: Array.isArray(body.memories) ? body.memories : [],
        experiences: Array.isArray(body.experiences) ? body.experiences : [],
        kgEntities: Array.isArray(body.kgEntities) ? body.kgEntities : [],
        kgRelations: Array.isArray(body.kgRelations) ? body.kgRelations : [],
        goals: Array.isArray(body.goals) ? body.goals : [],
        tasks: Array.isArray(body.tasks) ? body.tasks : [],
        skills: Array.isArray(body.skills) ? body.skills : [],
        workflows: Array.isArray(body.workflows) ? body.workflows : [],
        integrations: Array.isArray(body.integrations) ? body.integrations : [],
        permissions: Array.isArray(body.permissions) ? body.permissions : [],
        policies: Array.isArray(body.policies) ? body.policies : [],
        mcpServers: Array.isArray(body.mcpServers) ? body.mcpServers : [],
        emergencyStop: Boolean(body.emergencyStop),
        limits: body.limits || {
          maxIterations: 6,
          maxToolCalls: 12,
          maxTokensPerRun: 32000,
          executionTimeoutSec: 90,
        },
        googleAccessToken,
        signal: abortController.signal,
        emit: sendSse,
      });
    } catch (err) {
      sendSse({
        type: 'error',
        payload: {
          message: redactSecrets(err instanceof Error ? err.message : 'Erro interno no Agent Core.'),
        },
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  // Planner Engine: Decompose objective into DAG steps
  api.post('/planner/decompose', async (req, res) => {
    try {
      const objective = String(req.body?.objective || '').trim();
      if (!objective || objective.length > 4000) {
        res.status(400).json({ error: 'Objetivo inválido.' });
        return;
      }
      const steps = await generateTaskPlan(objective);
      res.json({ steps });
    } catch (err) {
      res.status(500).json({
        error: redactSecrets(err instanceof Error ? err.message : 'Falha ao gerar plano.'),
      });
    }
  });

  // Privacy Center: Compile natural language policy into structured rules
  api.post('/privacy/compile-policy', async (req, res) => {
    try {
      const naturalLanguage = String(req.body?.naturalLanguage || '').trim();
      if (!naturalLanguage || naturalLanguage.length > 1000) {
        res.status(400).json({ error: 'Descreva a política em até 1000 caracteres.' });
        return;
      }
      const compiled = await compileNaturalLanguagePolicy(naturalLanguage);
      res.json(compiled);
    } catch (err) {
      res.status(500).json({
        error: redactSecrets(err instanceof Error ? err.message : 'Falha ao compilar política.'),
      });
    }
  });

  // Memory Engine: Semantic embeddings via gemini-embedding-2
  api.post('/memory/embed', async (req, res) => {
    try {
      const texts = Array.isArray(req.body?.texts)
        ? req.body.texts.filter((t: unknown): t is string => typeof t === 'string')
        : [];
      if (texts.length === 0) {
        res.status(400).json({ error: 'Forneça ao menos um texto para embedding.' });
        return;
      }
      const embeddings = await embedTexts(texts);
      res.json({ embeddings });
    } catch (err) {
      res.status(500).json({
        error: redactSecrets(err instanceof Error ? err.message : 'Falha ao gerar embeddings.'),
      });
    }
  });

  // Neural Text-to-Speech via native Gemini TTS (returns WAV base64)
  api.post('/audio/tts', createRateLimiter(20, 60_000, 'audio_tts'), async (req, res) => {
    try {
      const text = String(req.body?.text || '').trim();
      if (!text) {
        res.status(400).json({ error: 'Informe um texto para gerar o áudio.' });
        return;
      }
      const result = await synthesizeSpeechWithGemini({
        text,
        voice: req.body?.voice ? String(req.body.voice) : 'Kore',
        language: req.body?.language ? String(req.body.language) : 'pt-BR',
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: redactSecrets(err instanceof Error ? err.message : 'Falha ao sintetizar áudio.'),
      });
    }
  });

  // Skill Engine: Structural SKILL.md validation
  api.post('/skills/validate', (req, res) => {
    const markdown = String(req.body?.markdown || '').slice(0, 64_000);
    res.json(parseAndValidateSkillMd(markdown));
  });

  // Skill Privilege Boundary Check (prevents automatic privilege escalation)
  api.post('/skills/validate-privileges', (req, res) => {
    const kind =
      req.body?.kind === 'executable' || req.body?.kind === 'workflow'
        ? (req.body.kind as 'executable' | 'workflow')
        : 'instruction';
    const existingPermissions = Array.isArray(req.body?.existingPermissions)
      ? (req.body.existingPermissions as PermissionRecord[])
      : [];
    const requestedToolIds = Array.isArray(req.body?.requestedToolIds)
      ? req.body.requestedToolIds.map(String)
      : [];
    res.json(validateSkillPrivilegeBoundary(kind, existingPermissions, requestedToolIds));
  });

  // OpenCode Compatibility: Parse opencode.json / opencode.jsonc
  api.post('/opencode/parse', (req, res) => {
    const raw = String(req.body?.content || '').slice(0, 64_000);
    res.json(parseOpenCodeJsonc(raw));
  });

  // MCP Manager: Real Streamable HTTP connectivity test & discovery
  api.post('/mcp/discover', async (req, res) => {
    try {
      const endpointUrl = String(req.body?.endpointUrl || '').trim();
      if (!endpointUrl) {
        res.status(400).json({ error: 'Informe a URL HTTPS do servidor MCP.' });
        return;
      }
      const result = await discoverMcpServer(endpointUrl);
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: redactSecrets(err instanceof Error ? err.message : 'Falha na descoberta MCP.'),
        tools: [],
        resources: [],
        prompts: [],
      });
    }
  });

  // =========================================================================
  // PHASE II — COGNITIVE EVOLUTION & PRIVACY GOVERNANCE ROUTES
  // =========================================================================

  // Self-Reflection Engine: Adaptive reflection synthesis
  api.post('/cognitive/reflect', (req, res) => {
    const prompt = String(req.body?.prompt || '').trim();
    const responseText = String(req.body?.responseText || '').trim();
    const toolEvents = Array.isArray(req.body?.toolEvents)
      ? (req.body.toolEvents as ToolExecutionTrace[])
      : [];
    const iterations = Math.max(1, Number(req.body?.iterations || 1));
    const force = Boolean(req.body?.force);

    if (!prompt) {
      res.status(400).json({ error: 'Informe o objetivo/prompt da execução.' });
      return;
    }

    const gate = shouldTriggerReflection({
      prompt,
      responseText,
      toolEvents,
      iterations,
      linkedTaskOrGoal: Boolean(req.body?.taskId) || force,
    });

    if (!gate.shouldReflect && !force) {
      res.json({ skipped: true, reason: gate.reason });
      return;
    }

    const result = buildDeterministicReflection({
      prompt,
      responseText,
      toolEvents,
      iterations,
      taskId: typeof req.body?.taskId === 'string' ? req.body.taskId : undefined,
    });
    res.json({ skipped: false, reason: gate.reason, ...result });
  });

  // Dream Engine: Bounded cognitive consolidation cycle (zero-cost when empty)
  api.post('/dream/run', (req, res) => {
    const mode = (['manual', 'periodic', 'adaptive', 'idle'].includes(String(req.body?.mode))
      ? String(req.body.mode)
      : 'manual') as DreamCycleRecord['mode'];

    const result = runDreamConsolidation({
      mode,
      memories: Array.isArray(req.body?.memories) ? (req.body.memories as MemoryRecord[]) : [],
      experiences: Array.isArray(req.body?.experiences) ? (req.body.experiences as ExperienceRecord[]) : [],
      kgEntities: Array.isArray(req.body?.kgEntities) ? (req.body.kgEntities as KgEntityRecord[]) : [],
      skills: Array.isArray(req.body?.skills) ? (req.body.skills as SkillRecord[]) : [],
      limits: {
        maxTokens: Math.min(32000, Math.max(0, Number(req.body?.maxTokens || 2000))),
        maxOps: Math.min(50, Math.max(1, Number(req.body?.maxOps || 20))),
        maxDurationMs: Math.min(30000, Math.max(500, Number(req.body?.maxDurationMs || 8000))),
      },
    });

    res.json(result);
  });

  // Cognitive Knowledge Quality Audit (orphan/self-loop relations, duplicates, oversized/low-confidence memories)
  api.post('/cognitive/audit', (req, res) => {
    const memories = Array.isArray(req.body?.memories) ? (req.body.memories as MemoryRecord[]) : [];
    const kgEntities = Array.isArray(req.body?.kgEntities) ? (req.body.kgEntities as KgEntityRecord[]) : [];
    const kgRelations = Array.isArray(req.body?.kgRelations) ? (req.body.kgRelations as KgRelationRecord[]) : [];
    const goals = Array.isArray(req.body?.goals) ? (req.body.goals as GoalRecord[]) : [];
    const tasks = Array.isArray(req.body?.tasks) ? (req.body.tasks as TaskRecord[]) : [];

    const quality = auditKnowledgeQuality({ memories, kgEntities, kgRelations });
    const duplicateEntities = findDuplicateEntities(kgEntities);
    const goalHealth = goals.map((g) => ({
      goalId: g.id,
      progress: computeVerifiableGoalProgress(g, tasks),
      obstacles: detectGoalObstacles(goals).filter((o) => o.goalId === g.id),
    }));
    res.json({ quality, duplicateEntities, goalHealth });
  });

  // Workflow Engine: Compile natural language into validated DAG
  api.post('/workflows/compile', async (req, res) => {
    try {
      const naturalLanguage = String(req.body?.naturalLanguage || '').trim();
      if (!naturalLanguage || naturalLanguage.length > 2000) {
        res.status(400).json({ error: 'Descreva o workflow em até 2000 caracteres.' });
        return;
      }
      const compiled = await compileWorkflowWithGemini(naturalLanguage);
      res.json(compiled);
    } catch (err) {
      res.status(500).json({
        error: redactSecrets(err instanceof Error ? err.message : 'Falha ao compilar workflow.'),
      });
    }
  });

  // Workflow Engine: Zero Trust permission dry-run across all workflow nodes
  api.post('/workflows/check-permissions', (req, res) => {
    const name = String(req.body?.name || 'Workflow');
    const nodes = Array.isArray(req.body?.nodes) ? (req.body.nodes as WorkflowNode[]) : [];
    const report = evaluateWorkflowPermissions({
      workflow: { name, nodes },
      emergencyStop: Boolean(req.body?.emergencyStop),
      permissions: Array.isArray(req.body?.permissions) ? (req.body.permissions as PermissionRecord[]) : [],
      policies: Array.isArray(req.body?.policies) ? (req.body.policies as PolicyRecord[]) : [],
    });
    res.json(report);
  });

  // Workflow Engine: Real topological DAG execution under Zero Trust
  api.post('/workflows/execute', createRateLimiter(15, 60_000, 'workflows_execute'), async (req, res) => {
    try {
      const name = String(req.body?.name || 'Workflow');
      const nodes = Array.isArray(req.body?.nodes) ? (req.body.nodes as WorkflowNode[]) : [];
      const googleAccessToken = req.header('x-google-access-token') || undefined;
      const result = await executeWorkflowDag({
        name,
        nodes,
        variables:
          req.body?.variables && typeof req.body.variables === 'object'
            ? (req.body.variables as Record<string, string>)
            : undefined,
        emergencyStop: Boolean(req.body?.emergencyStop),
        permissions: Array.isArray(req.body?.permissions) ? (req.body.permissions as PermissionRecord[]) : [],
        policies: Array.isArray(req.body?.policies) ? (req.body.policies as PolicyRecord[]) : [],
        mcpServers: Array.isArray(req.body?.mcpServers) ? (req.body.mcpServers as McpServerRecord[]) : [],
        googleAccessToken,
        runModelStep: (node, priorOutputs) =>
          runWorkflowModelStepWithGemini(
            node,
            priorOutputs,
            typeof req.body?.modelId === 'string' ? req.body.modelId : undefined
          ),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: redactSecrets(err instanceof Error ? err.message : 'Falha ao executar workflow.'),
      });
    }
  });

  // Research Engine: Real Google Search grounded research separating fact/inference/hypothesis
  api.post('/research/run', createRateLimiter(15, 60_000, 'research_run'), async (req, res) => {
    try {
      const query = String(req.body?.query || '').trim();
      if (!query || query.length > 1500) {
        res.status(400).json({ error: 'Informe um tema ou pergunta de pesquisa válida.' });
        return;
      }
      const report = await runGroundedResearchWithGemini(query);
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: redactSecrets(err instanceof Error ? err.message : 'Falha ao executar pesquisa fundamentada.'),
      });
    }
  });

  // Multi-Agent Delegation: Bounded subagent strictly capped to owner permissions
  api.post('/agents/delegate', createRateLimiter(20, 60_000, 'agents_delegate'), async (req, res) => {
    try {
      const objective = String(req.body?.objective || '').trim();
      if (!objective || objective.length > 6000) {
        res.status(400).json({ error: 'Informe um objetivo válido para delegação.' });
        return;
      }
      const result = await runBoundedSubagentWithGemini({
        subagentName: String(req.body?.subagentName || 'Subagente Especializado').slice(0, 100),
        subagentInstructions: String(req.body?.subagentInstructions || 'Analise o objetivo de forma objetiva e verificável.'),
        objective,
        allowedTools: Array.isArray(req.body?.allowedTools)
          ? req.body.allowedTools.map(String)
          : [],
        ownerPermissions: Array.isArray(req.body?.ownerPermissions)
          ? (req.body.ownerPermissions as PermissionRecord[])
          : [],
        policies: Array.isArray(req.body?.policies) ? (req.body.policies as PolicyRecord[]) : [],
        mcpServers: Array.isArray(req.body?.mcpServers) ? (req.body.mcpServers as McpServerRecord[]) : [],
        googleAccessToken: req.header('x-google-access-token') || undefined,
        emergencyStop: Boolean(req.body?.emergencyStop),
        modelId: typeof req.body?.modelId === 'string' ? req.body.modelId : 'gemini-3.5-flash-lite',
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: redactSecrets(err instanceof Error ? err.message : 'Falha na delegação do subagente.'),
      });
    }
  });

  // Privacy Firewall: 6-tier classification & data-flow check
  api.post('/privacy/firewall-check', (req, res) => {
    const content = String(req.body?.content || '').slice(0, 100_000);
    const decision = evaluatePrivacyFirewall({
      content,
      origin: String(req.body?.origin || 'manual_inspector'),
      purpose: String(req.body?.purpose || 'Verificação manual de fluxo de dados'),
      destination: String(req.body?.destination || 'gemini:gemini-helium'),
      destinationType: (['internal_epoch', 'native_gemini', 'external_provider', 'external_tool', 'mcp', 'google_workspace'].includes(
        String(req.body?.destinationType)
      )
        ? String(req.body.destinationType)
        : 'external_provider') as 'internal_epoch' | 'native_gemini' | 'external_provider' | 'external_tool' | 'mcp' | 'google_workspace',
      providerAllowsSensitiveData: Boolean(req.body?.providerAllowsSensitiveData),
      policies: Array.isArray(req.body?.policies) ? (req.body.policies as PolicyRecord[]) : [],
    });
    res.json(decision);
  });

  // Permission Simulator: Exact Zero Trust + Privacy Firewall simulation without execution
  api.post('/privacy/simulate', (req, res) => {
    const riskRaw = String(req.body?.riskLevel || 'medium');
    const riskLevel: RiskLevel =
      riskRaw === 'low' || riskRaw === 'medium' || riskRaw === 'high' || riskRaw === 'critical'
        ? riskRaw
        : 'medium';

    const simulation = simulatePermissionScenario({
      emergencyStop: Boolean(req.body?.emergencyStop),
      permissions: Array.isArray(req.body?.permissions) ? (req.body.permissions as PermissionRecord[]) : [],
      policies: Array.isArray(req.body?.policies) ? (req.body.policies as PolicyRecord[]) : [],
      toolId: String(req.body?.toolId || 'gmail'),
      operation: String(req.body?.operation || 'send_message'),
      resource: String(req.body?.resource || '*'),
      dataDestination: String(req.body?.dataDestination || 'Destinatário externo'),
      destinationType: req.body?.destinationType,
      riskLevel,
      recipient: typeof req.body?.recipient === 'string' && req.body.recipient ? req.body.recipient : undefined,
      domain: typeof req.body?.domain === 'string' && req.body.domain ? req.body.domain : undefined,
      folder: typeof req.body?.folder === 'string' && req.body.folder ? req.body.folder : undefined,
      sensitivity: req.body?.sensitivity,
      samplePayload: typeof req.body?.samplePayload === 'string' ? req.body.samplePayload : undefined,
      triggeredByExternalContent: Boolean(req.body?.triggeredByExternalContent),
      providerAllowsSensitiveData: Boolean(req.body?.providerAllowsSensitiveData),
      simulatedHourMinute:
        typeof req.body?.simulatedHourMinute === 'string' && req.body.simulatedHourMinute
          ? req.body.simulatedHourMinute
          : undefined,
    });
    res.json(simulation);
  });

  // Action Preview builder endpoint
  api.post('/privacy/action-preview', (req, res) => {
    const preview = buildActionPreview({
      toolId: String(req.body?.toolId || 'gmail'),
      operation: String(req.body?.operation || 'send_message'),
      resource: String(req.body?.resource || '*'),
      dataAccessed: String(req.body?.dataAccessed || 'Recurso selecionado'),
      possibleEffects: String(req.body?.possibleEffects || 'Operação externa'),
      dataDestination: String(req.body?.dataDestination || 'Destino configurado'),
      contentPreview: typeof req.body?.contentPreview === 'string' ? req.body.contentPreview : undefined,
      recipient: typeof req.body?.recipient === 'string' ? req.body.recipient : undefined,
    });
    res.json(preview);
  });

  // Time Machine Snapshot Validation Guard
  api.post('/privacy/validate-snapshot', (req, res) => {
    const snapshot = {
      targetType: String(req.body?.targetType || 'settings') as 'memory' | 'skill' | 'settings' | 'workflow' | 'goal',
      targetId: String(req.body?.targetId || ''),
      payloadJson: String(req.body?.payloadJson || '').slice(0, 100_000),
      reversible: Boolean(req.body?.reversible),
    };
    const result = validateSnapshotRestore(snapshot);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  // Return JSON 404 for unknown /api/* routes (never fall through to SPA index.html)
  api.use((_req, res) => {
    res.status(404).json({ error: 'Rota API não encontrada.' });
  });

  app.use('/api', api);

  // Also ensure unauthenticated unknown /api/* paths return JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Rota API não encontrada.' });
  });

  // Express JSON error handler (malformed JSON / 413 payload too large / unexpected throws)
  app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.type === 'entity.too.large' ? 413 : typeof err.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
    const msg =
      status === 413
        ? 'Payload excede o limite permitido (6 MB).'
        : status === 400
          ? 'Corpo JSON inválido.'
          : redactSecrets(err.message || 'Erro interno do servidor.');
    recordObservabilityEvent({
      kind: 'error',
      label: `http_${status}`,
      status: 'failed',
      detail: msg,
    });
    res.status(status).json({ error: msg });
  });

  // Mount Vite middleware in dev (dynamic import so prod never bundles/loads Vite), or serve static dist/ in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !disableHmr,
        ws: disableHmr ? false : undefined,
      },
      appType: 'spa',
    });

    // In HMR-disabled middleware mode, Vite 8's default /@vite/client still opens a
    // WebSocket to port 24678 / Cloud Run proxy and emits console errors. Serve a
    // minimal compatible client module that supports CSS updates & hot context no-ops
    // without opening any WebSocket.
    const NO_WS_VITE_CLIENT = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const data = {};
  return {
    data,
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`;

    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript; charset=utf-8').send(NO_WS_VITE_CLIENT);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    const diag = evaluateEnvironmentDiagnostics();
    console.log(`EPOCH server listening on http://0.0.0.0:${PORT}`);
    console.log(
      `[EPOCH Env] Owner: ${diag.ownerEmail.activeEmail} (${diag.ownerEmail.configuredInEnv ? 'env' : 'default'}) | Heartbeat secret: ${diag.heartbeatSecret.valid ? 'configured' : 'missing/pending'} | Gemini AI Studio native: ${diag.geminiNative.configured ? 'ready' : 'unavailable'}`
    );
  });
}

bootstrap().catch((err) => {
  console.error('Fatal EPOCH startup error:', err);
  process.exit(1);
});
