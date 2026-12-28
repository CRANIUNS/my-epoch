import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { recordObservabilityEvent, redactSecrets } from '../security';
import { calculateBackoffMs } from './plannerEngine';
import { evaluateEnvironmentDiagnostics, isValidRealApiKey } from './providerVault';

// ============================================================================
// 1. NINE-STATE DIAGNOSTIC TAXONOMY & TYPES
// ============================================================================

export type GoogleServiceDiagnosticStatus =
  | 'not_configured'
  | 'api_disabled'
  | 'unauthorized'
  | 'partially_authorized'
  | 'token_expired'
  | 'operational'
  | 'temporarily_unavailable'
  | 'quota_exceeded'
  | 'implementation_error';

export const GOOGLE_STATUS_LABELS: Record<GoogleServiceDiagnosticStatus, string> = {
  not_configured: 'Não configurado',
  api_disabled: 'API desabilitada',
  unauthorized: 'Não autorizado',
  partially_authorized: 'Parcialmente autorizado',
  token_expired: 'Autorização expirada',
  operational: 'Operacional',
  temporarily_unavailable: 'Temporariamente indisponível',
  quota_exceeded: 'Cota excedida',
  implementation_error: 'Erro de implementação',
};

export type GoogleServiceId =
  | 'gmail'
  | 'drive'
  | 'docs'
  | 'sheets'
  | 'slides'
  | 'calendar'
  | 'gtasks'
  | 'contacts'
  | 'apps_script'
  | 'gemini'
  | 'firebase_auth'
  | 'firestore'
  | 'cloud_run';

export interface GoogleServiceDefinition {
  id: GoogleServiceId;
  name: string;
  category: 'workspace_oauth' | 'ai_native' | 'cloud_infra';
  googleApiName: string;
  description: string;
  requiredScopes: string[];
  optionalScopes?: string[];
  agentTools: string[];
  freeTierNotes: string;
  consoleEnableUrl?: string;
}

export interface GoogleServiceRuntimeTelemetry {
  lastTestedAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  lastStatus?: GoogleServiceDiagnosticStatus;
  lastLatencyMs?: number;
  probeMessage?: string;
}

export interface GoogleServiceDiagnosticReport {
  id: GoogleServiceId;
  name: string;
  category: GoogleServiceDefinition['category'];
  googleApiName: string;
  status: GoogleServiceDiagnosticStatus;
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

export interface ExtraGoogleServiceFeasibility {
  id: 'forms' | 'keep' | 'photos' | 'maps' | 'meet';
  name: string;
  googleApiName: string;
  feasibility: 'feasible_on_demand' | 'limited_free_tier' | 'restricted_or_paid';
  implemented: false;
  freeTierCompatible: boolean;
  reason: string;
  requirements: string;
}

export interface ExternalManualSetupItem {
  id: string;
  console: 'Google Cloud Console' | 'Firebase Console' | 'Google AI Studio' | 'Google Apps Script';
  path: string;
  apiOrResource: string;
  expectedConfig: string;
  reason: string;
  envVar?: string;
  validationProcedure: string;
}

export interface GoogleEcosystemDiagnosticsSnapshot {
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
  services: GoogleServiceDiagnosticReport[];
  evaluatedExtraServices: ExtraGoogleServiceFeasibility[];
  externalSetupChecklist: ExternalManualSetupItem[];
}

// ============================================================================
// 2. GOOGLE ECOSYSTEM REGISTRY (13 CORE + 5 HONESTLY EVALUATED EXTRA)
// ============================================================================

export const GOOGLE_CORE_SERVICES: GoogleServiceDefinition[] = [
  {
    id: 'gmail',
    name: 'Gmail',
    category: 'workspace_oauth',
    googleApiName: 'gmail.googleapis.com',
    description: 'Busca, leitura completa, rascunhos, envio e organização de e-mails com controle Zero Trust.',
    requiredScopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.compose',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.modify',
    ],
    agentTools: [
      'gmail_list_messages',
      'gmail_read_message',
      'gmail_create_draft',
      'gmail_send_message',
      'gmail_trash_message',
    ],
    freeTierNotes: 'Gratuito (cota padrão de 250 unidades/segundo por usuário; envio sujeito a limites diários da conta Gmail).',
    consoleEnableUrl: 'https://console.cloud.google.com/apis/library/gmail.googleapis.com',
  },
  {
    id: 'drive',
    name: 'Google Drive',
    category: 'workspace_oauth',
    googleApiName: 'drive.googleapis.com',
    description: 'Busca, upload, download/exportação, movimentação e criação de pastas e backups autorizados.',
    requiredScopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.file',
    ],
    agentTools: [
      'drive_search_files',
      'drive_create_folder',
      'drive_upload_file',
      'drive_download_file',
      'drive_move_file',
    ],
    freeTierNotes: 'Gratuito dentro dos 15 GB da conta Google e cota padrão da API (12.000 req/min).',
    consoleEnableUrl: 'https://console.cloud.google.com/apis/library/drive.googleapis.com',
  },
  {
    id: 'docs',
    name: 'Google Docs',
    category: 'workspace_oauth',
    googleApiName: 'docs.googleapis.com',
    description: 'Criação, leitura estruturada e edição de documentos.',
    requiredScopes: ['https://www.googleapis.com/auth/documents'],
    agentTools: ['docs_create_document', 'docs_read_document', 'docs_edit_document'],
    freeTierNotes: 'Gratuito (300 requisições de leitura e 60 de escrita por minuto por usuário).',
    consoleEnableUrl: 'https://console.cloud.google.com/apis/library/docs.googleapis.com',
  },
  {
    id: 'sheets',
    name: 'Google Sheets',
    category: 'workspace_oauth',
    googleApiName: 'sheets.googleapis.com',
    description: 'Criação de planilhas, leitura de intervalos, atualização e anexação segura (valueInputOption=RAW).',
    requiredScopes: ['https://www.googleapis.com/auth/spreadsheets'],
    agentTools: [
      'sheets_create_spreadsheet',
      'sheets_read_range',
      'sheets_update_range',
      'sheets_append_rows',
    ],
    freeTierNotes: 'Gratuito (300 req/min por projeto, 60 req/min por usuário).',
    consoleEnableUrl: 'https://console.cloud.google.com/apis/library/sheets.googleapis.com',
  },
  {
    id: 'slides',
    name: 'Google Slides',
    category: 'workspace_oauth',
    googleApiName: 'slides.googleapis.com',
    description: 'Criação e edição de apresentações via batchUpdate.',
    requiredScopes: ['https://www.googleapis.com/auth/presentations'],
    agentTools: ['slides_create_presentation', 'slides_edit_presentation'],
    freeTierNotes: 'Gratuito (300 req/min por projeto, 60 req/min por usuário).',
    consoleEnableUrl: 'https://console.cloud.google.com/apis/library/slides.googleapis.com',
  },
  {
    id: 'calendar',
    name: 'Google Calendar',
    category: 'workspace_oauth',
    googleApiName: 'calendar-json.googleapis.com',
    description: 'Listagem de eventos, detecção de conflitos, criação e atualização de compromissos.',
    requiredScopes: [
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/calendar.events',
    ],
    agentTools: ['calendar_list_events', 'calendar_create_event', 'calendar_update_event'],
    freeTierNotes: 'Gratuito (1.000.000 queries/dia padrão).',
    consoleEnableUrl: 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com',
  },
  {
    id: 'gtasks',
    name: 'Google Tasks',
    category: 'workspace_oauth',
    googleApiName: 'tasks.googleapis.com',
    description: 'Listagem, criação e conclusão de tarefas sincronizadas com o Google Tasks.',
    requiredScopes: ['https://www.googleapis.com/auth/tasks'],
    agentTools: ['gtasks_list_tasks', 'gtasks_create_task', 'gtasks_complete_task'],
    freeTierNotes: 'Gratuito (50.000 queries/dia).',
    consoleEnableUrl: 'https://console.cloud.google.com/apis/library/tasks.googleapis.com',
  },
  {
    id: 'contacts',
    name: 'Google Contacts (People API)',
    category: 'workspace_oauth',
    googleApiName: 'people.googleapis.com',
    description: 'Pesquisa somente leitura de contatos, nomes, e-mails e telefones.',
    requiredScopes: ['https://www.googleapis.com/auth/contacts.readonly'],
    agentTools: ['contacts_search'],
    freeTierNotes: 'Gratuito (90 req/min por usuário para consultas People API).',
    consoleEnableUrl: 'https://console.cloud.google.com/apis/library/people.googleapis.com',
  },
  {
    id: 'gemini',
    name: 'Google Gemini API',
    category: 'ai_native',
    googleApiName: 'generativelanguage.googleapis.com',
    description: 'Raciocínio, ferramentas, multimodalidade, embeddings e TTS via @google/genai server-side.',
    requiredScopes: [],
    agentTools: ['agent_loop', 'memory_embed', 'audio_tts', 'grounded_research'],
    freeTierNotes: 'Camada gratuita nativa do Google AI Studio (gemini-helium, gemini-3.5-flash-lite, gemini-embedding-2).',
  },
  {
    id: 'firebase_auth',
    name: 'Firebase Authentication',
    category: 'cloud_infra',
    googleApiName: 'identitytoolkit.googleapis.com',
    description: 'Login privado exclusivo via Google OAuth 2.0 com validação criptográfica de ID Token no backend.',
    requiredScopes: [],
    agentTools: [],
    freeTierNotes: 'Plano Spark gratuito (Google Sign-In sem custo).',
  },
  {
    id: 'firestore',
    name: 'Cloud Firestore',
    category: 'cloud_infra',
    googleApiName: 'firestore.googleapis.com',
    description: 'Persistência estruturada de 34 coleções com regras Zero Trust por UID/email verificado.',
    requiredScopes: [],
    agentTools: ['memory_propose', 'skill_propose'],
    freeTierNotes: 'Cota gratuita Spark (1 GiB armazenamento, 50 mil leituras e 20 mil escritas/dia).',
  },
  {
    id: 'apps_script',
    name: 'Google Apps Script (Heartbeat)',
    category: 'cloud_infra',
    googleApiName: 'script.googleapis.com',
    description: 'Despertar periódico a cada 5 min via POST /api/internal/heartbeat com X-Epoch-Heartbeat-Secret.',
    requiredScopes: [],
    agentTools: [],
    freeTierNotes: 'Gratuito (gatilhos temporais do Apps Script para conta pessoal Google).',
  },
  {
    id: 'cloud_run',
    name: 'Cloud Run Runtime',
    category: 'cloud_infra',
    googleApiName: 'run.googleapis.com',
    description: 'Execução serverless HTTP em 0.0.0.0:$PORT com /api/health e inicialização resiliente.',
    requiredScopes: [],
    agentTools: [],
    freeTierNotes: 'Camada gratuita permanente (2 milhões req/mês, 180 mil vCPU-seg, 360 mil GiB-seg).',
  },
];

