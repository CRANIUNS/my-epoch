export type EpochNavSection =
  | 'assistant'
  | 'evolution'
  | 'goals'
  | 'activity'
  | 'tasks'
  | 'workspace'
  | 'memory'
  | 'skills'
  | 'agents'
  | 'integrations'
  | 'mcp'
  | 'privacy'
  | 'models'
  | 'settings';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type PermissionDecision =
  | 'allow_once'
  | 'allow_session'
  | 'allow_timed'
  | 'allow_permanent'
  | 'allow_conditional'
  | 'deny'
  | 'deny_permanent';

export interface PolicyConditions {
  timeWindowStart?: string; // HH:MM
  timeWindowEnd?: string;   // HH:MM
  allowedRecipients?: string[];
  allowedDomains?: string[];
  allowedFolders?: string[];
  maxFileSizeBytes?: number;
  maxOperationsPerHour?: number;
  maxSensitivity?: 'low' | 'medium' | 'high';
  blockedDestinations?: string[];
}

export interface PermissionRecord {
  id: string;
  ownerId: string;
  toolId: string;
  operation: string;
  resourcePattern: string;
  decision: PermissionDecision;
  riskLevel: RiskLevel;
  conditions?: PolicyConditions;
  expiresAt?: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PermissionRequestRecord {
  id: string;
  ownerId: string;
  toolId: string;
  operation: string;
  resource: string;
  purpose: string;
  dataAccessed: string;
  possibleEffects: string;
  dataDestination?: string;
  riskLevel: RiskLevel;
  requestedDuration?: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PolicyRecord {
  id: string;
  ownerId: string;
  name: string;
  naturalLanguage: string;
  scope: 'global' | 'tool' | 'provider';
  targetId: string;
  effect: 'allow' | 'deny' | 'require_approval';
  rules?: PolicyConditions;
  enabled: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MemoryCategory =
  | 'episodic'
  | 'semantic'
  | 'procedural'
  | 'operational'
  | 'reflective'
  | 'preference'
  | 'relational'
  | 'prospective'
  | 'contextual';

export interface MemoryRecord {
  id: string;
  ownerId: string;
  category: MemoryCategory;
  title: string;
  content: string;
  origin: string;
  evidence?: string;
  relevance: number;
  confidence: number;
  confirmed: boolean;
  sensitivity: 'low' | 'medium' | 'high';
  retentionPolicy: 'session' | '30d' | '1y' | 'permanent';
  tags?: string[];
  conflictWithId?: string;
  relatedMemoryIds?: string[];
  lastRetrievedAt?: string;
  archived?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SkillRecord {
  id: string;
  ownerId: string;
  slug: string;
  name: string;
  description: string;
  category?: string;
  kind: 'instruction' | 'workflow' | 'executable';
  markdown: string;
  requiredPermissions?: string[];
  version: number;
  enabled: boolean;
  source: 'user' | 'autonomous' | 'opencode_import';
  usageCount?: number;
  successCount?: number;
  lastUsedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SkillVersionRecord {
  id: string;
  ownerId: string;
  skillId: string;
  version: number;
  markdown: string;
  changelog: string;
  createdAt?: unknown;
}

export interface AgentProfileRecord {
  id: string;
  ownerId: string;
  name: string;
  role: 'primary' | 'subagent' | 'command';
  description: string;
  instructions: string;
  modelId: string;
  allowedTools?: string[];
  enabled: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlanStep {
  id: string;
  title: string;
  description: string;
  dependsOn: string[];
  toolHint?: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'awaiting_permission' | 'skipped';
  resultSummary?: string;
}

export interface TaskRecord {
  id: string;
  ownerId: string;
  title: string;
  objective: string;
  status: 'queued' | 'running' | 'paused' | 'awaiting_permission' | 'completed' | 'failed' | 'cancelled';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  steps?: PlanStep[];
  dependencies?: string[];
  resultSummary?: string;
  errorMessage?: string;
  attempts: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TaskRunRecord {
  id: string;
  ownerId: string;
  taskId: string;
  trigger: 'manual' | 'heartbeat' | 'schedule' | 'event';
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  iterations: number;
  toolCalls: number;
  summary?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TaskCheckpointRecord {
  id: string;
  ownerId: string;
  taskId: string;
  stepIndex: number;
  stateLabel: string;
  payloadSummary: string;
  createdAt?: unknown;
}

export interface ScheduleRecord {
  id: string;
  ownerId: string;
  name: string;
  prompt: string;
  intervalMinutes: number;
  enabled: boolean;
  lastRunAt?: string;
  nextRunAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ConversationRecord {
  id: string;
  ownerId: string;
  title: string;
  modelId: string;
  agentId: string;
  summary?: string;
  messageCount: number;
  archived: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ToolExecutionTrace {
  id: string;
  toolId: string;
  operation: string;
  status: 'executed' | 'denied' | 'awaiting_permission' | 'failed';
  summary: string;
  riskLevel: RiskLevel;
  timestamp: string;
  argsPreview?: string;
  outputPreview?: string;
}

export interface MessageAttachment {
  name: string;
  mimeType: string;
  sizeBytes: number;
  textContent?: string;
  base64Data?: string;
}

export interface MessageRecord {
  id: string;
  ownerId: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  modelId?: string;
  toolEvents?: ToolExecutionTrace[];
  planSteps?: PlanStep[];
  attachments?: Array<{ name: string; mimeType: string; sizeBytes: number }>;
  createdAt?: unknown;
}

export interface IntegrationRecord {
  id: string;
  ownerId: string;
  serviceId: string;
  name: string;
  connected: boolean;
  grantedScopes?: string[];
  lastVerifiedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ProviderType =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'ollama'
  | 'freellm'
  | 'custom_openai';

export interface ProviderConfigRecord {
  id: string;
  ownerId: string;
  providerType: ProviderType;
  label: string;
  baseUrl?: string;
  modelId: string;
  contextLimit: number;
  supportsTools: boolean;
  supportsMultimodal: boolean;
  isPaid: boolean;
  allowSensitiveData: boolean;
  allowPaidFallback: boolean;
  priority: number;
  enabled: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface McpToolDescriptor {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpServerRecord {
  id: string;
  ownerId: string;
  name: string;
  transport: 'streamable_http' | 'sse' | 'stdio_unavailable';
  endpointUrl: string;
  enabled: boolean;
  status: 'untested' | 'connected' | 'error' | 'disabled';
  discoveredTools?: McpToolDescriptor[];
  discoveredResources?: Array<{ uri: string; name: string; mimeType?: string }>;
  discoveredPrompts?: Array<{ name: string; description?: string }>;
  lastError?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkspaceFileRecord {
  id: string;
  ownerId: string;
  path: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  storageLocation: 'firestore_text' | 'opfs_local' | 'google_drive';
  contentPreview?: string;
  version: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NotificationRecord {
  id: string;
  ownerId: string;
  category?:
    | 'task'
    | 'failure'
    | 'permission'
    | 'calendar'
    | 'reminder'
    | 'event'
    | 'suggestion'
    | 'learning'
    | 'goal'
    | 'quota';
  title: string;
  body: string;
  severity: 'info' | 'warning' | 'action_required' | 'error';
  dedupeKey?: string;
  read: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLogRecord {
  id: string;
  ownerId: string;
  category:
    | 'auth'
    | 'permission'
    | 'tool'
    | 'provider'
    | 'memory'
    | 'skill'
    | 'heartbeat'
    | 'security'
    | 'cognitive'
    | 'dream'
    | 'firewall'
    | 'workflow'
    | 'timemachine'
    | 'backup';
  action: string;
  target: string;
  outcome: 'allowed' | 'denied' | 'executed' | 'failed' | 'revoked';
  details: string;
  createdAt?: unknown;
}

export interface UsageMetricRecord {
  id: string;
  ownerId: string;
  dayKey: string;
  modelCalls: number;
  estimatedTokens: number;
  firestoreReads: number;
  firestoreWrites: number;
  heartbeatRuns: number;
  backendRequests: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserSettingsRecord {
  id: string;
  ownerId: string;
  theme: 'light' | 'dark' | 'system';
  emergencyStop: boolean;
  maxIterations: number;
  maxToolCalls: number;
  maxTokensPerRun: number;
  executionTimeoutSec: number;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  proactivityEnabled: boolean;
  memoryAutoCategories?: MemoryCategory[];
  roleModelMap?: Record<string, string>;
  agentsMd?: string;
  opencodeJson?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AgentLoopLimits {
  maxIterations: number;
  maxToolCalls: number;
  maxTokensPerRun: number;
  executionTimeoutSec: number;
}

export interface AgentStreamEvent {
  type:
    | 'phase'
    | 'plan'
    | 'memory_retrieved'
    | 'cognitive_context'
    | 'tool_start'
    | 'permission_required'
    | 'tool_result'
    | 'text_delta'
    | 'learning'
    | 'reflection'
    | 'lineage'
    | 'usage'
    | 'audit'
    | 'done'
    | 'error';
  payload: Record<string, unknown>;
}

// ============================================================================
// PHASE II — COGNITIVE EVOLUTION DOMAIN TYPES
// ============================================================================

export type PrivacyClassification =
  | 'public'
  | 'internal'
  | 'personal'
  | 'sensitive'
  | 'confidential'
  | 'secret';

export interface ExperienceRecord {
  id: string;
  ownerId: string;
  objective: string;
  contextSummary: string;
  strategy: string;
  toolsUsed?: string[];
  outcome: 'success' | 'partial' | 'failed';
  errorsEncountered?: string[];
  solutionsApplied?: string[];
  agentAssessment: string;
  verifiedOutcome: string;
  learnings?: string[];
  evidence?: string;
  relevance: number;
  confidence: number;
  relatedSkillIds?: string[];
  archived?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReflectionRecord {
  id: string;
  ownerId: string;
  experienceId?: string;
  taskId?: string;
  objectiveAchieved: boolean;
  verifiedByToolEvidence: boolean;
  inefficientSteps?: string[];
  effectiveTools?: string[];
  planningFeedback: string;
  costOptimizationNote?: string;
  proposedLearning?: string;
  proposedSkillIdea?: string;
  identifiedPreference?: string;
  createdAt?: unknown;
}

export interface DreamCycleChange {
  type:
    | 'memory_consolidated'
    | 'contradiction_flagged'
    | 'memory_expired'
    | 'kg_entity_added'
    | 'kg_relation_added'
    | 'skill_proposed';
  targetId: string;
  summary: string;
}

export interface DreamCycleRecord {
  id: string;
  ownerId: string;
  mode: 'manual' | 'periodic' | 'adaptive' | 'idle';
  status: 'completed' | 'skipped_no_content' | 'cancelled' | 'failed';
  experiencesReviewed: number;
  memoriesConsolidated: number;
  contradictionsDetected: number;
  graphUpdates: number;
  skillsProposed: number;
  tokensUsed: number;
  operationsCount: number;
  durationMs: number;
  summary: string;
  changes?: DreamCycleChange[];
  rollbackAvailable: boolean;
  rolledBack: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type KgEntityType =
  | 'person'
  | 'organization'
  | 'project'
  | 'goal'
  | 'document'
  | 'file'
  | 'event'
  | 'commitment'
  | 'technology'
  | 'concept'
  | 'preference'
  | 'skill'
  | 'experience'
  | 'task'
  | 'place'
  | 'tool';

export interface KgEntityRecord {
  id: string;
  ownerId: string;
  name: string;
  normalizedName: string;
  entityType: KgEntityType;
  summary: string;
  origin: string;
  confidence: number;
  evidence?: string;
  sensitivity: 'low' | 'medium' | 'high';
  validFrom?: string;
  validUntil?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type KgRelationType =
  | 'belongs_to'
  | 'works_on'
  | 'related_to'
  | 'depends_on'
  | 'participated_in'
  | 'created'
  | 'uses'
  | 'prefers'
  | 'replaces'
  | 'contradicts'
  | 'learned'
  | 'knows'
  | 'associated_with'
  | 'mentioned_in';

export interface KgRelationRecord {
  id: string;
  ownerId: string;
  sourceEntityId: string;
  targetEntityId: string;
  relationType: KgRelationType;
  label?: string;
  origin: string;
  confidence: number;
  evidence?: string;
  sensitivity: 'low' | 'medium' | 'high';
  validFrom?: string;
  validUntil?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type GoalHorizon =
  | 'immediate'
  | 'task'
  | 'project'
  | 'short_term'
  | 'medium_term'
  | 'long_term'
  | 'routine'
  | 'prospective_intention';

export interface GoalMilestone {
  id: string;
  title: string;
  completed: boolean;
  verifiedEvidence?: string;
}

export interface GoalRecord {
  id: string;
  ownerId: string;
  title: string;
  horizon: GoalHorizon;
  description: string;
  motivation?: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  deadline?: string;
  completionCriteria: string;
  milestones?: GoalMilestone[];
  dependencies?: string[];
  relatedTaskIds?: string[];
  requiredResources?: string[];
  progressPercent: number;
  status: 'active' | 'paused' | 'completed' | 'archived';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowNode {
  id: string;
  kind: 'trigger' | 'condition' | 'tool_action' | 'model_step' | 'approval' | 'notify';
  label: string;
  configSummary: string;
  toolId?: string;
  operation?: string;
  nextIds?: string[];
}

export interface WorkflowRecord {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  triggerType: 'manual' | 'schedule' | 'event';
  naturalLanguage?: string;
  nodes: WorkflowNode[];
  variables?: Record<string, string>;
  enabled: boolean;
  runCount: number;
  lastRunAt?: string;
  lastStatus?: 'idle' | 'completed' | 'awaiting_permission' | 'failed';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DataLineageRecord {
  id: string;
  ownerId: string;
  source: string;
  toolId: string;
  permissionRef: string;
  storageTarget: string;
  classification: PrivacyClassification;
  destinations?: string[];
  taskIds?: string[];
  derivedMemoryIds?: string[];
  derivedArtifactIds?: string[];
  deleted: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CognitiveEventCategory =
  | 'memory'
  | 'learning'
  | 'skill_created'
  | 'skill_updated'
  | 'error_corrected'
  | 'dream_consolidation'
  | 'goal_completed'
  | 'integration'
  | 'permission'
  | 'reflection'
  | 'strategy_shift'
  | 'snapshot';

export interface CognitiveEventRecord {
  id: string;
  ownerId: string;
  category: CognitiveEventCategory;
  title: string;
  summary: string;
  relevance: number;
  entityRef?: string;
  evidence?: string;
  createdAt?: unknown;
}

export interface StateSnapshotRecord {
  id: string;
  ownerId: string;
  targetType: 'memory' | 'skill' | 'settings' | 'workflow' | 'goal';
  targetId: string;
  label: string;
  versionTag: string;
  payloadJson: string;
  reversible: boolean;
  createdAt?: unknown;
}

export interface ActionPreviewPayload {
  toolId: string;
  operation: string;
  resource: string;
  intendedChanges: string;
  affectedResources: string[];
  recipients?: string[];
  dataClassification: PrivacyClassification;
  consequences: string;
  reversibility: 'reversible_internal' | 'partially_reversible' | 'irreversible_external';
  requiredPermission: string;
}

export interface ResearchFinding {
  claim: string;
  kind: 'fact' | 'inference' | 'opinion' | 'hypothesis';
  evidence: string;
  sourceUrl?: string;
  sourceTitle?: string;
}

export interface ResearchReport {
  query: string;
  generatedAt: string;
  strategy: string;
  summary: string;
  findings: ResearchFinding[];
  contradictions: string[];
  references: Array<{ title: string; url: string }>;
  groundedWithSearch: boolean;
}

