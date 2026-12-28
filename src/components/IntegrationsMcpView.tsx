import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Link2, Plug, RefreshCw, ShieldAlert, Trash2, Unlink } from 'lucide-react';
import type { IntegrationRecord, McpServerRecord } from '../types/epoch';
import {
  authorizeWorkspaceScopes,
  clearWorkspaceAccessToken,
  getCachedGrantedScopes,
  getWorkspaceAccessToken,
  getWorkspaceTokenRemainingSeconds,
} from '../services/firebase';
import {
  discoverRemoteMcp,
  fetchGoogleDiagnostics,
  revokeGoogleOAuthApi,
  testGoogleServiceApi,
  type GoogleDiagnosticStatus,
  type GoogleEcosystemDiagnosticsResponse,
} from '../services/apiClient';

interface GoogleServiceDef {
  id: string;
  name: string;
  description: string;
  scopes: string[];
  operations: string[];
}

const GOOGLE_SERVICES: GoogleServiceDef[] = [
  {
    id: 'gmail',
    name: 'Gmail',
    description: 'Busca, leitura completa, criação de rascunhos, envio e movimentação para lixeira com controle Zero Trust.',
    scopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.compose',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.modify',
    ],
    operations: ['read_messages', 'read_message', 'create_draft', 'send_message', 'delete_message'],
  },
  {
    id: 'drive',
    name: 'Google Drive',
    description: 'Pesquisa, upload, download/exportação, movimentação entre pastas e criação de diretórios.',
    scopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.file',
    ],
    operations: ['search_files', 'create_folder', 'upload_file', 'download_file', 'move_file'],
  },
  {
    id: 'docs',
    name: 'Google Docs',
    description: 'Criação, leitura estruturada e edição incremental de documentos.',
    scopes: ['https://www.googleapis.com/auth/documents'],
    operations: ['create_document', 'read_document', 'edit_document'],
  },
  {
    id: 'sheets',
    name: 'Google Sheets',
    description: 'Criação de planilhas, leitura de intervalos A1, atualização e anexação segura (RAW).',
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    operations: ['create_spreadsheet', 'read_range', 'update_range', 'append_rows'],
  },
  {
    id: 'slides',
    name: 'Google Slides',
    description: 'Criação e edição de apresentações e slides via batchUpdate.',
    scopes: ['https://www.googleapis.com/auth/presentations'],
    operations: ['create_presentation', 'edit_presentation'],
  },
  {
    id: 'calendar',
    name: 'Google Calendar',
    description: 'Consulta de agenda, detecção de conflitos, criação e atualização de compromissos.',
    scopes: [
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/calendar.events',
    ],
    operations: ['list_events', 'create_event', 'update_event'],
  },
  {
    id: 'gtasks',
    name: 'Google Tasks',
    description: 'Listagem, criação e conclusão de pendências sincronizadas com o Google Tasks.',
    scopes: ['https://www.googleapis.com/auth/tasks'],
    operations: ['list_tasks', 'create_task', 'complete_task'],
  },
  {
    id: 'contacts',
    name: 'Google Contacts',
    description: 'Pesquisa somente leitura de contatos e e-mails via People API.',
    scopes: ['https://www.googleapis.com/auth/contacts.readonly'],
    operations: ['search_contacts'],
  },
];

function statusToneClass(status?: GoogleDiagnosticStatus): string {
  switch (status) {
    case 'operational':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'partially_authorized':
    case 'token_expired':
    case 'quota_exceeded':
    case 'temporarily_unavailable':
      return 'text-amber-700 dark:text-amber-400';
    case 'api_disabled':
    case 'implementation_error':
      return 'text-red-700 dark:text-red-400';
    default:
      return 'text-neutral-500';
  }
}

function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// ============================================================================
// INTEGRATIONS VIEW (Centralized Google Integration Layer & Live Diagnostics)
// ============================================================================

interface IntegrationsProps {
  integrations: IntegrationRecord[];
  geminiConfigured: boolean;
  onSyncIntegration: (input: {
    serviceId: string;
    name: string;
    connected: boolean;
    grantedScopes: string[];
  }) => Promise<void>;
  onAudit: (action: string, target: string, outcome: 'allowed' | 'revoked' | 'failed', details: string) => Promise<void>;
}

