import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  GripVertical,
  Play,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type {
  GoalRecord,
  KgEntityRecord,
  KgRelationRecord,
  MemoryRecord,
  PermissionDecision,
  PermissionRequestRecord,
  PolicyConditions,
  SkillRecord,
  TaskRecord,
  ToolExecutionTrace,
  WorkspaceFileRecord,
} from '../types/epoch';
import { formatToolTraceForHuman } from '../utils/uiExperience';
import { PermissionPromptCard } from './PermissionPromptCard';

export type ContextualPanelTarget =
  | { kind: 'tool'; trace: ToolExecutionTrace }
  | { kind: 'permission'; request: PermissionRequestRecord }
  | { kind: 'task'; task: TaskRecord }
  | { kind: 'goal'; goal: GoalRecord }
  | { kind: 'memory'; memory: MemoryRecord }
  | { kind: 'skill'; skill: SkillRecord }
  | { kind: 'kg_entity'; entity: KgEntityRecord }
  | { kind: 'workspace_assistant'; file: WorkspaceFileRecord };

interface ContextualPanelProps {
  target: ContextualPanelTarget | null;
  kgEntities: KgEntityRecord[];
  kgRelations: KgRelationRecord[];
  onClose: () => void;
  onSelectTarget: (next: ContextualPanelTarget) => void;
  onDecidePermission: (
    req: PermissionRequestRecord,
    decision: PermissionDecision,
    options?: { expiresAt?: string; conditions?: PolicyConditions }
  ) => Promise<void>;
  onRunTaskInAssistant: (task: TaskRecord) => void;
  onUpdateMemory: (id: string, patch: Partial<MemoryRecord>) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  onToggleSkill: (id: string, enabled: boolean) => Promise<void>;
  onAskAboutFile: (file: WorkspaceFileRecord, instruction: string) => Promise<void>;
}

/**
 * Reusable Contextual Inspector Panel (Section 14):
 * - Resizable on desktop, slide-over sheet on mobile
 * - Closed by default; preserves main context while exposing deep details on demand
 * - Allows jumping between related items (e.g. KG neighbors)
 */
