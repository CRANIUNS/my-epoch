import { getFreshIdToken, getWorkspaceAccessToken } from './firebase';
import type {
  ActionPreviewPayload,
  AgentLoopLimits,
  AgentStreamEvent,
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
  PlanStep,
  PolicyConditions,
  PolicyRecord,
  PrivacyClassification,
  ResearchReport,
  RiskLevel,
  SkillRecord,
  TaskRecord,
  ToolExecutionTrace,
  WorkflowNode,
  WorkflowRecord,
} from '../types/epoch';
import type { InteractionStylePreferences } from '../utils/uiExperience';
import type { BackendObservabilityCounters } from '../utils/maturityMetrics';

async function authHeaders(includeWorkspaceToken = false): Promise<Record<string, string>> {
  const idToken = await getFreshIdToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
  if (includeWorkspaceToken) {
    const wsToken = getWorkspaceAccessToken();
    if (wsToken) headers['X-Google-Access-Token'] = wsToken;
  }
  return headers;
}

/**
 * Safely reads response body checking `res.ok` before assuming JSON (prevents SyntaxError on HTML/text 413/429/502).
 */
async function parseApiJson<T>(res: Response, fallbackMessage: string): Promise<T> {
  const text = await res.text().catch(() => '');
  let parsed: Record<string, unknown> | null = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    const errMsg =
      (parsed && typeof parsed.error === 'string' && parsed.error) ||
      (text && text.length < 240 ? text : '') ||
      `${fallbackMessage} (HTTP ${res.status})`;
    throw new Error(errMsg);
  }
  if (parsed === null) {
    throw new Error(`${fallbackMessage}: resposta não JSON do servidor.`);
  }
  return parsed as T;
}

function processSseBlock(part: string, onEvent: (event: AgentStreamEvent) => void): void {
  const lines = part.split('\n');
  let eventType = 'message';
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith('event:')) eventType = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  const dataStr = dataLines.join('\n').trim();
  if (!dataStr) return;
  try {
    const payload = JSON.parse(dataStr) as Record<string, unknown>;
    onEvent({ type: eventType as AgentStreamEvent['type'], payload });
  } catch {
    // Ignore malformed partial SSE frame
  }
}

export async function verifyBackendSession() {
  const res = await fetch('/api/auth/me', { headers: await authHeaders() });
  return parseApiJson<{
    owner: { uid: string; googleSub: string; email: string; emailVerified: boolean; name: string };
    allowedEmail: string;
    sessionVerifiedAt: string;
  }>(res, 'Falha na autenticação do backend.');
}

export interface SystemCapabilitiesResponse {
  providers: Record<
    string,
    {
      id?: string;
      label?: string;
      configured: boolean;
      enabled: boolean;
      source: 'native_aistudio' | 'backend_vault' | 'server_env' | 'unconfigured';
      maskedKeyHint?: string;
      baseUrl?: string;
      defaultModel?: string;
      requiresApiKey?: boolean;
      requiresBaseUrl?: boolean;
    }
  >;
  environment?: {
    ownerEmail: {
      required: true;
      configuredInEnv: boolean;
      activeEmail: string;
      valid: boolean;
    };
    heartbeatSecret: {
      required: true;
      configured: boolean;
      valid: boolean;
      message: string;
    };
    geminiNative: {
      defaultProvider: true;
      configured: boolean;
      source: 'native_aistudio' | 'unconfigured';
    };
  };
  opencodeMatrix: Array<{
    feature: string;
    status: 'native' | 'partial' | 'adapted' | 'external_runtime' | 'not_implemented';
    notes: string;
  }>;
  browserCapabilities?: Array<{
    capability: string;
    status: 'native' | 'external_runtime' | 'blocked_by_policy';
    details: string;
  }>;
  heartbeatSecretConfigured: boolean;
  appsScriptSnippet: string;
  recentHeartbeats: Array<{
    id: string;
    trigger: string;
    timestamp: string;
    workFound: boolean;
    llmCalled: boolean;
    summary: string;
  }>;
}

export async function fetchSystemCapabilities() {
  const res = await fetch('/api/system/capabilities', { headers: await authHeaders() });
  return parseApiJson<SystemCapabilitiesResponse>(res, 'Falha ao carregar capacidades do servidor.');
}

