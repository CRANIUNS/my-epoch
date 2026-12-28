import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  Brain,
  FolderCode,
  LogOut,
  MessageSquare,
  Moon,
  OctagonAlert,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sun,
  Workflow,
} from 'lucide-react';
import {
  ALLOWED_OWNER_EMAIL,
  auth,
  getWorkspaceAccessToken,
  signInWithGooglePrivate,
  signOutOwner,
} from './services/firebase';
import {
  buildSafeRestorePayload,
  createEpochBackupBundle,
  uploadBackupToGoogleDrive,
  validateBackupBundle,
} from './utils/backupRecovery';
import { computeMaturityBaseline } from './utils/maturityMetrics';
import * as repo from './services/firestoreRepo';
import {
  fetchSystemCapabilities,
  streamAgentRun,
  verifyBackendSession,
} from './services/apiClient';
import type {
  AgentProfileRecord,
  AuditLogRecord,
  CognitiveEventRecord,
  ConversationRecord,
  DataLineageRecord,
  DreamCycleRecord,
  EpochNavSection,
  ExperienceRecord,
  GoalRecord,
  IntegrationRecord,
  KgEntityRecord,
  KgRelationRecord,
  McpServerRecord,
  MemoryCategory,
  MemoryRecord,
  MessageAttachment,
  MessageRecord,
  PermissionDecision,
  PermissionRecord,
  PermissionRequestRecord,
  PolicyConditions,
  PolicyRecord,
  PrivacyClassification,
  ProviderConfigRecord,
  ReflectionRecord,
  ScheduleRecord,
  SkillRecord,
  SkillVersionRecord,
  StateSnapshotRecord,
  TaskRecord,
  ToolExecutionTrace,
  UsageMetricRecord,
  UserSettingsRecord,
  WorkflowRecord,
  WorkspaceFileRecord,
} from './types/epoch';
import type {
  ServerEnvironmentDiagnostic,
  ServerProviderStatusEntry,
} from './components/PrivacyModelsSettingsView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { PrivateAuthGate } from './components/PrivateAuthGate';
import { AssistantView } from './components/AssistantView';
import { EpochHud } from './components/EpochHud';
import { ContextualPanel, type ContextualPanelTarget } from './components/ContextualPanel';
import { CommandPalette } from './components/CommandPalette';
import { UnifiedToast } from './components/UnifiedToast';
import {
  ActivityUnifiedList,
  AppearancePersonalizationView,
  HubSubNav,
} from './components/Phase3Hubs';
import {
  deriveHudState,
  loadUiPreferences,
  mergeUnifiedNotice,
  saveUiPreferences,
  type ActivitySubTab,
  type AutomationSubTab,
  type KnowledgeSubTab,
  type PrimaryAreaId,
  type RouteTarget,
  type SearchResultItem,
  type SettingsSubTab,
  type UiPreferences,
  type UnifiedNotice,
} from './utils/uiExperience';

// Lazy-loaded heavy modules (Section 25 — performance & fast first load)
const WorkspaceView = lazy(() =>
  import('./components/WorkspaceView').then((m) => ({ default: m.WorkspaceView }))
);
const ActivityView = lazy(() =>
  import('./components/ActivityTasksView').then((m) => ({ default: m.ActivityView }))
);
const TasksView = lazy(() =>
  import('./components/ActivityTasksView').then((m) => ({ default: m.TasksView }))
);
const MemoryView = lazy(() =>
  import('./components/MemorySkillsAgentsView').then((m) => ({ default: m.MemoryView }))
);
const SkillsView = lazy(() =>
  import('./components/MemorySkillsAgentsView').then((m) => ({ default: m.SkillsView }))
);
const AgentsView = lazy(() =>
  import('./components/MemorySkillsAgentsView').then((m) => ({ default: m.AgentsView }))
);
const IntegrationsView = lazy(() =>
  import('./components/IntegrationsMcpView').then((m) => ({ default: m.IntegrationsView }))
);
const McpView = lazy(() =>
  import('./components/IntegrationsMcpView').then((m) => ({ default: m.McpView }))
);
const PrivacyView = lazy(() =>
  import('./components/PrivacyModelsSettingsView').then((m) => ({ default: m.PrivacyView }))
);
const ModelsView = lazy(() =>
  import('./components/PrivacyModelsSettingsView').then((m) => ({ default: m.ModelsView }))
);
const SettingsView = lazy(() =>
  import('./components/PrivacyModelsSettingsView').then((m) => ({ default: m.SettingsView }))
);
const CognitiveEvolutionView = lazy(() =>
  import('./components/CognitiveEvolutionView').then((m) => ({ default: m.CognitiveEvolutionView }))
);
const GoalsWorkflowsView = lazy(() =>
  import('./components/GoalsWorkflowsView').then((m) => ({ default: m.GoalsWorkflowsView }))
);

// 6 Primary Navigation Categories (Section 7 — concise, predictable, complete)
const PRIMARY_NAV: Array<{
  id: PrimaryAreaId;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'assistant', label: 'Assistente', shortLabel: 'Assistente', icon: MessageSquare },
  { id: 'activity', label: 'Atividade', shortLabel: 'Atividade', icon: Activity },
  { id: 'workspace', label: 'Workspace', shortLabel: 'Workspace', icon: FolderCode },
  { id: 'knowledge', label: 'Conhecimento', shortLabel: 'Saber', icon: Brain },
  { id: 'automation', label: 'Automação', shortLabel: 'Automações', icon: Workflow },
  { id: 'settings', label: 'Configurações', shortLabel: 'Ajustes', icon: Settings },
];

function mapLegacySectionToRoute(legacy: EpochNavSection): RouteTarget {
  switch (legacy) {
    case 'assistant':
      return { area: 'assistant' };
    case 'activity':
      return { area: 'activity', subTab: 'heartbeat' };
    case 'tasks':
      return { area: 'activity', subTab: 'tasks' };
    case 'goals':
      return { area: 'activity', subTab: 'goals' };
    case 'workspace':
      return { area: 'workspace' };
    case 'memory':
      return { area: 'knowledge', subTab: 'memories' };
    case 'evolution':
      return { area: 'knowledge', subTab: 'timeline' };
    case 'skills':
      return { area: 'automation', subTab: 'skills' };
    case 'agents':
      return { area: 'automation', subTab: 'agents' };
    case 'integrations':
      return { area: 'automation', subTab: 'integrations' };
    case 'mcp':
      return { area: 'automation', subTab: 'mcp' };
    case 'privacy':
      return { area: 'settings', subTab: 'privacy' };
    case 'models':
      return { area: 'settings', subTab: 'models' };
    case 'settings':
      return { area: 'settings', subTab: 'system' };
  }
}

const ViewLoadingFallback: React.FC = () => (
  <div className="h-64 flex items-center justify-center text-xs text-neutral-500">
    Carregando área...
  </div>
);

