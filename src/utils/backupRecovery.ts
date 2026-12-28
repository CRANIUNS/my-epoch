import type {
  AgentProfileRecord,
  AuditLogRecord,
  CognitiveEventRecord,
  ConversationRecord,
  DataLineageRecord,
  DreamCycleRecord,
  ExperienceRecord,
  GoalRecord,
  IntegrationRecord,
  KgEntityRecord,
  KgRelationRecord,
  McpServerRecord,
  MemoryRecord,
  MessageRecord,
  ProviderConfigRecord,
  ReflectionRecord,
  ScheduleRecord,
  SkillRecord,
  StateSnapshotRecord,
  TaskRecord,
  UserSettingsRecord,
  WorkflowRecord,
  WorkspaceFileRecord,
} from '../types/epoch';
import type { UiPreferences } from './uiExperience';

export const BACKUP_SCHEMA_VERSION = 'epoch-backup-v1' as const;

export interface EpochBackupDatasets {
  conversations: ConversationRecord[];
  messages?: MessageRecord[];
  memories: MemoryRecord[];
  experiences: ExperienceRecord[];
  reflections?: ReflectionRecord[];
  skills: SkillRecord[];
  agents?: AgentProfileRecord[];
  workflows: WorkflowRecord[];
  goals: GoalRecord[];
  integrations?: IntegrationRecord[];
  mcpServers?: McpServerRecord[];
  providers?: ProviderConfigRecord[];
  settings: Partial<UserSettingsRecord> | null;
  uiPreferences?: UiPreferences;
  knowledgeGraph: {
    entities: KgEntityRecord[];
    relations: KgRelationRecord[];
  };
  activityHistory: {
    tasks: TaskRecord[];
    schedules: ScheduleRecord[];
    auditLogs: AuditLogRecord[];
    cognitiveTimeline: CognitiveEventRecord[];
    dreamCycles: DreamCycleRecord[];
    dataLineage?: DataLineageRecord[];
    stateSnapshots?: StateSnapshotRecord[];
  };
  artifacts: WorkspaceFileRecord[];
}

export interface EpochBackupBundle {
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  system: 'EPOCH';
  exportedAt: string;
  credentialsExcluded: true;
  permissionsExcluded: true;
  checksumSha256: string;
  counts: Record<string, number>;
  datasets: EpochBackupDatasets;
}

const FORBIDDEN_CREDENTIAL_KEYS_LOWER = new Set([
  'apikey',
  'api_key',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'idtoken',
  'id_token',
  'secret',
  'clientsecret',
  'client_secret',
  'password',
  'passwd',
  'privatekey',
  'private_key',
  'authorization',
  'googleaccesstoken',
  'permissions',
  'policies',
  'emergencystop',
  'emergencystopactive',
]);

const SECRET_VALUE_RX = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi,
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /ya29\.[0-9A-Za-z\-_]+/g,
  /\b(?:sk-ant-[0-9A-Za-z\-_]{12,}|sk-or-v1-[0-9A-Za-z\-_]{12,}|sk-proj-[0-9A-Za-z\-_]{12,}|sk-[0-9A-Za-z\-_]{16,})\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z_]{20,}\b/g,
  /\bgithub_pat_[0-9A-Za-z_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9\-_]{12,}\.[A-Za-z0-9\-_]{12,}\.[A-Za-z0-9\-_]{10,}\b/g,
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
];

function redactStringValue(val: string): string {
  let out = val;
  for (const rx of SECRET_VALUE_RX) {
    rx.lastIndex = 0;
    out = out.replace(rx, '[REDACTED_CREDENTIAL]');
  }
  return out;
}

/**
 * Recursively strips credential keys (case-insensitive), security grants, and secret tokens.
 * Also converts Firestore Timestamp-like objects into ISO strings so backups stay pure JSON.
 */
