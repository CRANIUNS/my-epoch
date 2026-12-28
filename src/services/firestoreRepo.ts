import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type {
  AgentProfileRecord,
  AuditLogRecord,
  CognitiveEventCategory,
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
  MemoryCategory,
  MemoryRecord,
  MessageRecord,
  NotificationRecord,
  PermissionDecision,
  PermissionRecord,
  PermissionRequestRecord,
  PlanStep,
  PolicyConditions,
  PolicyRecord,
  ProviderConfigRecord,
  ReflectionRecord,
  ScheduleRecord,
  SkillRecord,
  SkillVersionRecord,
  StateSnapshotRecord,
  TaskCheckpointRecord,
  TaskRecord,
  TaskRunRecord,
  UsageMetricRecord,
  UserSettingsRecord,
  WorkflowRecord,
  WorkspaceFileRecord,
} from '../types/epoch';

export function makeDocId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 14);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Sessão não autenticada.');
  return uid;
}

function clamp(text: string | undefined, max: number): string {
  return (text || '').slice(0, max);
}

export const FIRESTORE_LIMITS = {
  experiences: {
    objective: 600,
    contextSummary: 1200,
    strategy: 1200,
    agentAssessment: 1200,
    verifiedOutcome: 1200,
    evidence: 1500,
  },
  reflections: {
    planningFeedback: 1500,
    costOptimizationNote: 800,
    proposedLearning: 800,
    proposedSkillIdea: 600,
    identifiedPreference: 600,
  },
  kg_entities: {
    name: 140,
    normalizedName: 140,
    summary: 1200,
    origin: 120,
    evidence: 800,
  },
  kg_relations: {
    label: 120,
    origin: 120,
    evidence: 800,
  },
  goals: {
    title: 180,
    description: 2000,
    motivation: 1000,
    completionCriteria: 1000,
  },
  workflows: {
    name: 140,
    description: 1000,
    naturalLanguage: 2000,
  },
  cognitive_timeline: {
    title: 180,
    summary: 1200,
    entityRef: 140,
    evidence: 800,
  },
} as const;

function localReturn<T>(id: string, payload: Record<string, unknown>): T {
  const nowIso = new Date().toISOString();
  const normalized: Record<string, unknown> = { id, ...payload };
  if ('createdAt' in normalized) normalized.createdAt = nowIso;
  if ('updatedAt' in normalized) normalized.updatedAt = nowIso;
  return normalized as unknown as T;
}

function getDocMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && val !== null) {
    const ts = val as { toMillis?: () => number; seconds?: number };
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  }
  return 0;
}

export async function syncEmergencyStopProfile(active: boolean): Promise<void> {
  const uid = requireUid();
  try {
    await updateDoc(doc(db, 'users', uid), {
      emergencyStopActive: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if user profile hasn't been bootstrapped yet
  }
}

export async function listTodayUsage(): Promise<UsageMetricRecord[]> {
  const uid = requireUid();
  const dayKey = new Date().toISOString().slice(0, 10);
  const id = `usg_${uid.slice(0, 12)}_${dayKey.replace(/-/g, '')}`;
  try {
    const snap = await getDoc(doc(db, 'usage', id));
    if (!snap.exists()) return [];
    return [{ id: snap.id, ...(snap.data() as DocumentData) } as UsageMetricRecord];
  } catch {
    return [];
  }
}

async function listOwned<T>(colName: string, maxItems = 50): Promise<T[]> {
  const uid = requireUid();
  try {
    const q = query(
      collection(db, colName),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(maxItems)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as DocumentData) }) as T);
  } catch {
    // Fallback without orderBy if composite index isn't built yet; still sort newest-first locally
    try {
      const qFallback = query(
        collection(db, colName),
        where('ownerId', '==', uid),
        limit(maxItems)
      );
      const snap = await getDocs(qFallback);
      const docs = snap.docs.map((d) => ({ id: d.id, ...(d.data() as DocumentData) }) as T);
      return docs.sort((a, b) => {
        const ta = getDocMillis((a as { createdAt?: unknown }).createdAt);
        const tb = getDocMillis((b as { createdAt?: unknown }).createdAt);
        return tb - ta;
      });
    } catch (innerErr) {
      handleFirestoreError(innerErr, OperationType.LIST, colName);
    }
  }
}

// ---------------------------------------------------------------------------
// Owner Profile & Settings Bootstrap
// ---------------------------------------------------------------------------

export const DEFAULT_AGENTS_MD = `# EPOCH — AGENTS.md (Fase II: Evolução Cognitiva)

## Premissa Central
EPOCH é um sistema de assistência pessoal persistente, capaz de aprender, planejar, executar e evoluir sob o controle exclusivo do proprietário.

## Sete Pilares
- **LEARN**: Aprender continuamente com experiências estruturadas, reflexões verificadas e resultados reais.
- **REMEMBER**: Preservar memórias em 8 categorias (episódica, semântica, procedural, operacional, reflexiva, relacional, prospectiva e contextual) com recuperação híbrida seletiva e Grafo de Conhecimento.
- **PLAN**: Decompor objetivos de curto e longo prazo em planos e workflows executáveis com progresso verificável.
- **ACT**: Executar ações reais somente por meio de ferramentas autorizadas pelo Motor de Permissões Zero Trust e Privacy Firewall.
- **EVOLVE**: Criar, versionar e consolidar habilidades (SKILL.md) e aprendizados via Dream Engine sem jamais ampliar privilégios automaticamente.
- **PERSIST**: Operar logicamente em segundo plano via agendamentos, heartbeats idempotentes e consolidação cognitiva econômica.
- **RESPECT**: Zero Trust por padrão; privacidade em 6 níveis, rastreabilidade de dados (Data Lineage), Action Preview e Time Machine seguro.

## Limites Invioláveis da Evolução Autônoma
O EPOCH PODE evoluir memórias, experiências, grafo de conhecimento, skills instrucionais e estratégias de planejamento.
O EPOCH NUNCA PODE alterar automaticamente:
1. O Motor de Permissões ou conceder/reativar privilégios revogados.
2. Políticas de segurança, Privacy Firewall ou a conta proprietária autorizada.
3. Logs de auditoria ou linha do tempo cognitiva imutável.
4. Serviços pagos ou faturamento sem aprovação explícita do proprietário.
`;

export const DEFAULT_OPENCODE_JSON = `{
  // Compatível com opencode.json / opencode.jsonc
  "model": "gemini-helium",
  "instructions": ["AGENTS.md"],
  "mcp": {},
  "agent": {
    "planner": {
      "description": "Subagente focado em decomposição de tarefas e verificação de dependências",
      "model": "gemini-helium"
    },
    "reviewer": {
      "description": "Subagente focado em revisão técnica, segurança e privacidade",
      "model": "gemini-3.5-flash-lite"
    }
  }
}`;