export const EVALUATED_EXTRA_GOOGLE_SERVICES: ExtraGoogleServiceFeasibility[] = [
  {
    id: 'forms',
    name: 'Google Forms',
    googleApiName: 'forms.googleapis.com',
    feasibility: 'feasible_on_demand',
    implemented: false,
    freeTierCompatible: true,
    reason: 'API REST gratuita e compatível com OAuth pessoal; mantida fora do conjunto inicial para preservar princípio do menor privilégio.',
    requirements: 'Habilitar forms.googleapis.com no Google Cloud e adicionar escopos forms.body / forms.responses.readonly sob demanda.',
  },
  {
    id: 'meet',
    name: 'Google Meet',
    googleApiName: 'meet.googleapis.com',
    feasibility: 'limited_free_tier',
    implemented: false,
    freeTierCompatible: false,
    reason: 'A criação básica de espaços é possível, porém gravações, transcrições e artefatos de reunião exigem assinatura Google Workspace paga.',
    requirements: 'Para reuniões simples sem custo, prefira criar eventos no Google Calendar; recursos avançados de Meet requerem Workspace Business/Enterprise.',
  },
  {
    id: 'keep',
    name: 'Google Keep',
    googleApiName: 'keep.googleapis.com',
    feasibility: 'restricted_or_paid',
    implemented: false,
    freeTierCompatible: false,
    reason: 'A Google Keep API oficial é restrita a contas corporativas Google Workspace Enterprise com delegação de domínio; não funciona em contas @gmail.com pessoais.',
    requirements: 'Use o Workspace interno do EPOCH ou Google Docs/Tasks como alternativa real para notas pessoais.',
  },
  {
    id: 'photos',
    name: 'Google Photos',
    googleApiName: 'photoslibrary.googleapis.com',
    feasibility: 'restricted_or_paid',
    implemented: false,
    freeTierCompatible: true,
    reason: 'Desde março de 2025, o Google removeu os escopos de listagem/busca geral da Library API; restou apenas o Photos Picker API com seleção manual por sessão.',
    requirements: 'Não é viável para busca autônoma em biblioteca pessoal; só caberia um seletor manual interativo no navegador.',
  },
  {
    id: 'maps',
    name: 'Google Maps Platform',
    googleApiName: 'maps-backend.googleapis.com',
    feasibility: 'restricted_or_paid',
    implemented: false,
    freeTierCompatible: false,
    reason: 'Exige vinculação obrigatória de conta de faturamento (Cloud Billing) no Google Cloud, contrariando a meta estrita R$ 0 sem faturamento.',
    requirements: 'Habilitar somente se o proprietário decidir ativar Cloud Billing com alertas e teto rígido de orçamento.',
  },
];

