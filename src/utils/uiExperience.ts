import type {
  AgentProfileRecord,
  AuditLogRecord,
  ConversationRecord,
  DreamCycleRecord,
  GoalRecord,
  IntegrationRecord,
  KgEntityRecord,
  KgRelationRecord,
  MemoryRecord,
  PermissionRequestRecord,
  ScheduleRecord,
  SkillRecord,
  TaskRecord,
  ToolExecutionTrace,
  WorkflowRecord,
  WorkspaceFileRecord,
} from '../types/epoch';

// ============================================================================
// 1. PRIMARY 6-CATEGORY NAVIGATION & SUB-VIEW ROUTING
// ============================================================================

export type PrimaryAreaId =
  | 'assistant'
  | 'activity'
  | 'workspace'
  | 'knowledge'
  | 'automation'
  | 'settings';

export type ActivitySubTab = 'overview' | 'tasks' | 'goals' | 'heartbeat';
export type KnowledgeSubTab = 'memories' | 'graph' | 'experiences' | 'dream' | 'timeline';
export type AutomationSubTab = 'skills' | 'workflows' | 'agents' | 'schedules' | 'integrations' | 'mcp';
export type SettingsSubTab = 'privacy' | 'models' | 'appearance' | 'system';

export interface RouteTarget {
  area: PrimaryAreaId;
  subTab?: string;
}

// ============================================================================
// 2. PERSONALIZATION & DESIGN SYSTEM PREFERENCES (Section 26)
// ============================================================================

export type AccentPresetId = 'graphite' | 'cobalt' | 'sage' | 'slate_indigo' | 'amber';
export type FontScaleId = 'sm' | 'md' | 'lg';
export type UiDensityId = 'comfortable' | 'compact' | 'adaptive';
export type HudBehaviorId = 'adaptive' | 'minimal' | 'hidden';
export type NotificationPrefId = 'all' | 'important_only' | 'critical_only';

export interface InteractionStylePreferences {
  formality: 'informal' | 'balanced' | 'formal';
  objectivity: 'direct' | 'balanced' | 'exploratory';
  depth: 'concise' | 'balanced' | 'deep';
  vocabulary: 'accessible' | 'balanced' | 'technical';
  suggestionFrequency: 'minimal' | 'moderate' | 'proactive';
  proactivity: 'reactive' | 'balanced' | 'proactive';
  communicationStyle: 'pragmatic' | 'analytical' | 'executive';
  organizationStyle: 'prose' | 'structured' | 'checklist';
  detailLevel: 'summary' | 'standard' | 'detailed';
  errorBehavior: 'concise_fix' | 'explain_cause' | 'ask_before_retry';
}

export const DEFAULT_INTERACTION_STYLE_PREFS: InteractionStylePreferences = {
  formality: 'balanced',
  objectivity: 'direct',
  depth: 'balanced',
  vocabulary: 'balanced',
  suggestionFrequency: 'moderate',
  proactivity: 'balanced',
  communicationStyle: 'pragmatic',
  organizationStyle: 'structured',
  detailLevel: 'standard',
  errorBehavior: 'explain_cause',
};

export interface UiPreferences {
  accent: AccentPresetId;
  fontScale: FontScaleId;
  density: UiDensityId;
  navCollapsed: boolean;
  showSecondaryMeta: boolean;
  hudBehavior: HudBehaviorId;
  notifications: NotificationPrefId;
  interactionStyle: InteractionStylePreferences;
}

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  accent: 'graphite',
  fontScale: 'md',
  density: 'adaptive',
  navCollapsed: false,
  showSecondaryMeta: false,
  hudBehavior: 'adaptive',
  notifications: 'important_only',
  interactionStyle: { ...DEFAULT_INTERACTION_STYLE_PREFS },
};

export const ACCENT_PRESETS: Array<{
  id: AccentPresetId;
  label: string;
  swatchLight: string;
  swatchDark: string;
}> = [
  { id: 'graphite', label: 'Grafite (Monocromático)', swatchLight: '#18181b', swatchDark: '#f4f4f5' },
  { id: 'cobalt', label: 'Cobalto', swatchLight: '#1d4ed8', swatchDark: '#60a5fa' },
  { id: 'slate_indigo', label: 'Índigo Ardósia', swatchLight: '#4338ca', swatchDark: '#818cf8' },
  { id: 'sage', label: 'Verde Sálvia', swatchLight: '#15803d', swatchDark: '#4ade80' },
  { id: 'amber', label: 'Âmbar Sóbrio', swatchLight: '#b45309', swatchDark: '#fbbf24' },
];

const UI_PREF_STORAGE_KEY = 'epoch-ui-preferences-v3';