export async function ensureOwnerBootstrap(owner: {
  uid: string;
  googleSub: string;
  email: string;
  name: string;
}): Promise<UserSettingsRecord> {
  // 1. Ensure /users/{uid}
  const userRef = doc(db, 'users', owner.uid);
  try {
    const existingUser = await getDoc(userRef);
    if (!existingUser.exists()) {
      await setDoc(userRef, {
        ownerId: owner.uid,
        googleSub: clamp(owner.googleSub, 128),
        email: clamp(owner.email, 254),
        displayName: clamp(owner.name || 'Owner', 120),
        emergencyStopActive: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${owner.uid}`);
  }

  // 2. Ensure /settings/{uid}
  const settingsRef = doc(db, 'settings', owner.uid);
  try {
    const existingSettings = await getDoc(settingsRef);
    if (existingSettings.exists()) {
      return { id: existingSettings.id, ...(existingSettings.data() as DocumentData) } as UserSettingsRecord;
    }
    const initial = {
      ownerId: owner.uid,
      theme: 'dark' as const,
      emergencyStop: false,
      maxIterations: 6,
      maxToolCalls: 12,
      maxTokensPerRun: 32000,
      executionTimeoutSec: 90,
      quietHoursStart: '23:00',
      quietHoursEnd: '07:00',
      proactivityEnabled: false,
      memoryAutoCategories: ['episodic', 'operational'] as MemoryCategory[],
      roleModelMap: {
        main: 'gemini-helium',
        planner: 'gemini-helium',
        memory: 'gemini-3.5-flash-lite',
        summary: 'gemini-3.5-flash-lite',
        coding: 'gemini-helium',
        vision: 'gemini-helium',
        voice: 'gemini-helium',
        subagents: 'gemini-helium',
        classification: 'gemini-3.5-flash-lite',
      },
      agentsMd: DEFAULT_AGENTS_MD,
      opencodeJson: DEFAULT_OPENCODE_JSON,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(settingsRef, initial);
    return { id: owner.uid, ...initial } as unknown as UserSettingsRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `settings/${owner.uid}`);
  }
}

export async function updateOwnerSettings(patch: Partial<UserSettingsRecord>): Promise<void> {
  const uid = requireUid();
  const ref = doc(db, 'settings', uid);
  try {
    const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.theme !== undefined) allowed.theme = patch.theme;
    if (patch.emergencyStop !== undefined) allowed.emergencyStop = patch.emergencyStop;
    if (patch.maxIterations !== undefined) allowed.maxIterations = Math.min(50, Math.max(1, patch.maxIterations));
    if (patch.maxToolCalls !== undefined) allowed.maxToolCalls = Math.min(100, Math.max(1, patch.maxToolCalls));
    if (patch.maxTokensPerRun !== undefined) allowed.maxTokensPerRun = Math.min(200000, Math.max(512, patch.maxTokensPerRun));
    if (patch.executionTimeoutSec !== undefined) allowed.executionTimeoutSec = Math.min(300, Math.max(5, patch.executionTimeoutSec));
    if (patch.quietHoursStart !== undefined) allowed.quietHoursStart = clamp(patch.quietHoursStart, 10);
    if (patch.quietHoursEnd !== undefined) allowed.quietHoursEnd = clamp(patch.quietHoursEnd, 10);
    if (patch.proactivityEnabled !== undefined) allowed.proactivityEnabled = patch.proactivityEnabled;
    if (patch.memoryAutoCategories !== undefined) allowed.memoryAutoCategories = patch.memoryAutoCategories.slice(0, 10);
    if (patch.roleModelMap !== undefined) allowed.roleModelMap = patch.roleModelMap;
    if (patch.agentsMd !== undefined) allowed.agentsMd = clamp(patch.agentsMd, 32000);
    if (patch.opencodeJson !== undefined) allowed.opencodeJson = clamp(patch.opencodeJson, 32000);
    await updateDoc(ref, allowed);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `settings/${uid}`);
  }
}

export async function recordSession(): Promise<string> {
  const uid = requireUid();
  const id = makeDocId('sess');
  try {
    const expiresAt = new Date(Date.now() + 12 * 3600_000).toISOString();
    await setDoc(doc(db, 'sessions', id), {
      ownerId: uid,
      deviceLabel: clamp(navigator.userAgent.slice(0, 110) || 'Web Browser', 120),
      status: 'active',
      expiresAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `sessions/${id}`);
  }
}

// ---------------------------------------------------------------------------
// Conversations & Messages
// ---------------------------------------------------------------------------

export const listConversations = () => listOwned<ConversationRecord>('conversations', 40);

export async function createConversation(title: string, modelId = 'gemini-helium', agentId = 'default'): Promise<ConversationRecord> {
  const uid = requireUid();
  const id = makeDocId('conv');
  const payload = {
    ownerId: uid,
    title: clamp(title || 'Nova conversa', 160),
    modelId: clamp(modelId, 80),
    agentId: clamp(agentId, 80),
    summary: '',
    messageCount: 0,
    archived: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'conversations', id), payload);
    return localReturn<ConversationRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `conversations/${id}`);
  }
}

export async function updateConversation(
  conversationId: string,
  patch: Partial<Pick<ConversationRecord, 'title' | 'modelId' | 'agentId' | 'summary' | 'messageCount' | 'archived'>>
) {
  requireUid();
  try {
    const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.title !== undefined) allowed.title = clamp(patch.title, 160);
    if (patch.modelId !== undefined) allowed.modelId = clamp(patch.modelId, 80);
    if (patch.agentId !== undefined) allowed.agentId = clamp(patch.agentId, 80);
    if (patch.summary !== undefined) allowed.summary = clamp(patch.summary, 1000);
    if (patch.messageCount !== undefined) allowed.messageCount = patch.messageCount;
    if (patch.archived !== undefined) allowed.archived = patch.archived;
    await updateDoc(doc(db, 'conversations', conversationId), allowed);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function deleteConversation(conversationId: string) {
  const uid = requireUid();
  try {
    const batch = writeBatch(db);
    // Cascade delete messages in the same atomic batch (matches !existsAfter rule in firestore.rules)
    const msgSnap = await getDocs(
      query(
        collection(db, 'messages'),
        where('ownerId', '==', uid),
        where('conversationId', '==', conversationId),
        limit(400)
      )
    );
    for (const d of msgSnap.docs) {
      batch.delete(d.ref);
    }
    batch.delete(doc(db, 'conversations', conversationId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `conversations/${conversationId}`);
  }
}

export async function listConversationMessages(conversationId: string): Promise<MessageRecord[]> {
  const uid = requireUid();
  try {
    const q = query(
      collection(db, 'messages'),
      where('ownerId', '==', uid),
      where('conversationId', '==', conversationId),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as DocumentData) }) as MessageRecord);
    return list.reverse();
  } catch {
    try {
      const qFallback = query(
        collection(db, 'messages'),
        where('ownerId', '==', uid),
        where('conversationId', '==', conversationId),
        limit(100)
      );
      const snap = await getDocs(qFallback);
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as DocumentData) }) as MessageRecord);
      return list.sort((a, b) => getDocMillis(a.createdAt) - getDocMillis(b.createdAt));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'messages');
    }
  }
}

export async function appendMessage(
  msg: Omit<MessageRecord, 'id' | 'ownerId' | 'createdAt'>
): Promise<MessageRecord> {
  const uid = requireUid();
  const id = makeDocId('msg');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    conversationId: msg.conversationId,
    role: msg.role,
    content: clamp(msg.content, 40000),
    createdAt: serverTimestamp(),
  };
  if (msg.modelId) payload.modelId = clamp(msg.modelId, 80);
  if (msg.toolEvents && msg.toolEvents.length > 0) payload.toolEvents = msg.toolEvents.slice(0, 30);
  if (msg.planSteps && msg.planSteps.length > 0) payload.planSteps = msg.planSteps.slice(0, 30);
  if (msg.attachments && msg.attachments.length > 0) payload.attachments = msg.attachments.slice(0, 10);

  try {
    await setDoc(doc(db, 'messages', id), payload);
    return localReturn<MessageRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `messages/${id}`);
  }
}

// ---------------------------------------------------------------------------
// Permissions, Permission Requests, Policies & Audit Logs (Zero Trust)
// ---------------------------------------------------------------------------

export const listPermissions = () => listOwned<PermissionRecord>('permissions', 100);
export const listPermissionRequests = () => listOwned<PermissionRequestRecord>('permission_requests', 60);
export const listPolicies = () => listOwned<PolicyRecord>('policies', 60);
export const listAuditLogs = () => listOwned<AuditLogRecord>('audit_logs', 100);

export async function createPermission(input: {
  toolId: string;
  operation: string;
  resourcePattern: string;
  decision: PermissionDecision;
  riskLevel: PermissionRecord['riskLevel'];
  conditions?: PolicyConditions;
  expiresAt?: string;
}): Promise<PermissionRecord> {
  const uid = requireUid();
  const id = makeDocId('perm');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    toolId: clamp(input.toolId, 100),
    operation: clamp(input.operation, 100),
    resourcePattern: clamp(input.resourcePattern || '*', 256),
    decision: input.decision,
    riskLevel: input.riskLevel,
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.conditions) payload.conditions = input.conditions;
  if (input.expiresAt) payload.expiresAt = clamp(input.expiresAt, 64);

  try {
    await setDoc(doc(db, 'permissions', id), payload);
    return localReturn<PermissionRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `permissions/${id}`);
  }
}

export async function revokePermission(permissionId: string): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'permissions', permissionId), {
      active: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `permissions/${permissionId}`);
  }
}

export async function deletePermission(permissionId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'permissions', permissionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `permissions/${permissionId}`);
  }
}

export async function createPermissionRequest(
  req: Omit<PermissionRequestRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<PermissionRequestRecord> {
  const uid = requireUid();
  const id = makeDocId('preq');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    toolId: clamp(req.toolId, 100),
    operation: clamp(req.operation, 100),
    resource: clamp(req.resource, 256),
    purpose: clamp(req.purpose, 600),
    dataAccessed: clamp(req.dataAccessed, 600),
    possibleEffects: clamp(req.possibleEffects, 600),
    riskLevel: req.riskLevel,
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (req.dataDestination) payload.dataDestination = clamp(req.dataDestination, 256);
  if (req.requestedDuration) payload.requestedDuration = clamp(req.requestedDuration, 64);

  try {
    await setDoc(doc(db, 'permission_requests', id), payload);
    return localReturn<PermissionRequestRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `permission_requests/${id}`);
  }
}

export async function resolvePermissionRequest(
  requestId: string,
  status: 'approved' | 'denied'
): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'permission_requests', requestId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `permission_requests/${requestId}`);
  }
}

export async function createPolicy(input: {
  name: string;
  naturalLanguage: string;
  scope: PolicyRecord['scope'];
  targetId: string;
  effect: PolicyRecord['effect'];
  rules?: PolicyConditions;
}): Promise<PolicyRecord> {
  const uid = requireUid();
  const id = makeDocId('pol');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    name: clamp(input.name, 140),
    naturalLanguage: clamp(input.naturalLanguage, 1000),
    scope: input.scope,
    targetId: clamp(input.targetId, 100),
    effect: input.effect,
    enabled: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.rules) payload.rules = input.rules;

  try {
    await setDoc(doc(db, 'policies', id), payload);
    return localReturn<PolicyRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `policies/${id}`);
  }
}

export async function togglePolicy(policyId: string, enabled: boolean): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'policies', policyId), {
      enabled,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `policies/${policyId}`);
  }
}

export async function deletePolicy(policyId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'policies', policyId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `policies/${policyId}`);
  }
}

export async function appendAuditLog(entry: {
  category: AuditLogRecord['category'];
  action: string;
  target: string;
  outcome: AuditLogRecord['outcome'];
  details: string;
}): Promise<AuditLogRecord> {
  const uid = requireUid();
  const id = makeDocId('aud');
  const payload = {
    ownerId: uid,
    category: entry.category,
    action: clamp(entry.action, 160),
    target: clamp(entry.target, 240),
    outcome: entry.outcome,
    details: clamp(entry.details, 2000),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'audit_logs', id), payload);
    return localReturn<AuditLogRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `audit_logs/${id}`);
  }
}

// ---------------------------------------------------------------------------
// Memories, Skills, Agents
// ---------------------------------------------------------------------------

export const listMemories = () => listOwned<MemoryRecord>('memories', 100);
export const listSkills = () => listOwned<SkillRecord>('skills', 60);
export const listSkillVersions = () => listOwned<SkillVersionRecord>('skill_versions', 100);
export const listAgents = () => listOwned<AgentProfileRecord>('agents', 40);

export async function createMemory(input: {
  category: MemoryCategory;
  title: string;
  content: string;
  origin: string;
  evidence?: string;
  relevance?: number;
  confidence?: number;
  confirmed?: boolean;
  sensitivity?: MemoryRecord['sensitivity'];
  retentionPolicy?: MemoryRecord['retentionPolicy'];
  tags?: string[];
  conflictWithId?: string;
  relatedMemoryIds?: string[];
}): Promise<MemoryRecord> {
  const uid = requireUid();
  const id = makeDocId('mem');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    category: input.category,
    title: clamp(input.title, 160),
    content: clamp(input.content, 8000),
    origin: clamp(input.origin, 120),
    relevance: Math.min(1, Math.max(0, input.relevance ?? 0.75)),
    confidence: Math.min(1, Math.max(0, input.confidence ?? 0.7)),
    confirmed: Boolean(input.confirmed),
    sensitivity: input.sensitivity || 'low',
    retentionPolicy: input.retentionPolicy || 'permanent',
    archived: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.evidence) payload.evidence = clamp(input.evidence, 1000);
  if (input.tags && input.tags.length > 0) payload.tags = input.tags.slice(0, 15);
  if (input.conflictWithId) payload.conflictWithId = clamp(input.conflictWithId, 128);
  if (input.relatedMemoryIds && input.relatedMemoryIds.length > 0) {
    payload.relatedMemoryIds = input.relatedMemoryIds.slice(0, 20);
  }

  try {
    await setDoc(doc(db, 'memories', id), payload);
    return localReturn<MemoryRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `memories/${id}`);
  }
}

export async function updateMemory(memoryId: string, patch: Partial<MemoryRecord>): Promise<void> {
  requireUid();
  const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.title !== undefined) allowed.title = clamp(patch.title, 160);
  if (patch.content !== undefined) allowed.content = clamp(patch.content, 8000);
  if (patch.category !== undefined) allowed.category = patch.category;
  if (patch.evidence !== undefined) allowed.evidence = clamp(patch.evidence, 1000);
  if (patch.confirmed !== undefined) allowed.confirmed = patch.confirmed;
  if (patch.sensitivity !== undefined) allowed.sensitivity = patch.sensitivity;
  if (patch.retentionPolicy !== undefined) allowed.retentionPolicy = patch.retentionPolicy;
  if (patch.relevance !== undefined) allowed.relevance = Math.min(1, Math.max(0, patch.relevance));
  if (patch.confidence !== undefined) allowed.confidence = Math.min(1, Math.max(0, patch.confidence));
  if (patch.conflictWithId !== undefined) allowed.conflictWithId = clamp(patch.conflictWithId, 128);
  if (patch.relatedMemoryIds !== undefined) allowed.relatedMemoryIds = patch.relatedMemoryIds.slice(0, 20);
  if (patch.lastRetrievedAt !== undefined) allowed.lastRetrievedAt = clamp(patch.lastRetrievedAt, 64);
  if (patch.archived !== undefined) allowed.archived = Boolean(patch.archived);
  try {
    await updateDoc(doc(db, 'memories', memoryId), allowed);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `memories/${memoryId}`);
  }
}

export async function deleteMemory(memoryId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'memories', memoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `memories/${memoryId}`);
  }
}

export async function createSkillWithVersion(input: {
  slug: string;
  name: string;
  description: string;
  category?: string;
  kind: SkillRecord['kind'];
  markdown: string;
  requiredPermissions?: string[];
  source: SkillRecord['source'];
}): Promise<SkillRecord> {
  const uid = requireUid();
  const id = makeDocId('skl');
  const safeSlug = input.slug.toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 80) || 'skill';
  const payload: Record<string, unknown> = {
    ownerId: uid,
    slug: safeSlug,
    name: clamp(input.name, 120),
    description: clamp(input.description, 600),
    category: clamp(input.category || 'geral', 60),
    kind: input.kind,
    markdown: clamp(input.markdown, 32000),
    version: 1,
    enabled: input.kind !== 'executable',
    source: input.source,
    usageCount: 0,
    successCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.requiredPermissions && input.requiredPermissions.length > 0) {
    payload.requiredPermissions = input.requiredPermissions.slice(0, 20);
  }
  try {
    await setDoc(doc(db, 'skills', id), payload);
    const verId = makeDocId('skv');
    await setDoc(doc(db, 'skill_versions', verId), {
      ownerId: uid,
      skillId: id,
      version: 1,
      markdown: clamp(input.markdown, 32000),
      changelog: 'Versão inicial criada.',
      createdAt: serverTimestamp(),
    });
    return localReturn<SkillRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `skills/${id}`);
  }
}

export async function updateSkillVersion(
  skill: SkillRecord,
  nextMarkdown: string,
  changelog: string
): Promise<void> {
  const uid = requireUid();
  const nextVersion = skill.version + 1;
  try {
    await updateDoc(doc(db, 'skills', skill.id), {
      markdown: clamp(nextMarkdown, 32000),
      version: nextVersion,
      updatedAt: serverTimestamp(),
    });
    const verId = makeDocId('skv');
    await setDoc(doc(db, 'skill_versions', verId), {
      ownerId: uid,
      skillId: skill.id,
      version: nextVersion,
      markdown: clamp(nextMarkdown, 32000),
      changelog: clamp(changelog || `Atualização v${nextVersion}`, 500),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `skills/${skill.id}`);
  }
}

export async function toggleSkill(skillId: string, enabled: boolean): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'skills', skillId), { enabled, updatedAt: serverTimestamp() });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `skills/${skillId}`);
  }
}

export async function deleteSkill(skillId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'skills', skillId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `skills/${skillId}`);
  }
}

export async function createAgentProfile(input: {
  name: string;
  role: AgentProfileRecord['role'];
  description: string;
  instructions: string;
  modelId: string;
  allowedTools?: string[];
}): Promise<AgentProfileRecord> {
  const uid = requireUid();
  const id = makeDocId('agt');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    name: clamp(input.name, 100),
    role: input.role,
    description: clamp(input.description, 500),
    instructions: clamp(input.instructions, 16000),
    modelId: clamp(input.modelId, 80),
    enabled: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.allowedTools && input.allowedTools.length > 0) {
    payload.allowedTools = input.allowedTools.slice(0, 40);
  }
  try {
    await setDoc(doc(db, 'agents', id), payload);
    return localReturn<AgentProfileRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `agents/${id}`);
  }
}

export async function deleteAgentProfile(agentId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'agents', agentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `agents/${agentId}`);
  }
}

// ---------------------------------------------------------------------------
// Tasks, Runs, Checkpoints, Schedules, Notifications
// ---------------------------------------------------------------------------

export const listTasks = () => listOwned<TaskRecord>('tasks', 60);
export const listTaskRuns = () => listOwned<TaskRunRecord>('task_runs', 60);
export const listTaskCheckpoints = () => listOwned<TaskCheckpointRecord>('task_checkpoints', 60);
export const listSchedules = () => listOwned<ScheduleRecord>('schedules', 40);
export const listNotifications = () => listOwned<NotificationRecord>('notifications', 40);

export async function createTask(input: {
  title: string;
  objective: string;
  priority: TaskRecord['priority'];
  steps?: PlanStep[];
}): Promise<TaskRecord> {
  const uid = requireUid();
  const id = makeDocId('tsk');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    title: clamp(input.title, 180),
    objective: clamp(input.objective, 4000),
    status: 'queued',
    priority: input.priority,
    attempts: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.steps && input.steps.length > 0) payload.steps = input.steps.slice(0, 40);
  try {
    await setDoc(doc(db, 'tasks', id), payload);
    return localReturn<TaskRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `tasks/${id}`);
  }
}

export async function updateTask(taskId: string, patch: Partial<TaskRecord>): Promise<void> {
  requireUid();
  const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.status !== undefined) allowed.status = patch.status;
  if (patch.steps !== undefined) allowed.steps = patch.steps.slice(0, 40);
  if (patch.resultSummary !== undefined) allowed.resultSummary = clamp(patch.resultSummary, 4000);
  if (patch.errorMessage !== undefined) allowed.errorMessage = clamp(patch.errorMessage, 1000);
  if (patch.attempts !== undefined) allowed.attempts = patch.attempts;
  try {
    await updateDoc(doc(db, 'tasks', taskId), allowed);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tasks/${taskId}`);
  }
}

export async function deleteTask(taskId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'tasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `tasks/${taskId}`);
  }
}

export async function saveTaskCheckpoint(
  taskId: string,
  stepIndex: number,
  stateLabel: string,
  payloadSummary: string
): Promise<void> {
  const uid = requireUid();
  const id = makeDocId('chk');
  try {
    await setDoc(doc(db, 'task_checkpoints', id), {
      ownerId: uid,
      taskId,
      stepIndex,
      stateLabel: clamp(stateLabel, 200),
      payloadSummary: clamp(payloadSummary, 8000),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `task_checkpoints/${id}`);
  }
}

export async function createSchedule(input: {
  name: string;
  prompt: string;
  intervalMinutes: number;
}): Promise<ScheduleRecord> {
  const uid = requireUid();
  const id = makeDocId('sch');
  const mins = Math.min(43200, Math.max(5, Math.round(input.intervalMinutes)));
  const payload = {
    ownerId: uid,
    name: clamp(input.name, 140),
    prompt: clamp(input.prompt, 2000),
    intervalMinutes: mins,
    enabled: true,
    nextRunAt: new Date(Date.now() + mins * 60_000).toISOString(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'schedules', id), payload);
    return localReturn<ScheduleRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `schedules/${id}`);
  }
}