export async function fetchSystemObservability() {
  const res = await fetch('/api/system/observability', { headers: await authHeaders() });
  return parseApiJson<{
    uptimeSeconds: number;
    startedAt: string;
    counters: BackendObservabilityCounters;
    recentEvents: Array<{
      id: string;
      ts: string;
      runId?: string;
      kind: string;
      label: string;
      status: string;
      durationMs?: number;
      detail?: string;
    }>;
    recentHeartbeats: Array<{
      id: string;
      trigger: string;
      timestamp: string;
      workFound: boolean;
      llmCalled: boolean;
      summary: string;
    }>;
  }>(res, 'Falha ao carregar observabilidade do servidor.');
}

export async function streamAgentRun(
  body: {
    prompt: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    attachments?: MessageAttachment[];
    modelId: string;
    providerType: string;
    customBaseUrl?: string;
    providerAllowsSensitiveData?: boolean;
    enableWebGrounding?: boolean;
    agentsMd?: string;
    activeAgentInstructions?: string;
    interactionStyle?: Partial<InteractionStylePreferences>;
    memories: MemoryRecord[];
    experiences?: ExperienceRecord[];
    kgEntities?: KgEntityRecord[];
    kgRelations?: KgRelationRecord[];
    goals?: GoalRecord[];
    tasks?: TaskRecord[];
    skills: SkillRecord[];
    workflows?: WorkflowRecord[];
    integrations?: IntegrationRecord[];
    permissions: PermissionRecord[];
    policies: PolicyRecord[];
    mcpServers: McpServerRecord[];
    emergencyStop: boolean;
    limits: AgentLoopLimits;
  },
  onEvent: (event: AgentStreamEvent) => void,
  signal: AbortSignal
): Promise<void> {
  const res = await fetch('/api/agent/stream', {
    method: 'POST',
    headers: await authHeaders(true),
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => 'Erro no stream do agente.');
    try {
      const parsed = JSON.parse(errText) as { error?: string };
      throw new Error(parsed.error || errText);
    } catch (e) {
      if (e instanceof Error && e.message !== errText) throw e;
      throw new Error(errText || `Erro HTTP ${res.status} no stream do agente.`);
    }
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';
      for (const part of parts) {
        processSseBlock(part, onEvent);
      }
    }
    if (done) break;
  }

  // Flush final SSE frame even if stream ended without trailing \n\n
  if (buffer.trim()) {
    processSseBlock(buffer, onEvent);
  }
}

export async function decomposeTaskPlan(objective: string): Promise<PlanStep[]> {
  const res = await fetch('/api/planner/decompose', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ objective }),
  });
  const data = await parseApiJson<{ steps: PlanStep[] }>(res, 'Falha ao decompor plano.');
  return data.steps;
}

export async function compilePolicyFromNaturalLanguage(naturalLanguage: string): Promise<{
  name: string;
  scope: 'global' | 'tool' | 'provider';
  targetId: string;
  effect: 'allow' | 'deny' | 'require_approval';
  rules: PolicyConditions;
}> {
  const res = await fetch('/api/privacy/compile-policy', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ naturalLanguage }),
  });
  return parseApiJson(res, 'Falha ao compilar política.');
}

export async function embedMemoryTexts(texts: string[]): Promise<number[][]> {
  const res = await fetch('/api/memory/embed', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ texts }),
  });
  const data = await parseApiJson<{ embeddings: number[][] }>(res, 'Falha ao gerar embeddings.');
  return data.embeddings;
}

export async function validateSkillMarkdownApi(markdown: string) {
  const res = await fetch('/api/skills/validate', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ markdown }),
  });
  return parseApiJson<{
    valid: boolean;
    errors: string[];
    name: string;
    slug: string;
    description: string;
    kind: 'instruction' | 'workflow' | 'executable';
    requiredPermissions: string[];
    hasExecutableBlocks: boolean;
  }>(res, 'Falha ao validar SKILL.md.');
}

export async function validateSkillPrivilegesApi(params: {
  kind: 'instruction' | 'workflow' | 'executable';
  existingPermissions: PermissionRecord[];
  requestedToolIds: string[];
}) {
  const res = await fetch('/api/skills/validate-privileges', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(params),
  });
  return parseApiJson<{
    requiresApproval: boolean;
    missingPermissions: string[];
    reason: string;
  }>(res, 'Falha ao validar privilégios da skill.');
}

export async function parseOpenCodeConfigApi(content: string) {
  const res = await fetch('/api/opencode/parse', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ content }),
  });
  return parseApiJson<{
    ok: boolean;
    error?: string;
    model?: string;
    instructions: string[];
    mcpServers: Array<{ name: string; transport: 'streamable_http' | 'stdio_unavailable'; endpointUrl: string }>;
    agents: Array<{ name: string; description: string; model?: string; prompt?: string }>;
  }>(res, 'Falha ao analisar opencode.jsonc.');
}