export function normalizeInteractionStyle(raw: unknown): InteractionStylePreferences {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_INTERACTION_STYLE_PREFS };
  const s = raw as Record<string, unknown>;
  const pick = <T extends string>(val: unknown, allowed: readonly T[], fallback: T): T =>
    typeof val === 'string' && (allowed as readonly string[]).includes(val) ? (val as T) : fallback;

  return {
    formality: pick(s.formality, ['informal', 'balanced', 'formal'] as const, DEFAULT_INTERACTION_STYLE_PREFS.formality),
    objectivity: pick(s.objectivity, ['direct', 'balanced', 'exploratory'] as const, DEFAULT_INTERACTION_STYLE_PREFS.objectivity),
    depth: pick(s.depth, ['concise', 'balanced', 'deep'] as const, DEFAULT_INTERACTION_STYLE_PREFS.depth),
    vocabulary: pick(s.vocabulary, ['accessible', 'balanced', 'technical'] as const, DEFAULT_INTERACTION_STYLE_PREFS.vocabulary),
    suggestionFrequency: pick(s.suggestionFrequency, ['minimal', 'moderate', 'proactive'] as const, DEFAULT_INTERACTION_STYLE_PREFS.suggestionFrequency),
    proactivity: pick(s.proactivity, ['reactive', 'balanced', 'proactive'] as const, DEFAULT_INTERACTION_STYLE_PREFS.proactivity),
    communicationStyle: pick(s.communicationStyle, ['pragmatic', 'analytical', 'executive'] as const, DEFAULT_INTERACTION_STYLE_PREFS.communicationStyle),
    organizationStyle: pick(s.organizationStyle, ['prose', 'structured', 'checklist'] as const, DEFAULT_INTERACTION_STYLE_PREFS.organizationStyle),
    detailLevel: pick(s.detailLevel, ['summary', 'standard', 'detailed'] as const, DEFAULT_INTERACTION_STYLE_PREFS.detailLevel),
    errorBehavior: pick(s.errorBehavior, ['concise_fix', 'explain_cause', 'ask_before_retry'] as const, DEFAULT_INTERACTION_STYLE_PREFS.errorBehavior),
  };
}

export function normalizeUiPreferences(raw: unknown): UiPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_UI_PREFERENCES, interactionStyle: { ...DEFAULT_INTERACTION_STYLE_PREFS } };
  }
  const obj = raw as Record<string, unknown>;
  const validAccents = new Set<AccentPresetId>(['graphite', 'cobalt', 'sage', 'slate_indigo', 'amber']);
  const validScales = new Set<FontScaleId>(['sm', 'md', 'lg']);
  const validDensities = new Set<UiDensityId>(['comfortable', 'compact', 'adaptive']);
  const validHud = new Set<HudBehaviorId>(['adaptive', 'minimal', 'hidden']);
  const validNotif = new Set<NotificationPrefId>(['all', 'important_only', 'critical_only']);

  return {
    accent: validAccents.has(obj.accent as AccentPresetId)
      ? (obj.accent as AccentPresetId)
      : DEFAULT_UI_PREFERENCES.accent,
    fontScale: validScales.has(obj.fontScale as FontScaleId)
      ? (obj.fontScale as FontScaleId)
      : DEFAULT_UI_PREFERENCES.fontScale,
    density: validDensities.has(obj.density as UiDensityId)
      ? (obj.density as UiDensityId)
      : DEFAULT_UI_PREFERENCES.density,
    navCollapsed: typeof obj.navCollapsed === 'boolean' ? obj.navCollapsed : DEFAULT_UI_PREFERENCES.navCollapsed,
    showSecondaryMeta:
      typeof obj.showSecondaryMeta === 'boolean'
        ? obj.showSecondaryMeta
        : DEFAULT_UI_PREFERENCES.showSecondaryMeta,
    hudBehavior: validHud.has(obj.hudBehavior as HudBehaviorId)
      ? (obj.hudBehavior as HudBehaviorId)
      : DEFAULT_UI_PREFERENCES.hudBehavior,
    notifications: validNotif.has(obj.notifications as NotificationPrefId)
      ? (obj.notifications as NotificationPrefId)
      : DEFAULT_UI_PREFERENCES.notifications,
    interactionStyle: normalizeInteractionStyle(obj.interactionStyle),
  };
}

export function loadUiPreferences(): UiPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_UI_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(UI_PREF_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_UI_PREFERENCES };
    return normalizeUiPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_UI_PREFERENCES };
  }
}

export function saveUiPreferences(prefs: UiPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(UI_PREF_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota restrictions
  }
}

// ============================================================================
// 3. ADAPTIVE HUD — REAL OPERATIONAL STATE ENGINE (Section 8)
// ============================================================================

export type HudOperationalState =
  | 'available'
  | 'planning'
  | 'executing'
  | 'awaiting_permission'
  | 'consolidating'
  | 'automation'
  | 'suspended'
  | 'quota_limited'
  | 'offline'
  | 'error';

export interface HudSnapshot {
  state: HudOperationalState;
  label: string;
  detail: string;
  compact: boolean; // True when idle and unobtrusive
  severity: 'neutral' | 'active' | 'warning' | 'critical';
  pendingApprovalsCount: number;
  runningTasksCount: number;
  verifiableStepText?: string;
  targetRoute: RouteTarget;
}