export async function toggleSchedule(scheduleId: string, enabled: boolean): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'schedules', scheduleId), { enabled, updatedAt: serverTimestamp() });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `schedules/${scheduleId}`);
  }
}

export async function deleteSchedule(scheduleId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'schedules', scheduleId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `schedules/${scheduleId}`);
  }
}

// ---------------------------------------------------------------------------
// Integrations, Providers, MCP Servers, Workspace Files, Usage
// ---------------------------------------------------------------------------

export const listIntegrations = () => listOwned<IntegrationRecord>('integrations', 25);
export const listProviders = () => listOwned<ProviderConfigRecord>('providers', 25);
export const listMcpServers = () => listOwned<McpServerRecord>('mcp_servers', 30);
export const listWorkspaceFiles = () => listOwned<WorkspaceFileRecord>('files', 60);
export const listUsageMetrics = () => listOwned<UsageMetricRecord>('usage', 30);

export async function upsertIntegrationState(input: {
  serviceId: string;
  name: string;
  connected: boolean;
  grantedScopes: string[];
}): Promise<void> {
  const uid = requireUid();
  const id = `int_${uid.slice(0, 12)}_${input.serviceId}`;
  const ref = doc(db, 'integrations', id);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        connected: input.connected,
        grantedScopes: input.grantedScopes.slice(0, 20),
        lastVerifiedAt: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        serviceId: clamp(input.serviceId, 60),
        name: clamp(input.name, 100),
        connected: input.connected,
        grantedScopes: input.grantedScopes.slice(0, 20),
        lastVerifiedAt: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `integrations/${id}`);
  }
}