export async function discoverRemoteMcp(endpointUrl: string) {
  const res = await fetch('/api/mcp/discover', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ endpointUrl }),
  });
  return parseApiJson<{
    ok: boolean;
    error?: string;
    sessionId?: string;
    serverInfo?: { name?: string; version?: string };
    tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>;
    resources: Array<{ uri: string; name: string; mimeType?: string }>;
    prompts: Array<{ name: string; description?: string }>;
  }>(res, 'Falha na descoberta MCP.');
}

export async function triggerManualHeartbeat(params: {
  emergencyStop: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  pendingTasksCount: number;
  dueSchedulesCount: number;
}) {
  const res = await fetch('/api/internal/heartbeat', {
    method: 'POST',
    headers: {
      ...(await authHeaders()),
      'X-Idempotency-Key': `manual-${Date.now()}`,
    },
    body: JSON.stringify({ trigger: 'manual_owner', ...params }),
  });
  return parseApiJson<{ status?: string; summary?: string }>(res, 'Falha ao acionar heartbeat.');
}

export async function saveBackendProviderCredentials(
  providerId: string,
  payload: { apiKey?: string; baseUrl?: string; clearApiKey?: boolean; clearBaseUrl?: boolean }
) {
  const res = await fetch(`/api/providers/credentials/${encodeURIComponent(providerId)}`, {
    method: 'PUT',
    headers: await authHeaders(),
    body: JSON.stringify(payload),
  });
  return parseApiJson<Record<string, unknown>>(res, 'Falha ao salvar credenciais no backend.');
}

export async function deleteBackendProviderCredentials(providerId: string) {
  const res = await fetch(`/api/providers/credentials/${encodeURIComponent(providerId)}`, {
    method: 'DELETE',
    headers: await authHeaders(),
  });
  return parseApiJson<Record<string, unknown>>(res, 'Falha ao remover credenciais do provedor.');
}

export async function synthesizeSpeech(
  text: string,
  voice = 'Kore',
  language = 'pt-BR'
): Promise<{ audioBase64: string; mimeType: string; voice: string; model: string }> {
  const res = await fetch('/api/audio/tts', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ text, voice, language }),
  });
  return parseApiJson(res, 'Falha ao gerar áudio da mensagem.');
}

// ============================================================================
// PHASE II — COGNITIVE EVOLUTION & GOVERNANCE API WRAPPERS
// ============================================================================

export async function runDreamCycleApi(params: {
  mode: DreamCycleRecord['mode'];
  memories: MemoryRecord[];
  experiences: ExperienceRecord[];
  kgEntities: KgEntityRecord[];
  skills: SkillRecord[];
  maxTokens?: number;
  maxOps?: number;
  maxDurationMs?: number;
}) {
  const res = await fetch('/api/dream/run', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(params),
  });
  return parseApiJson<{
    record: Omit<DreamCycleRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
    memoriesToArchive: string[];
    contradictionPairs: Array<{ memoryAId: string; memoryBId: string; reason: string }>;
    proposedEntities: Array<{
      name: string;
      normalizedName: string;
      entityType: KgEntityRecord['entityType'];
      summary: string;
      evidence: string;
    }>;
    proposedRelations: Array<{
      sourceName: string;
      targetName: string;
      relationType: KgRelationRecord['relationType'];
      label: string;
      evidence: string;
    }>;
    proposedSkills: Array<{
      slug: string;
      name: string;
      description: string;
      markdown: string;
    }>;
  }>(res, 'Falha ao executar Dream Engine.');
}

export async function auditCognitiveQualityApi(params: {
  memories: MemoryRecord[];
  kgEntities: KgEntityRecord[];
  kgRelations: KgRelationRecord[];
  goals: GoalRecord[];
  tasks: TaskRecord[];
}) {
  const res = await fetch('/api/cognitive/audit', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(params),
  });
  return parseApiJson<{
    quality: {
      oversizedMemoryIds: string[];
      lowConfidenceUnconfirmedIds: string[];
      inconsistentRelationIds: string[];
    };
    duplicateEntities: Array<{ normalizedName: string; ids: string[] }>;
    goalHealth: Array<{
      goalId: string;
      progress: number;
      obstacles: string[];
    }>;
  }>(res, 'Falha ao auditar qualidade cognitiva.');
}