const TOOL_HUMAN_ACTIVITY: Record<string, string> = {
  'calendar:list_events': 'Consultando sua agenda',
  'calendar:create_event': 'Agendando compromisso no Calendar',
  'calendar:update_event': 'Atualizando evento no Google Calendar',
  'google_calendar:list_events': 'Consultando sua agenda',
  'google_calendar:create_event': 'Agendando compromisso no Calendar',
  'gmail:read_messages': 'Consultando mensagens do Gmail',
  'gmail:read_message': 'Lendo mensagem completa no Gmail',
  'gmail:list_messages': 'Consultando mensagens do Gmail',
  'gmail:create_draft': 'Preparando rascunho no Gmail',
  'gmail:send_message': 'Enviando e-mail pelo Gmail',
  'gmail:delete_message': 'Movendo mensagem do Gmail para a lixeira',
  'drive:search_files': 'Consultando arquivos no Google Drive',
  'drive:create_folder': 'Criando pasta no Google Drive',
  'drive:upload_file': 'Enviando arquivo ao Google Drive',
  'drive:download_file': 'Lendo arquivo do Google Drive',
  'drive:move_file': 'Movendo arquivo no Google Drive',
  'google_drive:list_files': 'Consultando arquivos no Google Drive',
  'docs:create_document': 'Criando documento no Google Docs',
  'docs:read_document': 'Lendo documento no Google Docs',
  'docs:edit_document': 'Editando documento no Google Docs',
  'google_docs:create_document': 'Criando documento no Google Docs',
  'sheets:create_spreadsheet': 'Criando planilha no Google Sheets',
  'sheets:read_range': 'Lendo intervalo no Google Sheets',
  'sheets:update_range': 'Atualizando células no Google Sheets',
  'sheets:append_rows': 'Inserindo linhas no Google Sheets',
  'google_sheets:create_spreadsheet': 'Criando planilha no Google Sheets',
  'google_sheets:read_range': 'Lendo dados da planilha',
  'slides:create_presentation': 'Criando apresentação no Google Slides',
  'slides:edit_presentation': 'Editando apresentação no Google Slides',
  'gtasks:list_tasks': 'Consultando tarefas do Google Tasks',
  'gtasks:create_task': 'Criando tarefa no Google Tasks',
  'gtasks:complete_task': 'Concluindo tarefa no Google Tasks',
  'google_tasks:create_task': 'Criando tarefa no Google Tasks',
  'contacts:search_contacts': 'Consultando Google Contacts',
  'memory:write_memory': 'Registrando aprendizado de memória',
  'memory:propose_memory': 'Registrando aprendizado de memória',
  'skills:create_skill': 'Estruturando nova habilidade',
  'skill:propose_skill': 'Estruturando nova habilidade',
  'mcp:call_remote_tool': 'Consultando ferramenta MCP remota',
  'mcp:call_remote': 'Consultando ferramenta MCP remota',
};

export function describeToolActivity(toolId: string, operation: string): string {
  const key = `${toolId}:${operation}`.toLowerCase();
  if (TOOL_HUMAN_ACTIVITY[key]) return TOOL_HUMAN_ACTIVITY[key];
  const toolLabel = formatToolDisplayName(toolId);
  return `Executando ${operation.replace(/_/g, ' ')} em ${toolLabel}`;
}