export async function createProviderConfig(input: Omit<ProviderConfigRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<ProviderConfigRecord> {
  const uid = requireUid();
  const id = makeDocId('prv');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    providerType: input.providerType,
    label: clamp(input.label, 100),
    modelId: clamp(input.modelId, 120),
    contextLimit: Math.min(10_000_000, Math.max(1024, input.contextLimit)),
    supportsTools: Boolean(input.supportsTools),
    supportsMultimodal: Boolean(input.supportsMultimodal),
    isPaid: Boolean(input.isPaid),
    allowSensitiveData: Boolean(input.allowSensitiveData),
    allowPaidFallback: Boolean(input.allowPaidFallback),
    priority: Math.min(100, Math.max(1, input.priority)),
    enabled: Boolean(input.enabled),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.baseUrl) payload.baseUrl = clamp(input.baseUrl, 300);
  try {
    await setDoc(doc(db, 'providers', id), payload);
    return localReturn<ProviderConfigRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `providers/${id}`);
  }
}

export async function deleteProviderConfig(providerId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'providers', providerId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `providers/${providerId}`);
  }
}

export async function createMcpServer(input: {
  name: string;
  transport: McpServerRecord['transport'];
  endpointUrl: string;
}): Promise<McpServerRecord> {
  const uid = requireUid();
  const id = makeDocId('mcp');
  const payload = {
    ownerId: uid,
    name: clamp(input.name, 100),
    transport: input.transport,
    endpointUrl: clamp(input.endpointUrl, 400),
    enabled: input.transport !== 'stdio_unavailable',
    status: input.transport === 'stdio_unavailable' ? ('disabled' as const) : ('untested' as const),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'mcp_servers', id), payload);
    return localReturn<McpServerRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `mcp_servers/${id}`);
  }
}