function EpochAppInner() {
  // Auth state
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // 4-Region Navigation & Sub-Tab State
  const [area, setArea] = useState<PrimaryAreaId>('assistant');
  const [activityTab, setActivityTab] = useState<ActivitySubTab>('overview');
  const [knowledgeTab, setKnowledgeTab] = useState<KnowledgeSubTab>('memories');
  const [automationTab, setAutomationTab] = useState<AutomationSubTab>('skills');
  const [settingsTab, setSettingsTab] = useState<SettingsSubTab>('privacy');
  const [selectedWorkspaceFileId, setSelectedWorkspaceFileId] = useState<string | null>(null);
  const [assistantDraftOverride, setAssistantDraftOverride] = useState<string | undefined>(undefined);

  // Region 4 Contextual Panel, Command Palette, Unified Notices & Connectivity
  const [panelTarget, setPanelTarget] = useState<ContextualPanelTarget | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [notices, setNotices] = useState<UnifiedNotice[]>([]);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Theme & Design System Preferences
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>(() => {
    if (typeof window === 'undefined') return 'dark';
    const saved = window.localStorage.getItem('epoch-theme');
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'dark';
  });
  const [uiPrefs, setUiPrefs] = useState<UiPreferences>(() => loadUiPreferences());

  // Persistent Firestore collections
  const [settings, setSettings] = useState<UserSettingsRecord | null>(null);
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [skillVersions, setSkillVersions] = useState<SkillVersionRecord[]>([]);
  const [agents, setAgents] = useState<AgentProfileRecord[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [permissions, setPermissions] = useState<PermissionRecord[]>([]);
  const [permissionRequests, setPermissionRequests] = useState<PermissionRequestRecord[]>([]);
  const [policies, setPolicies] = useState<PolicyRecord[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationRecord[]>([]);
  const [providers, setProviders] = useState<ProviderConfigRecord[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerRecord[]>([]);
  const [files, setFiles] = useState<WorkspaceFileRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [usage, setUsage] = useState<UsageMetricRecord[]>([]);

  // Phase II Cognitive Evolution & Governance collections
  const [experiences, setExperiences] = useState<ExperienceRecord[]>([]);
  const [reflections, setReflections] = useState<ReflectionRecord[]>([]);
  const [dreamCycles, setDreamCycles] = useState<DreamCycleRecord[]>([]);
  const [kgEntities, setKgEntities] = useState<KgEntityRecord[]>([]);
  const [kgRelations, setKgRelations] = useState<KgRelationRecord[]>([]);
  const [goals, setGoals] = useState<GoalRecord[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowRecord[]>([]);
  const [dataLineage, setDataLineage] = useState<DataLineageRecord[]>([]);
  const [cognitiveTimeline, setCognitiveTimeline] = useState<CognitiveEventRecord[]>([]);
  const [snapshots, setSnapshots] = useState<StateSnapshotRecord[]>([]);

  // Backend capabilities
  const [capabilities, setCapabilities] = useState<{
    providers: Record<string, ServerProviderStatusEntry>;
    environment?: ServerEnvironmentDiagnostic;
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
  }>({
    providers: { gemini: { configured: true, enabled: true, source: 'native_aistudio' } },
    opencodeMatrix: [],
    browserCapabilities: [],
    heartbeatSecretConfigured: false,
    appsScriptSnippet: '',
    recentHeartbeats: [],
  });

  // Streaming agent loop state
  const [selectedModel, setSelectedModel] = useState('gemini::gemini-helium');
  const [selectedAgentId, setSelectedAgentId] = useState('default');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [activePhase, setActivePhase] = useState<string | null>(null);
  const [liveToolTraces, setLiveToolTraces] = useState<ToolExecutionTrace[]>([]);
  const [retrievedMemoriesCount, setRetrievedMemoriesCount] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const activeConvIdRef = useRef<string | null>(null);
  const selectSeqRef = useRef(0);
  const isStreamingRef = useRef(false);

  useEffect(() => {
    activeConvIdRef.current = activeConversationId;
  }, [activeConversationId]);
  useEffect(() => {
    isStreamingRef.current = isStreaming;
  }, [isStreaming]);

  const pushNotice = useCallback(
    (incoming: Omit<UnifiedNotice, 'id' | 'channel' | 'createdAt' | 'count'>) => {
      setNotices((prev) => mergeUnifiedNotice(prev, incoming, uiPrefs.notifications));
    },
    [uiPrefs.notifications]
  );

  const updateUiPrefs = useCallback((patch: Partial<UiPreferences>) => {
    setUiPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveUiPreferences(next);
      return next;
    });
  }, []);

  // Sync Tailwind `.dark` class + dynamic <meta name="theme-color"> + OS prefers-color-scheme listener
  useEffect(() => {
    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const isDark = theme === 'dark' || (theme === 'system' && mq.matches);
      root.classList.toggle('dark', isDark);
      let metaTheme = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
      if (!metaTheme) {
        metaTheme = document.createElement('meta');
        metaTheme.name = 'theme-color';
        document.head.appendChild(metaTheme);
      }
      metaTheme.content = isDark ? '#09090b' : '#fafafa';
    };
    apply();
    window.localStorage.setItem('epoch-theme', theme);
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.accent = uiPrefs.accent;
    root.dataset.density = uiPrefs.density;
    root.dataset.fontScale = uiPrefs.fontScale;
  }, [uiPrefs.accent, uiPrefs.density, uiPrefs.fontScale]);

  // Online/offline listeners
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Global Cmd/Ctrl+K shortcut for Universal Search & Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Auto-dismiss subtle non-critical notices after 4.5s
  useEffect(() => {
    const subtle = notices.filter((n) => n.channel === 'subtle_feedback');
    if (subtle.length === 0) return;
    const timer = window.setTimeout(() => {
      const oldestId = subtle[subtle.length - 1].id;
      setNotices((prev) => prev.filter((n) => n.id !== oldestId));
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [notices]);

  const navigateToRoute = useCallback((target: RouteTarget) => {
    setArea(target.area);
    if (target.area === 'activity' && target.subTab) {
      setActivityTab(target.subTab as ActivitySubTab);
    } else if (target.area === 'knowledge' && target.subTab) {
      setKnowledgeTab(target.subTab as KnowledgeSubTab);
    } else if (target.area === 'automation' && target.subTab) {
      setAutomationTab(target.subTab as AutomationSubTab);
    } else if (target.area === 'settings' && target.subTab) {
      setSettingsTab(target.subTab as SettingsSubTab);
    }
  }, []);

  const loadCapabilities = useCallback(async () => {
    const caps = await fetchSystemCapabilities();
    setCapabilities(caps);
  }, []);

  const hydrateWorkspace = useCallback(
    async (firebaseUser: User) => {
      const verified = await verifyBackendSession();
      const ownerSettings = await repo.ensureOwnerBootstrap(verified.owner);
      setSettings(ownerSettings);
      if (ownerSettings.theme) setTheme(ownerSettings.theme);

      const [
        convs,
        mems,
        skls,
        sklVers,
        agts,
        tsks,
        schs,
        perms,
        preqs,
        pols,
        ints,
        prvs,
        mcps,
        fls,
        auds,
        usgs,
        exps,
        rfls,
        drms,
        kges,
        kgrs,
        gols,
        wfls,
        lins,
        ctim,
        snps,
      ] = await Promise.all([
        repo.listConversations(),
        repo.listMemories(),
        repo.listSkills(),
        repo.listSkillVersions(),
        repo.listAgents(),
        repo.listTasks(),
        repo.listSchedules(),
        repo.listPermissions(),
        repo.listPermissionRequests(),
        repo.listPolicies(),
        repo.listIntegrations(),
        repo.listProviders(),
        repo.listMcpServers(),
        repo.listWorkspaceFiles(),
        repo.listAuditLogs(),
        repo.listTodayUsage(),
        repo.listExperiences(),
        repo.listReflections(),
        repo.listDreamCycles(),
        repo.listKgEntities(),
        repo.listKgRelations(),
        repo.listGoals(),
        repo.listWorkflows(),
        repo.listDataLineage(),
        repo.listCognitiveTimeline(),
        repo.listStateSnapshots(),
      ]);

      setConversations(convs);
      setMemories(mems);
      setSkills(skls);
      setSkillVersions(sklVers);
      setAgents(agts);
      setTasks(tsks);
      setSchedules(schs);
      setPermissions(perms);
      setPermissionRequests(preqs);
      setPolicies(pols);
      setIntegrations(ints);
      setProviders(prvs);
      setMcpServers(mcps);
      setFiles(fls);
      setAuditLogs(auds);
      setUsage(usgs);
      setExperiences(exps);
      setReflections(rfls);
      setDreamCycles(drms);
      setKgEntities(kges);
      setKgRelations(kgrs);
      setGoals(gols);
      setWorkflows(wfls);
      setDataLineage(lins);
      setCognitiveTimeline(ctim);
      setSnapshots(snps);

      if (convs.length > 0) {
        setActiveConversationId(convs[0].id);
        const msgs = await repo.listConversationMessages(convs[0].id);
        setMessages(msgs);
      }

      await loadCapabilities();
      void repo.recordSession().catch(() => {});
      void repo.incrementDailyUsage({ firestoreReads: 26, backendRequests: 2 }).catch(() => {});
      void firebaseUser;
    },
    [loadCapabilities]
  );

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (!u) {
        setUser(null);
        setSettings(null);
        setConversations([]);
        setActiveConversationId(null);
        setMessages([]);
        setMemories([]);
        setSkills([]);
        setSkillVersions([]);
        setAgents([]);
        setTasks([]);
        setSchedules([]);
        setPermissions([]);
        setPermissionRequests([]);
        setPolicies([]);
        setIntegrations([]);
        setProviders([]);
        setMcpServers([]);
        setFiles([]);
        setAuditLogs([]);
        setUsage([]);
        setExperiences([]);
        setReflections([]);
        setDreamCycles([]);
        setKgEntities([]);
        setKgRelations([]);
        setGoals([]);
        setWorkflows([]);
        setDataLineage([]);
        setCognitiveTimeline([]);
        setSnapshots([]);
        setPanelTarget(null);
        setSelectedWorkspaceFileId(null);
        abortRef.current?.abort();
        setAuthChecking(false);
        return;
      }
      const email = (u.email || '').toLowerCase();
      if (!ALLOWED_OWNER_EMAIL || email !== ALLOWED_OWNER_EMAIL || !u.emailVerified) {
        await signOutOwner();
        setUser(null);
        setAuthError(
          'Acesso negado: esta conta Google não está autorizada nesta instância privada do EPOCH.'
        );
        setAuthChecking(false);
        return;
      }
      try {
        setUser(u);
        await hydrateWorkspace(u);
        setAuthError(null);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Erro ao inicializar sessão segura.');
        setUser(null);
      } finally {
        setAuthChecking(false);
      }
    });
    return unsub;
  }, [hydrateWorkspace]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithGooglePrivate();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Falha na autenticação com Google.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSelectConversation = async (id: string) => {
    const seq = ++selectSeqRef.current;
    setActiveConversationId(id);
    const msgs = await repo.listConversationMessages(id);
    if (selectSeqRef.current === seq) {
      setMessages(msgs);
    }
  };

  const handleNewConversation = async () => {
    const [, modelId] = selectedModel.split('::');
    const created = await repo.createConversation(
      'Nova conversa',
      modelId || 'gemini-helium',
      selectedAgentId
    );
    setConversations((prev) => [created, ...prev]);
    setActiveConversationId(created.id);
    setMessages([]);
  };

  const handleDeleteConversation = async (id: string) => {
    await repo.deleteConversation(id);
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeConversationId === id) {
      setActiveConversationId(null);
      setMessages([]);
    }
  };

  const handleDecidePermission = async (
    req: PermissionRequestRecord,
    decision: PermissionDecision,
    options?: { expiresAt?: string; conditions?: PolicyConditions }
  ) => {
    const isAllow = decision.startsWith('allow_');
    const createdPerm = await repo.createPermission({
      toolId: req.toolId,
      operation: req.operation,
      resourcePattern: req.resource || '*',
      decision,
      riskLevel: req.riskLevel,
      conditions: options?.conditions,
      expiresAt: options?.expiresAt,
    });
    await repo.resolvePermissionRequest(req.id, isAllow ? 'approved' : 'denied');
    const audit = await repo.appendAuditLog({
      category: 'permission',
      action: `${req.toolId}:${req.operation}`,
      target: req.resource,
      outcome: isAllow ? 'allowed' : 'denied',
      details: `Decisão do proprietário: ${decision}`,
    });

    setPermissions((prev) => [createdPerm, ...prev]);
    setPermissionRequests((prev) =>
      prev.map((r) => (r.id === req.id ? { ...r, status: isAllow ? 'approved' : 'denied' } : r))
    );
    setAuditLogs((prev) => [audit, ...prev]);
    pushNotice({
      dedupeKey: `perm-${req.id}`,
      title: isAllow ? 'Autorização concedida' : 'Solicitação negada',
      detail: `${req.toolId} (${req.operation.replace(/_/g, ' ')})`,
      severity: 'info',
      kind: 'simple_action',
    });
  };

  const handleToggleEmergencyStop = async (active: boolean) => {
    await repo.updateOwnerSettings({ emergencyStop: active });
    void repo.syncEmergencyStopProfile(active);
    setSettings((prev) => (prev ? { ...prev, emergencyStop: active } : prev));
    if (active) {
      abortRef.current?.abort();
      const temps = permissions.filter(
        (p) =>
          p.active &&
          (p.decision === 'allow_once' ||
            p.decision === 'allow_session' ||
            p.decision === 'allow_timed')
      );
      await Promise.all(temps.map((p) => repo.revokePermission(p.id)));
      setPermissions((prev) =>
        prev.map((p) => (temps.some((t) => t.id === p.id) ? { ...p, active: false } : p))
      );
    }
    const audit = await repo.appendAuditLog({
      category: 'security',
      action: active ? 'emergency_stop_activated' : 'emergency_stop_deactivated',
      target: 'epoch_global',
      outcome: active ? 'revoked' : 'allowed',
      details: active
        ? 'Interruptor de emergência ativado; autorizações temporárias invalidadas.'
        : 'Interruptor de emergência desativado pelo proprietário.',
    });
    setAuditLogs((prev) => [audit, ...prev]);
    pushNotice({
      dedupeKey: 'emergency-stop',
      title: active ? 'Autonomia suspensa' : 'Autonomia retomada',
      detail: active
        ? 'Execuções e permissões temporárias foram interrompidas imediatamente.'
        : 'O EPOCH voltou a aceitar operações autorizadas.',
      severity: active ? 'critical' : 'info',
      kind: active ? 'critical_failure' : 'simple_action',
    });
  };

  const handleSendMessage = async (
    text: string,
    attachments: MessageAttachment[],
    enableWebGrounding: boolean
  ) => {
    if (isStreamingRef.current) {
      abortRef.current?.abort();
    }
    let convId = activeConversationId;
    const [providerType, modelId] = selectedModel.split('::');
    const rolePreferredModel =
      providerType === 'gemini' && settings?.roleModelMap?.main
        ? settings.roleModelMap.main
        : modelId;

    if (!convId) {
      const conv = await repo.createConversation(
        text.slice(0, 64),
        rolePreferredModel || 'gemini-helium',
        selectedAgentId
      );
      convId = conv.id;
      setConversations((prev) => [conv, ...prev]);
      setActiveConversationId(conv.id);
    } else if (messages.length === 0) {
      await repo.updateConversation(convId, { title: text.slice(0, 64) });
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, title: text.slice(0, 64) } : c))
      );
    }
    const targetConvId = convId;

    const userMsg = await repo.appendMessage({
      conversationId: convId,
      role: 'user',
      content: text,
      attachments: attachments.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
      })),
    });
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);

    setIsStreaming(true);
    setStreamingText('');
    setActivePhase('Analisando contexto e memória relevante...');
    setLiveToolTraces([]);
    setRetrievedMemoriesCount(0);

    const controller = new AbortController();
    abortRef.current = controller;

    let assembled = '';
    const collectedTraces: ToolExecutionTrace[] = [];

    const activeAgent = agents.find((a) => a.id === selectedAgentId);
    const matchingProvider = providers.find(
      (p) => p.providerType === providerType && p.modelId === modelId
    );

    try {
      await streamAgentRun(
        {
          prompt: text,
          history: nextHistory.slice(0, -1).slice(-12).map((m) => ({
            role: m.role === 'user' ? 'user' : 'assistant',
            content: m.content.slice(0, 8000),
          })),
          attachments,
          modelId: rolePreferredModel || 'gemini-helium',
          providerType: providerType || 'gemini',
          customBaseUrl: matchingProvider?.baseUrl,
          enableWebGrounding,
          agentsMd: settings?.agentsMd,
          activeAgentInstructions: activeAgent?.instructions,
          interactionStyle: uiPrefs.interactionStyle,
          memories: memories.filter((m) => !m.archived).slice(0, 80),
          skills: skills.filter((s) => s.enabled).slice(0, 30),
          workflows: workflows.filter((w) => w.enabled).slice(0, 20),
          integrations,
          experiences: experiences.filter((e) => !e.archived).slice(0, 40),
          kgEntities: kgEntities.slice(0, 80),
          kgRelations: kgRelations.slice(0, 120),
          goals: goals.filter((g) => g.status === 'active').slice(0, 30),
          tasks: tasks.filter((t) => t.status !== 'completed' && t.status !== 'cancelled').slice(0, 30),
          permissions,
          policies,
          mcpServers,
          providerAllowsSensitiveData: Boolean(matchingProvider?.allowSensitiveData),
          emergencyStop: Boolean(settings?.emergencyStop),
          limits: {
            maxIterations: settings?.maxIterations ?? 6,
            maxToolCalls: settings?.maxToolCalls ?? 12,
            maxTokensPerRun: settings?.maxTokensPerRun ?? 32000,
            executionTimeoutSec: settings?.executionTimeoutSec ?? 90,
          },
        },
        (event) => {
          if (event.type === 'phase') {
            setActivePhase(String(event.payload.label || 'Processando...'));
          } else if (event.type === 'memory_retrieved') {
            setRetrievedMemoriesCount(Number(event.payload.count || 0));
          } else if (event.type === 'text_delta') {
            assembled += String(event.payload.text || '');
            setStreamingText(assembled);
          } else if (event.type === 'tool_result') {
            const trace = event.payload.trace as ToolExecutionTrace | undefined;
            if (trace) {
              collectedTraces.push(trace);
              setLiveToolTraces([...collectedTraces]);
            }
            const consumeId = event.payload.consumePermissionId as string | undefined;
            if (consumeId) {
              void repo.revokePermission(consumeId).then(() => {
                setPermissions((prev) =>
                  prev.map((p) => (p.id === consumeId ? { ...p, active: false } : p))
                );
              });
            }
          } else if (event.type === 'permission_required') {
            const payload = event.payload as unknown as Omit<
              PermissionRequestRecord,
              'id' | 'ownerId' | 'createdAt' | 'updatedAt'
            >;
            void repo.createPermissionRequest(payload).then((createdReq) => {
              setPermissionRequests((prev) => [createdReq, ...prev]);
            });
          } else if (event.type === 'audit') {
            const p = event.payload;
            void repo
              .appendAuditLog({
                category: (p.category as AuditLogRecord['category']) || 'tool',
                action: String(p.action || 'tool_call'),
                target: String(p.target || 'agent'),
                outcome: (p.outcome as AuditLogRecord['outcome']) || 'executed',
                details: String(p.details || ''),
              })
              .then((aud) => setAuditLogs((prev) => [aud, ...prev]));
          } else if (event.type === 'learning') {
            const propMem = event.payload.proposedMemory as
              | {
                  category: MemoryCategory;
                  title: string;
                  content: string;
                  sensitivity: 'low' | 'medium' | 'high';
                }
              | undefined;
            if (propMem) {
              void repo
                .createMemory({
                  category: propMem.category,
                  title: propMem.title,
                  content: propMem.content,
                  origin: 'agent_learning',
                  confirmed: false,
                  sensitivity: propMem.sensitivity || 'low',
                })
                .then((m) => {
                  setMemories((prev) => [m, ...prev]);
                  return repo
                    .appendCognitiveEvent({
                      category: 'memory',
                      title: `Memória registrada: ${m.title}`,
                      summary: `Categoria ${m.category} proposta pelo agente (aguardando confirmação do proprietário).`,
                      relevance: 0.72,
                      entityRef: m.id,
                    })
                    .then((ev) => setCognitiveTimeline((prev) => [ev, ...prev]));
                });
            }
            const propSkill = event.payload.proposedSkill as
              | { name: string; description: string; markdown: string }
              | undefined;
            if (propSkill) {
              const slug =
                propSkill.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 64) || 'skill';
              void repo
                .createSkillWithVersion({
                  slug,
                  name: propSkill.name,
                  description: propSkill.description,
                  kind: 'instruction',
                  markdown: propSkill.markdown,
                  source: 'autonomous',
                })
                .then((s) => {
                  setSkills((prev) => [s, ...prev]);
                  return repo
                    .appendCognitiveEvent({
                      category: 'skill_created',
                      title: `Skill instrucional criada: ${s.name}`,
                      summary: s.description,
                      relevance: 0.85,
                      entityRef: s.id,
                    })
                    .then((ev) => setCognitiveTimeline((prev) => [ev, ...prev]));
                });
            }
          } else if (event.type === 'reflection') {
            const expInput = event.payload.experience as
              | Omit<ExperienceRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
              | undefined;
            const rflInput = event.payload.reflection as
              | Omit<ReflectionRecord, 'id' | 'ownerId' | 'createdAt'>
              | undefined;
            if (expInput) {
              void repo.createExperience(expInput).then((createdExp) => {
                setExperiences((prev) => [createdExp, ...prev]);
                if (rflInput) {
                  void repo
                    .createReflection({
                      ...rflInput,
                      experienceId: createdExp.id,
                    })
                    .then((createdRfl) => {
                      setReflections((prev) => [createdRfl, ...prev]);
                    });
                }
                void repo
                  .appendCognitiveEvent({
                    category: 'reflection',
                    title: `Reflexão pós-execução (${createdExp.outcome})`,
                    summary: `${createdExp.objective.slice(0, 140)} — ${createdExp.verifiedOutcome}`,
                    relevance: createdExp.outcome === 'failed' ? 0.9 : 0.75,
                    entityRef: createdExp.id,
                    evidence: createdExp.evidence,
                  })
                  .then((ev) => setCognitiveTimeline((prev) => [ev, ...prev]));
              });
            }
          } else if (event.type === 'lineage') {
            const lp = event.payload;
            void repo
              .createDataLineage({
                source: String(lp.source || 'tool'),
                toolId: String(lp.toolId || 'agent'),
                permissionRef: String(lp.permissionRef || 'active_owner_grant'),
                storageTarget: String(lp.storageTarget || 'session_context'),
                classification: (lp.classification as PrivacyClassification) || 'internal',
                destinations: Array.isArray(lp.destinations) ? (lp.destinations as string[]) : [],
                deleted: false,
              })
              .then((lin) => setDataLineage((prev) => [lin, ...prev]));
          } else if (event.type === 'usage') {
            const deltaCalls = Number(event.payload.modelCalls || 1);
            const deltaTokens = Number(event.payload.estimatedTokens || 0);
            void repo
              .incrementDailyUsage({
                modelCalls: deltaCalls,
                estimatedTokens: deltaTokens,
                backendRequests: 1,
                firestoreWrites: 2,
              })
              .catch(() => undefined);
            // Optimistic local update avoids re-reading 30 usage docs on every chat turn
            const todayKey = new Date().toISOString().slice(0, 10);
            setUsage((prev) => {
              const idx = prev.findIndex((u) => u.dayKey === todayKey);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = {
                  ...next[idx],
                  modelCalls: (next[idx].modelCalls || 0) + deltaCalls,
                  estimatedTokens: (next[idx].estimatedTokens || 0) + deltaTokens,
                  backendRequests: (next[idx].backendRequests || 0) + 1,
                  firestoreWrites: (next[idx].firestoreWrites || 0) + 2,
                };
                return next;
              }
              return [
                {
                  id: `local_${todayKey}`,
                  ownerId: user?.uid || 'owner',
                  dayKey: todayKey,
                  modelCalls: deltaCalls,
                  estimatedTokens: deltaTokens,
                  firestoreReads: 0,
                  firestoreWrites: 2,
                  heartbeatRuns: 0,
                  backendRequests: 1,
                },
                ...prev,
              ];
            });
          } else if (event.type === 'error') {
            assembled += `\n\n[Aviso do sistema]: ${String(event.payload.message || 'Erro no ciclo agêntico.')}`;
            setStreamingText(assembled);
          }
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        assembled += `\n\n[Erro]: ${err instanceof Error ? err.message : 'Falha na comunicação com o backend.'}`;
      } else {
        assembled += assembled
          ? '\n\n[Execução interrompida pelo proprietário.]'
          : '[Execução interrompida pelo proprietário.]';
      }
    } finally {
      setIsStreaming(false);
      setActivePhase(null);
      abortRef.current = null;
      if (assembled.trim()) {
        try {
          const assistantMsg = await repo.appendMessage({
            conversationId: targetConvId,
            role: 'assistant',
            content: assembled,
            modelId: rolePreferredModel || 'gemini-helium',
            toolEvents: collectedTraces,
          });
          // Only append into visible state if user is still viewing the same conversation
          if (activeConvIdRef.current === targetConvId) {
            setMessages((prev) => [...prev, assistantMsg]);
          }
          await repo.updateConversation(targetConvId, { messageCount: nextHistory.length + 1 });
        } catch (persistErr) {
          pushNotice({
            dedupeKey: 'msg-persist-err',
            title: 'Falha ao salvar resposta',
            detail: persistErr instanceof Error ? persistErr.message : 'Erro ao gravar no Firestore.',
            severity: 'warning',
            kind: 'relevant_event',
          });
        }
      }
      setStreamingText('');
      setLiveToolTraces([]);
    }
  };

  const handleCreateBackgroundTask = async (title: string, objective: string) => {
    const t = await repo.createTask({
      title,
      objective,
      priority: 'medium',
      steps: [
        {
          id: `s-${Date.now()}`,
          title: 'Analisar contexto e executar objetivo',
          description: objective,
          dependsOn: [],
          status: 'pending',
        },
      ],
    });
    setTasks((prev) => [t, ...prev]);
    pushNotice({
      dedupeKey: `task-created-${t.id}`,
      title: 'Nova tarefa registrada na fila',
      detail: title,
      severity: 'info',
      kind: 'simple_action',
    });
  };

  const handleSelectCommandItem = (item: SearchResultItem) => {
    if (item.commandId === 'new_conversation') {
      setArea('assistant');
      void handleNewConversation();
      return;
    }
    if (item.commandId === 'create_document') {
      setArea('workspace');
      return;
    }
    if (item.commandId === 'check_calendar') {
      setArea('assistant');
      setAssistantDraftOverride('Consulte meus próximos compromissos no Google Calendar.');
      return;
    }
    if (item.commandId === 'open_permissions') {
      navigateToRoute({ area: 'settings', subTab: 'privacy' });
      return;
    }
    if (item.commandId === 'run_dream_engine') {
      navigateToRoute({ area: 'knowledge', subTab: 'dream' });
      return;
    }
    if (item.commandId === 'search_memory') {
      navigateToRoute({ area: 'knowledge', subTab: 'memories' });
      return;
    }
    if (item.commandId === 'open_appearance') {
      navigateToRoute({ area: 'settings', subTab: 'appearance' });
      return;
    }
    if (item.commandId === 'toggle_emergency_stop') {
      navigateToRoute({ area: 'settings', subTab: 'privacy' });
      pushNotice({
        dedupeKey: 'emergency-confirm-route',
        title: 'Confirme na Central de Privacidade',
        detail: 'Alterações no interruptor de emergência exigem confirmação direta.',
        severity: 'warning',
        kind: 'simple_action',
      });
      return;
    }

    if (item.route) {
      navigateToRoute(item.route);
    }

    if (item.kind === 'conversation' && item.entityId) {
      void handleSelectConversation(item.entityId);
    } else if (item.kind === 'file' && item.entityId) {
      setSelectedWorkspaceFileId(item.entityId);
    } else if (item.kind === 'memory' && item.entityId) {
      const m = memories.find((x) => x.id === item.entityId);
      if (m) setPanelTarget({ kind: 'memory', memory: m });
    } else if (item.kind === 'skill' && item.entityId) {
      const s = skills.find((x) => x.id === item.entityId);
      if (s) setPanelTarget({ kind: 'skill', skill: s });
    } else if (item.kind === 'task' && item.entityId) {
      const t = tasks.find((x) => x.id === item.entityId);
      if (t) setPanelTarget({ kind: 'task', task: t });
    } else if (item.kind === 'goal' && item.entityId) {
      const g = goals.find((x) => x.id === item.entityId);
      if (g) setPanelTarget({ kind: 'goal', goal: g });
    }
  };

  const pendingRequests = useMemo(
    () => permissionRequests.filter((r) => r.status === 'pending'),
    [permissionRequests]
  );

  const hud = useMemo(
    () =>
      deriveHudState({
        isOnline,
        emergencyStop: Boolean(settings?.emergencyStop),
        isStreaming,
        activePhase,
        liveToolTraces,
        pendingRequests,
        tasks,
        schedules,
        dreamCycles,
        auditLogs,
      }),
    [
      isOnline,
      settings?.emergencyStop,
      isStreaming,
      activePhase,
      liveToolTraces,
      pendingRequests,
      tasks,
      schedules,
      dreamCycles,
      auditLogs,
    ]
  );

  const searchCorpus = useMemo(
    () => ({
      conversations,
      files,
      memories,
      skills,
      tasks,
      goals,
      workflows,
      agents,
      integrations,
      emergencyStop: Boolean(settings?.emergencyStop),
    }),
    [
      conversations,
      files,
      memories,
      skills,
      tasks,
      goals,
      workflows,
      agents,
      integrations,
      settings?.emergencyStop,
    ]
  );

  if (authChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-[#0a0a0b] text-xs font-mono text-neutral-500">
        Verificando sessão privada do EPOCH...
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <PrivateAuthGate
          onSignIn={handleSignIn}
          isSigningIn={signingIn}
          errorMessage={authError}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        />
        <OfflineIndicator />
      </>
    );
  }

  const activeAreaMeta = PRIMARY_NAV.find((n) => n.id === area) || PRIMARY_NAV[0];

  const handleApplyDreamResult = async (result: Awaited<ReturnType<typeof import('./services/apiClient').runDreamCycleApi>>) => {
    if (result.memoriesToArchive.length > 0) {
      await Promise.all(
        result.memoriesToArchive.map((mid) => repo.updateMemory(mid, { archived: true }))
      );
      setMemories((prev) =>
        prev.map((m) =>
          result.memoriesToArchive.includes(m.id) ? { ...m, archived: true } : m
        )
      );
    }

    const createdEntities: KgEntityRecord[] = [];
    for (const ent of result.proposedEntities) {
      const created = await repo.createKgEntity({
        name: ent.name,
        normalizedName: ent.normalizedName,
        entityType: ent.entityType,
        summary: ent.summary,
        origin: 'dream_engine',
        evidence: ent.evidence,
        confidence: 0.72,
        sensitivity: 'low',
      });
      createdEntities.push(created);
    }
    if (createdEntities.length > 0) {
      setKgEntities((prev) => [...createdEntities, ...prev]);
    }

    // Persist detected contradictions on memories
    for (const pair of result.contradictionPairs || []) {
      await repo.updateMemory(pair.memoryAId, { conflictWithId: pair.memoryBId }).catch(() => undefined);
      setMemories((prev) =>
        prev.map((m) => (m.id === pair.memoryAId ? { ...m, conflictWithId: pair.memoryBId } : m))
      );
    }

    // Persist co-occurrence relations between KG entities
    const allEntities = [...createdEntities, ...kgEntities];
    const entityByNorm = new Map(allEntities.map((e) => [e.normalizedName || e.name.toLowerCase(), e]));
    const createdRels: KgRelationRecord[] = [];
    for (const rel of result.proposedRelations || []) {
      const src = entityByNorm.get(rel.sourceName);
      const tgt = entityByNorm.get(rel.targetName);
      if (src && tgt && src.id !== tgt.id) {
        const savedRel = await repo
          .createKgRelation({
            sourceEntityId: src.id,
            targetEntityId: tgt.id,
            relationType: rel.relationType,
            label: rel.label,
            origin: 'dream_engine',
            evidence: rel.evidence,
            confidence: 0.7,
            sensitivity: 'low',
          })
          .catch(() => null);
        if (savedRel) createdRels.push(savedRel);
      }
    }
    if (createdRels.length > 0) {
      setKgRelations((prev) => [...createdRels, ...prev]);
    }

    const createdSkills: SkillRecord[] = [];
    for (const skl of result.proposedSkills) {
      const created = await repo.createSkillWithVersion({
        slug: skl.slug,
        name: skl.name,
        description: skl.description,
        kind: 'instruction',
        markdown: skl.markdown,
        source: 'autonomous',
      });
      createdSkills.push(created);
    }
    if (createdSkills.length > 0) {
      setSkills((prev) => [...createdSkills, ...prev]);
      setSkillVersions(await repo.listSkillVersions());
    }

    const savedCycle = await repo.createDreamCycle(result.record);
    setDreamCycles((prev) => [savedCycle, ...prev]);
    const ev = await repo.appendCognitiveEvent({
      category: 'dream_consolidation',
      title: `Dream Engine (${savedCycle.mode}): ${savedCycle.status}`,
      summary: savedCycle.summary,
      relevance: savedCycle.operationsCount > 0 ? 0.85 : 0.4,
      entityRef: savedCycle.id,
    });
    setCognitiveTimeline((prev) => [ev, ...prev]);
    pushNotice({
      dedupeKey: `dream-${savedCycle.id}`,
      title: 'Consolidação Dream Engine concluída',
      detail: savedCycle.summary,
      severity: 'info',
      kind: 'simple_action',
    });
  };

  const handleRollbackDreamCycle = async (cycle: DreamCycleRecord) => {
    const memIdsToRestore = (cycle.changes || [])
      .filter((c) => c.type === 'memory_consolidated' || c.type === 'memory_expired')
      .map((c) => c.targetId);
    if (memIdsToRestore.length > 0) {
      await Promise.all(
        memIdsToRestore.map((mid) => repo.updateMemory(mid, { archived: false }))
      );
      setMemories((prev) =>
        prev.map((m) => (memIdsToRestore.includes(m.id) ? { ...m, archived: false } : m))
      );
    }
    await repo.markDreamCycleRolledBack(cycle.id);
    setDreamCycles((prev) =>
      prev.map((c) =>
        c.id === cycle.id ? { ...c, rolledBack: true, rollbackAvailable: false } : c
      )
    );
    const ev = await repo.appendCognitiveEvent({
      category: 'dream_consolidation',
      title: `Rollback do Dream Engine (${cycle.id.slice(0, 10)})`,
      summary: `Restauradas ${memIdsToRestore.length} memória(s) arquivada(s) no ciclo.`,
      relevance: 0.8,
      entityRef: cycle.id,
    });
    setCognitiveTimeline((prev) => [ev, ...prev]);
    pushNotice({
      dedupeKey: `dream-rollback-${cycle.id}`,
      title: 'Ciclo revertido',
      detail: `${memIdsToRestore.length} memória(s) restaurada(s).`,
      severity: 'info',
      kind: 'simple_action',
    });
  };

  const handleSaveResearchArtifact = async (title: string, markdown: string) => {
    const slug =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60) || 'pesquisa';
    const f = await repo.createWorkspaceFile({
      path: `/research/${slug}.md`,
      name: `${slug}.md`,
      mimeType: 'text/markdown',
      sizeBytes: new TextEncoder().encode(markdown).length,
      storageLocation: 'firestore_text',
      contentPreview: markdown,
    });
    setFiles((prev) => [f, ...prev]);
    pushNotice({
      dedupeKey: `artifact-${f.id}`,
      title: 'Relatório salvo no Workspace',
      detail: f.path,
      severity: 'info',
      kind: 'simple_action',
    });
  };

  return (
    <div className="min-h-screen flex bg-neutral-50 dark:bg-[#0a0a0b] text-neutral-950 dark:text-neutral-100">
      {/* REGION 1: DESKTOP COLLAPSIBLE NAVIGATION (6 Primary Categories) */}
      <aside
        className={`hidden md:flex shrink-0 flex-col border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0e0e10] transition-[width] duration-150 ${
          uiPrefs.navCollapsed ? 'w-16' : 'w-56'
        }`}
      >
        <div
          className={`h-12 flex items-center border-b border-neutral-200 dark:border-neutral-800 ${
            uiPrefs.navCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon.svg" alt="EPOCH" className="w-5 h-5 rounded shrink-0" />
            {!uiPrefs.navCollapsed && (
              <span className="font-display text-sm font-semibold tracking-tight truncate">
                EPOCH
              </span>
            )}
          </div>
          {!uiPrefs.navCollapsed && (
            <button
              type="button"
              onClick={() => updateUiPrefs({ navCollapsed: true })}
              aria-label="Recolher barra lateral"
              title="Recolher navegação"
              className="p-1 rounded text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 transition"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto p-2.5 space-y-1" aria-label="Navegação principal">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = area === item.id;
            const badgeCount =
              item.id === 'settings'
                ? pendingRequests.length
                : item.id === 'activity'
                  ? tasks.filter((t) => t.status === 'running' || t.status === 'awaiting_permission').length
                  : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setArea(item.id)}
                aria-current={active ? 'page' : undefined}
                aria-label={item.label}
                title={uiPrefs.navCollapsed ? item.label : undefined}
                className={`w-full flex items-center rounded-lg text-xs font-medium transition whitespace-nowrap ${
                  uiPrefs.navCollapsed
                    ? 'justify-center p-2.5 relative'
                    : 'justify-between gap-2.5 px-3 py-2'
                } ${
                  active
                    ? 'epoch-accent-bg'
                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-neutral-100'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {!uiPrefs.navCollapsed && <span className="truncate">{item.label}</span>}
                </span>
                {badgeCount > 0 && !uiPrefs.navCollapsed && (
                  <span className="font-mono text-[11px] tabular-nums opacity-80">
                    {badgeCount}
                  </span>
                )}
                {badgeCount > 0 && uiPrefs.navCollapsed && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-amber-500"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-2.5 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5">
          {uiPrefs.navCollapsed && (
            <button
              type="button"
              onClick={() => updateUiPrefs({ navCollapsed: false })}
              aria-label="Expandir barra lateral"
              title="Expandir navegação"
              className="w-full flex items-center justify-center p-2 rounded-lg text-neutral-500 hover:text-neutral-950 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => signOutOwner()}
            aria-label="Encerrar sessão privada"
            title="Encerrar sessão privada"
            className={`w-full inline-flex items-center justify-center gap-2 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-neutral-100 transition ${
              uiPrefs.navCollapsed ? 'p-2' : 'px-3 py-1.5'
            }`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {!uiPrefs.navCollapsed && <span>Sair</span>}
          </button>
        </div>
      </aside>

      {/* REGION 2 + REGION 3 (Main Workspace + Adaptive HUD Top Bar) */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-12 px-3 sm:px-5 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0e0e10] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon.svg" alt="EPOCH" className="w-5 h-5 rounded md:hidden shrink-0" />
            <h1 className="font-display text-sm font-semibold tracking-tight truncate">
              {activeAreaMeta.label}
            </h1>
            <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700 hidden sm:inline">
              /
            </span>
            {/* REGION 3: ADAPTIVE HUD */}
            <EpochHud
              hud={hud}
              behavior={uiPrefs.hudBehavior}
              activeArea={area}
              onNavigate={navigateToRoute}
            />
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Visible Universal Search Trigger */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Abrir busca universal e comandos (Ctrl+K)"
              className="inline-flex items-center gap-2 h-8 px-2.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#141417] text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 hover:border-neutral-300 dark:hover:border-neutral-700 transition whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">Buscar</span>
              <kbd className="hidden sm:inline font-mono text-[10px] opacity-70">⌘K</kbd>
            </button>

            <PWAInstallButton compact />

            {/* Accessible Emergency Stop — discreet when inactive, high contrast when active */}
            <button
              type="button"
              onClick={() => handleToggleEmergencyStop(!settings?.emergencyStop)}
              aria-label={
                settings?.emergencyStop
                  ? 'Retomar autonomia do EPOCH'
                  : 'Suspender autonomia imediatamente (Emergência)'
              }
              title={
                settings?.emergencyStop
                  ? 'Emergência ativa — clique para retomar autonomia'
                  : 'Interruptor de emergência'
              }
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium border transition whitespace-nowrap ${
                settings?.emergencyStop
                  ? 'border-red-600 bg-red-600 text-white'
                  : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:border-red-500/50 hover:text-red-600 dark:hover:text-red-400'
              }`}
            >
              <OctagonAlert className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">
                {settings?.emergencyStop ? 'Suspenso' : 'Emergência'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                const currentlyDark = document.documentElement.classList.contains('dark');
                setTheme(currentlyDark ? 'light' : 'dark');
              }}
              aria-label="Alternar tema claro/escuro"
              className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-neutral-100 transition"
            >
              {theme === 'dark' || (theme === 'system' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches)
                ? <Sun className="w-3.5 h-3.5" />
                : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </header>

        {/* Main Content + Region 4 Contextual Panel Row */}
        <div className="flex-1 flex min-h-0 overflow-hidden pb-14 md:pb-0">
          <main className="flex-1 flex flex-col min-w-0 overflow-y-auto">
            {/* AREA 1: ASSISTENTE */}
            {area === 'assistant' && (
              <AssistantView
                conversations={conversations}
                activeConversationId={activeConversationId}
                messages={messages}
                agents={agents}
                providers={providers}
                serverProviderStatus={capabilities.providers}
                pendingRequests={pendingRequests}
                selectedModel={selectedModel}
                selectedAgentId={selectedAgentId}
                isStreaming={isStreaming}
                streamingText={streamingText}
                activePhase={activePhase}
                liveToolTraces={liveToolTraces}
                retrievedMemoriesCount={retrievedMemoriesCount}
                emergencyStop={Boolean(settings?.emergencyStop)}
                showSecondaryMeta={uiPrefs.showSecondaryMeta}
                draftOverride={assistantDraftOverride}
                onConsumeDraftOverride={() => setAssistantDraftOverride(undefined)}
                onSelectConversation={handleSelectConversation}
                onNewConversation={handleNewConversation}
                onDeleteConversation={handleDeleteConversation}
                onChangeModel={setSelectedModel}
                onChangeAgent={setSelectedAgentId}
                onSendMessage={handleSendMessage}
                onCreateBackgroundTask={handleCreateBackgroundTask}
                onInspectTool={(trace) => setPanelTarget({ kind: 'tool', trace })}
                onInterrupt={() => abortRef.current?.abort()}
                onDecidePermission={handleDecidePermission}
              />
            )}

            {/* AREA 2: ATIVIDADE (Unified Center + Tasks + Goals/Research + Heartbeat) */}
            {area === 'activity' && (
              <div className="flex-1 flex flex-col min-h-0">
                <HubSubNav<ActivitySubTab>
                  active={activityTab}
                  onChange={setActivityTab}
                  tabs={[
                    {
                      id: 'overview',
                      label: 'Visão unificada',
                      count:
                        pendingRequests.length +
                        tasks.filter((t) => t.status === 'running' || t.status === 'awaiting_permission').length,
                    },
                    { id: 'tasks', label: 'Tarefas e Agendamentos', count: tasks.length },
                    {
                      id: 'goals',
                      label: 'Objetivos e Pesquisa',
                      count: goals.filter((g) => g.status === 'active').length,
                    },
                    { id: 'heartbeat', label: 'Heartbeat e Uso' },
                  ]}
                />

                <Suspense fallback={<ViewLoadingFallback />}>
                  {activityTab === 'overview' && (
                    <ActivityUnifiedList
                      tasks={tasks}
                      goals={goals}
                      schedules={schedules}
                      pendingRequests={pendingRequests}
                      auditLogs={auditLogs}
                      onInspect={setPanelTarget}
                      onSwitchSubTab={setActivityTab}
                    />
                  )}

                  {activityTab === 'tasks' && (
                    <TasksView
                      tasks={tasks}
                      schedules={schedules}
                      onCreateTask={async (input) => {
                        const t = await repo.createTask(input);
                        setTasks((prev) => [t, ...prev]);
                      }}
                      onUpdateTask={async (id, patch) => {
                        await repo.updateTask(id, patch);
                        setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
                      }}
                      onDeleteTask={async (id) => {
                        await repo.deleteTask(id);
                        setTasks((prev) => prev.filter((t) => t.id !== id));
                      }}
                      onSaveCheckpoint={async (taskId, stepIndex, label, summary) => {
                        await repo.saveTaskCheckpoint(taskId, stepIndex, label, summary);
                      }}
                      onRunTaskInAssistant={(task) => {
                        setArea('assistant');
                        void handleSendMessage(
                          `Execute a tarefa persistente "${task.title}". Objetivo: ${task.objective}`,
                          [],
                          false
                        );
                      }}
                      onCreateSchedule={async (input) => {
                        const s = await repo.createSchedule(input);
                        setSchedules((prev) => [s, ...prev]);
                      }}
                      onToggleSchedule={async (id, enabled) => {
                        await repo.toggleSchedule(id, enabled);
                        setSchedules((prev) =>
                          prev.map((s) => (s.id === id ? { ...s, enabled } : s))
                        );
                      }}
                      onDeleteSchedule={async (id) => {
                        await repo.deleteSchedule(id);
                        setSchedules((prev) => prev.filter((s) => s.id !== id));
                      }}
                    />
                  )}

                  {activityTab === 'goals' && (
                    <GoalsWorkflowsView
                      goals={goals}
                      workflows={workflows}
                      agents={agents}
                      permissions={permissions}
                      policies={policies}
                      mcpServers={mcpServers}
                      emergencyStop={Boolean(settings?.emergencyStop)}
                      browserCapabilities={capabilities.browserCapabilities || []}
                      initialTab="goals"
                      onCreateGoal={async (input) => {
                        const g = await repo.createGoal(input);
                        setGoals((prev) => [g, ...prev]);
                      }}
                      onUpdateGoal={async (id, patch) => {
                        await repo.updateGoal(id, patch);
                        setGoals((prev) => prev.map((g) => (g.id === id ? { ...g, ...patch } : g)));
                        if (patch.status === 'completed') {
                          const found = goals.find((g) => g.id === id);
                          const ev = await repo.appendCognitiveEvent({
                            category: 'goal_completed',
                            title: `Objetivo concluído: ${found?.title || id}`,
                            summary:
                              'Todos os marcos verificáveis foram concluídos ou o objetivo foi encerrado pelo proprietário.',
                            relevance: 0.9,
                            entityRef: id,
                          });
                          setCognitiveTimeline((prev) => [ev, ...prev]);
                        }
                      }}
                      onDeleteGoal={async (id) => {
                        await repo.deleteGoal(id);
                        setGoals((prev) => prev.filter((g) => g.id !== id));
                      }}
                      onCreateWorkflow={async (input) => {
                        const w = await repo.createWorkflow(input);
                        setWorkflows((prev) => [w, ...prev]);
                      }}
                      onUpdateWorkflow={async (id, patch) => {
                        await repo.updateWorkflow(id, patch);
                        setWorkflows((prev) =>
                          prev.map((w) => (w.id === id ? { ...w, ...patch } : w))
                        );
                      }}
                      onDeleteWorkflow={async (id) => {
                        await repo.deleteWorkflow(id);
                        setWorkflows((prev) => prev.filter((w) => w.id !== id));
                      }}
                      onSaveResearchArtifact={handleSaveResearchArtifact}
                    />
                  )}

                  {activityTab === 'heartbeat' && (
                    <ActivityView
                      tasks={tasks}
                      schedules={schedules}
                      pendingRequests={pendingRequests}
                      memories={memories}
                      skills={skills}
                      auditLogs={auditLogs}
                      usage={usage}
                      settings={settings}
                      appsScriptSnippet={capabilities.appsScriptSnippet}
                      heartbeatSecretConfigured={capabilities.heartbeatSecretConfigured}
                      recentHeartbeats={capabilities.recentHeartbeats}
                      onRefreshCapabilities={loadCapabilities}
                      onNavigate={(legacy) => navigateToRoute(mapLegacySectionToRoute(legacy))}
                    />
                  )}
                </Suspense>
              </div>
            )}

            {/* AREA 3: WORKSPACE */}
            {area === 'workspace' && (
              <Suspense fallback={<ViewLoadingFallback />}>
                <WorkspaceView
                  files={files}
                  theme={theme}
                  initialSelectedFileId={selectedWorkspaceFileId}
                  onOpenAssistantForFile={(file) =>
                    setPanelTarget({ kind: 'workspace_assistant', file })
                  }
                  onCreateFile={async (input) => {
                    const f = await repo.createWorkspaceFile(input);
                    setFiles((prev) => [f, ...prev]);
                    return f;
                  }}
                  onUpdateFile={async (id, patch) => {
                    await repo.updateWorkspaceFile(id, patch);
                    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
                  }}
                  onDeleteFile={async (id) => {
                    await repo.deleteWorkspaceFile(id);
                    setFiles((prev) => prev.filter((f) => f.id !== id));
                  }}
                />
              </Suspense>
            )}

            {/* AREA 4: CONHECIMENTO (Memories + Focused Graph + Experiences + Dream Engine + Timeline) */}
            {area === 'knowledge' && (
              <div className="flex-1 flex flex-col min-h-0">
                <HubSubNav<KnowledgeSubTab>
                  active={knowledgeTab}
                  onChange={setKnowledgeTab}
                  tabs={[
                    {
                      id: 'memories',
                      label: 'Memórias',
                      count: memories.filter((m) => !m.archived).length,
                    },
                    { id: 'graph', label: 'Grafo', count: kgEntities.length },
                    {
                      id: 'experiences',
                      label: 'Experiências',
                      count: experiences.filter((e) => !e.archived).length,
                    },
                    { id: 'dream', label: 'Dream Engine', count: dreamCycles.length },
                    { id: 'timeline', label: 'Linha do tempo', count: cognitiveTimeline.length },
                  ]}
                />

                <Suspense fallback={<ViewLoadingFallback />}>
                  {knowledgeTab === 'memories' ? (
                    <MemoryView
                      memories={memories}
                      settings={settings}
                      onCreateMemory={async (input) => {
                        const m = await repo.createMemory(input);
                        setMemories((prev) => [m, ...prev]);
                      }}
                      onUpdateMemory={async (id, patch) => {
                        await repo.updateMemory(id, patch);
                        setMemories((prev) =>
                          prev.map((m) => (m.id === id ? { ...m, ...patch } : m))
                        );
                      }}
                      onDeleteMemory={async (id) => {
                        await repo.deleteMemory(id);
                        setMemories((prev) => prev.filter((m) => m.id !== id));
                      }}
                      onUpdateAutoCategories={async (cats: MemoryCategory[]) => {
                        await repo.updateOwnerSettings({ memoryAutoCategories: cats });
                        setSettings((prev) =>
                          prev ? { ...prev, memoryAutoCategories: cats } : prev
                        );
                      }}
                    />
                  ) : (
                    <CognitiveEvolutionView
                      memories={memories}
                      skills={skills}
                      experiences={experiences}
                      reflections={reflections}
                      dreamCycles={dreamCycles}
                      kgEntities={kgEntities}
                      kgRelations={kgRelations}
                      goals={goals}
                      timeline={cognitiveTimeline}
                      usage={usage}
                      initialTab={
                        knowledgeTab === 'graph'
                          ? 'graph'
                          : knowledgeTab === 'experiences'
                            ? 'experiences'
                            : knowledgeTab === 'dream'
                              ? 'dream'
                              : 'timeline'
                      }
                      hideSubTabs
                      onInspectEntity={(entity) =>
                        setPanelTarget({ kind: 'kg_entity', entity })
                      }
                      onArchiveExperience={async (id, archived) => {
                        await repo.updateExperience(id, { archived });
                        setExperiences((prev) =>
                          prev.map((e) => (e.id === id ? { ...e, archived } : e))
                        );
                      }}
                      onDeleteExperience={async (id) => {
                        await repo.deleteExperience(id);
                        setExperiences((prev) => prev.filter((e) => e.id !== id));
                      }}
                      onCreateKgEntity={async (input) => {
                        const ent = await repo.createKgEntity(input);
                        setKgEntities((prev) => [ent, ...prev]);
                        return ent;
                      }}
                      onDeleteKgEntity={async (id) => {
                        await repo.deleteKgEntity(id);
                        setKgEntities((prev) => prev.filter((e) => e.id !== id));
                        setKgRelations((prev) =>
                          prev.filter((r) => r.sourceEntityId !== id && r.targetEntityId !== id)
                        );
                      }}
                      onCreateKgRelation={async (input) => {
                        const rel = await repo.createKgRelation(input);
                        setKgRelations((prev) => [rel, ...prev]);
                        return rel;
                      }}
                      onDeleteKgRelation={async (id) => {
                        await repo.deleteKgRelation(id);
                        setKgRelations((prev) => prev.filter((r) => r.id !== id));
                      }}
                      onApplyDreamResult={handleApplyDreamResult}
                      onRollbackDreamCycle={handleRollbackDreamCycle}
                    />
                  )}
                </Suspense>
              </div>
            )}

            {/* AREA 5: AUTOMAÇÃO (Skills + Workflows + Agents + Integrations + MCP) */}
            {area === 'automation' && (
              <div className="flex-1 flex flex-col min-h-0">
                <HubSubNav<AutomationSubTab>
                  active={automationTab}
                  onChange={setAutomationTab}
                  tabs={[
                    { id: 'skills', label: 'Skills', count: skills.filter((s) => s.enabled).length },
                    { id: 'workflows', label: 'Workflows', count: workflows.length },
                    { id: 'agents', label: 'Agentes', count: agents.length },
                    { id: 'integrations', label: 'Integrações', count: integrations.filter((i) => i.connected).length },
                    { id: 'mcp', label: 'MCP', count: mcpServers.length },
                  ]}
                />

                <Suspense fallback={<ViewLoadingFallback />}>
                  {automationTab === 'skills' && (
                    <SkillsView
                      skills={skills}
                      versions={skillVersions}
                      onCreateSkill={async (input) => {
                        const s = await repo.createSkillWithVersion(input);
                        setSkills((prev) => [s, ...prev]);
                        setSkillVersions(await repo.listSkillVersions());
                      }}
                      onUpdateSkill={async (skill, nextMd, changelog) => {
                        await repo.updateSkillVersion(skill, nextMd, changelog);
                        setSkills(await repo.listSkills());
                        setSkillVersions(await repo.listSkillVersions());
                      }}
                      onToggleSkill={async (id, enabled) => {
                        await repo.toggleSkill(id, enabled);
                        setSkills((prev) =>
                          prev.map((s) => (s.id === id ? { ...s, enabled } : s))
                        );
                      }}
                      onDeleteSkill={async (id) => {
                        await repo.deleteSkill(id);
                        setSkills((prev) => prev.filter((s) => s.id !== id));
                      }}
                    />
                  )}

                  {automationTab === 'workflows' && (
                    <GoalsWorkflowsView
                      goals={goals}
                      workflows={workflows}
                      agents={agents}
                      permissions={permissions}
                      policies={policies}
                      mcpServers={mcpServers}
                      emergencyStop={Boolean(settings?.emergencyStop)}
                      browserCapabilities={capabilities.browserCapabilities || []}
                      initialTab="workflows"
                      hideSubTabs
                      onCreateGoal={async (input) => {
                        const g = await repo.createGoal(input);
                        setGoals((prev) => [g, ...prev]);
                      }}
                      onUpdateGoal={async (id, patch) => {
                        await repo.updateGoal(id, patch);
                        setGoals((prev) => prev.map((g) => (g.id === id ? { ...g, ...patch } : g)));
                      }}
                      onDeleteGoal={async (id) => {
                        await repo.deleteGoal(id);
                        setGoals((prev) => prev.filter((g) => g.id !== id));
                      }}
                      onCreateWorkflow={async (input) => {
                        const w = await repo.createWorkflow(input);
                        setWorkflows((prev) => [w, ...prev]);
                      }}
                      onUpdateWorkflow={async (id, patch) => {
                        await repo.updateWorkflow(id, patch);
                        setWorkflows((prev) =>
                          prev.map((w) => (w.id === id ? { ...w, ...patch } : w))
                        );
                      }}
                      onDeleteWorkflow={async (id) => {
                        await repo.deleteWorkflow(id);
                        setWorkflows((prev) => prev.filter((w) => w.id !== id));
                      }}
                      onSaveResearchArtifact={handleSaveResearchArtifact}
                    />
                  )}

                  {automationTab === 'agents' && (
                    <AgentsView
                      agents={agents}
                      settings={settings}
                      opencodeMatrix={capabilities.opencodeMatrix}
                      onCreateAgent={async (input) => {
                        const a = await repo.createAgentProfile(input);
                        setAgents((prev) => [a, ...prev]);
                      }}
                      onDeleteAgent={async (id) => {
                        await repo.deleteAgentProfile(id);
                        setAgents((prev) => prev.filter((a) => a.id !== id));
                      }}
                      onSaveOpenCodeFiles={async (agentsMd, opencodeJson) => {
                        await repo.updateOwnerSettings({ agentsMd, opencodeJson });
                        setSettings((prev) =>
                          prev ? { ...prev, agentsMd, opencodeJson } : prev
                        );
                      }}
                    />
                  )}

                  {automationTab === 'integrations' && (
                    <IntegrationsView
                      integrations={integrations}
                      geminiConfigured={Boolean(capabilities.providers.gemini?.configured)}
                      onSyncIntegration={async (input) => {
                        await repo.upsertIntegrationState(input);
                        setIntegrations(await repo.listIntegrations());
                      }}
                      onAudit={async (action, target, outcome, details) => {
                        const a = await repo.appendAuditLog({
                          category: 'auth',
                          action,
                          target,
                          outcome,
                          details,
                        });
                        setAuditLogs((prev) => [a, ...prev]);
                      }}
                    />
                  )}

                  {automationTab === 'mcp' && (
                    <McpView
                      servers={mcpServers}
                      onCreateServer={async (input) => {
                        const s = await repo.createMcpServer(input);
                        setMcpServers((prev) => [s, ...prev]);
                        return s;
                      }}
                      onUpdateServer={async (id, patch) => {
                        await repo.updateMcpServer(id, patch);
                        setMcpServers((prev) =>
                          prev.map((s) => (s.id === id ? { ...s, ...patch } : s))
                        );
                      }}
                      onDeleteServer={async (id) => {
                        await repo.deleteMcpServer(id);
                        setMcpServers((prev) => prev.filter((s) => s.id !== id));
                      }}
                    />
                  )}
                </Suspense>
              </div>
            )}

            {/* AREA 6: CONFIGURAÇÕES (Privacy + Models + Appearance + System) */}
            {area === 'settings' && (
              <div className="flex-1 flex flex-col min-h-0">
                <HubSubNav<SettingsSubTab>
                  active={settingsTab}
                  onChange={setSettingsTab}
                  tabs={[
                    { id: 'privacy', label: 'Privacidade e Permissões', count: pendingRequests.length },
                    { id: 'models', label: 'Modelos e Provedores' },
                    { id: 'appearance', label: 'Aparência e HUD' },
                    { id: 'system', label: 'Sistema e Limites' },
                  ]}
                />

                <Suspense fallback={<ViewLoadingFallback />}>
                  {settingsTab === 'privacy' && (
                    <PrivacyView
                      emergencyStop={Boolean(settings?.emergencyStop)}
                      permissions={permissions}
                      pendingRequests={pendingRequests}
                      policies={policies}
                      auditLogs={auditLogs}
                      dataLineage={dataLineage}
                      snapshots={snapshots}
                      onToggleEmergencyStop={handleToggleEmergencyStop}
                      onRevokePermission={async (id) => {
                        await repo.revokePermission(id);
                        setPermissions((prev) =>
                          prev.map((p) => (p.id === id ? { ...p, active: false } : p))
                        );
                        const a = await repo.appendAuditLog({
                          category: 'permission',
                          action: 'revoke_permission',
                          target: id,
                          outcome: 'revoked',
                          details: 'Permissão revogada pelo proprietário.',
                        });
                        setAuditLogs((prev) => [a, ...prev]);
                      }}
                      onDeletePermission={async (id) => {
                        await repo.deletePermission(id);
                        setPermissions((prev) => prev.filter((p) => p.id !== id));
                      }}
                      onDecidePermission={handleDecidePermission}
                      onCreatePolicy={async (input) => {
                        const p = await repo.createPolicy(input);
                        setPolicies((prev) => [p, ...prev]);
                      }}
                      onTogglePolicy={async (id, enabled) => {
                        await repo.togglePolicy(id, enabled);
                        setPolicies((prev) =>
                          prev.map((p) => (p.id === id ? { ...p, enabled } : p))
                        );
                      }}
                      onDeletePolicy={async (id) => {
                        await repo.deletePolicy(id);
                        setPolicies((prev) => prev.filter((p) => p.id !== id));
                      }}
                      onMarkLineageDeleted={async (id) => {
                        await repo.markLineageDeleted(id);
                        setDataLineage((prev) =>
                          prev.map((l) => (l.id === id ? { ...l, deleted: true } : l))
                        );
                      }}
                      onCreateSettingsSnapshot={async (label) => {
                        const safePayload = {
                          theme: settings?.theme || 'dark',
                          maxIterations: settings?.maxIterations ?? 6,
                          maxToolCalls: settings?.maxToolCalls ?? 12,
                          maxTokensPerRun: settings?.maxTokensPerRun ?? 32000,
                          executionTimeoutSec: settings?.executionTimeoutSec ?? 90,
                          quietHoursStart: settings?.quietHoursStart || '23:00',
                          quietHoursEnd: settings?.quietHoursEnd || '07:00',
                          proactivityEnabled: Boolean(settings?.proactivityEnabled),
                          agentsMd: settings?.agentsMd || '',
                          opencodeJson: settings?.opencodeJson || '',
                          roleModelMap: settings?.roleModelMap || {},
                        };
                        const snap = await repo.createStateSnapshot({
                          targetType: 'settings',
                          targetId: 'owner_settings',
                          label,
                          versionTag: `v${snapshots.length + 1}`,
                          payloadJson: JSON.stringify(safePayload),
                          reversible: true,
                        });
                        setSnapshots((prev) => [snap, ...prev]);
                        const ev = await repo.appendCognitiveEvent({
                          category: 'snapshot',
                          title: `Snapshot criado: ${label}`,
                          summary:
                            'Estado operacional salvo (permissões e políticas de segurança permanecem fora de snapshots).',
                          relevance: 0.7,
                          entityRef: snap.id,
                        });
                        setCognitiveTimeline((prev) => [ev, ...prev]);
                        pushNotice({
                          dedupeKey: `snap-${snap.id}`,
                          title: 'Snapshot criado',
                          detail: label,
                          severity: 'info',
                          kind: 'simple_action',
                        });
                      }}
                      onRestoreSnapshot={async (snapshot) => {
                        const parsed = JSON.parse(snapshot.payloadJson) as Record<string, unknown>;
                        const forbidden = new Set([
                          'permissions',
                          'policies',
                          'emergencyStop',
                          'emergencyStopActive',
                          'ownerId',
                          'googleSub',
                          'allowedEmail',
                          'role',
                        ]);
                        const safePatch: Partial<UserSettingsRecord> = {};
                        for (const [k, v] of Object.entries(parsed)) {
                          if (!forbidden.has(k)) {
                            (safePatch as Record<string, unknown>)[k] = v;
                          }
                        }
                        await repo.updateOwnerSettings(safePatch);
                        if (safePatch.theme) setTheme(safePatch.theme);
                        setSettings((prev) => (prev ? { ...prev, ...safePatch } : prev));
                        const aud = await repo.appendAuditLog({
                          category: 'timemachine',
                          action: 'restore_snapshot',
                          target: snapshot.id,
                          outcome: 'executed',
                          details: `Snapshot "${snapshot.label}" restaurado com segurança; permissões revogadas não foram reativadas.`,
                        });
                        setAuditLogs((prev) => [aud, ...prev]);
                        const ev = await repo.appendCognitiveEvent({
                          category: 'snapshot',
                          title: `Restauração segura: ${snapshot.label}`,
                          summary:
                            'Configurações operacionais restauradas preservando todas as revogações de permissão.',
                          relevance: 0.85,
                          entityRef: snapshot.id,
                        });
                        setCognitiveTimeline((prev) => [ev, ...prev]);
                        return `Snapshot "${snapshot.label}" restaurado. Permissões revogadas e políticas de segurança permaneceram intactas.`;
                      }}
                      onDeleteSnapshot={async (id) => {
                        await repo.deleteStateSnapshot(id);
                      }}
                    />
                  )}

                  {settingsTab === 'models' && (
                    <ModelsView
                      providers={providers}
                      serverProviderStatus={capabilities.providers}
                      settings={settings}
                      onRefreshCapabilities={loadCapabilities}
                      onAuditProvider={async (action, target, details) => {
                        const a = await repo.appendAuditLog({
                          category: 'provider',
                          action,
                          target,
                          outcome: 'executed',
                          details,
                        });
                        setAuditLogs((prev) => [a, ...prev]);
                      }}
                      onCreateProvider={async (input) => {
                        const p = await repo.createProviderConfig(input);
                        setProviders((prev) => [p, ...prev]);
                      }}
                      onDeleteProvider={async (id) => {
                        await repo.deleteProviderConfig(id);
                        setProviders((prev) => prev.filter((p) => p.id !== id));
                      }}
                      onSaveRoleModels={async (roleModelMap) => {
                        await repo.updateOwnerSettings({ roleModelMap });
                        setSettings((prev) => (prev ? { ...prev, roleModelMap } : prev));
                      }}
                    />
                  )}

                  {settingsTab === 'appearance' && (
                    <AppearancePersonalizationView
                      theme={theme}
                      prefs={uiPrefs}
                      onChangeTheme={async (nextTheme) => {
                        setTheme(nextTheme);
                        await repo.updateOwnerSettings({ theme: nextTheme });
                        setSettings((prev) => (prev ? { ...prev, theme: nextTheme } : prev));
                      }}
                      onUpdatePrefs={updateUiPrefs}
                    />
                  )}

                  {settingsTab === 'system' && (
                    <SettingsView
                      settings={settings}
                      ownerEmail={user.email || ALLOWED_OWNER_EMAIL}
                      serverProviderStatus={capabilities.providers}
                      environmentDiag={capabilities.environment}
                      maturityBaseline={computeMaturityBaseline({
                        tasks,
                        experiences,
                        memories,
                        skills,
                        goals,
                        usage,
                        auditLogs,
                      })}
                      onRefreshCapabilities={loadCapabilities}
                      onAuditProvider={async (action, target, details) => {
                        const a = await repo.appendAuditLog({
                          category: 'provider',
                          action,
                          target,
                          outcome: 'executed',
                          details,
                        });
                        setAuditLogs((prev) => [a, ...prev]);
                      }}
                      onSaveSettings={async (patch) => {
                        await repo.updateOwnerSettings(patch);
                        if (patch.theme) setTheme(patch.theme);
                        setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
                      }}
                      onExportFullBackup={async () => {
                        const bundle = await createEpochBackupBundle({
                          conversations,
                          messages,
                          memories,
                          experiences,
                          reflections,
                          skills,
                          agents,
                          workflows,
                          goals,
                          integrations,
                          mcpServers,
                          providers,
                          settings,
                          uiPreferences: uiPrefs,
                          knowledgeGraph: {
                            entities: kgEntities,
                            relations: kgRelations,
                          },
                          activityHistory: {
                            tasks,
                            schedules,
                            auditLogs,
                            cognitiveTimeline,
                            dreamCycles,
                            dataLineage,
                            stateSnapshots: snapshots,
                          },
                          artifacts: files,
                        });
                        const a = await repo.appendAuditLog({
                          category: 'backup',
                          action: 'export_full_backup',
                          target: bundle.schemaVersion,
                          outcome: 'executed',
                          details: `Backup íntegro exportado (SHA-256 ${bundle.checksumSha256.slice(0, 12)}…, credenciais e permissões excluídas).`,
                        });
                        setAuditLogs((prev) => [a, ...prev]);
                        return bundle;
                      }}
                      onUploadBackupDrive={async (bundle) => {
                        const res = await uploadBackupToGoogleDrive(bundle, getWorkspaceAccessToken());
                        if (!res.ok) throw new Error(res.error);
                        const a = await repo.appendAuditLog({
                          category: 'backup',
                          action: 'upload_backup_drive',
                          target: res.fileId,
                          outcome: 'executed',
                          details: `Backup '${res.name}' enviado ao Google Drive autorizado.`,
                        });
                        setAuditLogs((prev) => [a, ...prev]);
                        return `Backup '${res.name}' enviado com segurança ao Google Drive (ID: ${res.fileId}).`;
                      }}
                      onRestoreBackupJson={async (rawJson) => {
                        const validation = await validateBackupBundle(rawJson);
                        if (!validation.valid || !validation.bundle) {
                          throw new Error(validation.errors.join(' '));
                        }
                        const plan = buildSafeRestorePayload(validation.bundle);
                        if (Object.keys(plan.safeSettingsPatch).length > 0) {
                          await repo.updateOwnerSettings(plan.safeSettingsPatch);
                          if (plan.safeSettingsPatch.theme) setTheme(plan.safeSettingsPatch.theme);
                          setSettings((prev) => (prev ? { ...prev, ...plan.safeSettingsPatch } : prev));
                        }
                        if (plan.uiPreferences) {
                          updateUiPrefs(plan.uiPreferences);
                        }
                        const existingMemTitles = new Set(memories.map((m) => m.title.toLowerCase()));
                        const restoredMems: MemoryRecord[] = [];
                        for (const m of plan.memoriesToRestore) {
                          if (existingMemTitles.has(m.title.toLowerCase())) continue;
                          const created = await repo.createMemory({
                            category: m.category,
                            title: m.title,
                            content: m.content,
                            origin: 'backup_restore',
                            sensitivity: m.sensitivity || 'low',
                            confirmed: m.confirmed,
                            relevance: m.relevance,
                            confidence: m.confidence,
                            tags: m.tags,
                            retentionPolicy: m.retentionPolicy,
                          });
                          restoredMems.push(created);
                        }
                        if (restoredMems.length > 0) setMemories((prev) => [...restoredMems, ...prev]);

                        const existingSkillSlugs = new Set(skills.map((s) => s.slug));
                        const restoredSkills: SkillRecord[] = [];
                        for (const s of plan.skillsToRestore) {
                          if (existingSkillSlugs.has(s.slug)) continue;
                          const created = await repo.createSkillWithVersion({
                            slug: s.slug,
                            name: s.name,
                            description: s.description,
                            kind: s.kind === 'executable' ? 'instruction' : s.kind,
                            markdown: s.markdown,
                            source: 'user',
                          });
                          restoredSkills.push(created);
                        }
                        if (restoredSkills.length > 0) setSkills((prev) => [...restoredSkills, ...prev]);

                        const existingGoalTitles = new Set(goals.map((g) => g.title.toLowerCase()));
                        const restoredGoals: GoalRecord[] = [];
                        for (const g of plan.goalsToRestore) {
                          if (existingGoalTitles.has(g.title.toLowerCase())) continue;
                          const created = await repo.createGoal({
                            title: g.title,
                            description: g.description,
                            horizon: g.horizon,
                            priority: g.priority,
                            completionCriteria: g.completionCriteria,
                            deadline: g.deadline,
                            milestones: g.milestones,
                            progressPercent: 0,
                            status: 'active',
                          });
                          restoredGoals.push(created);
                        }
                        if (restoredGoals.length > 0) setGoals((prev) => [...restoredGoals, ...prev]);

                        const existingPaths = new Set(files.map((f) => f.path));
                        const restoredFiles: WorkspaceFileRecord[] = [];
                        for (const a of plan.artifactsToRestore) {
                          if (existingPaths.has(a.path)) continue;
                          const created = await repo.createWorkspaceFile({
                            path: a.path,
                            name: a.name,
                            mimeType: a.mimeType,
                            sizeBytes: a.sizeBytes || (a.contentPreview?.length ?? 0),
                            storageLocation: a.storageLocation || 'firestore_text',
                            contentPreview: a.contentPreview,
                          });
                          restoredFiles.push(created);
                        }
                        if (restoredFiles.length > 0) setFiles((prev) => [...restoredFiles, ...prev]);

                        const a = await repo.appendAuditLog({
                          category: 'backup',
                          action: 'restore_safe_backup',
                          target: validation.bundle.schemaVersion,
                          outcome: 'executed',
                          details: `Backup restaurado: +${restoredMems.length} memórias, +${restoredSkills.length} skills, +${restoredGoals.length} objetivos, +${restoredFiles.length} arquivos. Segurança preservada: ${plan.skippedSecurityFields.join(', ')}.`,
                        });
                        setAuditLogs((prev) => [a, ...prev]);
                        const warnings =
                          plan.truncationWarnings.length > 0
                            ? ` Avisos: ${plan.truncationWarnings.join(' ')}`
                            : '';
                        return `${validation.summary} Restaurado: +${restoredMems.length} memórias, +${restoredSkills.length} skills, +${restoredGoals.length} objetivos, +${restoredFiles.length} arquivos.${warnings}`;
                      }}
                    />
                  )}
                </Suspense>
              </div>
            )}
          </main>

          {/* REGION 4: REUSABLE CONTEXTUAL INSPECTOR PANEL */}
          <ContextualPanel
            target={panelTarget}
            kgEntities={kgEntities}
            kgRelations={kgRelations}
            onClose={() => setPanelTarget(null)}
            onSelectTarget={setPanelTarget}
            onDecidePermission={handleDecidePermission}
            onRunTaskInAssistant={(task) => {
              setArea('assistant');
              void handleSendMessage(
                `Execute a tarefa persistente "${task.title}". Objetivo: ${task.objective}`,
                [],
                false
              );
            }}
            onUpdateMemory={async (id, patch) => {
              await repo.updateMemory(id, patch);
              setMemories((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
            }}
            onDeleteMemory={async (id) => {
              await repo.deleteMemory(id);
              setMemories((prev) => prev.filter((m) => m.id !== id));
            }}
            onToggleSkill={async (id, enabled) => {
              await repo.toggleSkill(id, enabled);
              setSkills((prev) => prev.map((s) => (s.id === id ? { ...s, enabled } : s)));
            }}
            onAskAboutFile={async (file, instruction) => {
              const snippet = (file.contentPreview || '').slice(0, 6000);
              const prompt = `Contexto do arquivo do Workspace "${file.path}" (${file.mimeType}, v${file.version}):\n\n\`\`\`\n${snippet}\n\`\`\`\n\nInstrução: ${instruction}`;
              setPanelTarget(null);
              setArea('assistant');
              await handleSendMessage(prompt, [], false);
            }}
          />
        </div>
      </div>

      {/* MOBILE THUMB-FRIENDLY BOTTOM NAVIGATION (h-14 + h-12 header = 104px < 15% of 844px) */}
      <nav
        aria-label="Navegação móvel"
        className="md:hidden fixed bottom-0 inset-x-0 min-h-14 pb-[env(safe-area-inset-bottom)] z-30 border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0e0e10] grid grid-cols-6"
      >
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          const active = area === item.id;
          const hasDot =
            (item.id === 'settings' && pendingRequests.length > 0) ||
            (item.id === 'activity' &&
              tasks.some((t) => t.status === 'running' || t.status === 'awaiting_permission'));
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setArea(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] transition ${
                active
                  ? 'epoch-accent-text font-semibold'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              <Icon className="w-4 h-4" aria-hidden="true" />
              <span className="truncate max-w-full px-0.5">{item.shortLabel}</span>
              {hasDot && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-3 w-1.5 h-1.5 rounded-full bg-amber-500"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* UNIVERSAL SEARCH & COMMAND PALETTE (Cmd/Ctrl+K) */}
      <CommandPalette
        open={commandOpen}
        corpus={searchCorpus}
        onClose={() => setCommandOpen(false)}
        onSelect={handleSelectCommandItem}
      />

      {/* UNIFIED NON-REDUNDANT FEEDBACK CHANNEL */}
      <UnifiedToast
        notices={notices}
        onDismiss={(id) => setNotices((prev) => prev.filter((n) => n.id !== id))}
      />

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <EpochAppInner />
    </ErrorBoundary>
  );
}