export function deriveHudState(input: {
  isOnline: boolean;
  emergencyStop: boolean;
  isStreaming: boolean;
  activePhase: string | null;
  liveToolTraces: ToolExecutionTrace[];
  pendingRequests: PermissionRequestRecord[];
  tasks: TaskRecord[];
  schedules: ScheduleRecord[];
  dreamCycles: DreamCycleRecord[];
  auditLogs: AuditLogRecord[];
  quotaNearLimit?: boolean;
  dreamRunning?: boolean;
}): HudSnapshot {
  const pendingCount = input.pendingRequests.filter((r) => r.status === 'pending').length;
  const runningTasks = input.tasks.filter((t) => t.status === 'running');
  const waitingPermTasks = input.tasks.filter((t) => t.status === 'awaiting_permission');
  const recentFailedAudit = input.auditLogs.find(
    (a) => a.outcome === 'failed' && a.category !== 'permission'
  );

  // 1. Offline
  if (!input.isOnline) {
    return {
      state: 'offline',
      label: 'Sem conexão',
      detail: 'Operações locais continuam disponíveis; sincronização aguardando rede.',
      compact: false,
      severity: 'warning',
      pendingApprovalsCount: pendingCount,
      runningTasksCount: runningTasks.length,
      targetRoute: { area: 'activity', subTab: 'overview' },
    };
  }

  // 2. Emergency Stop (Suspended)
  if (input.emergencyStop) {
    return {
      state: 'suspended',
      label: 'Autonomia suspensa',
      detail: 'Interruptor de emergência ativo — ferramentas e automações bloqueadas.',
      compact: false,
      severity: 'critical',
      pendingApprovalsCount: pendingCount,
      runningTasksCount: 0,
      targetRoute: { area: 'settings', subTab: 'privacy' },
    };
  }

  // 3. Pending Authorization (Highest actionable priority)
  if (pendingCount > 0) {
    const firstReq = input.pendingRequests.find((r) => r.status === 'pending')!;
    const toolName = formatToolDisplayName(firstReq.toolId);
    const detail =
      pendingCount === 1
        ? `Aguardando autorização para ${firstReq.operation.replace(/_/g, ' ')} (${toolName}).`
        : `${pendingCount} autorizações pendentes aguardando sua decisão.`;
    return {
      state: 'awaiting_permission',
      label: 'Aguardando autorização',
      detail,
      compact: false,
      severity: 'warning',
      pendingApprovalsCount: pendingCount,
      runningTasksCount: runningTasks.length,
      targetRoute: { area: 'settings', subTab: 'privacy' },
    };
  }

  // 4. Dream Engine Consolidation
  if (input.dreamRunning) {
    return {
      state: 'consolidating',
      label: 'Consolidando memória',
      detail: 'Dream Engine revisando memórias, experiências e grafo de conhecimento.',
      compact: false,
      severity: 'active',
      pendingApprovalsCount: 0,
      runningTasksCount: runningTasks.length,
      targetRoute: { area: 'knowledge', subTab: 'dream' },
    };
  }

  // 5. Active Streaming Execution / Planning
  if (input.isStreaming) {
    const lastTrace = input.liveToolTraces[input.liveToolTraces.length - 1];
    const phaseLower = (input.activePhase || '').toLowerCase();
    const isPlanning = phaseLower.includes('planej') || phaseLower.includes('contexto') || phaseLower.includes('memór');
    const specificDetail = lastTrace
      ? describeToolActivity(lastTrace.toolId, lastTrace.operation)
      : input.activePhase || 'Processando solicitação';
    const verifiableStepText =
      input.liveToolTraces.length > 0
        ? `${input.liveToolTraces.length} ação(ões) executada(s)`
        : undefined;

    return {
      state: isPlanning && !lastTrace ? 'planning' : 'executing',
      label: isPlanning && !lastTrace ? 'Planejando' : 'Executando',
      detail: specificDetail,
      compact: false,
      severity: 'active',
      pendingApprovalsCount: 0,
      runningTasksCount: Math.max(1, runningTasks.length),
      verifiableStepText,
      targetRoute: { area: 'assistant' },
    };
  }

  // 6. Background / Persistent Tasks Running
  if (runningTasks.length > 0 || waitingPermTasks.length > 0) {
    const total = runningTasks.length + waitingPermTasks.length;
    const first = runningTasks[0] || waitingPermTasks[0];
    const doneSteps = (first.steps || []).filter((s) => s.status === 'completed').length;
    const totalSteps = (first.steps || []).length;
    return {
      state: 'automation',
      label: total > 1 ? `${total} tarefas ativas` : 'Executando tarefa',
      detail: total > 1 ? `${first.title} e mais ${total - 1} atividade(s).` : first.title,
      compact: false,
      severity: 'active',
      pendingApprovalsCount: pendingCount,
      runningTasksCount: runningTasks.length,
      verifiableStepText: totalSteps > 0 ? `Etapa ${doneSteps}/${totalSteps}` : undefined,
      targetRoute: { area: 'activity', subTab: 'tasks' },
    };
  }

  // 7. Quota near limit
  if (input.quotaNearLimit) {
    return {
      state: 'quota_limited',
      label: 'Atenção às cotas',
      detail: 'Uso diário próximo dos limites gratuitos configurados.',
      compact: false,
      severity: 'warning',
      pendingApprovalsCount: 0,
      runningTasksCount: 0,
      targetRoute: { area: 'settings', subTab: 'system' },
    };
  }

  // 8. Recent Unresolved Error (only if very recent — within 10 minutes)
  if (recentFailedAudit && recentFailedAudit.createdAt) {
    const ts =
      typeof recentFailedAudit.createdAt === 'string'
        ? Date.parse(recentFailedAudit.createdAt)
        : 0;
    if (ts > 0 && Date.now() - ts < 10 * 60_000) {
      return {
        state: 'error',
        label: 'Falha recente',
        detail: `${recentFailedAudit.action}: ${recentFailedAudit.details || 'verifique os registros.'}`,
        compact: false,
        severity: 'critical',
        pendingApprovalsCount: 0,
        runningTasksCount: 0,
        targetRoute: { area: 'activity', subTab: 'overview' },
      };
    }
  }

  // 9. Idle / Available (minimal footprint)
  return {
    state: 'available',
    label: 'Disponível',
    detail: 'Pronto para atuar sob seu controle.',
    compact: true,
    severity: 'neutral',
    pendingApprovalsCount: 0,
    runningTasksCount: 0,
    targetRoute: { area: 'activity', subTab: 'overview' },
  };
}