export async function updateMcpServer(serverId: string, patch: Partial<McpServerRecord>): Promise<void> {
  requireUid();
  const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.enabled !== undefined) allowed.enabled = patch.enabled;
  if (patch.status !== undefined) allowed.status = patch.status;
  if (patch.discoveredTools !== undefined) allowed.discoveredTools = patch.discoveredTools.slice(0, 100);
  if (patch.discoveredResources !== undefined) allowed.discoveredResources = patch.discoveredResources.slice(0, 100);
  if (patch.discoveredPrompts !== undefined) allowed.discoveredPrompts = patch.discoveredPrompts.slice(0, 100);
  if (patch.lastError !== undefined) allowed.lastError = clamp(patch.lastError, 500);
  try {
    await updateDoc(doc(db, 'mcp_servers', serverId), allowed);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `mcp_servers/${serverId}`);
  }
}

export async function deleteMcpServer(serverId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'mcp_servers', serverId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `mcp_servers/${serverId}`);
  }
}

export async function createWorkspaceFile(input: {
  path: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  storageLocation: WorkspaceFileRecord['storageLocation'];
  contentPreview?: string;
}): Promise<WorkspaceFileRecord> {
  const uid = requireUid();
  const id = makeDocId('fil');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    path: clamp(input.path, 300),
    name: clamp(input.name, 160),
    mimeType: clamp(input.mimeType, 120),
    sizeBytes: Math.max(0, Math.round(input.sizeBytes)),
    storageLocation: input.storageLocation,
    version: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.contentPreview !== undefined) payload.contentPreview = clamp(input.contentPreview, 64000);
  try {
    await setDoc(doc(db, 'files', id), payload);
    return localReturn<WorkspaceFileRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `files/${id}`);
  }
}

export async function updateWorkspaceFile(
  fileId: string,
  patch: Partial<Pick<WorkspaceFileRecord, 'name' | 'path' | 'contentPreview' | 'sizeBytes' | 'version'>>
): Promise<void> {
  requireUid();
  const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.name !== undefined) allowed.name = clamp(patch.name, 160);
  if (patch.path !== undefined) allowed.path = clamp(patch.path, 300);
  if (patch.contentPreview !== undefined) allowed.contentPreview = clamp(patch.contentPreview, 64000);
  if (patch.sizeBytes !== undefined) allowed.sizeBytes = Math.max(0, Math.round(patch.sizeBytes));
  if (patch.version !== undefined) allowed.version = patch.version;
  try {
    await updateDoc(doc(db, 'files', fileId), allowed);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `files/${fileId}`);
  }
}

export async function deleteWorkspaceFile(fileId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'files', fileId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `files/${fileId}`);
  }
}

