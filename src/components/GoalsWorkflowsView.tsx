import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  ExternalLink,
  FilePlus2,
  Globe,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  Workflow,
} from 'lucide-react';
import type {
  AgentProfileRecord,
  GoalHorizon,
  GoalMilestone,
  GoalRecord,
  McpServerRecord,
  PermissionRecord,
  PolicyRecord,
  ResearchReport,
  WorkflowNode,
  WorkflowRecord,
} from '../types/epoch';
import {
  checkWorkflowPermissionsApi,
  compileWorkflowApi,
  delegateToSubagentApi,
  executeWorkflowApi,
  runGroundedResearchApi,
} from '../services/apiClient';
import { sanitizeLinkUrl } from '../utils/markdown';
import { MarkdownContent } from './MarkdownContent';

const GOAL_HORIZONS: Array<{ id: GoalHorizon; label: string }> = [
  { id: 'immediate', label: 'Imediato' },
  { id: 'task', label: 'Tarefa' },
  { id: 'project', label: 'Projeto' },
  { id: 'short_term', label: 'Curto prazo' },
  { id: 'medium_term', label: 'Médio prazo' },
  { id: 'long_term', label: 'Longo prazo' },
  { id: 'routine', label: 'Rotina' },
  { id: 'prospective_intention', label: 'Intenção prospectiva' },
];

const FINDING_KIND_LABEL: Record<string, string> = {
  fact: 'Fato verificado',
  inference: 'Inferência',
  opinion: 'Opinião',
  hypothesis: 'Hipótese',
};

const NODE_KIND_LABEL: Record<WorkflowNode['kind'], string> = {
  trigger: 'Gatilho',
  condition: 'Condição',
  tool_action: 'Ferramenta',
  model_step: 'Modelo IA',
  approval: 'Aprovação Humana',
  notify: 'Notificação',
};

interface BrowserCapRow {
  capability: string;
  status: 'native' | 'external_runtime' | 'blocked_by_policy';
  details: string;
}

interface GoalsWorkflowsProps {
  goals: GoalRecord[];
  workflows: WorkflowRecord[];
  agents: AgentProfileRecord[];
  permissions: PermissionRecord[];
  policies: PolicyRecord[];
  mcpServers?: McpServerRecord[];
  emergencyStop: boolean;
  browserCapabilities: BrowserCapRow[];
  onCreateGoal: (
    input: Omit<GoalRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onUpdateGoal: (id: string, patch: Partial<GoalRecord>) => Promise<void>;
  onDeleteGoal: (id: string) => Promise<void>;
  onCreateWorkflow: (
    input: Omit<WorkflowRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onUpdateWorkflow: (id: string, patch: Partial<WorkflowRecord>) => Promise<void>;
  onDeleteWorkflow: (id: string) => Promise<void>;
  onSaveResearchArtifact: (title: string, markdown: string) => Promise<void>;
  initialTab?: 'goals' | 'workflows' | 'research';
  hideSubTabs?: boolean;
}

type SubTab = 'goals' | 'workflows' | 'research';

export const GoalsWorkflowsView: React.FC<GoalsWorkflowsProps> = ({
  goals,
  workflows,
  agents,
  permissions,
  policies,
  mcpServers = [],
  emergencyStop,
  browserCapabilities,
  onCreateGoal,
  onUpdateGoal,
  onDeleteGoal,
  onCreateWorkflow,
  onUpdateWorkflow,
  onDeleteWorkflow,
  onSaveResearchArtifact,
  initialTab,
  hideSubTabs = false,
}) => {
  const [tab, setTab] = useState<SubTab>(initialTab || 'goals');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // Goal form
  const [goalTitle, setGoalTitle] = useState('');
  const [goalHorizon, setGoalHorizon] = useState<GoalHorizon>('project');
  const [goalPriority, setGoalPriority] = useState<GoalRecord['priority']>('medium');
  const [goalDeadline, setGoalDeadline] = useState('');
  const [goalDesc, setGoalDesc] = useState('');
  const [goalCriteria, setGoalCriteria] = useState('');
  const [goalMilestonesText, setGoalMilestonesText] = useState('');

  // Workflow compiler & permission check
  const [wfPrompt, setWfPrompt] = useState('');
  const [compilingWf, setCompilingWf] = useState(false);
  const [permCheckMap, setPermCheckMap] = useState<
    Record<
      string,
      {
        allAllowed: boolean;
        nodeResults: Array<{ nodeId: string; label: string; status: string; reason: string }>;
      }
    >
  >({});

  // Research Engine state
  const [researchQuery, setResearchQuery] = useState('');
  const [researching, setResearching] = useState(false);
  const [researchReport, setResearchReport] = useState<ResearchReport | null>(null);

  // Multi-agent delegation state
  const [delegateAgentId, setDelegateAgentId] = useState('reviewer');
  const [delegateObj, setDelegateObj] = useState('');
  const [delegating, setDelegating] = useState(false);
  const [delegateResult, setDelegateResult] = useState<{
    subagentName: string;
    effectivePermissionCount: number;
    effectivePermissions: string[];
    output: string;
    estimatedTokens: number;
    redactedSecretsCount: number;
  } | null>(null);

  const deadlineAlerts = useMemo(() => {
    const now = Date.now();
    return goals
      .filter((g) => g.status === 'active' && g.deadline)
      .map((g) => {
        const normalized = /^\d{4}-\d{2}-\d{2}$/.test(g.deadline!)
          ? `${g.deadline!}T23:59:59`
          : g.deadline!;
        const diffDays = (Date.parse(normalized) - now) / 86_400_000;
        return { goal: g, diffDays };
      })
      .filter((x) => !Number.isNaN(x.diffDays) && x.diffDays <= 5);
  }, [goals]);

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalTitle.trim() || !goalCriteria.trim()) {
      setNotice('Preencha o título e o critério verificável de conclusão para criar o objetivo.');
      return;
    }
    const milestones: GoalMilestone[] = goalMilestonesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 15)
      .map((title, idx) => ({
        id: `ms_${Date.now()}_${idx}`,
        title,
        completed: false,
      }));

