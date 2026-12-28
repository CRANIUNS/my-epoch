import React, { useEffect, useState } from 'react';
import {
  Download,
  Flame,
  GitFork,
  History,
  KeyRound,
  OctagonAlert,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  ActionPreviewPayload,
  AuditLogRecord,
  DataLineageRecord,
  PermissionDecision,
  PermissionRecord,
  PermissionRequestRecord,
  PolicyConditions,
  PolicyRecord,
  PrivacyClassification,
  ProviderConfigRecord,
  ProviderType,
  RiskLevel,
  StateSnapshotRecord,
  UserSettingsRecord,
} from '../types/epoch';
import {
  checkPrivacyFirewallApi,
  compilePolicyFromNaturalLanguage,
  deleteBackendProviderCredentials,
  fetchGoogleDiagnostics,
  fetchSystemObservability,
  saveBackendProviderCredentials,
  simulatePermissionApi,
  testGoogleServiceApi,
  type GoogleEcosystemDiagnosticsResponse,
} from '../services/apiClient';
import { exportAllOwnerData } from '../services/firestoreRepo';
import type { EpochBackupBundle } from '../utils/backupRecovery';
import type { MaturityBaselineMetrics } from '../utils/maturityMetrics';
import { PermissionPromptCard } from './PermissionPromptCard';
import { PWAInstallButton } from './PWAInstallButton';

export interface ServerProviderStatusEntry {
  id?: string;
  label?: string;
  configured: boolean;
  enabled?: boolean;
  source?: 'native_aistudio' | 'backend_vault' | 'server_env' | 'unconfigured';
  requiresApiKey?: boolean;
  requiresBaseUrl?: boolean;
  maskedKeyHint?: string;
  baseUrlHost?: string;
  defaultModelSuggestion?: string;
  updatedAt?: string;
}

export interface ServerEnvironmentDiagnostic {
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
}

// ============================================================================
// PRIVACY CENTER VIEW (Zero Trust, Emergency Stop, NL Policies, Audit Log)
// ============================================================================

interface PrivacyProps {
  emergencyStop: boolean;
  permissions: PermissionRecord[];
  pendingRequests: PermissionRequestRecord[];
  policies: PolicyRecord[];
  auditLogs: AuditLogRecord[];
  dataLineage: DataLineageRecord[];
  snapshots: StateSnapshotRecord[];
  onToggleEmergencyStop: (active: boolean) => Promise<void>;
  onRevokePermission: (id: string) => Promise<void>;
  onDeletePermission: (id: string) => Promise<void>;
  onDecidePermission: (
    req: PermissionRequestRecord,
    decision: PermissionDecision,
    options?: { expiresAt?: string; conditions?: PolicyConditions }
  ) => Promise<void>;
  onCreatePolicy: (input: {
    name: string;
    naturalLanguage: string;
    scope: PolicyRecord['scope'];
    targetId: string;
    effect: PolicyRecord['effect'];
    rules?: PolicyConditions;
  }) => Promise<void>;
  onTogglePolicy: (id: string, enabled: boolean) => Promise<void>;
  onDeletePolicy: (id: string) => Promise<void>;
  onMarkLineageDeleted: (id: string) => Promise<void>;
  onCreateSettingsSnapshot: (label: string) => Promise<void>;
  onRestoreSnapshot: (snapshot: StateSnapshotRecord) => Promise<string>;
  onDeleteSnapshot: (id: string) => Promise<void>;
}