// ============================================================================
// 4. HUMAN-COMPREHENSIBLE TOOL VISUALIZATION (Section 11)
// ============================================================================

const TOOL_DISPLAY_NAMES: Record<string, string> = {
  gmail: 'Gmail',
  calendar: 'Google Calendar',
  google_calendar: 'Google Calendar',
  drive: 'Google Drive',
  google_drive: 'Google Drive',
  docs: 'Google Docs',
  google_docs: 'Google Docs',
  sheets: 'Google Sheets',
  google_sheets: 'Google Sheets',
  slides: 'Google Slides',
  google_slides: 'Google Slides',
  gtasks: 'Google Tasks',
  google_tasks: 'Google Tasks',
  contacts: 'Google Contacts',
  google_search: 'Pesquisa Web',
  memory: 'Memória',
  skills: 'Habilidades',
  skill: 'Habilidade',
  mcp: 'Servidor MCP',
  workspace: 'Workspace',
};

const TOOL_STATUS_LABELS: Record<ToolExecutionTrace['status'], string> = {
  executed: 'Concluído',
  awaiting_permission: 'Aguardando autorização',
  denied: 'Bloqueado',
  failed: 'Falhou',
};

export function formatToolDisplayName(toolId: string): string {
  return TOOL_DISPLAY_NAMES[toolId.toLowerCase()] || toolId.replace(/_/g, ' ');
}

export interface HumanToolView {
  serviceLabel: string;
  actionLabel: string;
  statusLabel: string;
  compactSummary: string;
  tone: 'neutral' | 'success' | 'warning' | 'danger';
}

export function formatToolTraceForHuman(trace: ToolExecutionTrace): HumanToolView {
  const serviceLabel = formatToolDisplayName(trace.toolId);
  const actionLabel = trace.operation.replace(/_/g, ' ');
  const statusLabel = TOOL_STATUS_LABELS[trace.status] || trace.status;
  const cleanSummary = (trace.summary || actionLabel).trim();

  const tone: HumanToolView['tone'] =
    trace.status === 'executed'
      ? 'success'
      : trace.status === 'awaiting_permission'
        ? 'warning'
        : 'danger';

  return {
    serviceLabel,
    actionLabel,
    statusLabel,
    compactSummary: `${serviceLabel} — ${cleanSummary}`,
    tone,
  };
}

// ============================================================================
// 5. UNIVERSAL SEARCH & COMMAND PALETTE INDEXER (Section 22)
// ============================================================================

export type SearchItemKind =
  | 'command'
  | 'conversation'
  | 'file'
  | 'memory'
  | 'skill'
  | 'task'
  | 'goal'
  | 'workflow'
  | 'agent'
  | 'integration'
  | 'setting';

export interface SearchResultItem {
  id: string;
  kind: SearchItemKind;
  kindLabel: string;
  title: string;
  subtitle: string;
  route?: RouteTarget;
  commandId?:
    | 'new_conversation'
    | 'create_document'
    | 'check_calendar'
    | 'open_permissions'
    | 'run_dream_engine'
    | 'search_memory'
    | 'toggle_emergency_stop'
    | 'open_appearance';
  entityId?: string;
  requiresConfirmation?: boolean;
  disabledReason?: string;
  score: number;
}

export interface SearchCorpusInput {
  conversations: ConversationRecord[];
  files: WorkspaceFileRecord[];
  memories: MemoryRecord[];
  skills: SkillRecord[];
  tasks: TaskRecord[];
  goals: GoalRecord[];
  workflows: WorkflowRecord[];
  agents: AgentProfileRecord[];
  integrations: IntegrationRecord[];
  emergencyStop: boolean;
}

function normalizeQuery(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function matchScore(queryNorm: string, haystack: string): number {
  if (!queryNorm) return 0.5;
  const h = normalizeQuery(haystack);
  if (h === queryNorm) return 1.0;
  if (h.startsWith(queryNorm)) return 0.9;
  if (h.includes(queryNorm)) return 0.75;
  const tokens = queryNorm.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length === 0) return 0;
  let hits = 0;
  for (const tok of tokens) {
    if (h.includes(tok)) hits += 1;
  }
  return hits > 0 ? (hits / tokens.length) * 0.6 : 0;
}