export async function incrementDailyUsage(delta: {
  modelCalls?: number;
  estimatedTokens?: number;
  firestoreReads?: number;
  firestoreWrites?: number;
  heartbeatRuns?: number;
  backendRequests?: number;
}): Promise<void> {
  const uid = requireUid();
  const dayKey = new Date().toISOString().slice(0, 10);
  const id = `usg_${uid.slice(0, 12)}_${dayKey.replace(/-/g, '')}`;
  const ref = doc(db, 'usage', id);
  const mc = Math.max(0, Math.round(delta.modelCalls || 0));
  const tok = Math.max(0, Math.round(delta.estimatedTokens || 0));
  const rd = Math.max(0, Math.round(delta.firestoreReads || 0));
  const wr = Math.max(0, Math.round(delta.firestoreWrites || 0));
  const hb = Math.max(0, Math.round(delta.heartbeatRuns || 0));
  const br = Math.max(0, Math.round(delta.backendRequests || 0));
  try {
    await updateDoc(ref, {
      modelCalls: increment(mc),
      estimatedTokens: increment(tok),
      firestoreReads: increment(rd),
      firestoreWrites: increment(wr),
      heartbeatRuns: increment(hb),
      backendRequests: increment(br),
      updatedAt: serverTimestamp(),
    });
  } catch {
    try {
      await setDoc(ref, {
        ownerId: uid,
        dayKey,
        modelCalls: mc,
        estimatedTokens: tok,
        firestoreReads: rd,
        firestoreWrites: wr,
        heartbeatRuns: hb,
        backendRequests: br,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `usage/${id}`);
    }
  }
}

// ============================================================================
// PHASE II — COGNITIVE EVOLUTION COLLECTIONS (10 NEW COLLECTIONS)
// ============================================================================

export const listExperiences = () => listOwned<ExperienceRecord>('experiences', 80);
export const listReflections = () => listOwned<ReflectionRecord>('reflections', 80);
export const listDreamCycles = () => listOwned<DreamCycleRecord>('dream_cycles', 40);
export const listKgEntities = () => listOwned<KgEntityRecord>('kg_entities', 120);
export const listKgRelations = () => listOwned<KgRelationRecord>('kg_relations', 160);
export const listGoals = () => listOwned<GoalRecord>('goals', 60);
export const listWorkflows = () => listOwned<WorkflowRecord>('workflows', 40);
export const listDataLineage = () => listOwned<DataLineageRecord>('data_lineage', 80);
export const listCognitiveTimeline = () => listOwned<CognitiveEventRecord>('cognitive_timeline', 100);
export const listStateSnapshots = () => listOwned<StateSnapshotRecord>('state_snapshots', 60);

export async function recordSkillUsage(skill: SkillRecord, succeeded: boolean): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'skills', skill.id), {
      usageCount: (skill.usageCount || 0) + 1,
      successCount: (skill.successCount || 0) + (succeeded ? 1 : 0),
      lastUsedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `skills/${skill.id}`);
  }
}