export function stripCredentialsAndSecrets<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactStringValue(value) as unknown as T;
  if (Array.isArray(value)) {
    return value.map((item) => stripCredentialsAndSecrets(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const maybeTs = value as { toDate?: () => Date; seconds?: number };
    if (typeof maybeTs.toDate === 'function') {
      try {
        return maybeTs.toDate().toISOString() as unknown as T;
      } catch {
        // fall through
      }
    }
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (FORBIDDEN_CREDENTIAL_KEYS_LOWER.has(k.toLowerCase())) continue;
      clean[k] = stripCredentialsAndSecrets(v);
    }
    return clean as T;
  }
  return value;
}

/**
 * Deterministic JSON serializer matching JSON.stringify's omission of `undefined` object properties.
 */
function canonicalStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalStringify(item))).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

export async function computeSha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error(
    'SubtleCrypto (SHA-256) indisponível neste contexto. Utilize HTTPS ou localhost para gerar/verificar backups íntegros.'
  );
}

/**
 * Builds a complete, interoperable, integrity-verified JSON backup covering all EPOCH domains
 * while strictly excluding credentials, OAuth tokens, and active permission grants.
 */
export async function createEpochBackupBundle(
  rawDatasets: EpochBackupDatasets
): Promise<EpochBackupBundle> {
  const sanitized = stripCredentialsAndSecrets(rawDatasets);
  const counts: Record<string, number> = {
    conversations: sanitized.conversations.length,
    messages: sanitized.messages?.length ?? 0,
    memories: sanitized.memories.length,
    experiences: sanitized.experiences.length,
    reflections: sanitized.reflections?.length ?? 0,
    skills: sanitized.skills.length,
    agents: sanitized.agents?.length ?? 0,
    workflows: sanitized.workflows.length,
    goals: sanitized.goals.length,
    integrations: sanitized.integrations?.length ?? 0,
    mcpServers: sanitized.mcpServers?.length ?? 0,
    providers: sanitized.providers?.length ?? 0,
    kgEntities: sanitized.knowledgeGraph.entities.length,
    kgRelations: sanitized.knowledgeGraph.relations.length,
    tasks: sanitized.activityHistory.tasks.length,
    schedules: sanitized.activityHistory.schedules.length,
    auditLogs: sanitized.activityHistory.auditLogs.length,
    artifacts: sanitized.artifacts.length,
  };

  const checksumSha256 = await computeSha256Hex(canonicalStringify(sanitized));

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    system: 'EPOCH',
    exportedAt: new Date().toISOString(),
    credentialsExcluded: true,
    permissionsExcluded: true,
    checksumSha256,
    counts,
    datasets: sanitized,
  };
}

export interface BackupValidationResult {
  valid: boolean;
  errors: string[];
  bundle?: EpochBackupBundle;
  summary?: string;
}

/**
 * Validates JSON structure, schema version, required datasets, and SHA-256 integrity checksum.
 */