export const PrivacyView: React.FC<PrivacyProps> = ({
  emergencyStop,
  permissions,
  pendingRequests,
  policies,
  auditLogs,
  dataLineage,
  snapshots,
  onToggleEmergencyStop,
  onRevokePermission,
  onDeletePermission,
  onDecidePermission,
  onCreatePolicy,
  onTogglePolicy,
  onDeletePolicy,
  onMarkLineageDeleted,
  onCreateSettingsSnapshot,
  onRestoreSnapshot,
  onDeleteSnapshot,
}) => {
  const [privacyTab, setPrivacyTab] = useState<'zerotrust' | 'simulator' | 'lineage' | 'timemachine'>('zerotrust');
  const [nlPolicy, setNlPolicy] = useState('');
  const [compiling, setCompiling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Privacy Firewall & Permission Simulator state
  const [fwText, setFwText] = useState('');
  const [fwDestType, setFwDestType] = useState<'native_gemini' | 'external_provider' | 'external_tool' | 'mcp'>('external_provider');
  const [fwResult, setFwResult] = useState<{
    allowed: boolean;
    action: string;
    classification: PrivacyClassification;
    reasons: string[];
    sanitizedPreview?: string;
  } | null>(null);

  const [simToolId, setSimToolId] = useState('gmail');
  const [simOp, setSimOp] = useState('send_message');
  const [simRecipient, setSimRecipient] = useState('externo@exemplo.com');
  const [simPayload, setSimPayload] = useState('Resumo financeiro do projeto.');
  const [simRisk, setSimRisk] = useState<RiskLevel>('high');
  const [simHour, setSimHour] = useState('');
  const [simExternalTrigger, setSimExternalTrigger] = useState(false);
  const [simResult, setSimResult] = useState<{
    finalDecision: 'allowed' | 'requires_approval' | 'denied';
    explanation: string;
    actionPreview: ActionPreviewPayload;
    firewallResult: { classification: PrivacyClassification; action: string };
  } | null>(null);

  // Time Machine state
  const [snapLabel, setSnapLabel] = useState('');
  const [inspectSnapId, setInspectSnapId] = useState<string | null>(null);

  const activeAllows = permissions.filter((p) => p.active && p.decision.startsWith('allow_'));
  const deniedPerms = permissions.filter((p) => p.active && p.decision.startsWith('deny'));

  const handleCompilePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nlPolicy.trim()) return;
    setCompiling(true);
    setNotice(null);
    try {
      const compiled = await compilePolicyFromNaturalLanguage(nlPolicy.trim());
      await onCreatePolicy({
        name: compiled.name,
        naturalLanguage: nlPolicy.trim(),
        scope: compiled.scope,
        targetId: compiled.targetId,
        effect: compiled.effect,
        rules: compiled.rules,
      });
      setNlPolicy('');
      setNotice(`Política estruturada '${compiled.name}' criada e ativada no motor Zero Trust.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Erro ao compilar política.');
    } finally {
      setCompiling(false);
    }
  };

  const handleExportAll = async () => {
    setExporting(true);
    try {
      const dump = await exportAllOwnerData();
      const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `epoch-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Exportação segura concluída (credenciais, permissões ativas e políticas excluídas).');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Falha ao exportar dados.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-8">
      {/* Emergency Kill-Switch */}
      <section
        className={`rounded-xl border p-5 flex flex-wrap items-center justify-between gap-4 ${
          emergencyStop
            ? 'border-red-500/60 bg-red-500/10'
            : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]'
        }`}
      >
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2 text-sm font-display font-semibold">
            <OctagonAlert className={`w-4 h-4 ${emergencyStop ? 'text-red-500' : 'text-neutral-700 dark:text-neutral-300'}`} />
            <span>Interruptor de emergência</span>
          </div>
          <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
            Suspende imediatamente toda atividade autônoma, bloqueia ferramentas operacionais no backend e invalida autorizações temporárias (sessão / uso único / por período).
          </p>
        </div>

        <button
          type="button"
          onClick={() => onToggleEmergencyStop(!emergencyStop)}
          className={`px-4 py-2 rounded-lg text-xs font-medium transition whitespace-nowrap ${
            emergencyStop
              ? 'bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950'
              : 'bg-red-600 text-white hover:bg-red-700'
          }`}
        >
          {emergencyStop ? 'Desativar bloqueio de emergência' : 'Ativar interruptor de emergência'}
        </button>
      </section>

      {/* Governance Sub-Tabs */}
      <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-xs w-fit">
        {(
          [
            { id: 'zerotrust', label: 'Zero Trust & Auditoria', icon: ShieldCheck },
            { id: 'simulator', label: 'Firewall & Simulador', icon: Flame },
            { id: 'lineage', label: `Data Lineage (${dataLineage.length})`, icon: GitFork },
            { id: 'timemachine', label: `Time Machine (${snapshots.length})`, icon: History },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setPrivacyTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition whitespace-nowrap ${
                privacyTab === t.id
                  ? 'bg-white dark:bg-neutral-800 font-medium text-neutral-950 dark:text-neutral-50'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {notice && (
        <div className="rounded-lg border border-neutral-300 dark:border-neutral-700 px-4 py-2.5 text-xs">
          {notice}
        </div>
      )}

      {privacyTab === 'zerotrust' && (
        <div className="space-y-8">

      {/* Pending Requests */}
      {pendingRequests.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-display text-sm font-semibold">
            Solicitações pendentes ({pendingRequests.length})
          </h3>
          {pendingRequests.map((r) => (
            <PermissionPromptCard key={r.id} request={r} onDecide={onDecidePermission} />
          ))}
        </section>
      )}

      {/* Natural Language Policy Compiler */}
      <form
        onSubmit={handleCompilePolicy}
        className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3"
      >
        <h3 className="font-display text-sm font-semibold">
          Criar política condicional em linguagem natural
        </h3>
        <p className="text-xs text-neutral-500">
          O EPOCH converte sua instrução em uma regra JSON verificável pelo Permission Engine no backend.
        </p>
        <textarea
          rows={2}
          value={nlPolicy}
          onChange={(e) => setNlPolicy(e.target.value)}
          placeholder="Ex: Nunca permitir envio de e-mails após as 20:00 ou para fora do domínio empresa.com."
          className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent p-3 text-xs outline-none"
        />
        <button
          type="submit"
          disabled={compiling || !nlPolicy.trim()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium disabled:opacity-40"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {compiling ? 'Compilando política...' : 'Compilar e ativar política'}
        </button>
      </form>

      {/* Active & Denied Permissions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
          <h3 className="font-display text-sm font-semibold">
            Permissões ativas ({activeAllows.length})
          </h3>
          {activeAllows.length === 0 ? (
            <p className="text-xs text-neutral-500">
              Zero Trust ativo: nenhuma permissão operacional concedida no momento.
            </p>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
              {activeAllows.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono font-medium">
                      {p.toolId}:{p.operation}
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      {p.decision} · Recurso: {p.resourcePattern} · Risco: {p.riskLevel}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRevokePermission(p.id)}
                    className="px-2.5 py-1 rounded border border-red-500/40 text-red-700 dark:text-red-400 text-[11px]"
                  >
                    Revogar
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
          <h3 className="font-display text-sm font-semibold">
            Permissões negadas ({deniedPerms.length}) e políticas ({policies.length})
          </h3>
          {deniedPerms.length === 0 && policies.length === 0 ? (
            <p className="text-xs text-neutral-500">
              Nenhuma negação permanente ou política condicional cadastrada.
            </p>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
              {deniedPerms.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono">{p.toolId}:{p.operation}</div>
                    <div className="text-[11px] text-neutral-500">{p.decision}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeletePermission(p.id)}
                    aria-label={`Remover bloqueio ${p.toolId}:${p.operation}`}
                    className="p-1 text-neutral-500 hover:text-red-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {policies.map((pol) => (
                <div key={pol.id} className="py-2.5 flex items-start justify-between gap-2">
                  <div>
                    <div className="font-medium">
                      {pol.name}{' '}
                      <span className="font-mono text-neutral-500">
                        · {pol.effect} ({pol.targetId})
                      </span>
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-0.5">{pol.naturalLanguage}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onTogglePolicy(pol.id, !pol.enabled)}
                      className="px-2 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-[11px]"
                    >
                      {pol.enabled ? 'Desativar' : 'Ativar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePolicy(pol.id)}
                      aria-label={`Excluir política ${pol.name}`}
                      className="p-1 text-neutral-500 hover:text-red-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Immutable Audit Log + Export */}
      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold">
              Registro de auditoria imutável ({auditLogs.length})
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Append-only no Firestore (edição e exclusão bloqueadas por regras de segurança).
            </p>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? 'Exportando...' : 'Exportar todos os meus dados (JSON)'}
          </button>
        </div>

        {auditLogs.length === 0 ? (
          <p className="text-xs text-neutral-500">Nenhum evento de auditoria registrado ainda.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Categoria</th>
                  <th className="py-2 pr-3 font-medium">Ação</th>
                  <th className="py-2 pr-3 font-medium">Resultado</th>
                  <th className="py-2 font-medium">Detalhes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {auditLogs.slice(0, 30).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 font-mono text-neutral-500">{log.category}</td>
                    <td className="py-2 pr-3 font-mono">{log.action}</td>
                    <td className="py-2 pr-3 font-mono">{log.outcome}</td>
                    <td className="py-2 text-neutral-600 dark:text-neutral-400">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </div>
      )}

      {/* SUB-TAB 2: PRIVACY FIREWALL & PERMISSION SIMULATOR */}
      {privacyTab === 'simulator' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          {/* 6-tier Privacy Firewall Inspector */}
          <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold">
              Privacy Firewall — Classificação em 6 níveis
            </h3>
            <p className="text-neutral-500">
              Testa classificação automática (public, internal, personal, sensitive, confidential, secret) e bloqueio/redação de credenciais antes do envio a provedores ou MCPs.
            </p>
            <textarea
              rows={3}
              value={fwText}
              onChange={(e) => setFwText(e.target.value)}
              placeholder="Cole um texto de exemplo (ex: CPF 123.456.789-00, diagnóstico médico ou chave sk-...) para verificar o firewall..."
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent p-3 outline-none"
            />
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={fwDestType}
                onChange={(e) => setFwDestType(e.target.value as typeof fwDestType)}
                aria-label="Tipo de destino"
                className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
              >
                <option value="native_gemini">Gemini Nativo (AI Studio)</option>
                <option value="external_provider">Provedor Externo</option>
                <option value="external_tool">Ferramenta Externa</option>
                <option value="mcp">Servidor MCP</option>
              </select>
              <button
                type="button"
                onClick={async () => {
                  const res = await checkPrivacyFirewallApi({
                    content: fwText,
                    origin: 'owner_test',
                    purpose: 'Teste de classificação Privacy Firewall',
                    destination: fwDestType,
                    destinationType: fwDestType,
                    policies,
                  });
                  setFwResult(res);
                }}
                className="px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium"
              >
                Analisar fluxo
              </button>
            </div>
            {fwResult && (
              <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 space-y-1.5">
                <div className="font-mono font-semibold">
                  Nível: {fwResult.classification} · Decisão: {fwResult.action}
                </div>
                {fwResult.reasons.map((r, i) => (
                  <div key={i} className="text-neutral-600 dark:text-neutral-400">· {r}</div>
                ))}
                {fwResult.sanitizedPreview && (
                  <div className="font-mono text-[11px] bg-neutral-100 dark:bg-neutral-900 p-2 rounded">
                    Sanitizado: {fwResult.sanitizedPreview}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Interactive Permission Simulator */}
          <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold">
              Simulador de Permissões & Action Preview (sem execução)
            </h3>
            <p className="text-neutral-500">
              Avalia um cenário real usando o Motor de Permissões Zero Trust + Privacy Firewall sem disparar nenhuma ação externa.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={simToolId}
                onChange={(e) => setSimToolId(e.target.value)}
                placeholder="toolId (ex: gmail, drive)"
                className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono"
              />
              <input
                type="text"
                value={simOp}
                onChange={(e) => setSimOp(e.target.value)}
                placeholder="operation (ex: send_message)"
                className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono"
              />
              <input
                type="text"
                value={simRecipient}
                onChange={(e) => setSimRecipient(e.target.value)}
                placeholder="Destinatário / recurso"
                className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
              />
              <input
                type="time"
                value={simHour}
                onChange={(e) => setSimHour(e.target.value)}
                aria-label="Horário simulado opcional"
                className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono"
              />
            </div>
            <input
              type="text"
              value={simPayload}
              onChange={(e) => setSimPayload(e.target.value)}
              placeholder="Amostra do conteúdo da ação"
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <select
                value={simRisk}
                onChange={(e) => setSimRisk(e.target.value as RiskLevel)}
                aria-label="Nível de risco"
                className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-2.5 py-1.5"
              >
                <option value="low">Risco baixo</option>
                <option value="medium">Risco moderado</option>
                <option value="high">Risco alto</option>
                <option value="critical">Risco crítico</option>
              </select>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-neutral-500">
                <input
                  type="checkbox"
                  checked={simExternalTrigger}
                  onChange={(e) => setSimExternalTrigger(e.target.checked)}
                />
                <span>Simular origem não confiável (prompt injection)</span>
              </label>
            </div>
            <button
              type="button"
              onClick={async () => {
                const res = await simulatePermissionApi({
                  emergencyStop,
                  permissions,
                  policies,
                  toolId: simToolId,
                  operation: simOp,
                  resource: simRecipient || '*',
                  dataDestination: simRecipient || 'Destino externo',
                  riskLevel: simRisk,
                  recipient: simRecipient || undefined,
                  samplePayload: simPayload,
                  triggeredByExternalContent: simExternalTrigger,
                  simulatedHourMinute: simHour || undefined,
                });
                setSimResult(res);
              }}
              className="px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium"
            >
              Simular cenário
            </button>

            {simResult && (
              <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 space-y-1.5">
                <div className="font-mono font-semibold">
                  Decisão simulada: {simResult.finalDecision} (executado: não)
                </div>
                <p className="text-neutral-600 dark:text-neutral-400">{simResult.explanation}</p>
                <div className="font-mono text-[11px] text-neutral-500">
                  Reversibilidade: {simResult.actionPreview.reversibility} · Classificação:{' '}
                  {simResult.firewallResult.classification}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUB-TAB 3: DATA LINEAGE */}
      {privacyTab === 'lineage' && (
        <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4 text-xs">
          <div>
            <h3 className="font-display text-sm font-semibold">
              Data Lineage — Rastreabilidade de origem e destino dos dados ({dataLineage.length})
            </h3>
            <p className="text-neutral-500 mt-0.5">
              Registra origem, ferramenta, permissão utilizada, classificação, destino e memórias/artefatos derivados.
            </p>
          </div>
          {dataLineage.length === 0 ? (
            <p className="text-neutral-500">
              Nenhum registro de linhagem criado ainda. Execuções autorizadas de ferramentas registram automaticamente sua procedência aqui.
            </p>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {dataLineage.map((lin) => (
                <div key={lin.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="font-mono font-medium">
                      {lin.source} → {lin.storageTarget}
                      {lin.deleted ? ' [ORIGEM EXCLUÍDA]' : ''}
                    </div>
                    <div className="text-neutral-500">
                      Ferramenta: {lin.toolId} · Classificação: {lin.classification} · Permissão: {lin.permissionRef}
                      {lin.destinations?.length ? ` · Destinos: ${lin.destinations.join(', ')}` : ''}
                    </div>
                    {(lin.derivedMemoryIds?.length || lin.derivedArtifactIds?.length) ? (
                      <div className="font-mono text-[11px] text-neutral-500">
                        Derivados: {lin.derivedMemoryIds?.length || 0} memória(s), {lin.derivedArtifactIds?.length || 0} artefato(s)
                      </div>
                    ) : null}
                  </div>
                  {!lin.deleted && (
                    <button
                      type="button"
                      onClick={() => onMarkLineageDeleted(lin.id)}
                      className="px-2.5 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-[11px]"
                    >
                      Marcar origem removida
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* SUB-TAB 4: TIME MACHINE */}
      {privacyTab === 'timemachine' && (
        <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4 text-xs">
          <div className="space-y-1">
            <h3 className="font-display text-sm font-semibold">
              Time Machine — Snapshots internos reversíveis ({snapshots.length})
            </h3>
            <p className="text-neutral-500">
              Permite criar pontos de restauração para configurações, memórias, skills, objetivos e workflows. A restauração NUNCA reativa permissões revogadas nem desfaz ações externas irreversíveis.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={snapLabel}
              onChange={(e) => setSnapLabel(e.target.value)}
              placeholder="Rótulo do snapshot das configurações atuais (ex: Antes de ajustar AGENTS.md)"
              className="flex-1 min-w-[240px] rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
            />
            <button
              type="button"
              onClick={async () => {
                await onCreateSettingsSnapshot(snapLabel.trim() || `Snapshot ${new Date().toLocaleDateString('pt-BR')}`);
                setSnapLabel('');
                setNotice('Snapshot interno criado no Time Machine.');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium"
            >
              <Plus className="w-3.5 h-3.5" />
              Criar snapshot de Configurações
            </button>
          </div>

          {snapshots.length === 0 ? (
            <p className="text-neutral-500">Nenhum snapshot salvo ainda.</p>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {snapshots.map((snap) => (
                <div key={snap.id} className="py-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-neutral-950 dark:text-neutral-50">
                        {snap.label}{' '}
                        <span className="font-mono text-neutral-500">
                          · {snap.targetType} · {snap.versionTag}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-neutral-500">
                        Alvo: {snap.targetId} · {snap.reversible ? 'Reversível interno' : 'Somente leitura'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setInspectSnapId(inspectSnapId === snap.id ? null : snap.id)}
                        className="px-2.5 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-[11px]"
                      >
                        {inspectSnapId === snap.id ? 'Ocultar JSON' : 'Inspecionar'}
                      </button>
                      {snap.reversible && (
                        <button
                          type="button"
                          onClick={async () => {
                            const msg = await onRestoreSnapshot(snap);
                            setNotice(msg);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-[11px] font-medium"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Restaurar com segurança
                        </button>
                      )}
                      <span className="px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-800 font-mono text-[10px] text-neutral-500">
                        Imutável
                      </span>
                    </div>
                  </div>
                  {inspectSnapId === snap.id && (
                    <pre className="p-3 rounded-lg bg-neutral-100 dark:bg-neutral-900 font-mono text-[11px] overflow-x-auto max-h-56">
                      {snap.payloadJson}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

// ============================================================================
// MODELS & PROVIDERS VIEW
// ============================================================================

interface OptionalProvidersVaultPanelProps {
  serverProviderStatus: Record<string, ServerProviderStatusEntry>;
  onRefreshCapabilities: () => Promise<void>;
  onAuditProvider?: (action: string, target: string, details: string) => Promise<void>;
}

const OPTIONAL_PROVIDERS_ORDER = [
  { id: 'openai', label: 'OpenAI', requiresApiKey: true, requiresBaseUrl: false, urlPlaceholder: 'https://api.openai.com/v1 (padrão)' },
  { id: 'anthropic', label: 'Anthropic', requiresApiKey: true, requiresBaseUrl: false, urlPlaceholder: 'https://api.anthropic.com/v1 (padrão)' },
  { id: 'openrouter', label: 'OpenRouter', requiresApiKey: true, requiresBaseUrl: false, urlPlaceholder: 'https://openrouter.ai/api/v1 (padrão)' },
  { id: 'ollama', label: 'Ollama Remoto', requiresApiKey: false, requiresBaseUrl: true, urlPlaceholder: 'https://seu-ollama.dominio.com/v1' },
  { id: 'freellm', label: 'FreeLLM API', requiresApiKey: false, requiresBaseUrl: true, urlPlaceholder: 'https://endpoint-freellm.dominio.com/v1' },
  { id: 'custom_openai', label: 'Custom OpenAI-Compatible', requiresApiKey: true, requiresBaseUrl: true, urlPlaceholder: 'https://api.seu-provedor.com/v1' },
] as const;

const OptionalProvidersVaultPanel: React.FC<OptionalProvidersVaultPanelProps> = ({
  serverProviderStatus,
  onRefreshCapabilities,
  onAuditProvider,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [baseUrlInput, setBaseUrlInput] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const gemini = serverProviderStatus.gemini;

  const handleSave = async (providerId: string) => {
    setBusyId(providerId);
    setFeedback(null);
    try {
      await saveBackendProviderCredentials(providerId, {
        apiKey: apiKeyInput.trim() || undefined,
        baseUrl: baseUrlInput.trim() || undefined,
      });
      setApiKeyInput('');
      setBaseUrlInput('');
      setEditingId(null);
      await onRefreshCapabilities();
      await onAuditProvider?.(
        'provider_credential_saved',
        providerId,
        'Credencial criptografada no cofre do backend (AES-256-GCM).'
      );
      setFeedback({
        kind: 'ok',
        text: `Provedor '${providerId}' ativado. Credenciais armazenadas de forma criptografada somente no backend.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar credencial no backend.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (providerId: string) => {
    setBusyId(providerId);
    setFeedback(null);
    try {
      await deleteBackendProviderCredentials(providerId);
      if (editingId === providerId) setEditingId(null);
      await onRefreshCapabilities();
      await onAuditProvider?.(
        'provider_credential_removed',
        providerId,
        'Credencial removida do cofre do backend e provedor desativado.'
      );
      setFeedback({
        kind: 'ok',
        text: `Credenciais de '${providerId}' removidas do backend. Provedor desativado.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Erro ao remover credencial.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-neutral-600 dark:text-neutral-400" />
          <h3 className="font-display text-sm font-semibold">
            Provedores de IA (Gemini nativo + provedores opcionais no backend)
          </h3>
        </div>
        <p className="text-xs text-neutral-500 leading-relaxed">
          O Google Gemini utiliza a integração nativa do Google AI Studio como padrão. Todos os demais provedores são opcionais, começam desativados sem impedir a inicialização e, quando configurados abaixo, têm suas credenciais criptografadas exclusivamente no backend (AES-256-GCM, nunca gravadas no navegador ou Firestore). Placeholders são rejeitados.
        </p>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-lg border px-3.5 py-2.5 text-xs ${
            feedback.kind === 'err'
              ? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
              : 'border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Default Native Google Gemini Row */}
      <div className="rounded-lg border border-neutral-300 dark:border-neutral-700 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div>
          <div className="font-medium text-neutral-950 dark:text-neutral-50">
            Google Gemini <span className="font-mono text-neutral-500">· Padrão nativo AI Studio</span>
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">
            Modelos gratuitos ativos: gemini-helium, gemini-3.5-flash-lite e gemini-embedding-2. Gerenciado nativamente pelo Google AI Studio.
          </div>
        </div>
        <span className="font-mono text-[11px] text-neutral-900 dark:text-neutral-100">
          {gemini?.configured ? 'Ativo (Nativo AI Studio)' : 'Aguardando runtime AI Studio'}
        </span>
      </div>

      {/* Optional External Providers */}
      <div className="divide-y divide-neutral-200 dark:divide-neutral-800 rounded-lg border border-neutral-200 dark:border-neutral-800">
        {OPTIONAL_PROVIDERS_ORDER.map((meta) => {
          const st = serverProviderStatus[meta.id];
          const isConfigured = Boolean(st?.configured);
          const isEditing = editingId === meta.id;
          const statusLabel = isConfigured
            ? st?.source === 'backend_vault'
              ? `Ativo (Cofre Backend${st.maskedKeyHint ? ` ${st.maskedKeyHint}` : ''}${st.baseUrlHost ? ` · ${st.baseUrlHost}` : ''})`
              : `Ativo (Env Servidor${st?.baseUrlHost ? ` · ${st.baseUrlHost}` : ''})`
            : 'Desativado (não configurado)';

          return (
            <div key={meta.id} className="p-3.5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-neutral-900 dark:text-neutral-100">
                    {meta.label}{' '}
                    <span className="font-mono text-neutral-500">· opcional</span>
                  </div>
                  <div className="text-[11px] text-neutral-500 mt-0.5 font-mono">
                    {statusLabel}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === meta.id}
                    onClick={() => {
                      if (isEditing) {
                        setEditingId(null);
                      } else {
                        setEditingId(meta.id);
                        setApiKeyInput('');
                        setBaseUrlInput('');
                        setFeedback(null);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:border-neutral-500 text-xs font-medium"
                  >
                    {isEditing ? 'Cancelar' : isConfigured ? 'Atualizar' : 'Configurar'}
                  </button>
                  {isConfigured && st?.source === 'backend_vault' && (
                    <button
                      type="button"
                      disabled={busyId === meta.id}
                      onClick={() => handleRemove(meta.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-red-500/40 text-red-700 dark:text-red-400 text-xs"
                    >
                      Desativar
                    </button>
                  )}
                </div>
              </div>

              {isEditing && (
                <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(meta.requiresApiKey || meta.id === 'freellm') && (
                      <label className="space-y-1">
                        <span className="text-[11px] text-neutral-500 block">
                          Chave secreta real {meta.requiresApiKey ? '(obrigatória)' : '(opcional)'}
                        </span>
                        <input
                          type="password"
                          autoComplete="off"
                          value={apiKeyInput}
                          onChange={(e) => setApiKeyInput(e.target.value)}
                          placeholder="Informe uma chave real (enviada apenas ao backend)"
                          className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-1.5 font-mono text-xs outline-none"
                        />
                      </label>
                    )}
                    <label className="space-y-1">
                      <span className="text-[11px] text-neutral-500 block">
                        URL base HTTPS {meta.requiresBaseUrl ? '(obrigatória)' : '(opcional)'}
                      </span>
                      <input
                        type="url"
                        autoComplete="off"
                        value={baseUrlInput}
                        onChange={(e) => setBaseUrlInput(e.target.value)}
                        placeholder={meta.urlPlaceholder}
                        className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-1.5 font-mono text-xs outline-none"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-neutral-500">
                      Gravado somente em cofre AES-256-GCM no backend; nunca retornado ao cliente.
                    </span>
                    <button
                      type="button"
                      disabled={busyId === meta.id}
                      onClick={() => handleSave(meta.id)}
                      className="px-3.5 py-1.5 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium disabled:opacity-40"
                    >
                      {busyId === meta.id ? 'Salvando...' : 'Salvar no backend'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};

interface ModelsProps {
  providers: ProviderConfigRecord[];
  serverProviderStatus: Record<string, ServerProviderStatusEntry>;
  settings: UserSettingsRecord | null;
  onRefreshCapabilities: () => Promise<void>;
  onAuditProvider?: (action: string, target: string, details: string) => Promise<void>;
  onCreateProvider: (
    input: Omit<ProviderConfigRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onDeleteProvider: (id: string) => Promise<void>;
  onSaveRoleModels: (roleModelMap: Record<string, string>) => Promise<void>;
}

const ROLES = [
  { key: 'main', label: 'Agente principal' },
  { key: 'planner', label: 'Planejamento (Planner Engine)' },
  { key: 'memory', label: 'Consolidação de memória' },
  { key: 'summary', label: 'Resumos progressivos' },
  { key: 'coding', label: 'Programação e análise' },
  { key: 'vision', label: 'Visão / multimodal' },
  { key: 'subagents', label: 'Subagentes' },
  { key: 'classification', label: 'Classificação rápida' },
];

export const ModelsView: React.FC<ModelsProps> = ({
  providers,
  serverProviderStatus,
  settings,
  onRefreshCapabilities,
  onAuditProvider,
  onCreateProvider,
  onDeleteProvider,
  onSaveRoleModels,
}) => {
  const [providerType, setProviderType] = useState<ProviderType>('ollama');
  const [label, setLabel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [modelId, setModelId] = useState('');
  const [allowSensitiveData, setAllowSensitiveData] = useState(false);
  const [allowPaidFallback, setAllowPaidFallback] = useState(false);
  const [roleMap, setRoleMap] = useState<Record<string, string>>(
    settings?.roleModelMap || {
      main: 'gemini-helium',
      planner: 'gemini-helium',
      memory: 'gemini-3.5-flash-lite',
      summary: 'gemini-3.5-flash-lite',
      coding: 'gemini-helium',
      vision: 'gemini-helium',
      subagents: 'gemini-helium',
      classification: 'gemini-3.5-flash-lite',
    }
  );
  useEffect(() => {
    if (settings?.roleModelMap) {
      setRoleMap((prev) => ({ ...prev, ...settings.roleModelMap }));
    }
  }, [settings?.roleModelMap]);
  const [notice, setNotice] = useState<string | null>(null);

  const handleAddProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !modelId.trim()) return;
    await onCreateProvider({
      providerType,
      label: label.trim(),
      baseUrl: baseUrl.trim() || undefined,
      modelId: modelId.trim(),
      contextLimit: 128000,
      supportsTools: true,
      supportsMultimodal: false,
      isPaid: providerType === 'openai' || providerType === 'anthropic',
      allowSensitiveData,
      allowPaidFallback,
      priority: 10,
      enabled: true,
    });
    setLabel('');
    setBaseUrl('');
    setModelId('');
    const configured = Boolean(serverProviderStatus[providerType]?.configured);
    setNotice(
      configured
        ? 'Perfil de modelo registrado e pronto para uso.'
        : `Perfil de modelo salvo, porém '${providerType}' permanecerá desativado até que sua credencial seja configurada no cofre do backend acima.`
    );
  };

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-8">
      <div className="border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <h2 className="font-display text-xl font-semibold">Provedores e roteamento de modelos</h2>
        <p className="text-xs text-neutral-500 mt-1">
          Google Gemini (integração nativa do Google AI Studio) é o provedor padrão. Provedores externos são opcionais, permanecem desativados sem credenciais e armazenam credenciais apenas criptografadas no backend.
        </p>
      </div>

      {notice && (
        <div className="rounded-lg border border-neutral-300 dark:border-neutral-700 px-4 py-2.5 text-xs">
          {notice}
        </div>
      )}

      {/* Native Gemini + Optional Backend Vault Providers */}
      <OptionalProvidersVaultPanel
        serverProviderStatus={serverProviderStatus}
        onRefreshCapabilities={onRefreshCapabilities}
        onAuditProvider={onAuditProvider}
      />

      {/* Role-to-Model Routing */}
      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold">Atribuição de modelos por função</h3>
          <button
            type="button"
            onClick={async () => {
              await onSaveRoleModels(roleMap);
              setNotice('Roteamento de modelos por função salvo.');
            }}
            className="px-3 py-1.5 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium"
          >
            Salvar roteamento
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {ROLES.map((r) => (
            <label key={r.key} className="flex items-center justify-between gap-3">
              <span className="text-neutral-600 dark:text-neutral-400">{r.label}</span>
              <select
                value={roleMap[r.key] || 'gemini-helium'}
                onChange={(e) => setRoleMap((prev) => ({ ...prev, [r.key]: e.target.value }))}
                className="rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-2.5 py-1.5 font-mono"
              >
                <option value="gemini-helium">gemini-helium (Padrão Gratuito)</option>
                <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Gratuito)</option>
                {providers
                  .filter((p) => Boolean(serverProviderStatus[p.providerType]?.configured))
                  .map((p) => (
                    <option key={p.id} value={p.modelId}>
                      {p.label} ({p.modelId})
                    </option>
                  ))}
              </select>
            </label>
          ))}
        </div>
      </section>

      {/* Add External Provider Metadata */}
      <form
        onSubmit={handleAddProvider}
        className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4"
      >
        <h3 className="font-display text-sm font-semibold">Adicionar roteamento de provedor alternativo</h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <select
            value={providerType}
            onChange={(e) => setProviderType(e.target.value as ProviderType)}
            aria-label="Tipo de provedor"
            className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
          >
            <option value="ollama">Ollama remoto</option>
            <option value="openrouter">OpenRouter</option>
            <option value="freellm">FreeLLM API</option>
            <option value="openai">OpenAI (opcional)</option>
            <option value="anthropic">Anthropic (opcional)</option>
            <option value="custom_openai">Custom OpenAI-compatible</option>
          </select>
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Rótulo (ex: Ollama Casa)"
            className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
          />
          <input
            type="text"
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            placeholder="Modelo (ex: llama3.1)"
            className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono"
          />
          <input
            type="url"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="URL base HTTPS (opcional)"
            className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono"
          />
        </div>
        <div className="flex flex-wrap gap-5 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowSensitiveData}
              onChange={(e) => setAllowSensitiveData(e.target.checked)}
            />
            <span>Autorizar envio de dados sensíveis para este provedor</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowPaidFallback}
              onChange={(e) => setAllowPaidFallback(e.target.checked)}
            />
            <span>Permitir fallback para serviço pago</span>
          </label>
        </div>
        <button
          type="submit"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium"
        >
          <Plus className="w-3.5 h-3.5" />
          Registrar provedor
        </button>
      </form>

      {providers.length > 0 && (
        <div className="divide-y divide-neutral-200 dark:divide-neutral-800 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]">
          {providers.map((p) => (
            <div key={p.id} className="p-4 flex items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-medium">
                  {p.label} <span className="font-mono text-neutral-500">· {p.providerType} · {p.modelId}</span>
                </div>
                <div className="text-neutral-500 mt-0.5">
                  Dados sensíveis: {p.allowSensitiveData ? 'Autorizado' : 'Bloqueado'} · Fallback pago:{' '}
                  {p.allowPaidFallback ? 'Autorizado' : 'Bloqueado'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDeleteProvider(p.id)}
                aria-label={`Excluir provedor ${p.label}`}
                className="p-1.5 text-neutral-500 hover:text-red-500"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// SETTINGS VIEW (Theme, Loop Limits, Quiet Hours, PWA, Progress Matrix)
// ============================================================================

interface SettingsProps {
  settings: UserSettingsRecord | null;
  ownerEmail: string;
  serverProviderStatus: Record<string, ServerProviderStatusEntry>;
  environmentDiag?: ServerEnvironmentDiagnostic;
  maturityBaseline?: MaturityBaselineMetrics;
  onRefreshCapabilities: () => Promise<void>;
  onAuditProvider?: (action: string, target: string, details: string) => Promise<void>;
  onSaveSettings: (patch: Partial<UserSettingsRecord>) => Promise<void>;
  onExportFullBackup?: () => Promise<EpochBackupBundle>;
  onUploadBackupDrive?: (bundle: EpochBackupBundle) => Promise<string>;
  onRestoreBackupJson?: (rawJson: string) => Promise<string>;
}

const PROGRESS_MATRIX = [
  { phase: 'Fase I — Fundação Full-Stack, Auth Privada, Zero Trust, Google Workspace, MCP, OpenCode & PWA', status: 'Implementado e verificado' },
  { phase: 'Fase II — Evolução Cognitiva (Cognitive/Reflection/Experience/Dream Engines, 8 categorias, KG, Goals, Workflows, Research, Privacy Firewall, Time Machine)', status: 'Implementado e testado' },
  { phase: 'Fase III — Interface & Experiência Humana (4 regiões, 6 áreas, HUD adaptativo, Painel Contextual, Paleta Ctrl+K, Personalização)', status: 'Implementado e verificado' },
  { phase: 'Fase IV — Refinamento & Consolidação (Hardening SSRF/Prompt Injection/Firewall em ferramentas, Idempotência, Estilo de Interação, Backup SHA-256 & Linha de Base)', status: 'Implementado e testado' },
];

export const SettingsView: React.FC<SettingsProps> = ({
  settings,
  ownerEmail,
  serverProviderStatus,
  environmentDiag,
  maturityBaseline,
  onRefreshCapabilities,
  onAuditProvider,
  onSaveSettings,
  onExportFullBackup,
  onUploadBackupDrive,
  onRestoreBackupJson,
}) => {
  const [maxIterations, setMaxIterations] = useState(settings?.maxIterations ?? 6);
  const [maxToolCalls, setMaxToolCalls] = useState(settings?.maxToolCalls ?? 12);
  const [maxTokensPerRun, setMaxTokensPerRun] = useState(settings?.maxTokensPerRun ?? 32000);
  const [executionTimeoutSec, setExecutionTimeoutSec] = useState(settings?.executionTimeoutSec ?? 90);
  const [quietStart, setQuietStart] = useState(settings?.quietHoursStart || '23:00');
  const [quietEnd, setQuietEnd] = useState(settings?.quietHoursEnd || '07:00');
  const [proactivityEnabled, setProactivityEnabled] = useState(Boolean(settings?.proactivityEnabled));
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!settings) return;
    if (typeof settings.maxIterations === 'number') setMaxIterations(settings.maxIterations);
    if (typeof settings.maxToolCalls === 'number') setMaxToolCalls(settings.maxToolCalls);
    if (typeof settings.maxTokensPerRun === 'number') setMaxTokensPerRun(settings.maxTokensPerRun);
    if (typeof settings.executionTimeoutSec === 'number') setExecutionTimeoutSec(settings.executionTimeoutSec);
    if (settings.quietHoursStart) setQuietStart(settings.quietHoursStart);
    if (settings.quietHoursEnd) setQuietEnd(settings.quietHoursEnd);
    setProactivityEnabled(Boolean(settings.proactivityEnabled));
  }, [settings]);

  // Phase IV: Backup & Recovery + On-Demand Observability + Google Diagnostics
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [obsData, setObsData] = useState<Awaited<ReturnType<typeof fetchSystemObservability>> | null>(null);
  const [obsLoading, setObsLoading] = useState(false);
  const [googleDiag, setGoogleDiag] = useState<GoogleEcosystemDiagnosticsResponse | null>(null);
  const [googleDiagBusy, setGoogleDiagBusy] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await onSaveSettings({
        maxIterations: Math.min(50, Math.max(1, Math.round(maxIterations || 1))),
        maxToolCalls: Math.min(100, Math.max(1, Math.round(maxToolCalls || 1))),
        maxTokensPerRun: Math.min(200000, Math.max(512, Math.round(maxTokensPerRun || 512))),
        executionTimeoutSec: Math.min(300, Math.max(5, Math.round(executionTimeoutSec || 30))),
        quietHoursStart: quietStart,
        quietHoursEnd: quietEnd,
        proactivityEnabled,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setBackupStatus(err instanceof Error ? err.message : 'Falha ao salvar configurações.');
    }
  };

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <div>
          <h2 className="font-display text-xl font-semibold">Configurações do EPOCH</h2>
          <p className="text-xs text-neutral-500 mt-1">
            Proprietário exclusivo: <span className="font-mono">{ownerEmail}</span>
          </p>
        </div>
        <PWAInstallButton />
      </div>

      <form
        onSubmit={handleSave}
        className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-6"
      >
        <div className="space-y-3">
          <h3 className="font-display text-sm font-semibold">
            Limites de segurança do loop agêntico (anti-ciclo infinito)
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <label className="space-y-1">
              <span className="text-neutral-500 block">Máx. iterações</span>
              <input
                type="number"
                min={1}
                max={50}
                value={maxIterations}
                onChange={(e) => setMaxIterations(Math.min(50, Math.max(1, Number(e.target.value) || 1)))}
                className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500 block">Máx. ferramentas</span>
              <input
                type="number"
                min={1}
                max={100}
                value={maxToolCalls}
                onChange={(e) => setMaxToolCalls(Math.min(100, Math.max(1, Number(e.target.value) || 1)))}
                className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500 block">Máx. tokens/ciclo</span>
              <input
                type="number"
                min={512}
                max={200000}
                step={512}
                value={maxTokensPerRun}
                onChange={(e) => setMaxTokensPerRun(Math.min(200000, Math.max(512, Number(e.target.value) || 512)))}
                className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500 block">Timeout (seg)</span>
              <input
                type="number"
                min={5}
                max={300}
                value={executionTimeoutSec}
                onChange={(e) => setExecutionTimeoutSec(Math.min(300, Math.max(5, Number(e.target.value) || 30)))}
                className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono tabular-nums"
              />
            </label>
          </div>
        </div>

        <div className="space-y-3 pt-4 border-t border-neutral-200 dark:border-neutral-800">
          <h3 className="font-display text-sm font-semibold">Proatividade e horário de silêncio</h3>
          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={proactivityEnabled}
              onChange={(e) => setProactivityEnabled(e.target.checked)}
            />
            <span>Habilitar monitoramento proativo dentro das permissões concedidas</span>
          </label>
          <div className="grid grid-cols-2 max-w-xs gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-neutral-500 block">Início do silêncio</span>
              <input
                type="time"
                value={quietStart}
                onChange={(e) => setQuietStart(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-1.5 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500 block">Fim do silêncio</span>
              <input
                type="time"
                value={quietEnd}
                onChange={(e) => setQuietEnd(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-1.5 font-mono"
              />
            </label>
          </div>
        </div>

        <div className="flex items-center gap-3 pt-2">
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium"
          >
            Salvar configurações
          </button>
          {saved && (
            <span className="inline-flex items-center gap-1 text-xs text-neutral-600 dark:text-neutral-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              Salvo no Firestore
            </span>
          )}
        </div>
      </form>

      {/* Required Environment Variables Diagnostic (Only EPOCH_OWNER_EMAIL & EPOCH_HEARTBEAT_SECRET) */}
      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
        <div className="space-y-1">
          <h3 className="font-display text-sm font-semibold">
            Variáveis de ambiente obrigatórias do servidor
          </h3>
          <p className="text-xs text-neutral-500">
            Somente EPOCH_OWNER_EMAIL e EPOCH_HEARTBEAT_SECRET são obrigatórias nesta etapa. Provedores externos de IA são 100% opcionais e nunca impedem a inicialização.
          </p>
        </div>
        <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
          <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono">EPOCH_OWNER_EMAIL</span>
            <span className="font-mono text-neutral-500">
              {environmentDiag?.ownerEmail.activeEmail || ownerEmail} (
              {environmentDiag?.ownerEmail.configuredInEnv ? 'definida no env' : 'padrão privado ativo'})
            </span>
          </div>
          <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono">EPOCH_HEARTBEAT_SECRET</span>
            <span className="font-mono text-neutral-500">
              {environmentDiag?.heartbeatSecret.valid
                ? 'Configurada e validada'
                : 'Pendente no ambiente do servidor (>= 16 caracteres reais)'}
            </span>
          </div>
          <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono">Google Gemini (Nativo AI Studio)</span>
            <span className="font-mono text-neutral-500">
              {environmentDiag?.geminiNative.configured
                ? 'Ativo via integração nativa do AI Studio'
                : 'Aguardando injeção do runtime AI Studio'}
            </span>
          </div>
        </div>
      </section>

      {/* Google Ecosystem Diagnostics (On-demand summary in Settings > Sistema) */}
      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="font-display text-sm font-semibold">
              Diagnóstico do ecossistema Google (13 serviços)
            </h3>
            <p className="text-neutral-500">
              Verifica estado real de APIs, escopos OAuth concedidos, expiração e modo offline sem alterar nenhum dado pessoal.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={googleDiagBusy}
              onClick={async () => {
                setGoogleDiagBusy(true);
                try {
                  setGoogleDiag(await fetchGoogleDiagnostics());
                } finally {
                  setGoogleDiagBusy(false);
                }
              }}
              className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 font-medium disabled:opacity-50"
            >
              {googleDiagBusy ? 'Verificando…' : googleDiag ? 'Atualizar' : 'Carregar diagnóstico'}
            </button>
            <button
              type="button"
              disabled={googleDiagBusy}
              onClick={async () => {
                setGoogleDiagBusy(true);
                try {
                  const res = await testGoogleServiceApi('all');
                  setGoogleDiag(res.diagnostics);
                } finally {
                  setGoogleDiagBusy(false);
                }
              }}
              className="px-3 py-1.5 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium disabled:opacity-50"
            >
              Testar integrações
            </button>
          </div>
        </div>

        {googleDiag && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11px] text-neutral-500">
              <span>Projeto: {googleDiag.projectId}</span>
              <span>
                Operacionais: {googleDiag.services.filter((s) => s.status === 'operational').length}/
                {googleDiag.services.length}
              </span>
              <span>
                Token sessão: {googleDiag.sessionTokenPresent ? (googleDiag.sessionTokenValid ? 'Válido' : 'Expirado') : 'Ausente'}
              </span>
              <span>
                Offline Cloud Run: {googleDiag.offlineRefreshMode.configured ? 'Configurado' : 'Inativo'}
              </span>
            </div>

            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 rounded-lg border border-neutral-200 dark:border-neutral-800">
              {googleDiag.services.map((svc) => (
                <div key={svc.id} className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-medium text-neutral-900 dark:text-neutral-100">{svc.name}</span>
                    <span className="font-mono text-[11px] text-neutral-500 ml-2">{svc.googleApiName}</span>
                    {svc.lastError && (
                      <div className="text-[11px] text-red-600 dark:text-red-400">{svc.lastError}</div>
                    )}
                  </div>
                  <span
                    className={`font-mono text-[11px] font-medium ${
                      svc.status === 'operational'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : svc.status === 'api_disabled' || svc.status === 'implementation_error'
                          ? 'text-red-700 dark:text-red-400'
                          : svc.status === 'partially_authorized' || svc.status === 'token_expired' || svc.status === 'quota_exceeded'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-neutral-500'
                    }`}
                  >
                    {svc.statusLabel}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Theme & external provider vault live exclusively in Aparência / Modelos (single source of truth) */}

      {/* Phase IV: Complete Interoperable Backup & Safe Recovery */}
      {onExportFullBackup && (
        <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4 text-xs">
          <div className="space-y-1">
            <h3 className="font-display text-sm font-semibold">
              Backup completo e recuperação segura (SHA-256)
            </h3>
            <p className="text-neutral-500 leading-relaxed">
              Exporta os 10 domínios do EPOCH (conversas, memórias, experiências, skills, workflows, objetivos, configurações, grafo de conhecimento, histórico de atividades e artefatos) em JSON aberto com verificação SHA-256. Credenciais, tokens e permissões nunca são exportados nem reativados na restauração.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={backupBusy}
              onClick={async () => {
                setBackupBusy(true);
                setBackupStatus(null);
                try {
                  const bundle = await onExportFullBackup();
                  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `epoch-backup-${bundle.exportedAt.slice(0, 10)}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                  setBackupStatus(
                    `Backup completo gerado (SHA-256: ${bundle.checksumSha256.slice(0, 16)}…). Credenciais e permissões excluídas.`
                  );
                } catch (err) {
                  setBackupStatus(err instanceof Error ? err.message : 'Erro ao gerar backup.');
                } finally {
                  setBackupBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              Baixar backup completo (JSON)
            </button>

            {onUploadBackupDrive && (
              <button
                type="button"
                disabled={backupBusy}
                onClick={async () => {
                  setBackupBusy(true);
                  setBackupStatus(null);
                  try {
                    const bundle = await onExportFullBackup();
                    const msg = await onUploadBackupDrive(bundle);
                    setBackupStatus(msg);
                  } catch (err) {
                    setBackupStatus(err instanceof Error ? err.message : 'Erro ao enviar backup ao Google Drive.');
                  } finally {
                    setBackupBusy(false);
                  }
                }}
                className="px-3.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 font-medium disabled:opacity-40"
              >
                Salvar no Google Drive autorizado
              </button>
            )}

            {onRestoreBackupJson && (
              <label className="px-3.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 font-medium cursor-pointer">
                <span>Validar e restaurar backup…</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    setBackupBusy(true);
                    setBackupStatus(null);
                    try {
                      const raw = await file.text();
                      const msg = await onRestoreBackupJson(raw);
                      setBackupStatus(msg);
                    } catch (err) {
                      setBackupStatus(err instanceof Error ? err.message : 'Falha na validação ou restauração.');
                    } finally {
                      setBackupBusy(false);
                    }
                  }}
                />
              </label>
            )}
          </div>

          {backupStatus && (
            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 px-3.5 py-2 text-neutral-700 dark:text-neutral-300">
              {backupStatus}
            </div>
          )}
        </section>
      )}

      {/* Phase IV: Verifiable Maturity Baseline & On-Demand Backend Observability */}
      {maturityBaseline && (
        <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <h3 className="font-display text-sm font-semibold">
                Observabilidade e linha de base operacional (métricas verificáveis)
              </h3>
              <p className="text-neutral-500">
                Indicadores objetivos de confiabilidade, consumo e proteção Zero Trust — sem pontuações artificiais.
              </p>
            </div>
            <button
              type="button"
              disabled={obsLoading}
              onClick={async () => {
                setObsLoading(true);
                try {
                  setObsData(await fetchSystemObservability());
                } finally {
                  setObsLoading(false);
                }
              }}
              className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 font-medium"
            >
              {obsLoading ? 'Consultando…' : obsData ? 'Atualizar diagnóstico' : 'Carregar diagnóstico do servidor'}
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3">
              <div className="text-[11px] text-neutral-500">Conclusão de tarefas</div>
              <div className="text-sm font-semibold mt-1 tabular-nums">
                {maturityBaseline.taskCompletionRatePct !== null
                  ? `${maturityBaseline.taskCompletionRatePct}%`
                  : 'Sem amostra'}
              </div>
            </div>
            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3">
              <div className="text-[11px] text-neutral-500">Memórias confirmadas</div>
              <div className="text-sm font-semibold mt-1 tabular-nums">
                {maturityBaseline.confirmedMemoriesRatioPct !== null
                  ? `${maturityBaseline.confirmedMemoriesRatioPct}%`
                  : '0%'} ({maturityBaseline.activeMemoriesCount})
              </div>
            </div>
            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3">
              <div className="text-[11px] text-neutral-500">Bloqueios Zero Trust</div>
              <div className="text-sm font-semibold mt-1 tabular-nums">
                {maturityBaseline.policyAndFirewallBlocks}
              </div>
            </div>
            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3">
              <div className="text-[11px] text-neutral-500">Chamadas / tokens est.</div>
              <div className="text-sm font-semibold mt-1 tabular-nums">
                {maturityBaseline.totalModelCalls} / {maturityBaseline.totalEstimatedTokens.toLocaleString('pt-BR')}
              </div>
            </div>
          </div>

          {obsData && (
            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3.5 space-y-2 font-mono text-[11px]">
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-neutral-600 dark:text-neutral-400">
                <span>Uptime: {obsData.uptimeSeconds}s</span>
                <span>Execuções: {obsData.counters.totalRuns}</span>
                <span>Ferramentas: {obsData.counters.totalToolCalls} (média {obsData.counters.avgToolLatencyMs}ms)</span>
                <span>Duplicatas bloqueadas: {obsData.counters.duplicateOpsPrevented}</span>
                <span>Proteções anti-injeção: {obsData.counters.promptInjectionGuards}</span>
                <span>Heartbeats: {obsData.counters.totalHeartbeats}</span>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Implementation Progress Matrix */}
      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
        <h3 className="font-display text-sm font-semibold">
          Registro de arquitetura e status real por fase
        </h3>
        <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
          {PROGRESS_MATRIX.map((row) => (
            <div key={row.phase} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-neutral-900 dark:text-neutral-100">{row.phase}</span>
              <span className="font-mono text-neutral-500">{row.status}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