export async function createNotification(input: {
  category?: NotificationRecord['category'];
  title: string;
  body: string;
  severity: NotificationRecord['severity'];
  dedupeKey?: string;
}): Promise<NotificationRecord> {
  const uid = requireUid();
  const id = makeDocId('ntf');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    category: input.category || 'event',
    title: clamp(input.title, 140),
    body: clamp(input.body, 1000),
    severity: input.severity,
    read: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.dedupeKey) payload.dedupeKey = clamp(input.dedupeKey, 120);
  try {
    await setDoc(doc(db, 'notifications', id), payload);
    return localReturn<NotificationRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notifications/${id}`);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

// ---- Experiences ----
export async function createExperience(
  input: Omit<ExperienceRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<ExperienceRecord> {
  const uid = requireUid();
  const id = makeDocId('exp');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    objective: clamp(input.objective, FIRESTORE_LIMITS.experiences.objective),
    contextSummary: clamp(input.contextSummary, FIRESTORE_LIMITS.experiences.contextSummary),
    strategy: clamp(input.strategy, FIRESTORE_LIMITS.experiences.strategy),
    outcome: input.outcome,
    agentAssessment: clamp(input.agentAssessment, FIRESTORE_LIMITS.experiences.agentAssessment),
    verifiedOutcome: clamp(input.verifiedOutcome, FIRESTORE_LIMITS.experiences.verifiedOutcome),
    relevance: Math.min(1, Math.max(0, input.relevance ?? 0.75)),
    confidence: Math.min(1, Math.max(0, input.confidence ?? 0.7)),
    archived: Boolean(input.archived),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.toolsUsed?.length) payload.toolsUsed = input.toolsUsed.slice(0, 30);
  if (input.errorsEncountered?.length) payload.errorsEncountered = input.errorsEncountered.slice(0, 20);
  if (input.solutionsApplied?.length) payload.solutionsApplied = input.solutionsApplied.slice(0, 20);
  if (input.learnings?.length) payload.learnings = input.learnings.slice(0, 20);
  if (input.evidence) payload.evidence = clamp(input.evidence, FIRESTORE_LIMITS.experiences.evidence);
  if (input.relatedSkillIds?.length) payload.relatedSkillIds = input.relatedSkillIds.slice(0, 15);
  try {
    await setDoc(doc(db, 'experiences', id), payload);
    return localReturn<ExperienceRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `experiences/${id}`);
  }
}

export async function updateExperience(experienceId: string, patch: Partial<ExperienceRecord>): Promise<void> {
  requireUid();
  const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.archived !== undefined) allowed.archived = Boolean(patch.archived);
  if (patch.relevance !== undefined) allowed.relevance = Math.min(1, Math.max(0, patch.relevance));
  if (patch.confidence !== undefined) allowed.confidence = Math.min(1, Math.max(0, patch.confidence));
  if (patch.verifiedOutcome !== undefined) allowed.verifiedOutcome = clamp(patch.verifiedOutcome, FIRESTORE_LIMITS.experiences.verifiedOutcome);
  if (patch.learnings !== undefined) allowed.learnings = patch.learnings.slice(0, 20);
  try {
    await updateDoc(doc(db, 'experiences', experienceId), allowed);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `experiences/${experienceId}`);
  }
}

export async function deleteExperience(experienceId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'experiences', experienceId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `experiences/${experienceId}`);
  }
}

// ---- Reflections ----
export async function createReflection(
  input: Omit<ReflectionRecord, 'id' | 'ownerId' | 'createdAt'>
): Promise<ReflectionRecord> {
  const uid = requireUid();
  const id = makeDocId('rfl');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    objectiveAchieved: Boolean(input.objectiveAchieved),
    verifiedByToolEvidence: Boolean(input.verifiedByToolEvidence),
    planningFeedback: clamp(input.planningFeedback, FIRESTORE_LIMITS.reflections.planningFeedback),
    createdAt: serverTimestamp(),
  };
  if (input.experienceId) payload.experienceId = clamp(input.experienceId, 128);
  if (input.taskId) payload.taskId = clamp(input.taskId, 128);
  if (input.inefficientSteps?.length) payload.inefficientSteps = input.inefficientSteps.slice(0, 15);
  if (input.effectiveTools?.length) payload.effectiveTools = input.effectiveTools.slice(0, 15);
  if (input.costOptimizationNote) payload.costOptimizationNote = clamp(input.costOptimizationNote, FIRESTORE_LIMITS.reflections.costOptimizationNote);
  if (input.proposedLearning) payload.proposedLearning = clamp(input.proposedLearning, FIRESTORE_LIMITS.reflections.proposedLearning);
  if (input.proposedSkillIdea) payload.proposedSkillIdea = clamp(input.proposedSkillIdea, FIRESTORE_LIMITS.reflections.proposedSkillIdea);
  if (input.identifiedPreference) payload.identifiedPreference = clamp(input.identifiedPreference, FIRESTORE_LIMITS.reflections.identifiedPreference);
  try {
    await setDoc(doc(db, 'reflections', id), payload);
    return localReturn<ReflectionRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `reflections/${id}`);
  }
}

// ---- Dream Cycles ----
export async function createDreamCycle(
  input: Omit<DreamCycleRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<DreamCycleRecord> {
  const uid = requireUid();
  const id = makeDocId('drm');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    mode: input.mode,
    status: input.status,
    experiencesReviewed: Math.max(0, Math.round(input.experiencesReviewed)),
    memoriesConsolidated: Math.max(0, Math.round(input.memoriesConsolidated)),
    contradictionsDetected: Math.max(0, Math.round(input.contradictionsDetected)),
    graphUpdates: Math.max(0, Math.round(input.graphUpdates)),
    skillsProposed: Math.max(0, Math.round(input.skillsProposed)),
    tokensUsed: Math.max(0, Math.round(input.tokensUsed)),
    operationsCount: Math.max(0, Math.round(input.operationsCount)),
    durationMs: Math.max(0, Math.round(input.durationMs)),
    summary: clamp(input.summary, 2000),
    rollbackAvailable: Boolean(input.rollbackAvailable),
    rolledBack: Boolean(input.rolledBack),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.changes?.length) payload.changes = input.changes.slice(0, 50);
  try {
    await setDoc(doc(db, 'dream_cycles', id), payload);
    return localReturn<DreamCycleRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `dream_cycles/${id}`);
  }
}

export async function markDreamCycleRolledBack(cycleId: string): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'dream_cycles', cycleId), {
      rolledBack: true,
      rollbackAvailable: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `dream_cycles/${cycleId}`);
  }
}

// ---- Knowledge Graph Entities & Relations ----
export async function createKgEntity(
  input: Omit<KgEntityRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<KgEntityRecord> {
  const uid = requireUid();
  const id = makeDocId('kge');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    name: clamp(input.name, 140),
    normalizedName: clamp(input.normalizedName, 140),
    entityType: input.entityType,
    summary: clamp(input.summary, 1200),
    origin: clamp(input.origin || 'owner', 120),
    confidence: Math.min(1, Math.max(0, input.confidence ?? 0.85)),
    sensitivity: input.sensitivity || 'low',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.evidence) payload.evidence = clamp(input.evidence, FIRESTORE_LIMITS.kg_entities.evidence);
  if (input.validFrom) payload.validFrom = clamp(input.validFrom, 64);
  if (input.validUntil) payload.validUntil = clamp(input.validUntil, 64);
  try {
    await setDoc(doc(db, 'kg_entities', id), payload);
    return localReturn<KgEntityRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `kg_entities/${id}`);
  }
}

export async function deleteKgEntity(entityId: string): Promise<void> {
  const uid = requireUid();
  try {
    const batch = writeBatch(db);
    // Clean up dangling relations referencing this entity
    const [srcSnap, tgtSnap] = await Promise.all([
      getDocs(query(collection(db, 'kg_relations'), where('ownerId', '==', uid), where('sourceEntityId', '==', entityId), limit(100))),
      getDocs(query(collection(db, 'kg_relations'), where('ownerId', '==', uid), where('targetEntityId', '==', entityId), limit(100))),
    ]);
    for (const d of [...srcSnap.docs, ...tgtSnap.docs]) {
      batch.delete(d.ref);
    }
    batch.delete(doc(db, 'kg_entities', entityId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `kg_entities/${entityId}`);
  }
}

export async function createKgRelation(
  input: Omit<KgRelationRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<KgRelationRecord> {
  const uid = requireUid();
  if (!input.sourceEntityId || !input.targetEntityId || input.sourceEntityId === input.targetEntityId) {
    throw new Error('Relação inválida: entidades de origem e destino devem ser diferentes.');
  }
  const id = makeDocId('kgr');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    sourceEntityId: clamp(input.sourceEntityId, 128),
    targetEntityId: clamp(input.targetEntityId, 128),
    relationType: input.relationType,
    origin: clamp(input.origin || 'owner', FIRESTORE_LIMITS.kg_relations.origin),
    confidence: Math.min(1, Math.max(0, input.confidence ?? 0.85)),
    sensitivity: input.sensitivity || 'low',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.label) payload.label = clamp(input.label, FIRESTORE_LIMITS.kg_relations.label);
  if (input.evidence) payload.evidence = clamp(input.evidence, FIRESTORE_LIMITS.kg_relations.evidence);
  if (input.validFrom) payload.validFrom = clamp(input.validFrom, 64);
  if (input.validUntil) payload.validUntil = clamp(input.validUntil, 64);
  try {
    await setDoc(doc(db, 'kg_relations', id), payload);
    return localReturn<KgRelationRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `kg_relations/${id}`);
  }
}

export async function deleteKgRelation(relationId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'kg_relations', relationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `kg_relations/${relationId}`);
  }
}

// ---- Goals ----
export async function createGoal(
  input: Omit<GoalRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<GoalRecord> {
  const uid = requireUid();
  const id = makeDocId('gol');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    title: clamp(input.title, FIRESTORE_LIMITS.goals.title),
    horizon: input.horizon,
    description: clamp(input.description, FIRESTORE_LIMITS.goals.description),
    priority: input.priority,
    completionCriteria: clamp(input.completionCriteria, FIRESTORE_LIMITS.goals.completionCriteria),
    progressPercent: Math.min(100, Math.max(0, Math.round(input.progressPercent || 0))),
    status: input.status || 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.motivation) payload.motivation = clamp(input.motivation, FIRESTORE_LIMITS.goals.motivation);
  if (input.deadline) payload.deadline = clamp(input.deadline, 64);
  if (input.milestones?.length) payload.milestones = input.milestones.slice(0, 30);
  if (input.dependencies?.length) payload.dependencies = input.dependencies.slice(0, 20);
  if (input.relatedTaskIds?.length) payload.relatedTaskIds = input.relatedTaskIds.slice(0, 30);
  if (input.requiredResources?.length) payload.requiredResources = input.requiredResources.slice(0, 20);
  try {
    await setDoc(doc(db, 'goals', id), payload);
    return localReturn<GoalRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `goals/${id}`);
  }
}

export async function updateGoal(goalId: string, patch: Partial<GoalRecord>): Promise<void> {
  requireUid();
  const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.title !== undefined) allowed.title = clamp(patch.title, FIRESTORE_LIMITS.goals.title);
  if (patch.description !== undefined) allowed.description = clamp(patch.description, FIRESTORE_LIMITS.goals.description);
  if (patch.status !== undefined) allowed.status = patch.status;
  if (patch.priority !== undefined) allowed.priority = patch.priority;
  if (patch.horizon !== undefined) allowed.horizon = patch.horizon;
  if (patch.deadline !== undefined) allowed.deadline = clamp(patch.deadline, 64);
  if (patch.milestones !== undefined) allowed.milestones = patch.milestones.slice(0, 30);
  if (patch.progressPercent !== undefined) {
    allowed.progressPercent = Math.min(100, Math.max(0, Math.round(patch.progressPercent)));
  }
  try {
    await updateDoc(doc(db, 'goals', goalId), allowed);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `goals/${goalId}`);
  }
}

export async function deleteGoal(goalId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'goals', goalId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `goals/${goalId}`);
  }
}

// ---- Workflows ----
export async function createWorkflow(
  input: Omit<WorkflowRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<WorkflowRecord> {
  const uid = requireUid();
  const id = makeDocId('wfl');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    name: clamp(input.name, FIRESTORE_LIMITS.workflows.name),
    description: clamp(input.description, FIRESTORE_LIMITS.workflows.description),
    triggerType: input.triggerType,
    nodes: input.nodes.slice(0, 40),
    enabled: Boolean(input.enabled),
    runCount: Math.max(0, Math.round(input.runCount || 0)),
    lastStatus: input.lastStatus || 'idle',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.naturalLanguage) payload.naturalLanguage = clamp(input.naturalLanguage, FIRESTORE_LIMITS.workflows.naturalLanguage);
  if (input.variables) payload.variables = input.variables;
  try {
    await setDoc(doc(db, 'workflows', id), payload);
    return localReturn<WorkflowRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `workflows/${id}`);
  }
}

export async function updateWorkflow(workflowId: string, patch: Partial<WorkflowRecord>): Promise<void> {
  requireUid();
  const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.name !== undefined) allowed.name = clamp(patch.name, FIRESTORE_LIMITS.workflows.name);
  if (patch.description !== undefined) allowed.description = clamp(patch.description, FIRESTORE_LIMITS.workflows.description);
  if (patch.enabled !== undefined) allowed.enabled = Boolean(patch.enabled);
  if (patch.nodes !== undefined) allowed.nodes = patch.nodes.slice(0, 40);
  if (patch.runCount !== undefined) allowed.runCount = Math.max(0, Math.round(patch.runCount));
  if (patch.lastRunAt !== undefined) allowed.lastRunAt = clamp(patch.lastRunAt, 64);
  if (patch.lastStatus !== undefined) allowed.lastStatus = patch.lastStatus;
  try {
    await updateDoc(doc(db, 'workflows', workflowId), allowed);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workflows/${workflowId}`);
  }
}

