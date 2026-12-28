import React, { useState } from 'react';
import {
  Activity,
  Check,
  Clock,
  Copy,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AuditLogRecord,
  MemoryRecord,
  PermissionRequestRecord,
  ScheduleRecord,
  SkillRecord,
  TaskRecord,
  UsageMetricRecord,
  UserSettingsRecord,
} from '../types/epoch';
import { decomposeTaskPlan, triggerManualHeartbeat } from '../services/apiClient';

interface ActivityProps {
  tasks: TaskRecord[];
  schedules: ScheduleRecord[];
  pendingRequests: PermissionRequestRecord[];
  memories: MemoryRecord[];
  skills: SkillRecord[];
  auditLogs: AuditLogRecord[];
  usage: UsageMetricRecord[];
  settings: UserSettingsRecord | null;
  appsScriptSnippet: string;
  heartbeatSecretConfigured: boolean;
  recentHeartbeats: Array<{
    id: string;
    trigger: string;
    timestamp: string;
    workFound: boolean;
    llmCalled: boolean;
    summary: string;
  }>;
  onRefreshCapabilities: () => Promise<void>;
  onNavigate: (section: 'privacy' | 'tasks') => void;
}

export const ActivityView: React.FC<ActivityProps> = ({
  tasks,
  schedules,
  pendingRequests,
  memories,
  skills,
  auditLogs,
  usage,
  settings,
  appsScriptSnippet,
  heartbeatSecretConfigured,
  recentHeartbeats,
  onRefreshCapabilities,
  onNavigate,
}) => {
  const [hbLoading, setHbLoading] = useState(false);
  const [hbNotice, setHbNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const todayKey = new Date().toISOString().slice(0, 10);
  const todayUsage = usage.find((u) => u.dayKey === todayKey);

  const runningCount = tasks.filter((t) => t.status === 'running').length;
  const queuedCount = tasks.filter((t) => t.status === 'queued').length;
  const completedCount = tasks.filter((t) => t.status === 'completed').length;
  const suspendedCount = tasks.filter(
    (t) => t.status === 'paused' || t.status === 'awaiting_permission'
  ).length;
  const errors = auditLogs.filter((l) => l.outcome === 'failed' || l.outcome === 'denied').slice(0, 6);

  const handleManualHeartbeat = async () => {
    setHbLoading(true);
    setHbNotice(null);
    try {
      const res = await triggerManualHeartbeat({
        emergencyStop: Boolean(settings?.emergencyStop),
        quietHoursStart: settings?.quietHoursStart,
        quietHoursEnd: settings?.quietHoursEnd,
        pendingTasksCount: queuedCount + runningCount,
        dueSchedulesCount: schedules.filter((s) => s.enabled).length,
      });
      setHbNotice(res.summary || `Heartbeat concluído (${res.status}).`);
      await onRefreshCapabilities();
    } catch (err) {
      setHbNotice(err instanceof Error ? err.message : 'Erro ao executar heartbeat.');
    } finally {
      setHbLoading(false);
    }
  };

  const handleCopyScript = async () => {
    await navigator.clipboard.writeText(appsScriptSnippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-5">
        <div>
          <h2 className="font-display text-xl font-semibold text-neutral-950 dark:text-neutral-50">
            Central de atividade e proatividade
          </h2>
          <p className="text-xs text-neutral-500 mt-1">
            Estado real de tarefas, ciclos de heartbeat, aprendizados e consumo estimado na cota gratuita (R$ 0).
          </p>
        </div>
        <button
          type="button"
          onClick={handleManualHeartbeat}
          disabled={hbLoading}
          className="inline-flex items-center gap-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 px-3.5 py-2 text-xs font-medium hover:opacity-90 transition whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${hbLoading ? 'animate-spin' : ''}`} />
          Executar ciclo Heartbeat agora
        </button>
      </div>

      {hbNotice && (
        <div className="rounded-lg border border-neutral-300 dark:border-neutral-700 px-4 py-3 text-xs text-neutral-700 dark:text-neutral-300">
          {hbNotice}
        </div>
      )}

      {/* Key Operational Counters */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Em execução / fila', value: `${runningCount} / ${queuedCount}` },
          { label: 'Concluídas', value: String(completedCount) },
          { label: 'Suspensas / aguardando', value: String(suspendedCount) },
          { label: 'Solicitações pendentes', value: String(pendingRequests.length) },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4"
          >
            <div className="text-xs text-neutral-500">{kpi.label}</div>
            <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-neutral-950 dark:text-neutral-50">
              {kpi.value}
            </div>
          </div>
        ))}
      </div>

      {/* Quota & Cost Guard (R$ 0) */}
      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold">
              Controle de consumo e cotas gratuitas (estimativa interna diária)
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Estes números são estimativas internas da sessão, não dados oficiais de faturamento. Objetivo: R$ 0.
            </p>
          </div>
          <span className="text-xs font-mono text-neutral-500">{todayKey}</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-neutral-200 dark:border-neutral-800 text-xs">
          <div>
            <div className="text-neutral-500">Chamadas ao modelo</div>
            <div className="font-mono text-base font-medium tabular-nums mt-1">
              {todayUsage?.modelCalls ?? 0}
            </div>
          </div>
          <div>
            <div className="text-neutral-500">Tokens estimados</div>
            <div className="font-mono text-base font-medium tabular-nums mt-1">
              {(todayUsage?.estimatedTokens ?? 0).toLocaleString('pt-BR')}
            </div>
          </div>
          <div>
            <div className="text-neutral-500">Leituras / Escritas Firestore</div>
            <div className="font-mono text-base font-medium tabular-nums mt-1">
              {todayUsage?.firestoreReads ?? 0} / {todayUsage?.firestoreWrites ?? 0}
            </div>
            <div className="text-[11px] text-neutral-500 mt-0.5">Cota Spark: 50k leituras / 20k escritas/dia</div>
          </div>
          <div>
            <div className="text-neutral-500">Ciclos Heartbeat</div>
            <div className="font-mono text-base font-medium tabular-nums mt-1">
              {todayUsage?.heartbeatRuns ?? recentHeartbeats.length}
            </div>
          </div>
        </div>
      </section>

      {/* Two-column activity detail */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold">Histórico de Heartbeats</h3>
            <span className="text-xs text-neutral-500 font-mono">
              {heartbeatSecretConfigured ? 'Segredo GAS configurado' : 'Aguardando EPOCH_HEARTBEAT_SECRET'}
            </span>
          </div>
          {recentHeartbeats.length === 0 ? (
            <p className="text-xs text-neutral-500 py-4">
              Nenhum ciclo de heartbeat registrado desde a inicialização desta instância Cloud Run.
            </p>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
              {recentHeartbeats.slice(0, 6).map((h) => (
                <div key={h.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between font-mono text-[11px] text-neutral-500">
                    <span>{h.trigger}</span>
                    <span>{new Date(h.timestamp).toLocaleTimeString('pt-BR')}</span>
                  </div>
                  <p className="text-neutral-800 dark:text-neutral-200">{h.summary}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold">Aprendizados recentes e alertas</h3>
            <button
              type="button"
              onClick={() => onNavigate(pendingRequests.length > 0 ? 'privacy' : 'tasks')}
              className="text-xs text-neutral-500 hover:text-neutral-950 dark:hover:text-neutral-100 underline"
            >
              {pendingRequests.length > 0 ? 'Revisar permissões' : 'Ver tarefas'}
            </button>
          </div>
          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-neutral-200 dark:border-neutral-800">
              <span className="text-neutral-500">Memórias persistidas</span>
              <span className="font-mono tabular-nums">{memories.length}</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-neutral-200 dark:border-neutral-800">
              <span className="text-neutral-500">Skills registradas (SKILL.md)</span>
              <span className="font-mono tabular-nums">{skills.length}</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-neutral-200 dark:border-neutral-800">
              <span className="text-neutral-500">Agendamentos ativos</span>
              <span className="font-mono tabular-nums">
                {schedules.filter((s) => s.enabled).length} / {schedules.length}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-neutral-500">Bloqueios ou falhas recentes</span>
              <span className="font-mono tabular-nums">{errors.length}</span>
            </div>
          </div>
        </section>
      </div>

      {/* Google Apps Script 5-minute Scheduler Guide */}
      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold">
              Despertar periódico gratuito com Google Apps Script (5 min)
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Permite que o Cloud Run escale a zero sem perder agendamentos. Defina <code className="font-mono">EPOCH_HEARTBEAT_SECRET</code> nos segredos do ambiente e no Apps Script.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyScript}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 transition whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copiado' : 'Copiar Code.gs'}
          </button>
        </div>
        <pre className="p-3.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-[11px] font-mono overflow-x-auto text-neutral-800 dark:text-neutral-200">
          {appsScriptSnippet}
        </pre>
      </section>
    </div>
  );
};

// ============================================================================
// TASKS & SCHEDULER VIEW
// ============================================================================

interface TasksProps {
  tasks: TaskRecord[];
  schedules: ScheduleRecord[];
  onCreateTask: (input: {
    title: string;
    objective: string;
    priority: TaskRecord['priority'];
    steps?: TaskRecord['steps'];
  }) => Promise<void>;
  onUpdateTask: (id: string, patch: Partial<TaskRecord>) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onSaveCheckpoint: (taskId: string, stepIndex: number, label: string, summary: string) => Promise<void>;
  onRunTaskInAssistant: (task: TaskRecord) => void;
  onCreateSchedule: (input: { name: string; prompt: string; intervalMinutes: number }) => Promise<void>;
  onToggleSchedule: (id: string, enabled: boolean) => Promise<void>;
  onDeleteSchedule: (id: string) => Promise<void>;
}

export const TasksView: React.FC<TasksProps> = ({
  tasks,
  schedules,
  onCreateTask,
  onUpdateTask,
  onDeleteTask,
  onSaveCheckpoint,
  onRunTaskInAssistant,
  onCreateSchedule,
  onToggleSchedule,
  onDeleteSchedule,
}) => {
  const [tab, setTab] = useState<'tasks' | 'schedules'>('tasks');
  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [priority, setPriority] = useState<TaskRecord['priority']>('medium');
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [schName, setSchName] = useState('');
  const [schPrompt, setSchPrompt] = useState('');
  const [schInterval, setSchInterval] = useState(60);

  const handleCreateTask = async (e: React.FormEvent, autoPlan: boolean) => {
    e.preventDefault();
    if (!title.trim() || !objective.trim()) {
      setError('Informe título e objetivo da tarefa.');
      return;
    }
    setError(null);
    setPlanning(true);
    try {
      const steps = autoPlan ? await decomposeTaskPlan(objective.trim()) : [];
      await onCreateTask({
        title: title.trim(),
        objective: objective.trim(),
        priority,
        steps,
      });
      setTitle('');
      setObjective('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao criar tarefa.');
    } finally {
      setPlanning(false);
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schName.trim() || !schPrompt.trim()) return;
    try {
      await onCreateSchedule({
        name: schName.trim(),
        prompt: schPrompt.trim(),
        intervalMinutes: Math.min(43200, Math.max(5, Math.round(schInterval || 60))),
      });
      setSchName('');
      setSchPrompt('');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao criar agendamento.');
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <div>
          <h2 className="font-display text-xl font-semibold">Tarefas persistentes e Planner</h2>
          <p className="text-xs text-neutral-500 mt-1">
            Decomposição em etapas (DAG), checkpoints recuperáveis e agendamentos recorrentes.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900">
          <button
            type="button"
            onClick={() => setTab('tasks')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition ${
              tab === 'tasks'
                ? 'bg-white dark:bg-neutral-800 text-neutral-950 dark:text-neutral-50'
                : 'text-neutral-600 dark:text-neutral-400'
            }`}
          >
            Tarefas ({tasks.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('schedules')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition ${
              tab === 'schedules'
                ? 'bg-white dark:bg-neutral-800 text-neutral-950 dark:text-neutral-50'
                : 'text-neutral-600 dark:text-neutral-400'
            }`}
          >
            Agendamentos ({schedules.length})
          </button>
        </div>
      </div>

      {tab === 'tasks' ? (
        <div className="space-y-6">
          <form
            onSubmit={(e) => handleCreateTask(e, true)}
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4"
          >
            <h3 className="font-display text-sm font-semibold">Novo objetivo persistente</h3>
            {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Título da tarefa"
                className="sm:col-span-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm outline-none"
              />
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskRecord['priority'])}
                aria-label="Prioridade da tarefa"
                className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2 text-sm outline-none"
              >
                <option value="low">Prioridade baixa</option>
                <option value="medium">Prioridade média</option>
                <option value="high">Prioridade alta</option>
                <option value="urgent">Urgente</option>
              </select>
            </div>
            <textarea
              rows={3}
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              placeholder="Descreva o objetivo completo para o Planner Engine decompor em etapas com dependências..."
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm outline-none"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={planning}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium hover:opacity-90 transition"
              >
                <Activity className="w-3.5 h-3.5" />
                {planning ? 'Decompondo plano...' : 'Criar e planejar com Planner Engine'}
              </button>
              <button
                type="button"
                disabled={planning}
                onClick={(e) => handleCreateTask(e, false)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Salvar na fila sem planejar
              </button>
            </div>
          </form>

          {tasks.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-10 text-center text-sm text-neutral-500">
              Nenhuma tarefa persistente criada. Crie um objetivo acima para gerar um plano executável.
            </div>
          ) : (
            <div className="space-y-4">
              {tasks.map((task) => {
                const terminal = task.status === 'completed' || task.status === 'cancelled';
                return (
                  <div
                    key={task.id}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <h4 className="font-display text-sm font-semibold">{task.title}</h4>
                        <div className="text-xs text-neutral-500 font-mono">
                          Estado: {task.status} · Prioridade: {task.priority} · Tentativas: {task.attempts}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {!terminal && (
                          <>
                            <button
                              type="button"
                              onClick={() => onRunTaskInAssistant(task)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium"
                            >
                              <Play className="w-3 h-3" />
                              Executar no Assistente
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateTask(task.id, {
                                  status: task.status === 'paused' ? 'queued' : 'paused',
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs"
                            >
                              <Pause className="w-3 h-3" />
                              {task.status === 'paused' ? 'Retomar' : 'Pausar'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void onSaveCheckpoint(
                                  task.id,
                                  (task.steps || []).filter((s) => s.status === 'completed').length,
                                  `Checkpoint manual (${task.status})`,
                                  task.objective
                                ).then(() => setError(null)).catch((err) =>
                                  setError(err instanceof Error ? err.message : 'Falha ao salvar checkpoint.')
                                );
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs"
                            >
                              Salvar checkpoint
                            </button>
                            <button
                              type="button"
                              onClick={() => onUpdateTask(task.id, { status: 'completed' })}
                              className="px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs"
                            >
                              Concluir
                            </button>
                            <button
                              type="button"
                              onClick={() => onUpdateTask(task.id, { status: 'cancelled' })}
                              aria-label={`Cancelar tarefa ${task.title}`}
                              className="p-1.5 text-neutral-500 hover:text-red-500"
                            >
                              <XCircle className="w-4 h-4" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Excluir a tarefa '${task.title}'?`)) {
                              void onDeleteTask(task.id);
                            }
                          }}
                          aria-label={`Excluir tarefa ${task.title}`}
                          className="p-1.5 text-neutral-500 hover:text-red-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                      {task.objective}
                    </p>

                    {task.steps && task.steps.length > 0 && (
                      <ol className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                        {task.steps.map((s, idx) => (
                          <li key={s.id} className="text-xs flex items-start justify-between gap-3">
                            <div>
                              <span className="font-mono text-neutral-500 mr-2">
                                {String(idx + 1).padStart(2, '0')}.
                              </span>
                              <span className="font-medium text-neutral-900 dark:text-neutral-100">
                                {s.title}
                              </span>
                              <span className="text-neutral-500 ml-2">{s.description}</span>
                              {s.dependsOn.length > 0 && (
                                <span className="ml-2 font-mono text-[11px] text-neutral-400">
                                  (depende de: {s.dependsOn.join(', ')})
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-neutral-500 shrink-0">
                              {s.toolHint ? `${s.toolHint} · ` : ''}
                              {s.status}
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateSchedule}
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4"
          >
            <h3 className="font-display text-sm font-semibold">Novo agendamento recorrente</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={schName}
                onChange={(e) => setSchName(e.target.value)}
                placeholder="Nome (ex: Triagem matinal de pendências)"
                className="sm:col-span-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm outline-none"
              />
              <label className="flex items-center gap-2 text-xs">
                <span className="text-neutral-500 whitespace-nowrap">A cada (min)</span>
                <input
                  type="number"
                  min={5}
                  max={43200}
                  value={schInterval}
                  onChange={(e) => setSchInterval(Math.min(43200, Math.max(5, Number(e.target.value) || 5)))}
                  className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-2 font-mono tabular-nums"
                />
              </label>
            </div>
            <textarea
              rows={2}
              value={schPrompt}
              onChange={(e) => setSchPrompt(e.target.value)}
              placeholder="Instrução a avaliar nos ciclos de heartbeat autorizados..."
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium"
            >
              <Clock className="w-3.5 h-3.5" />
              Criar agendamento
            </button>
          </form>

          {schedules.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-8 text-center text-sm text-neutral-500">
              Nenhum agendamento cadastrado.
            </div>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]">
              {schedules.map((s) => (
                <div key={s.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium">{s.name}</div>
                    <div className="text-xs text-neutral-500 mt-0.5">{s.prompt}</div>
                    <div className="text-[11px] font-mono text-neutral-500 mt-1">
                      Intervalo: {s.intervalMinutes} min · Status: {s.enabled ? 'Ativo' : 'Pausado'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleSchedule(s.id, !s.enabled)}
                      className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs"
                    >
                      {s.enabled ? 'Pausar' : 'Ativar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Excluir o agendamento '${s.name}'?`)) {
                          void onDeleteSchedule(s.id);
                        }
                      }}
                      aria-label={`Excluir agendamento ${s.name}`}
                      className="p-1.5 text-neutral-500 hover:text-red-500"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