export const GOOGLE_EXTERNAL_SETUP_CHECKLIST: ExternalManualSetupItem[] = [
  {
    id: 'gcp-apis',
    console: 'Google Cloud Console',
    path: 'APIs e serviços → Biblioteca (projeto <seu-projeto-gcp>)',
    apiOrResource: 'Gmail, Drive, Docs, Sheets, Slides, Calendar, Tasks e People API',
    expectedConfig: 'Todas as 8 APIs com status "Ativada" no projeto vinculado ao OAuth Client ID.',
    reason: 'Mesmo com token OAuth válido, chamadas retornam HTTP 403 (SERVICE_DISABLED) se a API estiver desabilitada no projeto.',
    validationProcedure: 'Clique em "Testar tudo" em Automação → Integrações ou Configurações → Sistema e confirme ausência de "API desabilitada".',
  },
  {
    id: 'oauth-consent',
    console: 'Google Cloud Console',
    path: 'Google Auth Platform → Público-alvo (Audience) e Acesso a dados',
    apiOrResource: 'Tela de consentimento OAuth (OAuth Consent Screen)',
    expectedConfig: 'Usuário de teste <EPOCH_OWNER_EMAIL> cadastrado (se em Modo de Teste) e os 13 escopos mínimos listados.',
    reason: 'Em Modo de Teste, apenas usuários de teste autorizados podem conceder escopos Workspace e refresh tokens expiram em 7 dias.',
    validationProcedure: 'Conecte o Gmail em Automação → Integrações e verifique que o popup OAuth conclui sem erro 403 access_denied.',
  },
  {
    id: 'firebase-domains',
    console: 'Firebase Console',
    path: 'Authentication → Settings → Authorized domains',
    apiOrResource: 'Domínios autorizados para signInWithPopup',
    expectedConfig: 'Domínio do AI Studio (*.run.app), domínio customizado do Cloud Run e localhost cadastrados.',
    reason: 'O Firebase Auth bloqueia popups OAuth de origens não listadas (auth/unauthorized-domain).',
    validationProcedure: 'Faça login com <EPOCH_OWNER_EMAIL> na URL de produção e valide GET /api/auth/me com status 200.',
  },
  {
    id: 'heartbeat-secret',
    console: 'Google Apps Script',
    path: 'script.google.com → Propriedades do script + Acionadores (5 min)',
    apiOrResource: 'EPOCH_HEARTBEAT_SECRET + APP_URL',
    expectedConfig: 'Segredo real (>= 16 chars) idêntico no servidor (Cloud Run/AI Studio) e no script Apps Script.',
    reason: 'Autentica o ciclo periódico de heartbeat sem expor credenciais OAuth do proprietário.',
    envVar: 'EPOCH_HEARTBEAT_SECRET',
    validationProcedure: 'Execute o teste manual em Atividade → Heartbeat ou via Apps Script e confirme HTTP 200.',
  },
  {
    id: 'offline-refresh-optional',
    console: 'Google Cloud Console',
    path: 'Credenciais → Cliente OAuth 2.0 (apenas para Cloud Run autogerenciado)',
    apiOrResource: 'GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET / GOOGLE_OAUTH_REFRESH_TOKEN',
    expectedConfig: 'Opcional: preencher apenas se quiser execução Google Workspace em segundo plano no Cloud Run sem navegador aberto. Em Modo de Teste, renovar a cada 7 dias ou publicar app OAuth.',
    reason: 'No AI Studio o fluxo OAuth é estritamente client-side em memória (sem redirect URI no servidor). Variáveis offline são opcionais para deploy Cloud Run autônomo.',
    envVar: 'GOOGLE_OAUTH_REFRESH_TOKEN',
    validationProcedure: 'Consulte GET /api/google/diagnostics e verifique offlineRefreshMode.configured e offlineRefreshMode.active.',
  },
];

// ============================================================================
// 3. RUNTIME CONFIG, QUOTA GUARD, TELEMETRY & TOKEN MANAGEMENT
// ============================================================================

interface FirebaseAppletConfigShape {
  projectId?: string;
  firestoreDatabaseId?: string;
  oAuthClientId?: string;
}

let cachedFirebaseConfig: FirebaseAppletConfigShape | null = null;

export function loadFirebaseAppletConfig(): FirebaseAppletConfigShape {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  let fromFile: FirebaseAppletConfigShape = {};
  try {
    const filePath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(filePath, 'utf8');
    fromFile = JSON.parse(raw) as FirebaseAppletConfigShape;
  } catch {
    fromFile = {};
  }
  cachedFirebaseConfig = {
    projectId: fromFile.projectId || process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || undefined,
    firestoreDatabaseId: fromFile.firestoreDatabaseId || process.env.FIREBASE_DATABASE_ID || undefined,
    oAuthClientId: fromFile.oAuthClientId || process.env.GOOGLE_OAUTH_CLIENT_ID || undefined,
  };
  return cachedFirebaseConfig;
}

// Per-service runtime telemetry (in-memory, safe against container restart)
const serviceTelemetry = new Map<GoogleServiceId, GoogleServiceRuntimeTelemetry>();

// Per-service 1-minute sliding window free-tier rate/quota guard
const serviceCallWindows = new Map<string, number[]>();
const SERVICE_MAX_CALLS_PER_MINUTE: Record<string, number> = {
  gmail: 45,
  drive: 60,
  docs: 40,
  sheets: 40,
  slides: 40,
  calendar: 50,
  gtasks: 50,
  contacts: 45,
  gemini: 30,
};

export function checkGoogleServiceQuotaGuard(
  serviceId: string,
  nowMs = Date.now()
): { allowed: boolean; currentCount: number; limit: number } {
  const limit = SERVICE_MAX_CALLS_PER_MINUTE[serviceId] ?? 50;
  const cutoff = nowMs - 60_000;
  const recent = (serviceCallWindows.get(serviceId) || []).filter((ts) => ts >= cutoff);
  serviceCallWindows.set(serviceId, recent);
  if (recent.length >= limit) {
    return { allowed: false, currentCount: recent.length, limit };
  }
  recent.push(nowMs);
  serviceCallWindows.set(serviceId, recent);
  return { allowed: true, currentCount: recent.length, limit };
}

export function resetGoogleIntegrationRuntimeStateForTests(): void {
  cachedFirebaseConfig = null;
  serviceTelemetry.clear();
  serviceCallWindows.clear();
  tokenInfoCache.clear();
  offlineTokenCache = null;
  offlineLastError = undefined;
}

export function recordGoogleServiceOutcome(
  serviceId: GoogleServiceId,
  patch: Partial<GoogleServiceRuntimeTelemetry>
): void {
  const prev = serviceTelemetry.get(serviceId) || {};
  serviceTelemetry.set(serviceId, { ...prev, ...patch });
}

// ============================================================================
// 4. STRUCTURED GOOGLE API ERROR CLASSIFIER
// ============================================================================