export function searchEpochIndex(
  query: string,
  corpus: SearchCorpusInput,
  maxItems = 18
): SearchResultItem[] {
  const q = normalizeQuery(query);
  const items: SearchResultItem[] = [];

  const commands: Array<Omit<SearchResultItem, 'score'> & { keywords: string }> = [
    {
      id: 'cmd-new-conv',
      kind: 'command',
      kindLabel: 'Comando',
      title: 'Nova conversa',
      subtitle: 'Iniciar diálogo limpo com o EPOCH',
      commandId: 'new_conversation',
      route: { area: 'assistant' },
      keywords: 'nova conversa chat assistente iniciar',
    },
    {
      id: 'cmd-new-doc',
      kind: 'command',
      kindLabel: 'Comando',
      title: 'Criar documento no Workspace',
      subtitle: 'Abrir editor integrado para novo arquivo ou artefato',
      commandId: 'create_document',
      route: { area: 'workspace' },
      keywords: 'criar documento arquivo nota workspace editor markdown',
    },
    {
      id: 'cmd-calendar',
      kind: 'command',
      kindLabel: 'Comando',
      title: 'Consultar agenda no Assistente',
      subtitle: 'Preparar consulta ao Google Calendar (respeita Zero Trust)',
      commandId: 'check_calendar',
      route: { area: 'assistant' },
      requiresConfirmation: true,
      disabledReason: corpus.emergencyStop
        ? 'Autonomia suspensa pelo interruptor de emergência.'
        : undefined,
      keywords: 'agenda calendar compromissos eventos hoje semana',
    },
    {
      id: 'cmd-perms',
      kind: 'command',
      kindLabel: 'Comando',
      title: 'Abrir central de permissões e privacidade',
      subtitle: 'Revisar autorizações, políticas, Firewall e auditoria',
      commandId: 'open_permissions',
      route: { area: 'settings', subTab: 'privacy' },
      keywords: 'permissoes privacidade seguranca zero trust auditoria firewall',
    },
    {
      id: 'cmd-dream',
      kind: 'command',
      kindLabel: 'Comando',
      title: 'Abrir Dream Engine',
      subtitle: 'Consolidar memórias, experiências e grafo de conhecimento',
      commandId: 'run_dream_engine',
      route: { area: 'knowledge', subTab: 'dream' },
      requiresConfirmation: true,
      keywords: 'dream engine consolidacao memoria sono cognitivo',
    },
    {
      id: 'cmd-memory',
      kind: 'command',
      kindLabel: 'Comando',
      title: 'Explorar memórias persistentes',
      subtitle: 'Consultar, confirmar ou arquivar memórias nas 8 categorias',
      commandId: 'search_memory',
      route: { area: 'knowledge', subTab: 'memories' },
      keywords: 'memoria lembrar conhecimento historico categorias',
    },
    {
      id: 'cmd-emergency',
      kind: 'command',
      kindLabel: 'Segurança',
      title: corpus.emergencyStop ? 'Retomar autonomia do EPOCH' : 'Suspender autonomia (Emergência)',
      subtitle: corpus.emergencyStop
        ? 'Desativar bloqueio global na Central de Privacidade'
        : 'Bloquear imediatamente ferramentas operacionais e execuções',
      commandId: 'toggle_emergency_stop',
      requiresConfirmation: true,
      keywords: 'emergencia suspender parar autonomia bloquear seguranca',
    },
    {
      id: 'cmd-appearance',
      kind: 'setting',
      kindLabel: 'Configuração',
      title: 'Personalizar aparência, cor de destaque e densidade',
      subtitle: 'Tema, cor de destaque, tamanho da fonte e comportamento do HUD',
      commandId: 'open_appearance',
      route: { area: 'settings', subTab: 'appearance' },
      keywords: 'tema escuro claro cor destaque fonte densidade aparencia hud',
    },
  ];

  for (const cmd of commands) {
    const score = q ? matchScore(q, `${cmd.title} ${cmd.subtitle} ${cmd.keywords}`) : 0.85;
    if (score > 0) {
      items.push({
        id: cmd.id,
        kind: cmd.kind,
        kindLabel: cmd.kindLabel,
        title: cmd.title,
        subtitle: cmd.subtitle,
        route: cmd.route,
        commandId: cmd.commandId,
        requiresConfirmation: cmd.requiresConfirmation,
        disabledReason: cmd.disabledReason,
        score: score + (cmd.kind === 'command' ? 0.08 : 0),
      });
    }
  }

  // If query is empty, show curated quick commands + latest 3 conversations/files
  if (!q) {
    for (const conv of corpus.conversations.slice(0, 3)) {
      items.push({
        id: `conv-${conv.id}`,
        kind: 'conversation',
        kindLabel: 'Conversa',
        title: conv.title,
        subtitle: `${conv.messageCount || 0} mensagem(ns) · ${conv.modelId || 'gemini-helium'}`,
        route: { area: 'assistant' },
        entityId: conv.id,
        score: 0.65,
      });
    }
    for (const file of corpus.files.slice(0, 3)) {
      items.push({
        id: `file-${file.id}`,
        kind: 'file',
        kindLabel: 'Arquivo',
        title: file.name,
        subtitle: `${file.path} · ${file.mimeType}`,
        route: { area: 'workspace' },
        entityId: file.id,
        score: 0.6,
      });
    }
    return items.slice(0, maxItems);
  }

  // Search all domain collections when user types a query
  for (const c of corpus.conversations) {
    const s = matchScore(q, `${c.title} ${c.modelId || ''}`);
    if (s > 0) {
      items.push({
        id: `conv-${c.id}`,
        kind: 'conversation',
        kindLabel: 'Conversa',
        title: c.title,
        subtitle: `${c.messageCount || 0} mensagens`,
        route: { area: 'assistant' },
        entityId: c.id,
        score: s,
      });
    }
  }

  for (const f of corpus.files) {
    const s = matchScore(q, `${f.name} ${f.path} ${f.mimeType}`);
    if (s > 0) {
      items.push({
        id: `file-${f.id}`,
        kind: 'file',
        kindLabel: 'Arquivo',
        title: f.name,
        subtitle: f.path,
        route: { area: 'workspace' },
        entityId: f.id,
        score: s,
      });
    }
  }

  for (const m of corpus.memories) {
    if (m.archived) continue;
    const s = matchScore(q, `${m.title} ${m.content} ${m.category}`);
    if (s > 0) {
      items.push({
        id: `mem-${m.id}`,
        kind: 'memory',
        kindLabel: 'Memória',
        title: m.title,
        subtitle: `${m.category} · ${m.content.slice(0, 80)}`,
        route: { area: 'knowledge', subTab: 'memories' },
        entityId: m.id,
        score: s,
      });
    }
  }

  for (const sk of corpus.skills) {
    const s = matchScore(q, `${sk.name} ${sk.description} ${sk.slug}`);
    if (s > 0) {
      items.push({
        id: `skl-${sk.id}`,
        kind: 'skill',
        kindLabel: 'Skill',
        title: sk.name,
        subtitle: sk.description.slice(0, 90),
        route: { area: 'automation', subTab: 'skills' },
        entityId: sk.id,
        score: s,
      });
    }
  }

  for (const t of corpus.tasks) {
    const s = matchScore(q, `${t.title} ${t.objective} ${t.status}`);
    if (s > 0) {
      items.push({
        id: `tsk-${t.id}`,
        kind: 'task',
        kindLabel: 'Tarefa',
        title: t.title,
        subtitle: `${t.status} · ${t.objective.slice(0, 75)}`,
        route: { area: 'activity', subTab: 'tasks' },
        entityId: t.id,
        score: s,
      });
    }
  }

  for (const g of corpus.goals) {
    const s = matchScore(q, `${g.title} ${g.description} ${g.horizon}`);
    if (s > 0) {
      items.push({
        id: `gol-${g.id}`,
        kind: 'goal',
        kindLabel: 'Objetivo',
        title: g.title,
        subtitle: `${g.progressPercent}% · ${g.horizon}`,
        route: { area: 'activity', subTab: 'goals' },
        entityId: g.id,
        score: s,
      });
    }
  }

  for (const w of corpus.workflows) {
    const s = matchScore(q, `${w.name} ${w.description}`);
    if (s > 0) {
      items.push({
        id: `wfl-${w.id}`,
        kind: 'workflow',
        kindLabel: 'Workflow',
        title: w.name,
        subtitle: `${w.nodes.length} etapa(s) · ${w.enabled ? 'Ativo' : 'Pausado'}`,
        route: { area: 'automation', subTab: 'workflows' },
        entityId: w.id,
        score: s,
      });
    }
  }

  for (const a of corpus.agents) {
    const s = matchScore(q, `${a.name} ${a.role} ${a.instructions}`);
    if (s > 0) {
      items.push({
        id: `agt-${a.id}`,
        kind: 'agent',
        kindLabel: 'Agente',
        title: a.name,
        subtitle: a.role,
        route: { area: 'automation', subTab: 'agents' },
        entityId: a.id,
        score: s,
      });
    }
  }

  for (const intg of corpus.integrations) {
    const s = matchScore(q, `${intg.name} ${intg.serviceId}`);
    if (s > 0) {
      items.push({
        id: `int-${intg.id}`,
        kind: 'integration',
        kindLabel: 'Integração',
        title: intg.name,
        subtitle: intg.connected ? 'Conectada' : 'Desconectada',
        route: { area: 'automation', subTab: 'integrations' },
        entityId: intg.id,
        score: s,
      });
    }
  }

  items.sort((a, b) => b.score - a.score);
  return items.slice(0, maxItems);
}

