import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AuditLogRecord,
  GoalRecord,
  KgEntityRecord,
  KgRelationRecord,
  PermissionRequestRecord,
  ScheduleRecord,
  TaskRecord,
} from '../types/epoch';
import {
  ACCENT_PRESETS,
  buildFocusedGraphView,
  type AccentPresetId,
  type ActivitySubTab,
  type AutomationSubTab,
  type FontScaleId,
  type HudBehaviorId,
  type KnowledgeSubTab,
  type NotificationPrefId,
  type SettingsSubTab,
  type UiDensityId,
  type UiPreferences,
} from '../utils/uiExperience';
import type { ContextualPanelTarget } from './ContextualPanel';

// ============================================================================
// SHARED SEGMENTED SUB-NAVIGATION BAR (Clean, single-line, zero bloat)
// ============================================================================

export function HubSubNav<T extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ id: T; label: string; count?: number }>;
  active: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0e0e10] px-4 sm:px-6 overflow-x-auto shrink-0">
      <nav className="flex items-center gap-1 h-11" aria-label="Subseções">
        {tabs.map((tab) => {
          const isActive = tab.id === active;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChange(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative h-full px-3 inline-flex items-center gap-1.5 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                isActive
                  ? 'text-neutral-950 dark:text-neutral-50'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && tab.count > 0 && (
                <span className="font-mono text-[11px] tabular-nums opacity-65">
                  {tab.count}
                </span>
              )}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full epoch-accent-bg"
                />
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

// ============================================================================
// 1. UNIFIED ACTIVITY CENTER OVERVIEW (Section 16 — Compact state-grouped list)
// ============================================================================

type ActivityFilter =
  | 'all'
  | 'running'
  | 'awaiting_permission'
  | 'scheduled'
  | 'completed'
  | 'paused'
  | 'failed';

export const ActivityUnifiedList: React.FC<{
  tasks: TaskRecord[];
  goals: GoalRecord[];
  schedules: ScheduleRecord[];
  pendingRequests: PermissionRequestRecord[];
  auditLogs: AuditLogRecord[];
  onInspect: (target: ContextualPanelTarget) => void;
  onSwitchSubTab: (tab: ActivitySubTab) => void;
}> = ({
  tasks,
  goals,
  schedules,
  pendingRequests,
  auditLogs,
  onInspect,
  onSwitchSubTab,
}) => {
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [query, setQuery] = useState('');

  type RowItem = {
    id: string;
    group: Exclude<ActivityFilter, 'all'>;
    groupLabel: string;
    title: string;
    subtitle: string;
    meta: string;
    onClick: () => void;
  };

  const rows = useMemo<RowItem[]>(() => {
    const list: RowItem[] = [];

    for (const req of pendingRequests.filter((r) => r.status === 'pending')) {
      list.push({
        id: `perm-${req.id}`,
        group: 'awaiting_permission',
        groupLabel: 'Aguardando autorização',
        title: `${req.toolId} — ${req.operation.replace(/_/g, ' ')}`,
        subtitle: req.purpose,
        meta: `Risco ${req.riskLevel}`,
        onClick: () => onInspect({ kind: 'permission', request: req }),
      });
    }

    for (const t of tasks) {
      const group: Exclude<ActivityFilter, 'all'> =
        t.status === 'running' || t.status === 'queued'
          ? 'running'
          : t.status === 'awaiting_permission'
            ? 'awaiting_permission'
            : t.status === 'completed'
              ? 'completed'
              : t.status === 'failed'
                ? 'failed'
                : 'paused';
      const labels: Record<Exclude<ActivityFilter, 'all'>, string> = {
        running: 'Em execução / fila',
        awaiting_permission: 'Aguardando autorização',
        scheduled: 'Agendadas',
        completed: 'Concluídas',
        paused: 'Suspensas',
        failed: 'Com falhas',
      };
      const doneSteps = (t.steps || []).filter((s) => s.status === 'completed').length;
      const totalSteps = (t.steps || []).length;
      list.push({
        id: `task-${t.id}`,
        group,
        groupLabel: labels[group],
        title: t.title,
        subtitle: t.objective,
        meta: totalSteps > 0 ? `${doneSteps}/${totalSteps} etapas` : t.status,
        onClick: () => onInspect({ kind: 'task', task: t }),
      });
    }

    for (const s of schedules.filter((x) => x.enabled)) {
      list.push({
        id: `sched-${s.id}`,
        group: 'scheduled',
        groupLabel: 'Agendadas',
        title: s.name,
        subtitle: s.prompt,
        meta: `A cada ${s.intervalMinutes} min`,
        onClick: () => onSwitchSubTab('tasks'),
      });
    }

    for (const g of goals.filter((x) => x.status === 'active')) {
      list.push({
        id: `goal-${g.id}`,
        group: 'running',
        groupLabel: 'Em execução / fila',
        title: g.title,
        subtitle: g.completionCriteria || g.description,
        meta: `${g.progressPercent}% verificável`,
        onClick: () => onInspect({ kind: 'goal', goal: g }),
      });
    }

    for (const err of auditLogs.filter((a) => a.outcome === 'failed').slice(0, 8)) {
      list.push({
        id: `err-${err.id}`,
        group: 'failed',
        groupLabel: 'Com falhas',
        title: err.action,
        subtitle: err.details || err.target,
        meta: err.category,
        onClick: () => onSwitchSubTab('heartbeat'),
      });
    }

    return list.filter((row) => {
      if (filter !== 'all' && row.group !== filter) return false;
      if (query.trim()) {
        const q = query.toLowerCase();
        return (
          row.title.toLowerCase().includes(q) ||
          row.subtitle.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [tasks, goals, schedules, pendingRequests, auditLogs, filter, query, onInspect, onSwitchSubTab]);

  const filterTabs: Array<{ id: ActivityFilter; label: string }> = [
    { id: 'all', label: 'Tudo' },
    { id: 'awaiting_permission', label: 'Autorizações' },
    { id: 'running', label: 'Em execução' },
    { id: 'scheduled', label: 'Agendadas' },
    { id: 'paused', label: 'Suspensas' },
    { id: 'failed', label: 'Falhas' },
    { id: 'completed', label: 'Concluídas' },
  ];

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Compact filter + search bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1">
          {filterTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-2.5 py-1 rounded-md text-xs transition whitespace-nowrap ${
                filter === t.id
                  ? 'epoch-accent-bg font-medium'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar atividades..."
            aria-label="Filtrar atividades"
            className="w-full pl-8 pr-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] text-xs outline-none focus:border-neutral-400"
          />
        </div>
      </div>

      {/* Compact scannable table-like list (no large cards!) */}
      {rows.length === 0 ? (
        <div className="py-14 border-t border-b border-neutral-200 dark:border-neutral-800 space-y-2">
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            Nenhuma atividade neste estado.
          </p>
          <p className="text-xs text-neutral-500 max-w-md">
            Tarefas, objetivos ativos, agendamentos e solicitações de autorização aparecerão aqui assim que forem iniciados.
          </p>
          <div className="pt-2 flex gap-2">
            <button
              type="button"
              onClick={() => onSwitchSubTab('tasks')}
              className="px-3 py-1.5 rounded-md epoch-accent-bg text-xs font-medium"
            >
              Criar tarefa
            </button>
            <button
              type="button"
              onClick={() => onSwitchSubTab('goals')}
              className="px-3 py-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 text-xs"
            >
              Definir objetivo
            </button>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border-t border-b border-neutral-200 dark:border-neutral-800">
          {rows.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={row.onClick}
              className="w-full text-left py-3 px-2 hover:bg-neutral-100/70 dark:hover:bg-neutral-900/70 transition flex items-center justify-between gap-4 group"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-neutral-950 dark:text-neutral-50 truncate">
                    {row.title}
                  </span>
                  <span className="text-[11px] text-neutral-500 shrink-0">
                    · {row.groupLabel}
                  </span>
                </div>
                <p className="text-xs text-neutral-500 truncate mt-0.5">{row.subtitle}</p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <span className="font-mono text-[11px] tabular-nums text-neutral-500">
                  {row.meta}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-neutral-400 opacity-50 group-hover:opacity-100 transition" aria-hidden="true" />
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// 2. FOCUSED PROGRESSIVE KNOWLEDGE GRAPH EXPLORER (Section 18)
// ============================================================================

export const FocusedKnowledgeGraphStrip: React.FC<{
  entities: KgEntityRecord[];
  relations: KgRelationRecord[];
  onInspectEntity: (entity: KgEntityRecord) => void;
}> = ({ entities, relations, onInspectEntity }) => {
  const [focusId, setFocusId] = useState<string | null>(null);
  const [depth, setDepth] = useState<1 | 2>(1);
  const [zoom, setZoom] = useState(1);
  const [viewMode, setViewMode] = useState<'visual' | 'text'>('visual');
  const [search, setSearch] = useState('');

  const focused = useMemo(
    () =>
      buildFocusedGraphView({
        entities,
        relations,
        focusEntityId: focusId,
        depth,
        searchFilter: search,
        maxNodes: 16,
      }),
    [entities, relations, focusId, depth, search]
  );

  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    const list = focused.visibleEntities;
    const cx = 320;
    const cy = 155;
    list.forEach((e, idx) => {
      if (focused.focusEntity && e.id === focused.focusEntity.id) {
        map.set(e.id, { x: cx, y: cy });
      } else {
        const ring = list.filter((x) => x.id !== focused.focusEntity?.id);
        const rIdx = ring.findIndex((x) => x.id === e.id);
        const angle = (2 * Math.PI * rIdx) / Math.max(1, ring.length) - Math.PI / 2;
        const radius = 112;
        map.set(e.id, {
          x: cx + Math.cos(angle) * radius,
          y: cy + Math.sin(angle) * radius,
        });
      }
      void idx;
    });
    return map;
  }, [focused.visibleEntities, focused.focusEntity]);

  const entMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);

  if (entities.length === 0) return null;

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 pt-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="font-display text-sm font-semibold text-neutral-950 dark:text-neutral-50">
            Foco contextual do grafo
          </h3>
          <p className="text-xs text-neutral-500">
            Exibindo {focused.visibleEntities.length} de {entities.length} entidade(s) ao redor de{' '}
            <span className="text-neutral-900 dark:text-neutral-100 font-medium">
              {focused.focusEntity?.name || 'seleção'}
            </span>
            {focused.hiddenCount > 0 ? ` (${focused.hiddenCount} ocultas até expansão)` : ''}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Focar entidade..."
            aria-label="Focar entidade no grafo"
            className="w-40 px-2.5 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] text-xs outline-none"
          />
          <button
            type="button"
            onClick={() => setDepth((d) => (d === 1 ? 2 : 1))}
            className="px-2.5 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition whitespace-nowrap"
          >
            Alcance: {depth} salto{depth > 1 ? 's' : ''}
          </button>
          <button
            type="button"
            onClick={() => setViewMode((m) => (m === 'visual' ? 'text' : 'visual'))}
            className="px-2.5 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition whitespace-nowrap"
          >
            {viewMode === 'visual' ? 'Ver como texto' : 'Ver grafo'}
          </button>
          {viewMode === 'visual' && (
            <div className="inline-flex items-center border border-neutral-300 dark:border-neutral-700 rounded-md">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
                aria-label="Diminuir zoom do grafo"
                className="p-1 hover:bg-neutral-100 dark:hover:bg-neutral-900"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.45, Number((z + 0.15).toFixed(2))))}
                aria-label="Aumentar zoom do grafo"
                className="p-1 border-l border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {viewMode === 'visual' ? (
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] overflow-hidden">
          <svg
            viewBox="0 0 640 310"
            className="w-full h-72 select-none"
            role="img"
            aria-label="Visualização focada do Grafo de Conhecimento"
          >
            <g transform={`translate(${320 * (1 - zoom)}, ${155 * (1 - zoom)}) scale(${zoom})`}>
              {focused.visibleRelations.map((r) => {
                const a = positions.get(r.sourceEntityId);
                const b = positions.get(r.targetEntityId);
                if (!a || !b) return null;
                return (
                  <g key={r.id}>
                    <line
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke="currentColor"
                      className="text-neutral-300 dark:text-neutral-700"
                      strokeWidth={1.25}
                    />
                    <text
                      x={(a.x + b.x) / 2}
                      y={(a.y + b.y) / 2 - 4}
                      textAnchor="middle"
                      className="fill-neutral-500 text-[9px] font-mono"
                    >
                      {r.relationType.replace(/_/g, ' ')}
                    </text>
                  </g>
                );
              })}

              {focused.visibleEntities.map((e) => {
                const pos = positions.get(e.id);
                if (!pos) return null;
                const isFocus = focused.focusEntity?.id === e.id;
                return (
                  <g
                    key={e.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Focar entidade ${e.name}`}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    onClick={() => {
                      setFocusId(e.id);
                      onInspectEntity(e);
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        setFocusId(e.id);
                        onInspectEntity(e);
                      }
                    }}
                    className="cursor-pointer focus:outline-none"
                  >
                    <circle
                      r={isFocus ? 20 : 14}
                      className={
                        isFocus
                          ? 'fill-neutral-950 dark:fill-neutral-100'
                          : 'fill-neutral-100 dark:fill-neutral-800 stroke-neutral-400 dark:stroke-neutral-600'
                      }
                      strokeWidth={isFocus ? 0 : 1.2}
                    />
                    <text
                      y={isFocus ? 32 : 26}
                      textAnchor="middle"
                      className="fill-neutral-900 dark:fill-neutral-100 text-[10px] font-medium"
                    >
                      {e.name.slice(0, 22)}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
      ) : (
        <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border-t border-b border-neutral-200 dark:border-neutral-800 text-xs">
          {focused.visibleRelations.length === 0 ? (
            <p className="py-4 text-neutral-500">Nenhuma relação direta para a entidade focada.</p>
          ) : (
            focused.visibleRelations.map((r) => {
              const src = entMap.get(r.sourceEntityId);
              const dst = entMap.get(r.targetEntityId);
              return (
                <div key={r.id} className="py-2.5 flex items-center justify-between gap-3">
                  <span>
                    <button
                      type="button"
                      onClick={() => src && onInspectEntity(src)}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {src?.name || r.sourceEntityId}
                    </button>{' '}
                    <span className="text-neutral-500 font-mono">
                      {r.relationType.replace(/_/g, ' ')}
                    </span>{' '}
                    <button
                      type="button"
                      onClick={() => dst && onInspectEntity(dst)}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {dst?.name || r.targetEntityId}
                    </button>
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-neutral-500">
                    {Math.round((r.confidence ?? 0.8) * 100)}%
                  </span>
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
};

// ============================================================================
// 3. APPEARANCE & HUMAN EXPERIENCE PERSONALIZATION VIEW (Section 26)
// ============================================================================

export const AppearancePersonalizationView: React.FC<{
  theme: 'light' | 'dark' | 'system';
  prefs: UiPreferences;
  onChangeTheme: (next: 'light' | 'dark' | 'system') => void;
  onUpdatePrefs: (patch: Partial<UiPreferences>) => void;
}> = ({ theme, prefs, onChangeTheme, onUpdatePrefs }) => {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-8 text-xs">
      <div className="space-y-1">
        <h2 className="font-display text-lg font-semibold text-neutral-950 dark:text-neutral-50">
          Aparência e experiência de uso
        </h2>
        <p className="text-neutral-500">
          Ajuste tema, cor de destaque, densidade e comportamento do HUD. As preferências padrão já equilibram legibilidade e foco.
        </p>
      </div>

      {/* Theme */}
      <section className="space-y-2.5 border-t border-neutral-200 dark:border-neutral-800 pt-6">
        <h3 className="font-medium text-neutral-900 dark:text-neutral-100">Tema</h3>
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'light', label: 'Claro' },
              { id: 'dark', label: 'Escuro' },
              { id: 'system', label: 'Sistema' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangeTheme(opt.id)}
              aria-pressed={theme === opt.id}
              className={`px-3.5 py-2 rounded-md border text-xs transition ${
                theme === opt.id
                  ? 'epoch-accent-bg border-transparent font-medium'
                  : 'border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      {/* Configurable Accent */}
      <section className="space-y-2.5 border-t border-neutral-200 dark:border-neutral-800 pt-6">
        <h3 className="font-medium text-neutral-900 dark:text-neutral-100">Cor de destaque</h3>
        <div className="flex flex-wrap gap-2">
          {ACCENT_PRESETS.map((preset) => {
            const active = prefs.accent === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onUpdatePrefs({ accent: preset.id as AccentPresetId })}
                aria-pressed={active}
                className={`inline-flex items-center gap-2 px-3 py-2 rounded-md border transition ${
                  active
                    ? 'border-neutral-900 dark:border-neutral-100 font-medium bg-neutral-100 dark:bg-neutral-900'
                    : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="w-3 h-3 rounded-full border border-black/15"
                  style={{ backgroundColor: theme === 'light' ? preset.swatchLight : preset.swatchDark }}
                />
                <span>{preset.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Density & Font Scale */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-6 border-t border-neutral-200 dark:border-neutral-800 pt-6">
        <div className="space-y-2.5">
          <h3 className="font-medium text-neutral-900 dark:text-neutral-100">Densidade</h3>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'comfortable', label: 'Confortável' },
                { id: 'compact', label: 'Compacto' },
                { id: 'adaptive', label: 'Adaptativo' },
              ] as Array<{ id: UiDensityId; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdatePrefs({ density: opt.id })}
                aria-pressed={prefs.density === opt.id}
                className={`px-3 py-1.5 rounded-md border transition ${
                  prefs.density === opt.id
                    ? 'epoch-accent-bg border-transparent font-medium'
                    : 'border-neutral-300 dark:border-neutral-700'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2.5">
          <h3 className="font-medium text-neutral-900 dark:text-neutral-100">Tamanho da fonte</h3>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'sm', label: 'Menor' },
                { id: 'md', label: 'Padrão' },
                { id: 'lg', label: 'Ampliada' },
              ] as Array<{ id: FontScaleId; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdatePrefs({ fontScale: opt.id })}
                aria-pressed={prefs.fontScale === opt.id}
                className={`px-3 py-1.5 rounded-md border transition ${
                  prefs.fontScale === opt.id
                    ? 'epoch-accent-bg border-transparent font-medium'
                    : 'border-neutral-300 dark:border-neutral-700'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* HUD & Notifications */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-6 border-t border-neutral-200 dark:border-neutral-800 pt-6">
        <div className="space-y-2.5">
          <h3 className="font-medium text-neutral-900 dark:text-neutral-100">Comportamento do HUD</h3>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'adaptive', label: 'Adaptativo' },
                { id: 'minimal', label: 'Mínimo' },
                { id: 'hidden', label: 'Oculto (exceto alertas)' },
              ] as Array<{ id: HudBehaviorId; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdatePrefs({ hudBehavior: opt.id })}
                aria-pressed={prefs.hudBehavior === opt.id}
                className={`px-3 py-1.5 rounded-md border transition ${
                  prefs.hudBehavior === opt.id
                    ? 'epoch-accent-bg border-transparent font-medium'
                    : 'border-neutral-300 dark:border-neutral-700'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2.5">
          <h3 className="font-medium text-neutral-900 dark:text-neutral-100">Notificações</h3>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'all', label: 'Todas' },
                { id: 'important_only', label: 'Relevantes' },
                { id: 'critical_only', label: 'Somente críticas' },
              ] as Array<{ id: NotificationPrefId; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdatePrefs({ notifications: opt.id })}
                aria-pressed={prefs.notifications === opt.id}
                className={`px-3 py-1.5 rounded-md border transition ${
                  prefs.notifications === opt.id
                    ? 'epoch-accent-bg border-transparent font-medium'
                    : 'border-neutral-300 dark:border-neutral-700'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Secondary behavior & Keyboard shortcuts */}
      <section className="space-y-3 border-t border-neutral-200 dark:border-neutral-800 pt-6">
        <label className="flex items-center justify-between gap-4 cursor-pointer">
          <div>
            <p className="font-medium text-neutral-900 dark:text-neutral-100">
              Navegação lateral recolhida
            </p>
            <p className="text-neutral-500">
              Maximiza o espaço útil da área de trabalho exibindo apenas ícones na barra lateral.
            </p>
          </div>
          <input
            type="checkbox"
            checked={prefs.navCollapsed}
            onChange={(e) => onUpdatePrefs({ navCollapsed: e.target.checked })}
          />
        </label>

        <label className="flex items-center justify-between gap-4 cursor-pointer pt-2">
          <div>
            <p className="font-medium text-neutral-900 dark:text-neutral-100">
              Exibir metadados técnicos secundários
            </p>
            <p className="text-neutral-500">
              Mostra identificadores de modelo discretamente ao final de cada resposta.
            </p>
          </div>
          <input
            type="checkbox"
            checked={prefs.showSecondaryMeta}
            onChange={(e) => onUpdatePrefs({ showSecondaryMeta: e.target.checked })}
          />
        </label>
      </section>

      {/* Interaction Style & Personality (Phase IV Section 4 — never overrides security or simulates emotions) */}
      <section className="border-t border-neutral-200 dark:border-neutral-800 pt-6 space-y-4">
        <div className="space-y-1">
          <h3 className="font-medium text-neutral-900 dark:text-neutral-100">
            Estilo de interação e comunicação do agente
          </h3>
          <p className="text-neutral-500">
            Ajusta tom, profundidade, estrutura e comportamento diante de erros. Nunca reduz segurança, veracidade ou permissões Zero Trust, nem simula sentimentos artificiais.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {(
            [
              {
                key: 'formality',
                label: 'Formalidade',
                options: [
                  { v: 'informal', l: 'Informal' },
                  { v: 'balanced', l: 'Equilibrada' },
                  { v: 'formal', l: 'Formal' },
                ],
              },
              {
                key: 'objectivity',
                label: 'Objetividade',
                options: [
                  { v: 'direct', l: 'Direto ao ponto' },
                  { v: 'balanced', l: 'Equilibrado' },
                  { v: 'exploratory', l: 'Exploratório' },
                ],
              },
              {
                key: 'depth',
                label: 'Profundidade',
                options: [
                  { v: 'concise', l: 'Concisa' },
                  { v: 'balanced', l: 'Equilibrada' },
                  { v: 'deep', l: 'Aprofundada' },
                ],
              },
              {
                key: 'vocabulary',
                label: 'Vocabulário',
                options: [
                  { v: 'accessible', l: 'Acessível' },
                  { v: 'balanced', l: 'Equilibrado' },
                  { v: 'technical', l: 'Técnico' },
                ],
              },
              {
                key: 'communicationStyle',
                label: 'Estilo de comunicação',
                options: [
                  { v: 'pragmatic', l: 'Pragmático' },
                  { v: 'analytical', l: 'Analítico' },
                  { v: 'executive', l: 'Executivo' },
                ],
              },
              {
                key: 'organizationStyle',
                label: 'Organização de respostas',
                options: [
                  { v: 'prose', l: 'Texto contínuo' },
                  { v: 'structured', l: 'Estruturado' },
                  { v: 'checklist', l: 'Checklist / tópicos' },
                ],
              },
              {
                key: 'suggestionFrequency',
                label: 'Frequência de sugestões',
                options: [
                  { v: 'minimal', l: 'Mínima' },
                  { v: 'moderate', l: 'Moderada' },
                  { v: 'proactive', l: 'Proativa' },
                ],
              },
              {
                key: 'proactivity',
                label: 'Proatividade',
                options: [
                  { v: 'reactive', l: 'Reativa (sob demanda)' },
                  { v: 'balanced', l: 'Equilibrada' },
                  { v: 'proactive', l: 'Proativa (dentro das permissões)' },
                ],
              },
              {
                key: 'detailLevel',
                label: 'Nível de detalhe',
                options: [
                  { v: 'summary', l: 'Resumo' },
                  { v: 'standard', l: 'Padrão' },
                  { v: 'detailed', l: 'Detalhado' },
                ],
              },
              {
                key: 'errorBehavior',
                label: 'Comportamento diante de erros',
                options: [
                  { v: 'concise_fix', l: 'Correção direta' },
                  { v: 'explain_cause', l: 'Explicar causa e saída' },
                  { v: 'ask_before_retry', l: 'Perguntar antes de tentar novamente' },
                ],
              },
            ] as const
          ).map((field) => (
            <label key={field.key} className="space-y-1">
              <span className="text-neutral-600 dark:text-neutral-400 block">{field.label}</span>
              <select
                value={prefs.interactionStyle[field.key]}
                onChange={(e) =>
                  onUpdatePrefs({
                    interactionStyle: {
                      ...prefs.interactionStyle,
                      [field.key]: e.target.value,
                    },
                  })
                }
                className="w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-2.5 py-1.5 text-xs outline-none"
              >
                {field.options.map((opt) => (
                  <option key={opt.v} value={opt.v}>
                    {opt.l}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </section>

      <section className="border-t border-neutral-200 dark:border-neutral-800 pt-6 space-y-2">
        <h3 className="font-medium text-neutral-900 dark:text-neutral-100">Atalhos de teclado</h3>
        <dl className="grid grid-cols-2 gap-y-2 max-w-md text-neutral-600 dark:text-neutral-400">
          <dt className="font-mono text-neutral-900 dark:text-neutral-100">Ctrl / ⌘ + K</dt>
          <dd>Busca universal e paleta de comandos</dd>
          <dt className="font-mono text-neutral-900 dark:text-neutral-100">Esc</dt>
          <dd>Fechar painel contextual ou busca</dd>
          <dt className="font-mono text-neutral-900 dark:text-neutral-100">/ no campo de texto</dt>
          <dd>Comandos rápidos no Assistente</dd>
        </dl>
      </section>
    </div>
  );
};

// Export sub-tab type helpers so App.tsx stays strictly typed
export type { ActivitySubTab, KnowledgeSubTab, AutomationSubTab, SettingsSubTab };