export interface ClassifiedGoogleError {
  status: GoogleServiceDiagnosticStatus;
  httpStatus: number;
  code: string;
  userMessage: string;
  ownerActionHint: string;
  retryable: boolean;
}

export function classifyGoogleApiError(
  httpStatus: number,
  parsedBody: Record<string, unknown>,
  serviceName: string,
  requiredScope?: string
): ClassifiedGoogleError {
  const errObj = (parsedBody.error && typeof parsedBody.error === 'object'
    ? (parsedBody.error as Record<string, unknown>)
    : null) || null;
  const rawMessage =
    (typeof errObj?.message === 'string' && errObj.message) ||
    (typeof parsedBody.error_description === 'string' && parsedBody.error_description) ||
    (typeof parsedBody.error === 'string' && parsedBody.error) ||
    `HTTP ${httpStatus}`;
  const lower = rawMessage.toLowerCase();

  const details = Array.isArray(errObj?.details) ? (errObj.details as Array<Record<string, unknown>>) : [];
  const errorsArr = Array.isArray(errObj?.errors) ? (errObj.errors as Array<Record<string, unknown>>) : [];
  const reasons = [
    typeof errObj?.status === 'string' ? errObj.status : '',
    typeof parsedBody.error === 'string' ? parsedBody.error : '',
    ...details.map((d) => String(d.reason || '')),
    ...errorsArr.map((e) => String(e.reason || '')),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const safeMsg = redactSecrets(rawMessage).slice(0, 260);

  if (
    httpStatus === 401 ||
    reasons.includes('unauthenticated') ||
    reasons.includes('invalid_grant') ||
    reasons.includes('invalid_token') ||
    lower.includes('invalid credentials') ||
    lower.includes('token has been expired or revoked')
  ) {
    return {
      status: 'token_expired',
      httpStatus,
      code: 'TOKEN_EXPIRED_OR_REVOKED',
      userMessage: `${serviceName}: autorização expirada ou revogada (${safeMsg}).`,
      ownerActionHint: 'Clique em "Reconectar" na aba Integrações para renovar o token OAuth.',
      retryable: false,
    };
  }

  if (
    httpStatus === 403 &&
    (reasons.includes('service_disabled') ||
      reasons.includes('accessnotconfigured') ||
      lower.includes('has not been used in project') ||
      lower.includes('is disabled') ||
      lower.includes('api has not been enabled'))
  ) {
    return {
      status: 'api_disabled',
      httpStatus,
      code: 'API_DISABLED',
      userMessage: `${serviceName}: API desabilitada no projeto Google Cloud (${safeMsg}).`,
      ownerActionHint: 'Ative a API correspondente no Google Cloud Console → APIs e serviços → Biblioteca.',
      retryable: false,
    };
  }

  if (
    httpStatus === 403 &&
    (reasons.includes('access_token_scope_insufficient') ||
      reasons.includes('insufficientpermissions') ||
      lower.includes('insufficient authentication scopes') ||
      lower.includes('insufficient permission'))
  ) {
    return {
      status: 'partially_authorized',
      httpStatus,
      code: 'INSUFFICIENT_SCOPE',
      userMessage: `${serviceName}: escopo OAuth insuficiente para esta operação${requiredScope ? ` (${requiredScope})` : ''}.`,
      ownerActionHint: 'Reconecte o serviço em Integrações aceitando todos os escopos solicitados.',
      retryable: false,
    };
  }

  if (
    httpStatus === 429 ||
    reasons.includes('ratelimitexceeded') ||
    reasons.includes('userratelimitexceeded') ||
    reasons.includes('quotaexceeded') ||
    reasons.includes('resource_exhausted') ||
    lower.includes('quota exceeded') ||
    lower.includes('rate limit')
  ) {
    return {
      status: 'quota_exceeded',
      httpStatus,
      code: 'QUOTA_EXCEEDED',
      userMessage: `${serviceName}: limite de cota ou taxa da camada gratuita atingido (${safeMsg}).`,
      ownerActionHint: 'Aguarde alguns minutos antes de tentar novamente para preservar a cota gratuita.',
      retryable: true,
    };
  }

  if (httpStatus === 0 || httpStatus >= 500) {
    return {
      status: 'temporarily_unavailable',
      httpStatus,
      code: 'UPSTREAM_UNAVAILABLE',
      userMessage: `${serviceName}: serviço Google temporariamente indisponível (${safeMsg}).`,
      ownerActionHint: 'Tente novamente em instantes; falha transitória de rede ou upstream.',
      retryable: true,
    };
  }

  if (httpStatus === 403) {
    return {
      status: 'unauthorized',
      httpStatus,
      code: 'FORBIDDEN',
      userMessage: `${serviceName}: acesso recusado pela API Google (${safeMsg}).`,
      ownerActionHint: 'Verifique a tela de consentimento OAuth (usuário de teste) e as permissões da conta.',
      retryable: false,
    };
  }

  return {
    status: 'implementation_error',
    httpStatus,
    code: 'BAD_REQUEST_OR_NOT_FOUND',
    userMessage: `${serviceName}: requisição rejeitada pela API Google (${safeMsg}).`,
    ownerActionHint: 'Verifique os parâmetros informados (IDs, intervalos ou formato da solicitação).',
    retryable: false,
  };
}

// ============================================================================
// 5. TOKEN INTROSPECTION & OPTIONAL STANDALONE CLOUD RUN OFFLINE REFRESH
// ============================================================================

export interface TokenIntrospectionResult {
  valid: boolean;
  expired: boolean;
  grantedScopes: string[];
  expiresInSec: number | null;
  email?: string;
  error?: string;
}

const tokenInfoCache = new Map<string, { expiresAt: number; result: TokenIntrospectionResult }>();

function hashTokenForCache(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 24);
}

/**
 * Verifies a Google OAuth access token via Google's official tokeninfo endpoint
 * using POST form body (so the access token NEVER appears in URLs or logs).
 */
export async function inspectGoogleAccessToken(
  accessToken: string,
  skipCache = false
): Promise<TokenIntrospectionResult> {
  const key = hashTokenForCache(accessToken);
  const now = Date.now();
  if (!skipCache) {
    const cached = tokenInfoCache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.result;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch('https://oauth2.googleapis.com/tokeninfo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ access_token: accessToken }).toString(),
      redirect: 'error',
      signal: controller.signal,
    });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      data = {};
    }

    if (!res.ok) {
      const result: TokenIntrospectionResult = {
        valid: false,
        expired: res.status === 400 || res.status === 401,
        grantedScopes: [],
        expiresInSec: 0,
        error: redactSecrets(String(data.error_description || data.error || `HTTP ${res.status}`)),
      };
      tokenInfoCache.set(key, { expiresAt: now + 15_000, result });
      return result;
    }

    const scopeStr = typeof data.scope === 'string' ? data.scope : '';
    const grantedScopes = scopeStr
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const expiresInSec = Number.isFinite(Number(data.expires_in)) ? Number(data.expires_in) : null;
    const result: TokenIntrospectionResult = {
      valid: true,
      expired: expiresInSec !== null && expiresInSec <= 0,
      grantedScopes,
      expiresInSec,
      email: typeof data.email === 'string' ? data.email : undefined,
    };
    tokenInfoCache.set(key, { expiresAt: now + 60_000, result });
    return result;
  } catch (err) {
    return {
      valid: false,
      expired: false,
      grantedScopes: [],
      expiresInSec: null,
      error: redactSecrets(err instanceof Error ? err.message : 'Falha ao validar token Google.'),
    };
  } finally {
    clearTimeout(timer);
  }
}