// ============================================================================
// 6. UNIFIED NON-REDUNDANT NOTIFICATION ROUTER (Section 23)
// ============================================================================

export type NotificationChannel =
  | 'none'
  | 'subtle_feedback'
  | 'activity_persistent'
  | 'permission_contextual'
  | 'critical_alert';

export interface UnifiedNotice {
  id: string;
  dedupeKey: string;
  title: string;
  detail?: string;
  severity: 'info' | 'warning' | 'critical';
  kind: 'simple_action' | 'relevant_event' | 'authorization' | 'critical_failure';
  channel: NotificationChannel;
  createdAt: number;
  count: number;
}

export function routeNotificationChannel(
  kind: UnifiedNotice['kind'],
  pref: NotificationPrefId
): NotificationChannel {
  if (kind === 'authorization') return 'permission_contextual';
  if (kind === 'critical_failure') return 'critical_alert';
  if (pref === 'critical_only') return 'none';
  if (kind === 'simple_action') {
    return pref === 'all' ? 'subtle_feedback' : 'none';
  }
  return 'activity_persistent';
}

export function mergeUnifiedNotice(
  existing: UnifiedNotice[],
  incoming: Omit<UnifiedNotice, 'id' | 'channel' | 'createdAt' | 'count'>,
  pref: NotificationPrefId,
  nowMs = Date.now()
): UnifiedNotice[] {
  const channel = routeNotificationChannel(incoming.kind, pref);
  if (channel === 'none') return existing;

  const idx = existing.findIndex((n) => n.dedupeKey === incoming.dedupeKey);
  if (idx >= 0) {
    const updated = [...existing];
    updated[idx] = {
      ...updated[idx],
      title: incoming.title,
      detail: incoming.detail,
      createdAt: nowMs,
      count: updated[idx].count + 1,
    };
    return updated;
  }

  return [
    {
      ...incoming,
      id: `notice-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
      channel,
      createdAt: nowMs,
      count: 1,
    },
    ...existing,
  ].slice(0, 12);
}

// ============================================================================
// 7. PROGRESSIVE KNOWLEDGE GRAPH FOCUS HELPER (Section 18)
// ============================================================================

export function buildFocusedGraphView(params: {
  entities: KgEntityRecord[];
  relations: KgRelationRecord[];
  focusEntityId: string | null;
  depth: 1 | 2;
  searchFilter?: string;
  typeFilter?: string;
  maxNodes?: number;
}): {
  focusEntity: KgEntityRecord | null;
  visibleEntities: KgEntityRecord[];
  visibleRelations: KgRelationRecord[];
  hiddenCount: number;
} {
  const maxNodes = params.maxNodes ?? 18;
  const filteredPool = params.entities.filter((e) => {
    if (params.typeFilter && params.typeFilter !== 'all' && e.entityType !== params.typeFilter) {
      return false;
    }
    if (params.searchFilter && params.searchFilter.trim()) {
      const q = normalizeQuery(params.searchFilter);
      return (
        normalizeQuery(e.name).includes(q) || normalizeQuery(e.summary).includes(q)
      );
    }
    return true;
  });

  if (filteredPool.length === 0) {
    return { focusEntity: null, visibleEntities: [], visibleRelations: [], hiddenCount: 0 };
  }

  // Pick explicit focus entity or the most connected entity in the filtered pool
  const degree = new Map<string, number>();
  for (const r of params.relations) {
    degree.set(r.sourceEntityId, (degree.get(r.sourceEntityId) || 0) + 1);
    degree.set(r.targetEntityId, (degree.get(r.targetEntityId) || 0) + 1);
  }

  const focusEntity =
    (params.focusEntityId && filteredPool.find((e) => e.id === params.focusEntityId)) ||
    [...filteredPool].sort((a, b) => (degree.get(b.id) || 0) - (degree.get(a.id) || 0))[0];

  const poolMap = new Map(params.entities.map((e) => [e.id, e]));
  const includedIds = new Set<string>([focusEntity.id]);

  // Expand hop by hop progressively instead of dumping entire graph
  let frontier = new Set<string>([focusEntity.id]);
  for (let hop = 0; hop < params.depth; hop += 1) {
    const nextFrontier = new Set<string>();
    for (const rel of params.relations) {
      if (includedIds.size >= maxNodes) break;
      if (frontier.has(rel.sourceEntityId) && poolMap.has(rel.targetEntityId)) {
        if (!includedIds.has(rel.targetEntityId)) {
          includedIds.add(rel.targetEntityId);
          nextFrontier.add(rel.targetEntityId);
        }
      } else if (frontier.has(rel.targetEntityId) && poolMap.has(rel.sourceEntityId)) {
        if (!includedIds.has(rel.sourceEntityId)) {
          includedIds.add(rel.sourceEntityId);
          nextFrontier.add(rel.sourceEntityId);
        }
      }
    }
    frontier = nextFrontier;
  }

  // If entity has no relations yet, show up to 8 context entities from filtered pool
  if (includedIds.size === 1 && filteredPool.length > 1) {
    for (const e of filteredPool.slice(0, Math.min(8, maxNodes))) {
      includedIds.add(e.id);
    }
  }

  const visibleEntities = params.entities.filter((e) => includedIds.has(e.id));
  const visibleRelations = params.relations.filter(
    (r) => includedIds.has(r.sourceEntityId) && includedIds.has(r.targetEntityId)
  );

  return {
    focusEntity,
    visibleEntities,
    visibleRelations,
    hiddenCount: Math.max(0, params.entities.length - visibleEntities.length),
  };
}