export async function compileWorkflowApi(naturalLanguage: string) {
  const res = await fetch('/api/workflows/compile', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ naturalLanguage }),
  });
  return parseApiJson<{
    name: string;
    description: string;
    triggerType: 'manual' | 'schedule' | 'event';
    nodes: WorkflowNode[];
    validation: { valid: boolean; errors: string[] };
  }>(res, 'Falha ao compilar workflow.');
}

export async function checkWorkflowPermissionsApi(params: {
  name: string;
  nodes: WorkflowNode[];
  emergencyStop: boolean;
  permissions: PermissionRecord[];
  policies: PolicyRecord[];
}) {
  const res = await fetch('/api/workflows/check-permissions', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(params),
  });
  return parseApiJson<{
    allAllowed: boolean;
    nodeResults: Array<{
      nodeId: string;
      label: string;
      kind: WorkflowNode['kind'];
      status: 'ready' | 'allowed' | 'requires_approval' | 'denied';
      reason: string;
    }>;
  }>(res, 'Falha ao validar permissões do workflow.');
}

export async function executeWorkflowApi(params: {
  name: string;
  nodes: WorkflowNode[];
  variables?: Record<string, string>;
  emergencyStop: boolean;
  permissions: PermissionRecord[];
  policies: PolicyRecord[];
  mcpServers: McpServerRecord[];
}) {
  const res = await fetch('/api/workflows/execute', {
    method: 'POST',
    headers: await authHeaders(true),
    body: JSON.stringify(params),
  });
  return parseApiJson<{
    workflowName: string;
    status: 'completed' | 'awaiting_permission' | 'failed';
    stepsExecuted: number;
    traces: Array<{
      nodeId: string;
      label: string;
      kind: WorkflowNode['kind'];
      status: string;
      summary: string;
      durationMs: number;
      outputPreview?: string;
    }>;
    pendingPermissionNodeId?: string;
    pendingPermissionRequest?: Record<string, unknown>;
    error?: string;
  }>(res, 'Falha ao executar workflow.');
}

export async function runGroundedResearchApi(query: string): Promise<ResearchReport> {
  const res = await fetch('/api/research/run', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ query }),
  });
  return parseApiJson<ResearchReport>(res, 'Falha ao executar pesquisa fundamentada.');
}

export async function delegateToSubagentApi(params: {
  subagentName: string;
  subagentInstructions: string;
  objective: string;
  allowedTools?: string[];
  ownerPermissions: PermissionRecord[];
  policies?: PolicyRecord[];
  mcpServers?: McpServerRecord[];
  emergencyStop?: boolean;
  modelId?: string;
}) {
  const res = await fetch('/api/agents/delegate', {
    method: 'POST',
    headers: await authHeaders(true),
    body: JSON.stringify(params),
  });
  return parseApiJson<{
    subagentName: string;
    effectivePermissionCount: number;
    effectivePermissions: string[];
    toolEvents: ToolExecutionTrace[];
    output: string;
    estimatedTokens: number;
    redactedSecretsCount: number;
  }>(res, 'Falha ao delegar tarefa ao subagente.');
}

export async function checkPrivacyFirewallApi(params: {
  content: string;
  origin: string;
  purpose: string;
  destination: string;
  destinationType: 'internal_epoch' | 'native_gemini' | 'external_provider' | 'external_tool' | 'mcp' | 'google_workspace';
  providerAllowsSensitiveData?: boolean;
  policies?: PolicyRecord[];
}) {
  const res = await fetch('/api/privacy/firewall-check', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(params),
  });
  return parseApiJson<{
    allowed: boolean;
    action: 'allow' | 'redact_and_allow' | 'require_approval' | 'block';
    classification: PrivacyClassification;
    reasons: string[];
    sanitizedPreview?: string;
    blockedByRule?: string;
  }>(res, 'Falha ao consultar Privacy Firewall.');
}

export async function simulatePermissionApi(params: {
  emergencyStop: boolean;
  permissions: PermissionRecord[];
  policies: PolicyRecord[];
  toolId: string;
  operation: string;
  resource: string;
  dataDestination: string;
  destinationType?: 'internal_epoch' | 'native_gemini' | 'external_provider' | 'external_tool' | 'mcp' | 'google_workspace';
  riskLevel: RiskLevel;
  recipient?: string;
  domain?: string;
  folder?: string;
  sensitivity?: 'low' | 'medium' | 'high';
  samplePayload?: string;
  triggeredByExternalContent?: boolean;
  providerAllowsSensitiveData?: boolean;
  simulatedHourMinute?: string;
}) {
  const res = await fetch('/api/privacy/simulate', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(params),
  });
  return parseApiJson<{
    finalDecision: 'allowed' | 'requires_approval' | 'denied';
    permissionResult: { allowed: boolean; reason: string; deniedPermanently?: boolean };
    firewallResult: {
      allowed: boolean;
      action: string;
      classification: PrivacyClassification;
      reasons: string[];
    };
    actionPreview: ActionPreviewPayload;
    explanation: string;
    executed: false;
  }>(res, 'Falha no Simulador de Permissões.');
}