export const ContextualPanel: React.FC<ContextualPanelProps> = ({
  target,
  kgEntities,
  kgRelations,
  onClose,
  onSelectTarget,
  onDecidePermission,
  onRunTaskInAssistant,
  onUpdateMemory,
  onDeleteMemory,
  onToggleSkill,
  onAskAboutFile,
}) => {
  const [widthPx, setWidthPx] = useState(380);
  const draggingRef = useRef(false);
  const [filePrompt, setFilePrompt] = useState('');
  const [sendingFilePrompt, setSendingFilePrompt] = useState(false);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const next = Math.min(560, Math.max(300, window.innerWidth - e.clientX));
      setWidthPx(next);
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && target) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  if (!target) return null;

  const getHeaderTitle = () => {
    switch (target.kind) {
      case 'tool':
        return 'Detalhes da ação';
      case 'permission':
        return 'Autorização pendente';
      case 'task':
        return 'Detalhes da tarefa';
      case 'goal':
        return 'Detalhes do objetivo';
      case 'memory':
        return 'Inspeção de memória';
      case 'skill':
        return 'Detalhes da habilidade';
      case 'kg_entity':
        return 'Entidade do grafo';
      case 'workspace_assistant':
        return 'Assistente do artefato';
    }
  };

  const renderBody = () => {
    if (target.kind === 'tool') {
      const t = target.trace;
      const human = formatToolTraceForHuman(t);
      return (
        <div className="space-y-5 text-xs">
          <div>
            <p className="text-neutral-500">Serviço e operação</p>
            <p className="text-sm font-medium text-neutral-950 dark:text-neutral-50 mt-0.5">
              {human.serviceLabel} · {human.actionLabel}
            </p>
            <p className="text-neutral-500 mt-1">
              Estado: {human.statusLabel} · Risco: {t.riskLevel}
            </p>
          </div>

          <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-1.5">
            <p className="font-medium text-neutral-800 dark:text-neutral-200">Resultado resumido</p>
            <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed">{t.summary}</p>
          </div>

          <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-2">
            <p className="font-medium text-neutral-800 dark:text-neutral-200">Metadados técnicos</p>
            <dl className="grid grid-cols-2 gap-y-2 text-[11px]">
              <dt className="text-neutral-500">Ferramenta</dt>
              <dd className="font-mono text-neutral-800 dark:text-neutral-200 truncate">{t.toolId}</dd>
              <dt className="text-neutral-500">Operação</dt>
              <dd className="font-mono text-neutral-800 dark:text-neutral-200 truncate">{t.operation}</dd>
              <dt className="text-neutral-500">Registro</dt>
              <dd className="font-mono tabular-nums text-neutral-800 dark:text-neutral-200">
                {new Date(t.timestamp).toLocaleTimeString('pt-BR')}
              </dd>
            </dl>
          </div>

          {t.argsPreview && (
            <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-1.5">
              <p className="font-medium text-neutral-800 dark:text-neutral-200">
                Parâmetros (segredos omitidos)
              </p>
              <pre className="p-3 rounded-lg bg-neutral-100 dark:bg-neutral-900 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap break-all text-neutral-700 dark:text-neutral-300">
                {t.argsPreview}
              </pre>
            </div>
          )}

          {t.outputPreview && (
            <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-1.5">
              <p className="font-medium text-neutral-800 dark:text-neutral-200">Evidência retornada</p>
              <pre className="p-3 rounded-lg bg-neutral-100 dark:bg-neutral-900 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap break-all text-neutral-700 dark:text-neutral-300">
                {t.outputPreview}
              </pre>
            </div>
          )}
        </div>
      );
    }

    if (target.kind === 'permission') {
      return (
        <PermissionPromptCard
          request={target.request}
          onDecide={async (req, dec, opts) => {
            await onDecidePermission(req, dec, opts);
            onClose();
          }}
        />
      );
    }

    if (target.kind === 'task') {
      const task = target.task;
      const steps = task.steps || [];
      return (
        <div className="space-y-5 text-xs">
          <div className="space-y-1">
            <h3 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
              {task.title}
            </h3>
            <p className="text-neutral-500">
              Estado: {task.status} · Prioridade: {task.priority} · Tentativas: {task.attempts}
            </p>
          </div>

          <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-1.5">
            <p className="font-medium text-neutral-800 dark:text-neutral-200">Objetivo</p>
            <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed">{task.objective}</p>
          </div>

          {steps.length > 0 && (
            <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-2">
              <p className="font-medium text-neutral-800 dark:text-neutral-200">
                Etapas verificáveis ({steps.filter((s) => s.status === 'completed').length}/{steps.length})
              </p>
              <ol className="space-y-2">
                {steps.map((s, idx) => (
                  <li
                    key={s.id || idx}
                    className="flex items-start justify-between gap-2 pb-2 border-b border-neutral-100 dark:border-neutral-900 last:border-0"
                  >
                    <span className="text-neutral-800 dark:text-neutral-200">
                      {idx + 1}. {s.title}
                    </span>
                    <span className="font-mono text-[11px] text-neutral-500 shrink-0">{s.status}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {task.resultSummary && (
            <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-1.5">
              <p className="font-medium text-neutral-800 dark:text-neutral-200">Resultado</p>
              <p className="text-neutral-600 dark:text-neutral-400 whitespace-pre-wrap">{task.resultSummary}</p>
            </div>
          )}

          <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4">
            <button
              type="button"
              onClick={() => {
                onRunTaskInAssistant(task);
                onClose();
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg epoch-accent-bg text-xs font-medium hover:opacity-90 transition"
            >
              <Play className="w-3.5 h-3.5" />
              Executar no Assistente
            </button>
          </div>
        </div>
      );
    }

    if (target.kind === 'goal') {
      const g = target.goal;
      return (
        <div className="space-y-5 text-xs">
          <div className="space-y-1">
            <h3 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
              {g.title}
            </h3>
            <p className="text-neutral-500 tabular-nums">
              {g.horizon} · {g.priority} · Progresso verificável: {g.progressPercent}%
            </p>
          </div>

          <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-1.5">
            <p className="font-medium text-neutral-800 dark:text-neutral-200">Descrição</p>
            <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed">{g.description}</p>
          </div>

          <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-1.5">
            <p className="font-medium text-neutral-800 dark:text-neutral-200">Critério de conclusão</p>
            <p className="text-neutral-600 dark:text-neutral-400">{g.completionCriteria}</p>
          </div>

          {g.milestones && g.milestones.length > 0 && (
            <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-2">
              <p className="font-medium text-neutral-800 dark:text-neutral-200">Marcos</p>
              <ul className="space-y-1.5">
                {g.milestones.map((m) => (
                  <li key={m.id} className="flex items-center gap-2 text-neutral-700 dark:text-neutral-300">
                    <span className="font-mono text-[11px]">{m.completed ? '[x]' : '[ ]'}</span>
                    <span className={m.completed ? 'line-through text-neutral-500' : ''}>{m.title}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      );
    }

    if (target.kind === 'memory') {
      const m = target.memory;
      return (
        <div className="space-y-5 text-xs">
          <div className="space-y-1">
            <h3 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
              {m.title}
            </h3>
            <p className="text-neutral-500">
              {m.category} · {m.confirmed ? 'Confirmada' : 'Proposta pelo agente'} · Sensibilidade: {m.sensitivity}
            </p>
          </div>

          <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4">
            <p className="text-neutral-800 dark:text-neutral-200 leading-relaxed whitespace-pre-wrap">
              {m.content}
            </p>
          </div>

          <dl className="border-t border-neutral-200 dark:border-neutral-800 pt-4 grid grid-cols-2 gap-y-2 text-[11px]">
            <dt className="text-neutral-500">Origem</dt>
            <dd className="text-neutral-800 dark:text-neutral-200">{m.origin}</dd>
            <dt className="text-neutral-500">Retenção</dt>
            <dd className="text-neutral-800 dark:text-neutral-200">{m.retentionPolicy}</dd>
            <dt className="text-neutral-500">Confiança</dt>
            <dd className="font-mono tabular-nums text-neutral-800 dark:text-neutral-200">
              {Math.round((m.confidence ?? 0.7) * 100)}%
            </dd>
            {m.evidence && (
              <>
                <dt className="text-neutral-500">Evidência</dt>
                <dd className="text-neutral-700 dark:text-neutral-300">{m.evidence}</dd>
              </>
            )}
          </dl>

          <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 flex flex-wrap gap-2">
            {!m.confirmed && (
              <button
                type="button"
                onClick={async () => {
                  await onUpdateMemory(m.id, { confirmed: true });
                  onSelectTarget({ kind: 'memory', memory: { ...m, confirmed: true } });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg epoch-accent-bg font-medium hover:opacity-90 transition"
              >
                <Check className="w-3.5 h-3.5" />
                Confirmar
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                const nextArchived = !m.archived;
                await onUpdateMemory(m.id, { archived: nextArchived });
                onSelectTarget({ kind: 'memory', memory: { ...m, archived: nextArchived } });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition"
            >
              <Archive className="w-3.5 h-3.5" />
              {m.archived ? 'Restaurar' : 'Arquivar'}
            </button>
            <button
              type="button"
              onClick={async () => {
                await onDeleteMemory(m.id);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-500/30 text-red-700 dark:text-red-400 hover:bg-red-500/10 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Excluir
            </button>
          </div>
        </div>
      );
    }

    if (target.kind === 'skill') {
      const s = target.skill;
      return (
        <div className="space-y-5 text-xs">
          <div className="space-y-1">
            <h3 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
              {s.name}
            </h3>
            <p className="text-neutral-500">
              v{s.version} · {s.kind} · {s.source} · {s.enabled ? 'Ativa' : 'Desativada'}
            </p>
          </div>
          <p className="text-neutral-700 dark:text-neutral-300 leading-relaxed">{s.description}</p>
          <dl className="border-t border-neutral-200 dark:border-neutral-800 pt-4 grid grid-cols-2 gap-y-2 text-[11px]">
            <dt className="text-neutral-500">Usos registrados</dt>
            <dd className="font-mono tabular-nums">{s.usageCount || 0}</dd>
            <dt className="text-neutral-500">Sucessos verificados</dt>
            <dd className="font-mono tabular-nums">{s.successCount || 0}</dd>
          </dl>
          <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-1.5">
            <p className="font-medium text-neutral-800 dark:text-neutral-200">Instruções (SKILL.md)</p>
            <pre className="p-3 rounded-lg bg-neutral-100 dark:bg-neutral-900 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap text-neutral-700 dark:text-neutral-300 max-h-72">
              {s.markdown}
            </pre>
          </div>
          <button
            type="button"
            onClick={async () => {
              await onToggleSkill(s.id, !s.enabled);
              onSelectTarget({ kind: 'skill', skill: { ...s, enabled: !s.enabled } });
            }}
            className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition font-medium"
          >
            {s.enabled ? 'Desativar habilidade' : 'Ativar habilidade'}
          </button>
        </div>
      );
    }

    if (target.kind === 'kg_entity') {
      const e = target.entity;
      const connected = kgRelations.filter(
        (r) => r.sourceEntityId === e.id || r.targetEntityId === e.id
      );
      const entMap = new Map(kgEntities.map((x) => [x.id, x]));
      return (
        <div className="space-y-5 text-xs">
          <div className="space-y-1">
            <h3 className="font-display text-base font-semibold text-neutral-950 dark:text-neutral-50">
              {e.name}
            </h3>
            <p className="text-neutral-500">
              {e.entityType} · Origem: {e.origin} · Confiança: {Math.round((e.confidence ?? 0.8) * 100)}%
            </p>
          </div>
          <p className="text-neutral-700 dark:text-neutral-300 leading-relaxed">{e.summary}</p>
          {e.evidence && (
            <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-1">
              <p className="font-medium text-neutral-800 dark:text-neutral-200">Evidência</p>
              <p className="text-neutral-600 dark:text-neutral-400">{e.evidence}</p>
            </div>
          )}
          <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-2">
            <p className="font-medium text-neutral-800 dark:text-neutral-200">
              Relações conectadas ({connected.length})
            </p>
            {connected.length === 0 ? (
              <p className="text-neutral-500">Nenhuma relação vinculada ainda.</p>
            ) : (
              <ul className="space-y-1.5">
                {connected.map((r) => {
                  const otherId = r.sourceEntityId === e.id ? r.targetEntityId : r.sourceEntityId;
                  const other = entMap.get(otherId);
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        disabled={!other}
                        onClick={() => other && onSelectTarget({ kind: 'kg_entity', entity: other })}
                        className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-900 transition flex items-center justify-between gap-2"
                      >
                        <span className="truncate">
                          <span className="text-neutral-500">{r.relationType.replace(/_/g, ' ')}</span>{' '}
                          <span className="font-medium text-neutral-900 dark:text-neutral-100">
                            {other?.name || otherId}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      );
    }

    // workspace_assistant
    const file = target.file;
    return (
      <div className="space-y-4 text-xs">
        <div className="space-y-1">
          <p className="text-neutral-500">Artefato em contexto</p>
          <p className="font-mono text-neutral-900 dark:text-neutral-100 truncate">{file.path}</p>
          <p className="text-neutral-500">
            {file.mimeType} · v{file.version} · {file.storageLocation === 'google_drive' ? 'Remoto (Drive)' : 'Workspace local'}
          </p>
        </div>

        <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed">
          Envie uma instrução diretamente sobre este arquivo (revisar, resumir, converter estrutura ou propor edições). A resposta será registrada no Assistente mantendo este contexto.
        </p>

        <div className="space-y-2">
          {[
            `Analise "${file.name}" e aponte melhorias de clareza ou estrutura.`,
            `Gere um resumo executivo objetivo de "${file.name}".`,
            `Revise "${file.name}" buscando inconsistências ou erros.`,
          ].map((quick) => (
            <button
              key={quick}
              type="button"
              onClick={() => setFilePrompt(quick)}
              className="w-full text-left px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600 text-neutral-700 dark:text-neutral-300 transition"
            >
              {quick}
            </button>
          ))}
        </div>

        <form
          onSubmit={async (ev) => {
            ev.preventDefault();
            if (!filePrompt.trim() || sendingFilePrompt) return;
            setSendingFilePrompt(true);
            try {
              await onAskAboutFile(file, filePrompt.trim());
              setFilePrompt('');
            } finally {
              setSendingFilePrompt(false);
            }
          }}
          className="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-800"
        >
          <textarea
            rows={4}
            value={filePrompt}
            onChange={(e) => setFilePrompt(e.target.value)}
            placeholder={`O que o EPOCH deve fazer com ${file.name}?`}
            className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 p-2.5 text-xs outline-none focus:border-neutral-500"
          />
          <button
            type="submit"
            disabled={!filePrompt.trim() || sendingFilePrompt}
            className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg epoch-accent-bg font-medium disabled:opacity-40 hover:opacity-90 transition"
          >
            <Send className="w-3.5 h-3.5" />
            {sendingFilePrompt ? 'Enviando...' : 'Enviar para o EPOCH'}
          </button>
        </form>
      </div>
    );
  };

  const isDesktop = useIsDesktopPanel();

  if (isDesktop) {
    return (
      <aside
        aria-label="Painel contextual"
        style={{ width: `${widthPx}px` }}
        className="shrink-0 border-l border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0e0e10] flex flex-col relative"
      >
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Redimensionar painel contextual"
          aria-valuemin={320}
          aria-valuemax={560}
          aria-valuenow={widthPx}
          onMouseDown={() => {
            draggingRef.current = true;
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setWidthPx((w) => Math.min(560, w + 24));
            if (e.key === 'ArrowRight') setWidthPx((w) => Math.max(320, w - 24));
          }}
          className="absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-neutral-400/30 flex items-center justify-center group"
        >
          <GripVertical className="w-3 h-3 text-neutral-400 opacity-0 group-hover:opacity-100" />
        </div>

        <div className="h-12 px-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 shrink-0">
          <h2 className="font-display text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
            {getHeaderTitle()}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel contextual"
            className="p-1.5 rounded-md text-neutral-500 hover:text-neutral-950 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">{renderBody()}</div>
      </aside>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Painel contextual"
      className="fixed inset-0 z-50 flex justify-end"
    >
      <button
        type="button"
        aria-label="Fechar painel contextual"
        onClick={onClose}
        className="flex-1 bg-black/50"
      />
      <aside
        className="w-full max-w-md bg-white dark:bg-[#0e0e10] border-l border-neutral-200 dark:border-neutral-800 flex flex-col"
      >
        <div className="h-14 px-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 shrink-0">
          <h2 className="font-display text-sm font-semibold">{getHeaderTitle()}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel contextual"
            className="p-2 rounded-lg text-neutral-500 hover:text-neutral-950 dark:hover:text-neutral-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{renderBody()}</div>
      </aside>
    </div>
  );
};

function useIsDesktopPanel(): boolean {
  const [desktop, setDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setDesktop(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return desktop;
}