    await onCreateGoal({
      title: goalTitle.trim(),
      horizon: goalHorizon,
      description: goalDesc.trim() || goalTitle.trim(),
      priority: goalPriority,
      deadline: goalDeadline || undefined,
      completionCriteria: goalCriteria.trim(),
      milestones,
      progressPercent: 0,
      status: 'active',
    });

    setGoalTitle('');
    setGoalDesc('');
    setGoalCriteria('');
    setGoalDeadline('');
    setGoalMilestonesText('');
    setNotice('Objetivo persistente criado com progresso verificável inicializado em 0%.');
  };

  const handleToggleMilestone = async (goal: GoalRecord, milestoneId: string) => {
    const nextMilestones = (goal.milestones || []).map((m) =>
      m.id === milestoneId
        ? {
            ...m,
            completed: !m.completed,
            verifiedEvidence: !m.completed
              ? `Marcado como concluído pelo proprietário em ${new Date().toISOString().slice(0, 10)}`
              : undefined,
          }
        : m
    );
    const completedCount = nextMilestones.filter((m) => m.completed).length;
    const progressPercent =
      nextMilestones.length > 0 ? Math.round((completedCount / nextMilestones.length) * 100) : 0;
    const nextStatus = progressPercent === 100 ? 'completed' : goal.status === 'completed' ? 'active' : goal.status;
    await onUpdateGoal(goal.id, {
      milestones: nextMilestones,
      progressPercent,
      status: nextStatus,
    });
  };

  const handleCompileWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfPrompt.trim()) return;
    setCompilingWf(true);
    setNotice(null);
    try {
      const compiled = await compileWorkflowApi(wfPrompt.trim());
      await onCreateWorkflow({
        name: compiled.name,
        description: compiled.description,
        triggerType: compiled.triggerType,
        naturalLanguage: wfPrompt.trim(),
        nodes: compiled.nodes,
        enabled: true,
        runCount: 0,
        lastStatus: 'idle',
      });
      setWfPrompt('');
      setNotice(
        `Workflow '${compiled.name}' compilado com ${compiled.nodes.length} nós (${compiled.validation.valid ? 'DAG válido' : compiled.validation.errors.join('; ')}).`
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Erro ao compilar workflow.');
    } finally {
      setCompilingWf(false);
    }
  };

  const handleCheckWorkflowPermissions = async (wf: WorkflowRecord) => {
    setNotice(null);
    try {
      const report = await checkWorkflowPermissionsApi({
        name: wf.name,
        nodes: wf.nodes,
        emergencyStop,
        permissions,
        policies,
      });
      setPermCheckMap((prev) => ({ ...prev, [wf.id]: report }));
      setNotice(
        report.allAllowed
          ? `Dry-run concluído: todas as etapas de '${wf.name}' possuem permissão Zero Trust ativa (nenhuma ação executada).`
          : `Dry-run de '${wf.name}': há etapas que exigem aprovação explícita antes da execução.`
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Falha na validação Zero Trust do workflow.');
    }
  };

  const handleExecuteWorkflow = async (wf: WorkflowRecord) => {
    setNotice(null);
    try {
      const res = await executeWorkflowApi({
        name: wf.name,
        nodes: wf.nodes,
        variables: wf.variables,
        emergencyStop,
        permissions,
        policies,
        mcpServers,
      });
      await onUpdateWorkflow(wf.id, {
        lastRunAt: new Date().toISOString(),
        lastStatus: res.status,
        runCount: (wf.runCount || 0) + 1,
      });
      setNotice(
        res.status === 'completed'
          ? `Workflow '${wf.name}' executado (${res.stepsExecuted} etapas concluídas).`
          : res.status === 'awaiting_permission'
            ? `Workflow '${wf.name}' pausado aguardando aprovação explícita no nó '${res.pendingPermissionNodeId}'.`
            : `Workflow '${wf.name}' falhou: ${res.error || 'erro na execução'}.`
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Falha ao executar workflow.');
    }
  };

  const handleRunResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!researchQuery.trim()) return;
    setResearching(true);
    setNotice(null);
    try {
      const report = await runGroundedResearchApi(researchQuery.trim());
      setResearchReport(report);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Falha ao executar pesquisa.');
    } finally {
      setResearching(false);
    }
  };

  const handleSaveReportToWorkspace = async () => {
    if (!researchReport) return;
    const md = [
      `# Relatório de Pesquisa — ${researchReport.query}`,
      `Gerado em: ${researchReport.generatedAt}`,
      `Estratégia: ${researchReport.strategy}`,
      '',
      '## Resumo Executivo',
      researchReport.summary,
      '',
      '## Achados Classificados',
      ...researchReport.findings.map(
        (f) =>
          `- **[${FINDING_KIND_LABEL[f.kind] || f.kind}]** ${f.claim} — _Evidência:_ ${f.evidence}${
            f.sourceUrl ? ` ([Fonte](${f.sourceUrl}))` : ''
          }`
      ),
      ...(researchReport.contradictions.length > 0
        ? ['', '## Contradições ou Lacunas', ...researchReport.contradictions.map((c) => `- ${c}`)]
        : []),
      ...(researchReport.references.length > 0
        ? [
            '',
            '## Referências Verificadas',
            ...researchReport.references.map((r) => `- [${r.title}](${r.url})`),
          ]
        : []),
    ].join('\n');

    await onSaveResearchArtifact(`pesquisa-${Date.now().toString(36)}.md`, md);
    setNotice('Relatório salvo como artefato Markdown no Workspace (pronto para exportar em PDF/HTML/CSV).');
  };

  const handleRunDelegation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delegateObj.trim()) return;
    setDelegating(true);
    setNotice(null);
    try {
      const customAgent = agents.find((a) => a.id === delegateAgentId);
      const subagentName = customAgent
        ? customAgent.name
        : delegateAgentId === 'planner'
          ? 'Planejador (Subagente)'
          : 'Revisor Técnico & Segurança';
      const subagentInstructions = customAgent
        ? customAgent.instructions
        : delegateAgentId === 'planner'
          ? 'Decomponha objetivos em marcos verificáveis, identifique dependências e aponte riscos.'
          : 'Audite segurança, privacidade, clareza técnica e oportunidades de economia de recursos.';

      const res = await delegateToSubagentApi({
        subagentName,
        subagentInstructions,
        objective: delegateObj.trim(),
        allowedTools: customAgent?.allowedTools || [],
        ownerPermissions: permissions,
        modelId: customAgent?.modelId || 'gemini-3.5-flash-lite',
      });
      setDelegateResult(res);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Erro na delegação ao subagente.');
    } finally {
      setDelegating(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <div>
          <h2 className="font-display text-xl font-semibold">Objetivos, Workflows & Pesquisa</h2>
          <p className="text-xs text-neutral-500 mt-1">
            Gerencie metas com progresso verificável, compile automações governadas por Zero Trust e execute pesquisas fundamentadas.
          </p>
        </div>

        {!hideSubTabs && (
          <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-xs">
            {(
              [
                { id: 'goals', label: `Objetivos (${goals.length})`, icon: Target },
                { id: 'workflows', label: `Workflows (${workflows.length})`, icon: Workflow },
                { id: 'research', label: 'Pesquisa & Multiagente', icon: Globe },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition whitespace-nowrap ${
                    tab === item.id
                      ? 'bg-white dark:bg-neutral-800 font-medium text-neutral-950 dark:text-neutral-50'
                      : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {notice && (
        <div role="status" className="rounded-lg border border-neutral-300 dark:border-neutral-700 px-4 py-2.5 text-xs">
          {notice}
        </div>
      )}

      {/* TAB 1: GOAL ENGINE */}
      {tab === 'goals' && (
        <div className="space-y-6">
          {deadlineAlerts.length > 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 space-y-1.5 text-xs">
              <div className="flex items-center gap-2 font-medium">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                <span>Atenção a prazos próximos ou ultrapassados</span>
              </div>
              {deadlineAlerts.map(({ goal, diffDays }) => (
                <div key={goal.id} className="text-neutral-600 dark:text-neutral-400">
                  · <span className="font-medium text-neutral-900 dark:text-neutral-100">{goal.title}</span>:{' '}
                  {diffDays < 0
                    ? `atrasado há ${Math.ceil(Math.abs(diffDays))} dia(s)`
                    : `vence em ${Math.ceil(diffDays)} dia(s)`}{' '}
                  (progresso verificado: {goal.progressPercent}%)
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={handleCreateGoal}
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3 text-xs"
          >
            <h3 className="font-display text-sm font-semibold">Novo objetivo persistente</h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                value={goalTitle}
                onChange={(e) => setGoalTitle(e.target.value)}
                placeholder="Título do objetivo"
                className="sm:col-span-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
              />
              <select
                value={goalHorizon}
                onChange={(e) => setGoalHorizon(e.target.value as GoalHorizon)}
                aria-label="Horizonte do objetivo"
                className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
              >
                {GOAL_HORIZONS.map((h) => (
                  <option key={h.id} value={h.id}>{h.label}</option>
                ))}
              </select>
              <select
                value={goalPriority}
                onChange={(e) => setGoalPriority(e.target.value as GoalRecord['priority'])}
                aria-label="Prioridade"
                className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
              >
                <option value="low">Prioridade baixa</option>
                <option value="medium">Prioridade média</option>
                <option value="high">Prioridade alta</option>
                <option value="urgent">Urgente</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={goalCriteria}
                onChange={(e) => setGoalCriteria(e.target.value)}
                placeholder="Critério verificável de conclusão"
                className="sm:col-span-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
              />
              <input
                type="date"
                value={goalDeadline}
                onChange={(e) => setGoalDeadline(e.target.value)}
                aria-label="Prazo opcional"
                className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono"
              />
            </div>
            <input
              type="text"
              value={goalDesc}
              onChange={(e) => setGoalDesc(e.target.value)}
              placeholder="Contexto / motivação (opcional)"
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
            />
            <textarea
              rows={3}
              value={goalMilestonesText}
              onChange={(e) => setGoalMilestonesText(e.target.value)}
              placeholder="Marcos verificáveis (um por linha — o progresso % é calculado estritamente sobre estes marcos)"
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent p-3 outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium"
            >
              <Plus className="w-3.5 h-3.5" />
              Criar objetivo
            </button>
          </form>

          {goals.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-8 text-center text-xs text-neutral-500">
              Nenhum objetivo cadastrado ainda. Objetivos ativos orientam automaticamente o Cognitive Engine.
            </div>
          ) : (
            <div className="space-y-3">
              {goals.map((g) => (
                <div
                  key={g.id}
                  className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                        {g.title}
                      </div>
                      <div className="font-mono text-[11px] text-neutral-500 mt-0.5">
                        {GOAL_HORIZONS.find((h) => h.id === g.horizon)?.label || g.horizon} · prioridade {g.priority} · status {g.status}
                        {g.deadline ? ` · prazo ${g.deadline}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold tabular-nums">
                        {g.progressPercent}% verificado
                      </span>
                      <select
                        value={g.status}
                        onChange={(e) =>
                          onUpdateGoal(g.id, { status: e.target.value as GoalRecord['status'] })
                        }
                        aria-label={`Status do objetivo ${g.title}`}
                        className="rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-2 py-1 text-[11px]"
                      >
                        <option value="active">Ativo</option>
                        <option value="paused">Pausado</option>
                        <option value="completed">Concluído</option>
                        <option value="archived">Arquivado</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => onDeleteGoal(g.id)}
                        aria-label={`Excluir objetivo ${g.title}`}
                        className="p-1 text-neutral-500 hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="h-1.5 rounded-full bg-neutral-100 dark:bg-neutral-900 overflow-hidden">
                    <div
                      className="h-full bg-neutral-950 dark:bg-neutral-100 rounded-full transition-all"
                      style={{ width: `${g.progressPercent}%` }}
                    />
                  </div>

                  <div className="text-neutral-600 dark:text-neutral-400">
                    <span className="font-medium text-neutral-800 dark:text-neutral-200">Critério:</span>{' '}
                    {g.completionCriteria}
                  </div>

                  {g.milestones && g.milestones.length > 0 && (
                    <div className="space-y-1.5 pt-1 border-t border-neutral-200 dark:border-neutral-800">
                      {g.milestones.map((ms) => (
                        <label
                          key={ms.id}
                          className="flex items-start gap-2 cursor-pointer text-neutral-700 dark:text-neutral-300"
                        >
                          <input
                            type="checkbox"
                            checked={ms.completed}
                            onChange={() => handleToggleMilestone(g, ms.id)}
                            className="mt-0.5"
                          />
                          <span className={ms.completed ? 'line-through text-neutral-400' : ''}>
                            {ms.title}
                            {ms.verifiedEvidence && (
                              <span className="block font-mono text-[10px] text-neutral-500 no-underline">
                                {ms.verifiedEvidence}
                              </span>
                            )}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: WORKFLOW ENGINE */}
      {tab === 'workflows' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCompileWorkflow}
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3 text-xs"
          >
            <h3 className="font-display text-sm font-semibold">
              Criar workflow em linguagem natural (DAG + Zero Trust)
            </h3>
            <p className="text-neutral-500">
              Descreva a automação desejada. O EPOCH compila os nós (gatilho, condições, ferramentas, aprovações) e valida cada ação pelo Motor de Permissões Zero Trust.
            </p>
            <textarea
              rows={2}
              value={wfPrompt}
              onChange={(e) => setWfPrompt(e.target.value)}
              placeholder="Ex: Toda segunda-feira listar compromissos do Google Calendar, resumir prioridades com IA, pedir minha aprovação e salvar rascunho no Gmail."
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent p-3 outline-none"
            />
            <button
              type="submit"
              disabled={compilingWf || !wfPrompt.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium disabled:opacity-40"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {compilingWf ? 'Compilando pipeline...' : 'Compilar workflow'}
            </button>
          </form>

          {workflows.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-8 text-center text-xs text-neutral-500">
              Nenhum workflow cadastrado ainda.
            </div>
          ) : (
            <div className="space-y-4">
              {workflows.map((wf) => {
                const check = permCheckMap[wf.id];
                return (
                  <div
                    key={wf.id}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold">{wf.name}</div>
                        <div className="text-neutral-500 mt-0.5">{wf.description}</div>
                        <div className="font-mono text-[11px] text-neutral-500 mt-1">
                          Gatilho: {wf.triggerType} · {wf.nodes.length} nós · {wf.runCount} validação(ões) · último status: {wf.lastStatus || 'idle'}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleExecuteWorkflow(wf)}
                          disabled={!wf.enabled}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium disabled:opacity-40"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Executar
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCheckWorkflowPermissions(wf)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 font-medium"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Dry-run
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateWorkflow(wf.id, { enabled: !wf.enabled })}
                          className="px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700"
                        >
                          {wf.enabled ? 'Desativar' : 'Ativar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Excluir workflow '${wf.name}'?`)) {
                              void onDeleteWorkflow(wf.id);
                            }
                          }}
                          aria-label={`Excluir workflow ${wf.name}`}
                          className="p-1.5 text-neutral-500 hover:text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Visual Node Pipeline */}
                    <div className="flex flex-wrap items-stretch gap-2.5 pt-2">
                      {wf.nodes.map((node, idx) => {
                        const nodeEval = check?.nodeResults.find((r) => r.nodeId === node.id);
                        return (
                          <div key={node.id} className="flex items-center gap-2">
                            <div className="rounded-lg border border-neutral-300 dark:border-neutral-700 p-3 min-w-[175px] max-w-[230px] space-y-1">
                              <div className="font-mono text-[10px] uppercase text-neutral-500">
                                {idx + 1}. {NODE_KIND_LABEL[node.kind] || node.kind}
                              </div>
                              <div className="font-medium text-neutral-950 dark:text-neutral-50">
                                {node.label}
                              </div>
                              <div className="text-[11px] text-neutral-500">{node.configSummary}</div>
                              {node.toolId && (
                                <div className="font-mono text-[10px] text-neutral-600 dark:text-neutral-400">
                                  {node.toolId}:{node.operation || 'execute'}
                                </div>
                              )}
                              {nodeEval && (
                                <div
                                  className={`pt-1 border-t border-neutral-200 dark:border-neutral-800 font-mono text-[10px] ${
                                    nodeEval.status === 'denied'
                                      ? 'text-red-600 dark:text-red-400'
                                      : nodeEval.status === 'requires_approval'
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-emerald-600 dark:text-emerald-400'
                                  }`}
                                >
                                  {nodeEval.status}: {nodeEval.reason}
                                </div>
                              )}
                            </div>
                            {idx < wf.nodes.length - 1 && (
                              <span className="font-mono text-neutral-400">→</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: RESEARCH ENGINE + MULTI-AGENT DELEGATION + BROWSER HONESTY */}
      {tab === 'research' && (
        <div className="space-y-8">
          {/* Grounded Research Engine */}
          <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4 text-xs">
            <div className="space-y-1">
              <h3 className="font-display text-sm font-semibold">
                Research Engine (Pesquisa fundamentada com Google Search)
              </h3>
              <p className="text-neutral-500">
                Separa explicitamente fatos verificados, inferências, opiniões e hipóteses. Somente URLs retornadas pelo Google Search Grounding são mantidas — nenhum link é inventado.
              </p>
            </div>

            <form onSubmit={handleRunResearch} className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[240px]">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={researchQuery}
                  onChange={(e) => setResearchQuery(e.target.value)}
                  placeholder="Digite o tema ou pergunta de pesquisa..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={researching || !researchQuery.trim()}
                className="px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium disabled:opacity-40"
              >
                {researching ? 'Pesquisando fontes...' : 'Executar pesquisa'}
              </button>
            </form>

            {researchReport && (
              <div className="space-y-4 pt-3 border-t border-neutral-200 dark:border-neutral-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-[11px] text-neutral-500">
                    {researchReport.groundedWithSearch
                      ? `${researchReport.references.length} fonte(s) verificada(s) via Google Search`
                      : 'Sem citações externas retornadas — achados rebaixados para hipóteses'}
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveReportToWorkspace}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 font-medium"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    Salvar como Artefato no Workspace
                  </button>
                </div>

                <div className="text-neutral-800 dark:text-neutral-200 leading-relaxed">
                  {researchReport.summary}
                </div>

                <div className="space-y-2">
                  <div className="font-semibold">Achados classificados ({researchReport.findings.length})</div>
                  {researchReport.findings.map((f, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-700">
                          {FINDING_KIND_LABEL[f.kind] || f.kind}
                        </span>
                        {(() => {
                          const safeUrl = sanitizeLinkUrl(f.sourceUrl);
                          if (!safeUrl) return null;
                          return (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[11px] underline text-neutral-600 dark:text-neutral-400"
                            >
                              {f.sourceTitle?.slice(0, 42) || 'Fonte'}
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          );
                        })()}
                      </div>
                      <div className="font-medium text-neutral-950 dark:text-neutral-50">{f.claim}</div>
                      <div className="text-neutral-500">{f.evidence}</div>
                    </div>
                  ))}
                </div>

                {researchReport.contradictions.length > 0 && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 space-y-1">
                    <div className="font-semibold">Contradições ou lacunas identificadas</div>
                    {researchReport.contradictions.map((c, i) => (
                      <div key={i} className="text-neutral-600 dark:text-neutral-400">· {c}</div>
                    ))}
                  </div>
                )}

                {researchReport.references.length > 0 && (
                  <div className="space-y-1">
                    <div className="font-semibold">Referências reais ({researchReport.references.length})</div>
                    <ul className="space-y-1 font-mono text-[11px]">
                      {researchReport.references.map((r) => {
                        const safeRef = sanitizeLinkUrl(r.url);
                        if (!safeRef) return null;
                        return (
                          <li key={r.url}>
                            <a
                              href={safeRef}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="underline text-neutral-600 dark:text-neutral-400 break-all"
                            >
                              {r.title} — {r.url}
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Bounded Multi-Agent Delegation */}
          <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4 text-xs">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-neutral-600 dark:text-neutral-400" />
              <h3 className="font-display text-sm font-semibold">
                Delegação multiagente com privilégios estritamente limitados
              </h3>
            </div>
            <p className="text-neutral-500">
              Subagentes herdam no máximo a interseção entre suas ferramentas permitidas e as permissões ativas concedidas pelo proprietário — nunca escalam privilégios.
            </p>
            <form onSubmit={handleRunDelegation} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={delegateAgentId}
                  onChange={(e) => setDelegateAgentId(e.target.value)}
                  aria-label="Subagente"
                  className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
                >
                  <option value="reviewer">Revisor Técnico & Segurança (Nativo)</option>
                  <option value="planner">Planejador de Marcos (Nativo)</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>{a.name} ({a.role})</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={delegateObj}
                  onChange={(e) => setDelegateObj(e.target.value)}
                  placeholder="Subtarefa a delegar (ex: revisar arquitetura de privacidade ou plano de estudo)"
                  className="sm:col-span-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
                />
              </div>
              <button
                type="submit"
                disabled={delegating || !delegateObj.trim()}
                className="px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium disabled:opacity-40"
              >
                {delegating ? 'Executando subagente...' : 'Delegar subtarefa'}
              </button>
            </form>

            {delegateResult && (
              <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-neutral-500">
                  <span>
                    {delegateResult.subagentName} · {delegateResult.effectivePermissionCount} permissão(ões) efetiva(s) · ~{delegateResult.estimatedTokens} tokens
                  </span>
                  {delegateResult.redactedSecretsCount > 0 && (
                    <span>{delegateResult.redactedSecretsCount} segredo(s) redigido(s) pelo Firewall</span>
                  )}
                </div>
                <div className="text-sm">
                  <MarkdownContent content={delegateResult.output} />
                </div>
              </div>
            )}
          </section>

          {/* Honest Browser Agent Capability Matrix */}
          <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] overflow-hidden">
            <div className="p-4 border-b border-neutral-200 dark:border-neutral-800">
              <h3 className="font-display text-sm font-semibold">
                Matriz honesta do Browser Agent & Capacidades Web
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Capacidade</th>
                    <th className="px-4 py-2.5 font-medium">Estado real</th>
                    <th className="px-4 py-2.5 font-medium">Detalhes técnicos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {browserCapabilities.map((row) => (
                    <tr key={row.capability}>
                      <td className="px-4 py-2.5 font-medium text-neutral-900 dark:text-neutral-100">
                        {row.capability}
                      </td>
                      <td className="px-4 py-2.5 font-mono whitespace-nowrap text-neutral-600 dark:text-neutral-400">
                        {row.status === 'native'
                          ? 'Nativo'
                          : row.status === 'external_runtime'
                            ? 'Runtime externo (MCP)'
                            : 'Bloqueado por política'}
                      </td>
                      <td className="px-4 py-2.5 text-neutral-600 dark:text-neutral-400">
                        {row.details}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