interface OfflineTokenCacheEntry {
  accessToken: string;
  expiresAtMs: number;
  grantedScopes: string[];
}

let offlineTokenCache: OfflineTokenCacheEntry | null = null;
let offlineLastError: string | undefined;

export function isOfflineRefreshConfigured(): boolean {
  return (
    isValidRealApiKey(process.env.GOOGLE_OAUTH_CLIENT_ID) &&
    isValidRealApiKey(process.env.GOOGLE_OAUTH_CLIENT_SECRET) &&
    isValidRealApiKey(process.env.GOOGLE_OAUTH_REFRESH_TOKEN)
  );
}

/**
 * Optional standalone Cloud Run offline refresh (NO redirect flow!).
 * Uses server-only env vars if configured; never falls back to service accounts.
 */
export async function resolveServerOfflineGoogleToken(): Promise<{
  ok: boolean;
  accessToken?: string;
  grantedScopes?: string[];
  error?: string;
  expiredRefreshToken?: boolean;
}> {
  if (!isOfflineRefreshConfigured()) {
    return { ok: false, error: 'Acesso offline persistente não configurado no servidor.' };
  }

  const now = Date.now();
  if (offlineTokenCache && offlineTokenCache.expiresAtMs - 60_000 > now) {
    return {
      ok: true,
      accessToken: offlineTokenCache.accessToken,
      grantedScopes: offlineTokenCache.grantedScopes,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!.trim(),
        client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!.trim(),
        refresh_token: process.env.GOOGLE_OAUTH_REFRESH_TOKEN!.trim(),
        grant_type: 'refresh_token',
      }).toString(),
      redirect: 'error',
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }

    if (!res.ok || typeof parsed.access_token !== 'string') {
      const isInvalidGrant =
        String(parsed.error || '').toLowerCase() === 'invalid_grant' ||
        String(parsed.error_description || '').toLowerCase().includes('expired or revoked');
      offlineTokenCache = null;
      offlineLastError = isInvalidGrant
        ? 'Refresh token expirado ou revogado (em Modo de Teste do Google Cloud, refresh tokens expiram após 7 dias).'
        : redactSecrets(String(parsed.error_description || parsed.error || `HTTP ${res.status}`));
      return {
        ok: false,
        error: offlineLastError,
        expiredRefreshToken: isInvalidGrant,
      };
    }

    const expiresInSec = Number(parsed.expires_in) || 3500;
    const scopeStr = typeof parsed.scope === 'string' ? parsed.scope : '';
    const grantedScopes = scopeStr.split(/\s+/).filter(Boolean);
    offlineTokenCache = {
      accessToken: parsed.access_token,
      expiresAtMs: now + expiresInSec * 1000,
      grantedScopes,
    };
    offlineLastError = undefined;
    return {
      ok: true,
      accessToken: offlineTokenCache.accessToken,
      grantedScopes,
    };
  } catch (err) {
    offlineLastError = redactSecrets(
      err instanceof Error ? err.message : 'Falha de rede ao renovar token OAuth offline.'
    );
    return { ok: false, error: offlineLastError };
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveGoogleAccessToken(sessionToken?: string): Promise<{
  token: string | null;
  source: 'session_oauth' | 'server_offline_refresh' | 'none';
  error?: string;
}> {
  const trimmed = sessionToken?.trim();
  if (trimmed) {
    return { token: trimmed, source: 'session_oauth' };
  }
  if (isOfflineRefreshConfigured()) {
    const offline = await resolveServerOfflineGoogleToken();
    if (offline.ok && offline.accessToken) {
      return { token: offline.accessToken, source: 'server_offline_refresh' };
    }
    return { token: null, source: 'none', error: offline.error };
  }
  return { token: null, source: 'none' };
}

/**
 * Revokes a Google OAuth token at Google's official revocation endpoint and clears server caches.
 */
export async function revokeGoogleAccessToken(accessToken?: string): Promise<{
  ok: boolean;
  revokedRemote: boolean;
  message: string;
}> {
  offlineTokenCache = null;
  if (!accessToken || !accessToken.trim()) {
    return {
      ok: true,
      revokedRemote: false,
      message: 'Cache de sessão limpo. Nenhum token ativo foi enviado para revogação remota.',
    };
  }
  const token = accessToken.trim();
  tokenInfoCache.delete(hashTokenForCache(token));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
      redirect: 'error',
      signal: controller.signal,
    });
    if (res.ok || res.status === 400) {
      recordObservabilityEvent({
        kind: 'tool_call',
        label: 'google_oauth:revoke',
        status: 'ok',
        detail: res.ok ? 'Token OAuth revogado no Google.' : 'Token já estava expirado/inválido no Google.',
      });
      return {
        ok: true,
        revokedRemote: res.ok,
        message: res.ok
          ? 'Autorização OAuth revogada junto ao Google e removida da memória.'
          : 'Token limpo da memória (já havia expirado ou sido revogado no Google).',
      };
    }
    return {
      ok: false,
      revokedRemote: false,
      message: `Falha ao revogar token no Google (HTTP ${res.status}).`,
    };
  } catch (err) {
    return {
      ok: false,
      revokedRemote: false,
      message: redactSecrets(err instanceof Error ? err.message : 'Erro de rede ao revogar token.'),
    };
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// 6. CENTRALIZED GOOGLE API HTTP CLIENT
// ============================================================================

export interface GoogleApiRequestOptions {
  serviceId: GoogleServiceId;
  serviceName: string;
  url: string;
  accessToken: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRetries?: number;
  requiredScope?: string;
  expectText?: boolean;
}

export type GoogleApiResult<T = Record<string, unknown>> =
  | { ok: true; status: number; data: T; text?: string; latencyMs: number }
  | { ok: false; classified: ClassifiedGoogleError; error: string; latencyMs: number };

export async function googleApiRequest<T = Record<string, unknown>>(
  opts: GoogleApiRequestOptions
): Promise<GoogleApiResult<T>> {
  const startedAt = Date.now();
  const method = (opts.method || 'GET').toUpperCase();
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const isReadMethod = method === 'GET';
  const allowedRetries = isReadMethod ? Math.min(2, Math.max(0, opts.maxRetries ?? 1)) : 0;

  // Enforce local free-tier quota guard before hitting Google APIs
  const quota = checkGoogleServiceQuotaGuard(opts.serviceId);
  if (!quota.allowed) {
    const classified: ClassifiedGoogleError = {
      status: 'quota_exceeded',
      httpStatus: 429,
      code: 'LOCAL_FREE_TIER_GUARD',
      userMessage: `${opts.serviceName}: proteção de cota gratuita ativada (${quota.currentCount}/${quota.limit} chamadas/min).`,
      ownerActionHint: 'Aguarde 60 segundos antes de novas chamadas para proteger sua cota gratuita.',
      retryable: true,
    };
    recordGoogleServiceOutcome(opts.serviceId, {
      lastStatus: 'quota_exceeded',
      lastError: classified.userMessage,
      lastLatencyMs: Date.now() - startedAt,
    });
    return { ok: false, classified, error: classified.userMessage, latencyMs: Date.now() - startedAt };
  }

  for (let attempt = 0; attempt <= allowedRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${opts.accessToken}`,
        ...(opts.body && !opts.headers?.['Content-Type'] ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      };
      const res = await fetch(opts.url, {
        method,
        headers,
        body: opts.body,
        redirect: 'error',
        signal: controller.signal,
      });

      const rawText = await res.text();
      let parsed: Record<string, unknown> = {};
      if (!opts.expectText || !res.ok) {
        try {
          parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
        } catch {
          parsed = rawText ? { raw: rawText.slice(0, 500) } : {};
        }
      }

      if (!res.ok) {
        const classified = classifyGoogleApiError(res.status, parsed, opts.serviceName, opts.requiredScope);
        if (classified.retryable && attempt < allowedRetries) {
          const delay = calculateBackoffMs(attempt, 350, 2500);
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }
        const latencyMs = Date.now() - startedAt;
        recordGoogleServiceOutcome(opts.serviceId, {
          lastStatus: classified.status,
          lastError: classified.userMessage,
          lastLatencyMs: latencyMs,
        });
        return {
          ok: false,
          classified,
          error: classified.userMessage,
          latencyMs,
        };
      }

      const latencyMs = Date.now() - startedAt;
      recordGoogleServiceOutcome(opts.serviceId, {
        lastStatus: 'operational',
        lastSuccessAt: new Date().toISOString(),
        lastError: undefined,
        lastLatencyMs: latencyMs,
      });
      return {
        ok: true,
        status: res.status,
        data: parsed as T,
        text: opts.expectText ? rawText : undefined,
        latencyMs,
      };
    } catch (err) {
      if (attempt < allowedRetries) {
        const delay = calculateBackoffMs(attempt, 350, 2500);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      const latencyMs = Date.now() - startedAt;
      const classified = classifyGoogleApiError(
        0,
        { error: err instanceof Error ? err.message : 'Falha de rede na chamada Google API.' },
        opts.serviceName,
        opts.requiredScope
      );
      recordGoogleServiceOutcome(opts.serviceId, {
        lastStatus: classified.status,
        lastError: classified.userMessage,
        lastLatencyMs: latencyMs,
      });
      return { ok: false, classified, error: classified.userMessage, latencyMs };
    } finally {
      clearTimeout(timer);
    }
  }

  const fallbackErr = classifyGoogleApiError(503, { error: 'Tentativas esgotadas.' }, opts.serviceName);
  return { ok: false, classified: fallbackErr, error: fallbackErr.userMessage, latencyMs: Date.now() - startedAt };
}

// ============================================================================
// 7. NON-DESTRUCTIVE LIVE PROBES & DIAGNOSTICS AGGREGATOR
// ============================================================================

function computeScopeCoverage(requiredScopes: string[], grantedScopes: string[]) {
  const grantedSet = new Set(grantedScopes);
  const matched = requiredScopes.filter((s) => grantedSet.has(s));
  const missing = requiredScopes.filter((s) => !grantedSet.has(s));
  return { matched, missing };
}

/**
 * Runs a real, strictly non-destructive read-only probe for a single Google service.
 * NEVER sends emails, creates files, or mutates personal data.
 */
export async function probeGoogleService(
  serviceId: GoogleServiceId,
  sessionAccessToken?: string
): Promise<GoogleServiceDiagnosticReport> {
  const def = GOOGLE_CORE_SERVICES.find((s) => s.id === serviceId);
  if (!def) {
    throw new Error(`Serviço Google desconhecido: ${serviceId}`);
  }
  const nowIso = new Date().toISOString();
  const startedAt = Date.now();
  const fbCfg = loadFirebaseAppletConfig();
  const envDiag = evaluateEnvironmentDiagnostics();

  // ---- Non-OAuth Infrastructure & Native AI Services ----
  if (serviceId === 'gemini') {
    const configured = envDiag.geminiNative.configured;
    const status: GoogleServiceDiagnosticStatus = configured ? 'operational' : 'not_configured';
    const patch: Partial<GoogleServiceRuntimeTelemetry> = {
      lastTestedAt: nowIso,
      lastStatus: status,
      lastLatencyMs: Date.now() - startedAt,
      ...(configured
        ? { lastSuccessAt: nowIso, lastError: undefined }
        : { lastError: 'GEMINI_API_KEY ausente ou inválida no ambiente do servidor.' }),
    };
    recordGoogleServiceOutcome(serviceId, patch);
    return buildSingleServiceReport(def, status, [], def.requiredScopes, 'native_env');
  }

  if (serviceId === 'firebase_auth') {
    const ok = Boolean(fbCfg.projectId && envDiag.ownerEmail.valid);
    const status: GoogleServiceDiagnosticStatus = ok ? 'operational' : 'not_configured';
    recordGoogleServiceOutcome(serviceId, {
      lastTestedAt: nowIso,
      lastStatus: status,
      lastLatencyMs: Date.now() - startedAt,
      ...(ok ? { lastSuccessAt: nowIso, lastError: undefined } : { lastError: 'firebase-applet-config.json incompleto.' }),
    });
    return buildSingleServiceReport(def, status, [], [], 'firebase_config');
  }

  if (serviceId === 'firestore') {
    const ok = Boolean(fbCfg.projectId && fbCfg.firestoreDatabaseId);
    const status: GoogleServiceDiagnosticStatus = ok ? 'operational' : 'not_configured';
    recordGoogleServiceOutcome(serviceId, {
      lastTestedAt: nowIso,
      lastStatus: status,
      lastLatencyMs: Date.now() - startedAt,
      ...(ok ? { lastSuccessAt: nowIso, lastError: undefined } : { lastError: 'firestoreDatabaseId ausente.' }),
    });
    return buildSingleServiceReport(def, status, [], [], 'firebase_config');
  }

  if (serviceId === 'apps_script') {
    const secretOk = envDiag.heartbeatSecret.valid;
    const appUrlOk = Boolean(process.env.APP_URL?.trim());
    const status: GoogleServiceDiagnosticStatus = secretOk
      ? 'operational'
      : 'not_configured';
    recordGoogleServiceOutcome(serviceId, {
      lastTestedAt: nowIso,
      lastStatus: status,
      lastLatencyMs: Date.now() - startedAt,
      ...(secretOk
        ? {
            lastSuccessAt: nowIso,
            lastError: appUrlOk ? undefined : 'EPOCH_HEARTBEAT_SECRET ok; APP_URL será injetada no Cloud Run.',
          }
        : { lastError: envDiag.heartbeatSecret.message }),
    });
    return buildSingleServiceReport(def, status, [], [], 'native_env');
  }

  if (serviceId === 'cloud_run') {
    recordGoogleServiceOutcome(serviceId, {
      lastTestedAt: nowIso,
      lastStatus: 'operational',
      lastSuccessAt: nowIso,
      lastError: undefined,
      lastLatencyMs: Date.now() - startedAt,
    });
    return buildSingleServiceReport(def, 'operational', [], [], 'native_env');
  }

  // ---- Workspace OAuth Services ----
  if (!fbCfg.oAuthClientId && !isOfflineRefreshConfigured() && !sessionAccessToken?.trim()) {
    recordGoogleServiceOutcome(serviceId, {
      lastTestedAt: nowIso,
      lastStatus: 'not_configured',
      lastError: 'Cliente OAuth Google não encontrado em firebase-applet-config.json.',
      lastLatencyMs: Date.now() - startedAt,
    });
    return buildSingleServiceReport(def, 'not_configured', [], def.requiredScopes, 'none');
  }

  const resolved = await resolveGoogleAccessToken(sessionAccessToken);
  if (!resolved.token) {
    const status: GoogleServiceDiagnosticStatus = resolved.error?.includes('expirado')
      ? 'token_expired'
      : 'unauthorized';
    recordGoogleServiceOutcome(serviceId, {
      lastTestedAt: nowIso,
      lastStatus: status,
      lastError: resolved.error || 'Serviço ainda não conectado nesta sessão.',
      lastLatencyMs: Date.now() - startedAt,
    });
    return buildSingleServiceReport(def, status, [], def.requiredScopes, 'none');
  }

  // 1. Live token introspection to get real granted scopes & expiration
  const tokenInfo = await inspectGoogleAccessToken(resolved.token, true);
  if (!tokenInfo.valid) {
    const status: GoogleServiceDiagnosticStatus = tokenInfo.expired
      ? 'token_expired'
      : 'temporarily_unavailable';
    recordGoogleServiceOutcome(serviceId, {
      lastTestedAt: nowIso,
      lastStatus: status,
      lastError: tokenInfo.error || 'Token OAuth expirado ou revogado.',
      lastLatencyMs: Date.now() - startedAt,
    });
    return buildSingleServiceReport(def, status, [], def.requiredScopes, resolved.source);
  }

  const { matched, missing } = computeScopeCoverage(def.requiredScopes, tokenInfo.grantedScopes);
  if (matched.length === 0) {
    recordGoogleServiceOutcome(serviceId, {
      lastTestedAt: nowIso,
      lastStatus: 'unauthorized',
      lastError: `Nenhum escopo de ${def.name} concedido no token atual.`,
      lastLatencyMs: Date.now() - startedAt,
    });
    return buildSingleServiceReport(def, 'unauthorized', matched, missing, resolved.source);
  }

  // 2. Non-destructive read-only live API endpoint probe
  const probeUrl = getNonDestructiveProbeUrl(serviceId);
  const probeRes = await googleApiRequest({
    serviceId,
    serviceName: def.name,
    url: probeUrl,
    accessToken: resolved.token,
    method: 'GET',
    timeoutMs: 9000,
    maxRetries: 0,
    requiredScope: def.requiredScopes[0],
  });

  // For Docs/Sheets/Slides, GET on a non-existent probe ID returns 404 when the API IS enabled & authorized!
  const expects404AsHealthy = serviceId === 'docs' || serviceId === 'sheets' || serviceId === 'slides';
  const apiHealthy =
    probeRes.ok || (expects404AsHealthy && !probeRes.ok && probeRes.classified.httpStatus === 404);

  if (!apiHealthy && !probeRes.ok) {
    recordGoogleServiceOutcome(serviceId, {
      lastTestedAt: nowIso,
      lastStatus: probeRes.classified.status,
      lastError: probeRes.classified.userMessage,
      lastLatencyMs: probeRes.latencyMs,
    });
    return buildSingleServiceReport(def, probeRes.classified.status, matched, missing, resolved.source);
  }

  const finalStatus: GoogleServiceDiagnosticStatus =
    missing.length > 0 ? 'partially_authorized' : 'operational';
  recordGoogleServiceOutcome(serviceId, {
    lastTestedAt: nowIso,
    lastSuccessAt: nowIso,
    lastStatus: finalStatus,
    lastError:
      missing.length > 0
        ? `Faltam escopos para operações completas: ${missing.join(', ')}`
        : undefined,
    lastLatencyMs: probeRes.latencyMs,
  });

  return buildSingleServiceReport(def, finalStatus, matched, missing, resolved.source);
}

function getNonDestructiveProbeUrl(serviceId: GoogleServiceId): string {
  switch (serviceId) {
    case 'gmail':
      return 'https://gmail.googleapis.com/gmail/v1/users/me/profile';
    case 'drive':
      return 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress),storageQuota(limit,usage)';
    case 'docs':
      return 'https://docs.googleapis.com/v1/documents/epoch_readonly_health_probe';
    case 'sheets':
      return 'https://sheets.googleapis.com/v4/spreadsheets/epoch_readonly_health_probe?fields=spreadsheetId';
    case 'slides':
      return 'https://slides.googleapis.com/v1/presentations/epoch_readonly_health_probe?fields=presentationId';
    case 'calendar':
      return 'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1';
    case 'gtasks':
      return 'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=1';
    case 'contacts':
      return 'https://people.googleapis.com/v1/people/me/connections?personFields=names&pageSize=1';
    default:
      return '';
  }
}

function buildSingleServiceReport(
  def: GoogleServiceDefinition,
  status: GoogleServiceDiagnosticStatus,
  grantedScopes: string[],
  missingScopes: string[],
  tokenSource: GoogleServiceDiagnosticReport['tokenSource']
): GoogleServiceDiagnosticReport {
  const telemetry = serviceTelemetry.get(def.id) || {};
  const ownerActionRequired = status !== 'operational' && status !== 'temporarily_unavailable';
  let ownerActionHint: string | undefined;
  if (status === 'not_configured') {
    ownerActionHint =
      def.id === 'apps_script'
        ? 'Defina EPOCH_HEARTBEAT_SECRET (>= 16 caracteres reais) nas variáveis do servidor.'
        : `Configure ${def.googleApiName} no Google Cloud / ambiente do servidor.`;
  } else if (status === 'api_disabled') {
    ownerActionHint = `Ative ${def.googleApiName} no Google Cloud Console (APIs e serviços → Biblioteca).`;
  } else if (status === 'unauthorized') {
    ownerActionHint = `Clique em "Conectar" em ${def.name} para autorizar o acesso OAuth incremental.`;
  } else if (status === 'partially_authorized') {
    ownerActionHint = `Clique em "Reconectar" em ${def.name} para conceder ${missingScopes.length} escopo(s) faltante(s).`;
  } else if (status === 'token_expired') {
    ownerActionHint = `Sessão OAuth expirada. Clique em "Reconectar" para renovar.`;
  } else if (status === 'quota_exceeded') {
    ownerActionHint = 'Aguarde a janela de cota gratuita normalizar.';
  } else if (status === 'implementation_error') {
    ownerActionHint = 'Verifique o erro retornado pela API e os parâmetros da chamada.';
  }

  return {
    id: def.id,
    name: def.name,
    category: def.category,
    googleApiName: def.googleApiName,
    status,
    statusLabel: GOOGLE_STATUS_LABELS[status],
    requiredScopes: def.requiredScopes,
    grantedScopes,
    missingScopes,
    agentTools: def.agentTools,
    lastTestedAt: telemetry.lastTestedAt,
    lastSuccessAt: telemetry.lastSuccessAt,
    lastError: telemetry.lastError,
    lastLatencyMs: telemetry.lastLatencyMs,
    ownerActionRequired,
    ownerActionHint,
    tokenSource,
    freeTierNotes: def.freeTierNotes,
  };
}

/**
 * Builds the complete real-time diagnostic snapshot of all 13 Google ecosystem services
 * without mutating any data. Introspects the active token if provided.
 */
export async function buildGoogleEcosystemDiagnostics(
  sessionAccessToken?: string
): Promise<GoogleEcosystemDiagnosticsSnapshot> {
  const fbCfg = loadFirebaseAppletConfig();
  const envDiag = evaluateEnvironmentDiagnostics();
  const resolved = await resolveGoogleAccessToken(sessionAccessToken);

  let tokenInfo: TokenIntrospectionResult | null = null;
  if (resolved.token) {
    tokenInfo = await inspectGoogleAccessToken(resolved.token, false);
  }

  const services: GoogleServiceDiagnosticReport[] = GOOGLE_CORE_SERVICES.map((def) => {
    const telemetry = serviceTelemetry.get(def.id);

    if (def.id === 'gemini') {
      const st: GoogleServiceDiagnosticStatus = envDiag.geminiNative.configured
        ? telemetry?.lastStatus || 'operational'
        : 'not_configured';
      return buildSingleServiceReport(def, st, [], [], 'native_env');
    }
    if (def.id === 'firebase_auth') {
      const st: GoogleServiceDiagnosticStatus =
        fbCfg.projectId && envDiag.ownerEmail.valid ? 'operational' : 'not_configured';
      return buildSingleServiceReport(def, st, [], [], 'firebase_config');
    }
    if (def.id === 'firestore') {
      const st: GoogleServiceDiagnosticStatus =
        fbCfg.projectId && fbCfg.firestoreDatabaseId ? 'operational' : 'not_configured';
      return buildSingleServiceReport(def, st, [], [], 'firebase_config');
    }
    if (def.id === 'apps_script') {
      const st: GoogleServiceDiagnosticStatus = envDiag.heartbeatSecret.valid
        ? 'operational'
        : 'not_configured';
      return buildSingleServiceReport(def, st, [], [], 'native_env');
    }
    if (def.id === 'cloud_run') {
      return buildSingleServiceReport(def, 'operational', [], [], 'native_env');
    }

    // Workspace OAuth service
    if (!fbCfg.oAuthClientId && !isOfflineRefreshConfigured()) {
      return buildSingleServiceReport(def, 'not_configured', [], def.requiredScopes, 'none');
    }
    if (!resolved.token) {
      const st: GoogleServiceDiagnosticStatus =
        telemetry?.lastStatus === 'token_expired' ? 'token_expired' : 'unauthorized';
      return buildSingleServiceReport(def, st, [], def.requiredScopes, 'none');
    }
    if (tokenInfo && !tokenInfo.valid) {
      const st: GoogleServiceDiagnosticStatus = tokenInfo.expired
        ? 'token_expired'
        : 'temporarily_unavailable';
      return buildSingleServiceReport(def, st, [], def.requiredScopes, resolved.source);
    }

    const granted = tokenInfo?.grantedScopes || [];
    const { matched, missing } = computeScopeCoverage(def.requiredScopes, granted);
    if (matched.length === 0) {
      return buildSingleServiceReport(def, 'unauthorized', matched, missing, resolved.source);
    }

    // Respect real probe/runtime error states (api_disabled, quota_exceeded, etc.) if recorded
    if (
      telemetry?.lastStatus === 'api_disabled' ||
      telemetry?.lastStatus === 'quota_exceeded' ||
      telemetry?.lastStatus === 'temporarily_unavailable' ||
      telemetry?.lastStatus === 'implementation_error'
    ) {
      return buildSingleServiceReport(def, telemetry.lastStatus, matched, missing, resolved.source);
    }

    const st: GoogleServiceDiagnosticStatus =
      missing.length > 0 ? 'partially_authorized' : 'operational';
    return buildSingleServiceReport(def, st, matched, missing, resolved.source);
  });

  return {
    generatedAt: new Date().toISOString(),
    projectId: fbCfg.projectId || 'não configurado',
    firestoreDatabaseId: fbCfg.firestoreDatabaseId || '(default)',
    oauthClientConfigured: Boolean(fbCfg.oAuthClientId),
    sessionTokenPresent: Boolean(sessionAccessToken?.trim()),
    sessionTokenValid: tokenInfo ? tokenInfo.valid : null,
    sessionTokenExpiresInSec: tokenInfo?.expiresInSec ?? null,
    sessionGrantedScopes: tokenInfo?.grantedScopes || [],
    offlineRefreshMode: {
      configured: isOfflineRefreshConfigured(),
      active: Boolean(offlineTokenCache && offlineTokenCache.expiresAtMs > Date.now()),
      testingModeSevenDayWarning:
        'Em Modo de Teste no Google Cloud, refresh tokens OAuth expiram automaticamente após 7 dias. Para acesso contínuo em Cloud Run autônomo, renove periodicamente ou publique o app OAuth.',
      lastError: offlineLastError,
    },
    services,
    evaluatedExtraServices: EVALUATED_EXTRA_GOOGLE_SERVICES,
    externalSetupChecklist: GOOGLE_EXTERNAL_SETUP_CHECKLIST,
  };
}