export async function validateBackupBundle(rawJson: string): Promise<BackupValidationResult> {
  const errors: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { valid: false, errors: ['Arquivo JSON inválido ou corrompido.'] };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, errors: ['Estrutura raiz do backup inválida.'] };
  }

  const obj = parsed as Partial<EpochBackupBundle>;
  if (obj.system !== 'EPOCH' || obj.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    errors.push(`Versão de schema não suportada (esperado ${BACKUP_SCHEMA_VERSION}).`);
  }

  const ds = obj.datasets;
  if (!ds || typeof ds !== 'object') {
    errors.push('Objeto datasets ausente no backup.');
    return { valid: false, errors };
  }

  if (!Array.isArray(ds.memories)) errors.push('Lista de memórias inválida.');
  if (!Array.isArray(ds.skills)) errors.push('Lista de skills inválida.');
  if (!Array.isArray(ds.workflows)) errors.push('Lista de workflows inválida.');
  if (!Array.isArray(ds.goals)) errors.push('Lista de objetivos inválida.');
  if (!Array.isArray(ds.artifacts)) errors.push('Lista de artefatos inválida.');
  if (!ds.knowledgeGraph || !Array.isArray(ds.knowledgeGraph.entities)) {
    errors.push('Grafo de conhecimento inválido.');
  }

  if (typeof obj.checksumSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(obj.checksumSha256)) {
    errors.push('Checksum SHA-256 ausente ou malformado.');
  } else {
    try {
      const recomputed = await computeSha256Hex(canonicalStringify(ds));
      if (recomputed !== obj.checksumSha256.toLowerCase()) {
        errors.push('Falha de integridade: o checksum SHA-256 não corresponde ao conteúdo do arquivo (possível corrupção ou adulteração).');
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Falha ao verificar SHA-256.');
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const bundle = obj as EpochBackupBundle;
  const exportDate = typeof bundle.exportedAt === 'string' && bundle.exportedAt.length >= 10
    ? bundle.exportedAt.slice(0, 10)
    : 'data desconhecida';
  return {
    valid: true,
    errors: [],
    bundle,
    summary: `Backup íntegro (${exportDate}): ${bundle.datasets.memories.length} memórias, ${bundle.datasets.skills.length} skills, ${bundle.datasets.goals.length} objetivos, ${bundle.datasets.workflows.length} workflows e ${bundle.datasets.artifacts.length} artefatos.`,
  };
}

const VALID_RETENTION_POLICIES = new Set<MemoryRecord['retentionPolicy']>(['session', '30d', '1y', 'permanent']);

/**
 * Produces a strictly safe restore payload:
 * - Strips any credentials, tokens, permissions, policies, or emergencyStop overrides
 * - Restoring NEVER reactivates revoked permissions or bypasses Zero Trust!
 */
export function buildSafeRestorePayload(bundle: EpochBackupBundle): {
  safeSettingsPatch: Partial<UserSettingsRecord>;
  uiPreferences?: UiPreferences;
  memoriesToRestore: Array<Pick<MemoryRecord, 'category' | 'title' | 'content' | 'sensitivity' | 'confirmed' | 'relevance' | 'confidence' | 'tags' | 'retentionPolicy'>>;
  skillsToRestore: Array<Pick<SkillRecord, 'name' | 'slug' | 'description' | 'kind' | 'markdown'>>;
  goalsToRestore: Array<Pick<GoalRecord, 'title' | 'description' | 'horizon' | 'priority' | 'completionCriteria' | 'deadline' | 'milestones'>>;
  artifactsToRestore: Array<Pick<WorkspaceFileRecord, 'path' | 'name' | 'mimeType' | 'sizeBytes' | 'contentPreview' | 'storageLocation'>>;
  skippedSecurityFields: string[];
  truncationWarnings: string[];
} {
  const skippedSecurityFields = ['permissions', 'policies', 'emergencyStop', 'credentials', 'oauthTokens'];
  const truncationWarnings: string[] = [];
  const rawSettings = (bundle.datasets.settings || {}) as Record<string, unknown>;
  const safeSettingsPatch: Partial<UserSettingsRecord> = {};

  if (rawSettings.theme === 'light' || rawSettings.theme === 'dark' || rawSettings.theme === 'system') {
    safeSettingsPatch.theme = rawSettings.theme;
  }
  if (typeof rawSettings.maxIterations === 'number') {
    safeSettingsPatch.maxIterations = Math.min(50, Math.max(1, Math.round(rawSettings.maxIterations)));
  }
  if (typeof rawSettings.maxToolCalls === 'number') {
    safeSettingsPatch.maxToolCalls = Math.min(100, Math.max(1, Math.round(rawSettings.maxToolCalls)));
  }
  if (typeof rawSettings.maxTokensPerRun === 'number') {
    safeSettingsPatch.maxTokensPerRun = Math.min(200000, Math.max(512, Math.round(rawSettings.maxTokensPerRun)));
  }
  if (typeof rawSettings.executionTimeoutSec === 'number') {
    safeSettingsPatch.executionTimeoutSec = Math.min(300, Math.max(5, Math.round(rawSettings.executionTimeoutSec)));
  }
  if (typeof rawSettings.quietHoursStart === 'string') {
    safeSettingsPatch.quietHoursStart = rawSettings.quietHoursStart.slice(0, 8);
  }
  if (typeof rawSettings.quietHoursEnd === 'string') {
    safeSettingsPatch.quietHoursEnd = rawSettings.quietHoursEnd.slice(0, 8);
  }
  if (typeof rawSettings.agentsMd === 'string') {
    if (rawSettings.agentsMd.length > 32000) truncationWarnings.push('AGENTS.md truncado para 32.000 caracteres.');
    safeSettingsPatch.agentsMd = rawSettings.agentsMd.slice(0, 32000);
  }

  const memoriesAll = bundle.datasets.memories || [];
  const skillsAll = bundle.datasets.skills || [];
  const goalsAll = bundle.datasets.goals || [];
  const artifactsAll = bundle.datasets.artifacts || [];

  if (memoriesAll.length > 80) truncationWarnings.push(`Memórias limitadas às primeiras 80 de ${memoriesAll.length}.`);
  if (skillsAll.length > 40) truncationWarnings.push(`Skills limitadas às primeiras 40 de ${skillsAll.length}.`);
  if (goalsAll.length > 30) truncationWarnings.push(`Objetivos limitados aos primeiros 30 de ${goalsAll.length}.`);
  if (artifactsAll.length > 40) truncationWarnings.push(`Artefatos limitados aos primeiros 40 de ${artifactsAll.length}.`);

  return {
    safeSettingsPatch,
    uiPreferences: bundle.datasets.uiPreferences,
    memoriesToRestore: memoriesAll.slice(0, 80).map((m) => ({
      category: m.category,
      title: m.title,
      content: m.content,
      sensitivity: m.sensitivity,
      confirmed: Boolean(m.confirmed),
      relevance: m.relevance ?? 0.7,
      confidence: m.confidence ?? 0.7,
      tags: Array.isArray(m.tags) ? m.tags.slice(0, 10) : [],
      retentionPolicy: VALID_RETENTION_POLICIES.has(m.retentionPolicy) ? m.retentionPolicy : 'permanent',
    })),
    skillsToRestore: skillsAll.slice(0, 40).map((s) => ({
      name: s.name,
      slug: s.slug,
      description: s.description,
      kind: s.kind,
      markdown: s.markdown,
    })),
    goalsToRestore: goalsAll.slice(0, 30).map((g) => ({
      title: g.title,
      description: g.description,
      horizon: g.horizon,
      priority: g.priority,
      completionCriteria: g.completionCriteria,
      deadline: g.deadline,
      milestones: Array.isArray(g.milestones) ? g.milestones : [],
    })),
    artifactsToRestore: artifactsAll.slice(0, 40).map((a) => ({
      path: a.path,
      name: a.name,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      contentPreview: a.contentPreview,
      storageLocation: a.storageLocation || 'firestore_text',
    })),
    skippedSecurityFields,
    truncationWarnings,
  };
}

/**
 * Optional authorized backup upload to Google Drive (only when owner has connected Drive OAuth scope).
 */
export async function uploadBackupToGoogleDrive(
  bundle: EpochBackupBundle,
  googleAccessToken: string | null
): Promise<{ ok: true; fileId: string; name: string } | { ok: false; error: string }> {
  if (!googleAccessToken) {
    return {
      ok: false,
      error:
        'Google Drive não está conectado nesta sessão. Conecte o Google Drive em Automação > Integrações para autorizar o envio do backup.',
    };
  }

  const fileName = `epoch-backup-${(bundle.exportedAt || new Date().toISOString()).slice(0, 10)}.json`;
  const metadata = {
    name: fileName,
    mimeType: 'application/json',
    description: `EPOCH Backup íntegro (${bundle.schemaVersion}) — SHA256: ${bundle.checksumSha256.slice(0, 16)}`,
  };
  const boundary = `epoch_backup_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(bundle, null, 2)}\r\n` +
    `--${boundary}--`;

  try {
    const res = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );
    const rawText = await res.text();
    let data: { id?: string; name?: string; error?: { message?: string } } = {};
    try {
      data = rawText ? (JSON.parse(rawText) as typeof data) : {};
    } catch {
      data = {};
    }
    if (!res.ok || !data.id) {
      return {
        ok: false,
        error: data.error?.message || `Falha no envio ao Google Drive (HTTP ${res.status}).`,
      };
    }
    return { ok: true, fileId: data.id, name: data.name || fileName };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro de rede ao enviar backup para o Google Drive.',
    };
  }
}