export async function validateSnapshotRestoreApi(params: {
  targetType: 'memory' | 'skill' | 'settings' | 'workflow' | 'goal';
  targetId: string;
  payloadJson: string;
  reversible: boolean;
}) {
  const res = await fetch('/api/privacy/validate-snapshot', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(params),
  });
  return parseApiJson<{
    ok: true;
    sanitizedPayload: Record<string, unknown>;
    strippedSecurityFields: string[];
  }>(res, 'Snapshot inválido para restauração.');
}

// ============================================================================
// GOOGLE ECOSYSTEM INTEGRATION LAYER — DIAGNOSTICS, PROBES & REVOCATION
// ============================================================================

export type GoogleDiagnosticStatus =
  | 'not_configured'
  | 'api_disabled'
  | 'unauthorized'
  | 'partially_authorized'
  | 'token_expired'
  | 'operational'
  | 'temporarily_unavailable'
  | 'quota_exceeded'
  | 'implementation_error';

export interface GoogleServiceDiagnosticItem {
  id: string;
  name: string;
  category: 'workspace_oauth' | 'ai_native' | 'cloud_infra';
  googleApiName: string;
  status: GoogleDiagnosticStatus;
  statusLabel: string;
  requiredScopes: string[];
  grantedScopes: string[];
  missingScopes: string[];
  agentTools: string[];
  lastTestedAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  lastLatencyMs?: number;
  ownerActionRequired: boolean;
  ownerActionHint?: string;
  tokenSource?: 'session_oauth' | 'server_offline_refresh' | 'native_env' | 'firebase_config' | 'none';
  freeTierNotes: string;
}

export interface GoogleEcosystemDiagnosticsResponse {
  generatedAt: string;
  projectId: string;
  firestoreDatabaseId: string;
  oauthClientConfigured: boolean;
  sessionTokenPresent: boolean;
  sessionTokenValid: boolean | null;
  sessionTokenExpiresInSec: number | null;
  sessionGrantedScopes: string[];
  offlineRefreshMode: {
    configured: boolean;
    active: boolean;
    testingModeSevenDayWarning: string;
    lastError?: string;
  };
  services: GoogleServiceDiagnosticItem[];
  evaluatedExtraServices: Array<{
    id: string;
    name: string;
    googleApiName: string;
    feasibility: 'feasible_on_demand' | 'limited_free_tier' | 'restricted_or_paid';
    implemented: false;
    freeTierCompatible: boolean;
    reason: string;
    requirements: string;
  }>;
  externalSetupChecklist: Array<{
    id: string;
    console: string;
    path: string;
    apiOrResource: string;
    expectedConfig: string;
    reason: string;
    envVar?: string;
    validationProcedure: string;
  }>;
}

export async function fetchGoogleDiagnostics(): Promise<GoogleEcosystemDiagnosticsResponse> {
  const res = await fetch('/api/google/diagnostics', {
    headers: await authHeaders(true),
  });
  return parseApiJson<GoogleEcosystemDiagnosticsResponse>(
    res,
    'Falha ao consultar diagnóstico das integrações Google.'
  );
}

export async function testGoogleServiceApi(serviceId: string): Promise<{
  result?: GoogleServiceDiagnosticItem;
  results?: GoogleServiceDiagnosticItem[];
  diagnostics: GoogleEcosystemDiagnosticsResponse;
}> {
  const res = await fetch(`/api/google/test/${encodeURIComponent(serviceId)}`, {
    method: 'POST',
    headers: await authHeaders(true),
  });
  return parseApiJson(res, `Falha ao testar integração Google (${serviceId}).`);
}

export async function revokeGoogleOAuthApi(): Promise<{
  ok: boolean;
  revokedRemote: boolean;
  message: string;
}> {
  const res = await fetch('/api/google/revoke', {
    method: 'POST',
    headers: await authHeaders(true),
  });
  return parseApiJson(res, 'Falha ao revogar autorização Google.');
}