export const IntegrationsView: React.FC<IntegrationsProps> = ({
  integrations,
  geminiConfigured,
  onSyncIntegration,
  onAudit,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [diag, setDiag] = useState<GoogleEcosystemDiagnosticsResponse | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const hasSessionToken = Boolean(getWorkspaceAccessToken());
  const remainingSec = getWorkspaceTokenRemainingSeconds();
  const activeScopes = new Set(diag?.sessionGrantedScopes?.length ? diag.sessionGrantedScopes : getCachedGrantedScopes());

  const loadDiagnostics = useCallback(async () => {
    setDiagLoading(true);
    try {
      const snapshot = await fetchGoogleDiagnostics();
      setDiag(snapshot);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Não foi possível carregar o diagnóstico Google.');
    } finally {
      setDiagLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics]);

  const handleConnect = async (svc: GoogleServiceDef, forceConsent = false) => {
    setBusyId(svc.id);
    setNotice(null);
    try {
      const res = await authorizeWorkspaceScopes(svc.scopes, { forceConsent });
      const testRes = await testGoogleServiceApi(svc.id);
      setDiag(testRes.diagnostics);
      const realGranted = testRes.result?.grantedScopes?.length
        ? testRes.result.grantedScopes
        : res.grantedScopes;
      await onSyncIntegration({
        serviceId: svc.id,
        name: svc.name,
        connected: testRes.result?.status === 'operational' || testRes.result?.status === 'partially_authorized',
        grantedScopes: realGranted,
      });
      await onAudit(
        'oauth_incremental_connect',
        svc.id,
        'allowed',
        `Estado verificado: ${testRes.result?.statusLabel || 'conectado'} (${realGranted.length} escopo(s)).`
      );
      setNotice(
        `${svc.name}: ${testRes.result?.statusLabel || 'Conectado'}. ${
          testRes.result?.ownerActionHint || 'Token mantido apenas em memória; ações continuam sujeitas ao Zero Trust.'
        }`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha na autorização incremental OAuth.';
      setNotice(msg);
      await onAudit('oauth_incremental_connect', svc.id, 'failed', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleTestService = async (serviceId: string, label: string) => {
    setTestingId(serviceId);
    setNotice(null);
    try {
      const res = await testGoogleServiceApi(serviceId);
      setDiag(res.diagnostics);
      if (serviceId === 'all') {
        const opCount = res.diagnostics.services.filter((s) => s.status === 'operational').length;
        setNotice(
          `Diagnóstico concluído (somente leitura, sem alterar dados): ${opCount}/${res.diagnostics.services.length} serviço(s) operacionais.`
        );
      } else if (res.result) {
        setNotice(
          `Teste de ${label}: ${res.result.statusLabel}${res.result.lastLatencyMs ? ` (${res.result.lastLatencyMs} ms)` : ''}${
            res.result.lastError ? ` — ${res.result.lastError}` : ''
          }`
        );
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : `Falha ao testar ${label}.`);
    } finally {
      setTestingId(null);
    }
  };

  const handleRevokeAll = async () => {
    setBusyId('revoke_all');
    setNotice(null);
    try {
      const revokeRes = await revokeGoogleOAuthApi();
      clearWorkspaceAccessToken();
      for (const svc of GOOGLE_SERVICES) {
        const rec = integrations.find((i) => i.serviceId === svc.id);
        if (rec?.connected) {
          await onSyncIntegration({
            serviceId: svc.id,
            name: svc.name,
            connected: false,
            grantedScopes: [],
          });
        }
      }
      await onAudit('oauth_revoke_all', 'google_workspace', 'revoked', revokeRes.message);
      await loadDiagnostics();
      setNotice(revokeRes.message);
    } catch (err) {
      clearWorkspaceAccessToken();
      setNotice(err instanceof Error ? err.message : 'Tokens locais limpos; falha na revogação remota.');
    } finally {
      setBusyId(null);
    }
  };

  const infraServices = (diag?.services || []).filter((s) => s.category !== 'workspace_oauth');

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <div>
          <h2 className="font-display text-xl font-semibold">Integrações e Diagnóstico Google</h2>
          <p className="text-xs text-neutral-500 mt-1 max-w-2xl">
            Camada centralizada com autorização incremental em memória, testes reais não destrutivos e controle Zero Trust independente por operação.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={testingId === 'all' || diagLoading}
            onClick={() => handleTestService('all', 'todos os serviços')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-xs font-medium disabled:opacity-50"
          >
            <Activity className={`w-3.5 h-3.5 ${testingId === 'all' ? 'animate-pulse' : ''}`} />
            {testingId === 'all' ? 'Testando tudo…' : 'Testar tudo'}
          </button>
          {hasSessionToken && (
            <button
              type="button"
              disabled={busyId === 'revoke_all'}
              onClick={handleRevokeAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-500/40 text-red-700 dark:text-red-400 text-xs font-medium disabled:opacity-50"
            >
              <Unlink className="w-3.5 h-3.5" />
              Revogar acesso Google
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div role="status" className="rounded-lg border border-neutral-300 dark:border-neutral-700 px-4 py-2.5 text-xs">
          {notice}
        </div>
      )}

      {/* Session & Auth Layer Summary */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="space-y-0.5">
          <div className="font-medium text-neutral-900 dark:text-neutral-100">
            Projeto Cloud: <span className="font-mono">{diag?.projectId || 'carregando…'}</span> · Gemini:{' '}
            <span className="font-mono">{geminiConfigured ? 'Operacional (Nativo AI Studio)' : 'Não configurado'}</span>
          </div>
          <div className="text-[11px] text-neutral-500">
            Sessão OAuth em memória:{' '}
            {hasSessionToken
              ? `Ativa (${activeScopes.size} escopo(s)${remainingSec !== null ? ` · ~${Math.max(1, Math.round(remainingSec / 60))} min restantes` : ''})`
              : diag?.offlineRefreshMode.configured
                ? 'Modo offline autônomo configurado no servidor'
                : 'Nenhuma autorização Workspace ativa nesta sessão'}
          </div>
        </div>
        <button
          type="button"
          disabled={diagLoading}
          onClick={() => void loadDiagnostics()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${diagLoading ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      {/* Google Workspace Services Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {GOOGLE_SERVICES.map((svc) => {
          const rec = integrations.find((i) => i.serviceId === svc.id);
          const d = diag?.services.find((s) => s.id === svc.id);
          const status = d?.status;
          const statusLabel =
            d?.statusLabel ||
            (hasSessionToken && svc.scopes.some((s) => activeScopes.has(s))
              ? 'Operacional'
              : rec?.connected
                ? 'Autorização expirada'
                : 'Não autorizado');
          const needsReconnect =
            status === 'partially_authorized' ||
            status === 'token_expired' ||
            status === 'api_disabled' ||
            (Boolean(rec?.connected) && !hasSessionToken);

          return (
            <div
              key={svc.id}
              className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold">{svc.name}</h3>
                  <span className={`text-[11px] font-mono font-medium ${statusToneClass(status)}`}>
                    {statusLabel}
                  </span>
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  {svc.description}
                </p>
                <div className="text-[11px] font-mono text-neutral-500">
                  Operações: {svc.operations.join(' · ')}
                </div>
                <div className="text-[11px] text-neutral-500 flex flex-wrap gap-x-3 gap-y-0.5">
                  <span>
                    Escopos: {d ? `${d.grantedScopes.length}/${d.requiredScopes.length}` : `0/${svc.scopes.length}`}
                  </span>
                  {d?.lastTestedAt && <span>Teste: {formatShortTime(d.lastTestedAt)}</span>}
                  {d?.lastSuccessAt && <span>Sucesso: {formatShortTime(d.lastSuccessAt)}</span>}
                </div>
                {d?.lastError && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 leading-snug">
                    {d.lastError}
                  </p>
                )}
                {d?.ownerActionRequired && d.ownerActionHint && !d.lastError && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 leading-snug">
                    {d.ownerActionHint}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-neutral-200 dark:border-neutral-800">
                <button
                  type="button"
                  disabled={testingId === svc.id || busyId === svc.id}
                  onClick={() => handleTestService(svc.id, svc.name)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-xs disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${testingId === svc.id ? 'animate-spin' : ''}`} />
                  Testar
                </button>
                <button
                  type="button"
                  disabled={busyId === svc.id}
                  onClick={() => handleConnect(svc, needsReconnect)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium disabled:opacity-50"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {busyId === svc.id
                    ? 'Autorizando…'
                    : status === 'operational'
                      ? 'Reconectar'
                      : needsReconnect
                        ? 'Reconectar escopos'
                        : 'Conectar'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Collapsible Infra & Honest Feasibility Matrix (Phase III progressive disclosure) */}
      {diag && (
        <details className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 text-xs">
          <summary className="cursor-pointer font-display text-sm font-semibold select-none">
            Infraestrutura Google ({infraServices.length}) e serviços avaliados sem simulação ({diag.evaluatedExtraServices.length})
          </summary>
          <div className="mt-4 space-y-5">
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {infraServices.map((svc) => (
                <div key={svc.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-neutral-900 dark:text-neutral-100">
                      {svc.name} <span className="font-mono text-neutral-500">· {svc.googleApiName}</span>
                    </div>
                    <div className="text-[11px] text-neutral-500">{svc.freeTierNotes}</div>
                  </div>
                  <span className={`font-mono text-[11px] font-medium ${statusToneClass(svc.status)}`}>
                    {svc.statusLabel}
                  </span>
                </div>
              ))}
            </div>

            <div className="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
              <div className="font-medium text-neutral-800 dark:text-neutral-200">
                Serviços adicionais avaliados (não simulados)
              </div>
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {diag.evaluatedExtraServices.map((extra) => (
                  <div key={extra.id} className="py-2.5 space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{extra.name}</span>
                      <span className="font-mono text-[11px] text-neutral-500">
                        {extra.feasibility === 'feasible_on_demand'
                          ? 'Viável sob demanda (gratuito)'
                          : extra.feasibility === 'limited_free_tier'
                            ? 'Limitado no plano gratuito'
                            : 'Restrito / exige plano pago ou billing'}
                      </span>
                    </div>
                    <p className="text-[11px] text-neutral-500">{extra.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </details>
      )}

      {/* Collapsible External Console Checklist & Offline Access Note */}
      {diag && (
        <details className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 text-xs">
          <summary className="cursor-pointer font-display text-sm font-semibold select-none">
            Configuração externa (Google Cloud / Firebase / Acesso offline)
          </summary>
          <div className="mt-4 space-y-4">
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-[11px] text-neutral-700 dark:text-neutral-300">
                <div className="font-medium">
                  Acesso persistente em segundo plano:{' '}
                  {diag.offlineRefreshMode.configured
                    ? diag.offlineRefreshMode.active
                      ? 'Ativo (Cloud Run)'
                      : 'Configurado (aguardando validação)'
                    : 'Modo sessão interativa (padrão seguro AI Studio)'}
                </div>
                <p>{diag.offlineRefreshMode.testingModeSevenDayWarning}</p>
                {diag.offlineRefreshMode.lastError && (
                  <p className="text-red-600 dark:text-red-400">{diag.offlineRefreshMode.lastError}</p>
                )}
              </div>
            </div>

            <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {diag.externalSetupChecklist.map((item) => (
                <div key={item.id} className="py-3 space-y-1">
                  <div className="font-medium text-neutral-900 dark:text-neutral-100">
                    {item.console} — <span className="font-mono text-[11px]">{item.path}</span>
                  </div>
                  <div className="text-neutral-600 dark:text-neutral-400">
                    <strong>Recurso:</strong> {item.apiOrResource} · <strong>Esperado:</strong> {item.expectedConfig}
                  </div>
                  <div className="text-[11px] text-neutral-500">
                    Validação: {item.validationProcedure}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </details>
      )}
    </div>
  );
};

// ============================================================================
// MCP MANAGER VIEW (Streamable HTTP JSON-RPC 2.0)
// ============================================================================

interface McpProps {
  servers: McpServerRecord[];
  onCreateServer: (input: {
    name: string;
    transport: McpServerRecord['transport'];
    endpointUrl: string;
  }) => Promise<McpServerRecord>;
  onUpdateServer: (id: string, patch: Partial<McpServerRecord>) => Promise<void>;
  onDeleteServer: (id: string) => Promise<void>;
}

export const McpView: React.FC<McpProps> = ({
  servers,
  onCreateServer,
  onUpdateServer,
  onDeleteServer,
}) => {
  const [name, setName] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [transport, setTransport] = useState<McpServerRecord['transport']>('streamable_http');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !endpointUrl.trim()) return;
    await onCreateServer({
      name: name.trim(),
      transport,
      endpointUrl: endpointUrl.trim(),
    });
    setName('');
    setEndpointUrl('');
    setNotice('Servidor MCP cadastrado. Execute "Testar e descobrir" para validar conectividade real.');
  };

  const handleDiscover = async (server: McpServerRecord) => {
    if (server.transport === 'stdio_unavailable') {
      setNotice('Transporte stdio requer runtime local/isolado externo indisponível no modo web serverless.');
      return;
    }
    setTestingId(server.id);
    setNotice(null);
    try {
      const res = await discoverRemoteMcp(server.endpointUrl);
      await onUpdateServer(server.id, {
        status: 'connected',
        discoveredTools: res.tools,
        discoveredResources: res.resources,
        discoveredPrompts: res.prompts,
        lastError: '',
      });
      setNotice(
        `Conectado a '${server.name}': ${res.tools.length} ferramenta(s), ${res.resources.length} recurso(s) e ${res.prompts.length} prompt(s) descobertos.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao testar servidor MCP.';
      await onUpdateServer(server.id, { status: 'error', lastError: msg });
      setNotice(msg);
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <div className="border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <h2 className="font-display text-xl font-semibold">Gerenciador MCP (Model Context Protocol)</h2>
        <p className="text-xs text-neutral-500 mt-1">
          Suporte nativo a servidores MCP remotos via Streamable HTTP com proteção SSRF no backend, isolamento de saídas não confiáveis e controle Zero Trust por ferramenta. Servidores <code className="font-mono">stdio</code> exigem runtime externo isolado.
        </p>
      </div>

      {notice && (
        <div className="rounded-lg border border-neutral-300 dark:border-neutral-700 px-4 py-2.5 text-xs">
          {notice}
        </div>
      )}

      <form
        onSubmit={handleAdd}
        className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3"
      >
        <h3 className="font-display text-sm font-semibold">Cadastrar servidor MCP</h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome do servidor"
            className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
          />
          <select
            value={transport}
            onChange={(e) => setTransport(e.target.value as McpServerRecord['transport'])}
            aria-label="Transporte MCP"
            className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
          >
            <option value="streamable_http">Streamable HTTP (HTTPS)</option>
            <option value="sse">SSE Remoto</option>
            <option value="stdio_unavailable">stdio (indisponível em web serverless)</option>
          </select>
          <input
            type="url"
            value={endpointUrl}
            onChange={(e) => setEndpointUrl(e.target.value)}
            placeholder="https://seu-servidor-mcp.exemplo/mcp"
            className="sm:col-span-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono"
          />
        </div>
        <button
          type="submit"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium"
        >
          <Plug className="w-3.5 h-3.5" />
          Registrar servidor MCP
        </button>
      </form>

      {servers.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-8 text-center text-xs text-neutral-500">
          Nenhum servidor MCP cadastrado.
        </div>
      ) : (
        <div className="space-y-4">
          {servers.map((s) => (
            <div
              key={s.id}
              className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold">{s.name}</div>
                  <div className="text-xs font-mono text-neutral-500 mt-0.5 break-all">
                    {s.transport} · {s.endpointUrl} · Status: {s.status}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={testingId === s.id || s.transport === 'stdio_unavailable'}
                    onClick={() => handleDiscover(s)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium disabled:opacity-40"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${testingId === s.id ? 'animate-spin' : ''}`} />
                    Testar e descobrir
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateServer(s.id, { enabled: !s.enabled })}
                    className="px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs"
                  >
                    {s.enabled ? 'Desativar' : 'Ativar'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteServer(s.id)}
                    aria-label={`Remover servidor MCP ${s.name}`}
                    className="p-1.5 text-neutral-500 hover:text-red-500"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {s.lastError && (
                <p className="text-xs text-red-600 dark:text-red-400">{s.lastError}</p>
              )}

              {s.discoveredTools && s.discoveredTools.length > 0 && (
                <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 text-xs space-y-1">
                  <div className="font-medium text-neutral-600 dark:text-neutral-400">
                    Ferramentas descobertas ({s.discoveredTools.length}):
                  </div>
                  <div className="font-mono text-[11px] text-neutral-500">
                    {s.discoveredTools.map((t) => t.name).join(' · ')}
                  </div>
                </div>
              )}

              {s.discoveredResources && s.discoveredResources.length > 0 && (
                <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 text-xs space-y-1">
                  <div className="font-medium text-neutral-600 dark:text-neutral-400">
                    Recursos ({s.discoveredResources.length}):
                  </div>
                  <div className="font-mono text-[11px] text-neutral-500">
                    {s.discoveredResources.map((r) => r.name || r.uri).join(' · ')}
                  </div>
                </div>
              )}

              {s.discoveredPrompts && s.discoveredPrompts.length > 0 && (
                <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 text-xs space-y-1">
                  <div className="font-medium text-neutral-600 dark:text-neutral-400">
                    Prompts ({s.discoveredPrompts.length}):
                  </div>
                  <div className="font-mono text-[11px] text-neutral-500">
                    {s.discoveredPrompts.map((p) => p.name).join(' · ')}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