export async function deleteWorkflow(workflowId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'workflows', workflowId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `workflows/${workflowId}`);
  }
}

// ---- Data Lineage ----
export async function createDataLineage(
  input: Omit<DataLineageRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<DataLineageRecord> {
  const uid = requireUid();
  const id = makeDocId('lin');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    source: clamp(input.source, 200),
    toolId: clamp(input.toolId, 100),
    permissionRef: clamp(input.permissionRef, 128),
    storageTarget: clamp(input.storageTarget, 160),
    classification: input.classification,
    deleted: Boolean(input.deleted),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.destinations?.length) payload.destinations = input.destinations.slice(0, 15);
  if (input.taskIds?.length) payload.taskIds = input.taskIds.slice(0, 15);
  if (input.derivedMemoryIds?.length) payload.derivedMemoryIds = input.derivedMemoryIds.slice(0, 20);
  if (input.derivedArtifactIds?.length) payload.derivedArtifactIds = input.derivedArtifactIds.slice(0, 20);
  try {
    await setDoc(doc(db, 'data_lineage', id), payload);
    return localReturn<DataLineageRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `data_lineage/${id}`);
  }
}

export async function markLineageDeleted(lineageId: string): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'data_lineage', lineageId), {
      deleted: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `data_lineage/${lineageId}`);
  }
}

// ---- Cognitive Timeline (Immutable) ----
export async function appendCognitiveEvent(input: {
  category: CognitiveEventCategory;
  title: string;
  summary: string;
  relevance?: number;
  entityRef?: string;
  evidence?: string;
}): Promise<CognitiveEventRecord> {
  const uid = requireUid();
  const id = makeDocId('cev');
  const payload: Record<string, unknown> = {
    ownerId: uid,
    category: input.category,
    title: clamp(input.title, FIRESTORE_LIMITS.cognitive_timeline.title),
    summary: clamp(input.summary, FIRESTORE_LIMITS.cognitive_timeline.summary),
    relevance: Math.min(1, Math.max(0, input.relevance ?? 0.75)),
    createdAt: serverTimestamp(),
  };
  if (input.entityRef) payload.entityRef = clamp(input.entityRef, FIRESTORE_LIMITS.cognitive_timeline.entityRef);
  if (input.evidence) payload.evidence = clamp(input.evidence, FIRESTORE_LIMITS.cognitive_timeline.evidence);
  try {
    await setDoc(doc(db, 'cognitive_timeline', id), payload);
    return localReturn<CognitiveEventRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `cognitive_timeline/${id}`);
  }
}

// ---- State Snapshots (Time Machine) ----
export async function createStateSnapshot(
  input: Omit<StateSnapshotRecord, 'id' | 'ownerId' | 'createdAt'>
): Promise<StateSnapshotRecord> {
  const uid = requireUid();
  const id = makeDocId('snp');
  const payload = {
    ownerId: uid,
    targetType: input.targetType,
    targetId: clamp(input.targetId, 128),
    label: clamp(input.label, 160),
    versionTag: clamp(input.versionTag, 64),
    payloadJson: clamp(input.payloadJson, 48000),
    reversible: Boolean(input.reversible),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'state_snapshots', id), payload);
    return localReturn<StateSnapshotRecord>(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `state_snapshots/${id}`);
  }
}

export async function deleteStateSnapshot(_snapshotId: string): Promise<void> {
  throw new Error('Snapshots do Time Machine são imutáveis por regra de auditoria (allow delete: if false).');
}

/**
 * Safe owner data export excluding credentials, active permissions, and security policies.
 */
export async function exportAllOwnerData(): Promise<Record<string, unknown>> {
  const [
    conversations,
    memories,
    skills,
    agents,
    tasks,
    schedules,
    mcpServers,
    files,
    auditLogs,
    usage,
    experiences,
    reflections,
    dreamCycles,
    kgEntities,
    kgRelations,
    goals,
    workflows,
    dataLineage,
    cognitiveTimeline,
    stateSnapshots,
  ] = await Promise.all([
    listConversations(),
    listMemories(),
    listSkills(),
    listAgents(),
    listTasks(),
    listSchedules(),
    listMcpServers(),
    listWorkspaceFiles(),
    listAuditLogs(),
    listUsageMetrics(),
    listExperiences(),
    listReflections(),
    listDreamCycles(),
    listKgEntities(),
    listKgRelations(),
    listGoals(),
    listWorkflows(),
    listDataLineage(),
    listCognitiveTimeline(),
    listStateSnapshots(),
  ]);

  return {
    exportedAt: new Date().toISOString(),
    system: 'EPOCH',
    version: '2.0',
    credentialsExcluded: true,
    permissionsExcluded: true,
    conversations,
    memories,
    skills,
    agents,
    tasks,
    schedules,
    mcpServers,
    files,
    auditLogs,
    usage,
    experiences,
    reflections,
    dreamCycles,
    kgEntities,
    kgRelations,
    goals,
    workflows,
    dataLineage,
    cognitiveTimeline,
    stateSnapshots,
  };
}

