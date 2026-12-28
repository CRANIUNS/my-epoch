import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Brain,
  CheckCircle2,
  Clock,
  Download,
  GitBranch,
  Moon,
  Network,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  CognitiveEventCategory,
  CognitiveEventRecord,
  DreamCycleRecord,
  ExperienceRecord,
  GoalRecord,
  KgEntityRecord,
  KgEntityType,
  KgRelationRecord,
  KgRelationType,
  MemoryCategory,
  MemoryRecord,
  ReflectionRecord,
  SkillRecord,
  UsageMetricRecord,
} from '../types/epoch';
import { runDreamCycleApi } from '../services/apiClient';

const KG_ENTITY_TYPES: Array<{ id: KgEntityType; label: string }> = [
  { id: 'person', label: 'Pessoa' },
  { id: 'organization', label: 'Organização' },
  { id: 'project', label: 'Projeto' },
  { id: 'goal', label: 'Objetivo' },
  { id: 'document', label: 'Documento' },
  { id: 'file', label: 'Arquivo' },
  { id: 'event', label: 'Evento' },
  { id: 'commitment', label: 'Compromisso' },
  { id: 'technology', label: 'Tecnologia' },
  { id: 'concept', label: 'Conceito' },
  { id: 'preference', label: 'Preferência' },
  { id: 'skill', label: 'Skill' },
  { id: 'experience', label: 'Experiência' },
  { id: 'task', label: 'Tarefa' },
  { id: 'place', label: 'Local' },
  { id: 'tool', label: 'Ferramenta' },
];

const KG_RELATION_TYPES: Array<{ id: KgRelationType; label: string }> = [
  { id: 'belongs_to', label: 'pertence a' },
  { id: 'works_on', label: 'trabalha em' },
  { id: 'related_to', label: 'relacionado a' },
  { id: 'depends_on', label: 'depende de' },
  { id: 'participated_in', label: 'participou de' },
  { id: 'created', label: 'criou' },
  { id: 'uses', label: 'usa' },
  { id: 'prefers', label: 'prefere' },
  { id: 'replaces', label: 'substitui' },
  { id: 'contradicts', label: 'contradiz' },
  { id: 'learned', label: 'aprendeu' },
  { id: 'knows', label: 'conhece' },
  { id: 'associated_with', label: 'associado a' },
  { id: 'mentioned_in', label: 'mencionado em' },
];

const MEMORY_CAT_LABELS: Record<MemoryCategory, string> = {
  episodic: 'Episódica',
  semantic: 'Semântica',
  procedural: 'Procedural',
  operational: 'Operacional',
  reflective: 'Reflexiva',
  preference: 'Preferência',
  relational: 'Relacional',
  prospective: 'Prospectiva',
  contextual: 'Contextual',
};

const TIMELINE_CAT_LABELS: Record<CognitiveEventCategory, string> = {
  memory: 'Memória',
  learning: 'Aprendizado',
  skill_created: 'Skill criada',
  skill_updated: 'Skill atualizada',
  error_corrected: 'Erro corrigido',
  dream_consolidation: 'Dream Engine',
  goal_completed: 'Objetivo concluído',
  integration: 'Integração',
  permission: 'Permissão',
  reflection: 'Reflexão',
  strategy_shift: 'Estratégia',
  snapshot: 'Time Machine',
};

function normalizeLocal(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface CognitiveEvolutionProps {
  memories: MemoryRecord[];
  skills: SkillRecord[];
  experiences: ExperienceRecord[];
  reflections: ReflectionRecord[];
  dreamCycles: DreamCycleRecord[];
  kgEntities: KgEntityRecord[];
  kgRelations: KgRelationRecord[];
  goals: GoalRecord[];
  timeline: CognitiveEventRecord[];
  usage: UsageMetricRecord[];
  onArchiveExperience: (id: string, archived: boolean) => Promise<void>;
  onDeleteExperience: (id: string) => Promise<void>;
  onCreateKgEntity: (
    input: Omit<KgEntityRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<KgEntityRecord>;
  onDeleteKgEntity: (id: string) => Promise<void>;
  onCreateKgRelation: (
    input: Omit<KgRelationRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<KgRelationRecord>;
  onDeleteKgRelation: (id: string) => Promise<void>;
  onApplyDreamResult: (result: Awaited<ReturnType<typeof runDreamCycleApi>>) => Promise<void>;
  onRollbackDreamCycle: (cycle: DreamCycleRecord) => Promise<void>;
  initialTab?: 'dashboard' | 'timeline' | 'experiences' | 'dream' | 'graph';
  hideSubTabs?: boolean;
  onInspectEntity?: (entity: KgEntityRecord) => void;
}

type SubTab = 'dashboard' | 'timeline' | 'experiences' | 'dream' | 'graph';

export const CognitiveEvolutionView: React.FC<CognitiveEvolutionProps> = ({
  memories,
  skills,
  experiences,
  reflections,
  dreamCycles,
  kgEntities,
  kgRelations,
  goals,
  timeline,
  usage,
  onArchiveExperience,
  onDeleteExperience,
  onCreateKgEntity,
  onDeleteKgEntity,
  onCreateKgRelation,
  onDeleteKgRelation,
  onApplyDreamResult,
  onRollbackDreamCycle,
  initialTab,
  hideSubTabs = false,
  onInspectEntity,
}) => {
  const [tab, setTab] = useState<SubTab>(initialTab || 'dashboard');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // Timeline filters
  const [timelineCat, setTimelineCat] = useState<'all' | CognitiveEventCategory>('all');
  const [timelineQuery, setTimelineQuery] = useState('');

  // Experience filters
  const [expSearch, setExpSearch] = useState('');
  const [showArchivedExp, setShowArchivedExp] = useState(false);

  // Dream Engine state
  const [dreamMode, setDreamMode] = useState<DreamCycleRecord['mode']>('manual');
  const [dreamMaxOps, setDreamMaxOps] = useState(20);
  const [dreamRunning, setDreamRunning] = useState(false);

  // Knowledge Graph state
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [newEntName, setNewEntName] = useState('');
  const [newEntType, setNewEntType] = useState<KgEntityType>('project');
  const [newEntSummary, setNewEntSummary] = useState('');
  const [newEntEvidence, setNewEntEvidence] = useState('');

  const [relSourceId, setRelSourceId] = useState('');
  const [relTargetId, setRelTargetId] = useState('');
  const [relType, setRelType] = useState<KgRelationType>('related_to');
  const [relEvidence, setRelEvidence] = useState('');

  // Verifiable metrics (zero fake scores)
  const activeMemories = useMemo(() => memories.filter((m) => !m.archived), [memories]);
  const confirmedMemories = useMemo(() => activeMemories.filter((m) => m.confirmed), [activeMemories]);
  const activeExperiences = useMemo(() => experiences.filter((e) => !e.archived), [experiences]);
  const successExperiences = useMemo(
    () => activeExperiences.filter((e) => e.outcome === 'success').length,
    [activeExperiences]
  );
  const failedExperiences = useMemo(
    () => activeExperiences.filter((e) => e.outcome === 'failed').length,
    [activeExperiences]
  );
  const verifiedReflections = useMemo(
    () => reflections.filter((r) => r.verifiedByToolEvidence).length,
    [reflections]
  );
  const totalSkillUses = useMemo(
    () => skills.reduce((acc, s) => acc + (s.usageCount || 0), 0),
    [skills]
  );
  const totalSkillSuccess = useMemo(
    () => skills.reduce((acc, s) => acc + (s.successCount || 0), 0),
    [skills]
  );
  const totalTokens = useMemo(
    () => usage.reduce((acc, u) => acc + (u.estimatedTokens || 0), 0),
    [usage]
  );

  const memoryByCategory = useMemo(() => {
    const counts: Record<MemoryCategory, number> = {
      episodic: 0,
      semantic: 0,
      procedural: 0,
      operational: 0,
      reflective: 0,
      preference: 0,
      relational: 0,
      prospective: 0,
      contextual: 0,
    };
    for (const m of activeMemories) {
      counts[m.category] = (counts[m.category] || 0) + 1;
    }
    return counts;
  }, [activeMemories]);

  // Duplicate KG entity detection
  const duplicateEntityGroups = useMemo(() => {
    const map = new Map<string, KgEntityRecord[]>();
    for (const e of kgEntities) {
      const k = `${e.entityType}::${e.normalizedName || normalizeLocal(e.name)}`;
      const arr = map.get(k) || [];
      arr.push(e);
      map.set(k, arr);
    }
    return Array.from(map.values()).filter((arr) => arr.length > 1);
  }, [kgEntities]);

  // Deterministic circular SVG layout for Knowledge Graph
  const graphNodes = useMemo(() => {
    const visible = kgEntities.slice(0, 28);
    const cx = 360;
    const cy = 190;
    return visible.map((e, i) => {
      const ring = i < 10 ? 0 : 1;
      const ringCount = ring === 0 ? Math.min(10, visible.length) : Math.max(1, visible.length - 10);
      const ringIdx = ring === 0 ? i : i - 10;
      const radiusX = ring === 0 ? 150 : 285;
      const radiusY = ring === 0 ? 95 : 150;
      const angle = (ringIdx / ringCount) * Math.PI * 2 - Math.PI / 2;
      return {
        entity: e,
        x: cx + Math.cos(angle) * radiusX,
        y: cy + Math.sin(angle) * radiusY,
      };
    });
  }, [kgEntities]);

  const nodePosMap = useMemo(
    () => new Map(graphNodes.map((n) => [n.entity.id, n])),
    [graphNodes]
  );

  const selectedEntity = kgEntities.find((e) => e.id === selectedEntityId) || null;
  const selectedEntityRels = useMemo(
    () =>
      selectedEntityId
        ? kgRelations.filter(
            (r) => r.sourceEntityId === selectedEntityId || r.targetEntityId === selectedEntityId
          )
        : [],
    [kgRelations, selectedEntityId]
  );

  const handleRunDream = async () => {
    setDreamRunning(true);
    setNotice(null);
    try {
      const res = await runDreamCycleApi({
        mode: dreamMode,
        memories,
        experiences,
        kgEntities,
        skills,
        maxOps: dreamMaxOps,
        maxDurationMs: 8000,
      });
      await onApplyDreamResult(res);
      setNotice(res.record.summary);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Erro ao executar Dream Engine.');
    } finally {
      setDreamRunning(false);
    }
  };

  const handleAddEntity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEntName.trim() || !newEntSummary.trim()) return;
    const created = await onCreateKgEntity({
      name: newEntName.trim(),
      normalizedName: normalizeLocal(newEntName),
      entityType: newEntType,
      summary: newEntSummary.trim(),
      origin: 'manual_owner',
      confidence: 1,
      evidence: newEntEvidence.trim() || 'Registrado diretamente pelo proprietário.',
      sensitivity: 'low',
    });
    setSelectedEntityId(created.id);
    setNewEntName('');
    setNewEntSummary('');
    setNewEntEvidence('');
    setNotice(`Entidade '${created.name}' adicionada ao Grafo de Conhecimento.`);
  };

  const handleAddRelation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!relSourceId || !relTargetId || relSourceId === relTargetId) {
      setNotice('Selecione duas entidades distintas para criar uma relação.');
      return;
    }
    await onCreateKgRelation({
      sourceEntityId: relSourceId,
      targetEntityId: relTargetId,
      relationType: relType,
      origin: 'manual_owner',
      confidence: 1,
      evidence: relEvidence.trim() || 'Relação registrada pelo proprietário.',
      sensitivity: 'low',
    });
    setRelEvidence('');
    setNotice('Relação adicionada ao Grafo de Conhecimento.');
  };

  const handleExportGraph = () => {
    const blob = new Blob(
      [JSON.stringify({ entities: kgEntities, relations: kgRelations }, null, 2)],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `epoch-knowledge-graph-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredTimeline = timeline.filter((ev) => {
    if (timelineCat !== 'all' && ev.category !== timelineCat) return false;
    if (timelineQuery.trim()) {
      const q = timelineQuery.toLowerCase();
      return (
        ev.title.toLowerCase().includes(q) ||
        ev.summary.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const filteredExperiences = experiences.filter((exp) => {
    if (!showArchivedExp && exp.archived) return false;
    if (expSearch.trim()) {
      const q = expSearch.toLowerCase();
      return (
        exp.objective.toLowerCase().includes(q) ||
        exp.strategy.toLowerCase().includes(q) ||
        exp.verifiedOutcome.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <div>
          <h2 className="font-display text-xl font-semibold">Evolução Cognitiva</h2>
          <p className="text-xs text-neutral-500 mt-1">
            Métricas reais e verificáveis de memória, experiências, reflexões, consolidação Dream Engine e Grafo de Conhecimento.
          </p>
        </div>

        {!hideSubTabs && (
          <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-xs">
            {(
              [
                { id: 'dashboard', label: 'Painel', icon: Brain },
                { id: 'timeline', label: `Linha do Tempo (${timeline.length})`, icon: Clock },
                { id: 'experiences', label: `Experiências (${activeExperiences.length})`, icon: Sparkles },
                { id: 'dream', label: `Dream Engine (${dreamCycles.length})`, icon: Moon },
                { id: 'graph', label: `Grafo (${kgEntities.length})`, icon: Network },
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
        <div
          role="status"
          className="rounded-lg border border-neutral-300 dark:border-neutral-700 px-4 py-2.5 text-xs"
        >
          {notice}
        </div>
      )}

      {/* TAB 1: COGNITIVE DASHBOARD (100% REAL VERIFIABLE METRICS) */}
      {tab === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4">
              <div className="text-[11px] font-mono text-neutral-500 uppercase">Memórias Ativas</div>
              <div className="text-2xl font-display font-semibold tabular-nums mt-1">
                {activeMemories.length}
              </div>
              <div className="text-[11px] text-neutral-500 mt-1">
                {confirmedMemories.length} confirmada(s) · {activeMemories.length - confirmedMemories.length} inferida(s)
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4">
              <div className="text-[11px] font-mono text-neutral-500 uppercase">Experiências & Reflexões</div>
              <div className="text-2xl font-display font-semibold tabular-nums mt-1">
                {activeExperiences.length}
              </div>
              <div className="text-[11px] text-neutral-500 mt-1">
                {successExperiences} sucesso · {failedExperiences} erro · {verifiedReflections} verificada(s) por ferramenta
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4">
              <div className="text-[11px] font-mono text-neutral-500 uppercase">Grafo de Conhecimento</div>
              <div className="text-2xl font-display font-semibold tabular-nums mt-1">
                {kgEntities.length}
              </div>
              <div className="text-[11px] text-neutral-500 mt-1">
                {kgRelations.length} relação(ões) mapeada(s) · {goals.filter((g) => g.status === 'active').length} objetivo(s) ativo(s)
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4">
              <div className="text-[11px] font-mono text-neutral-500 uppercase">Skills & Economia</div>
              <div className="text-2xl font-display font-semibold tabular-nums mt-1">
                {skills.filter((s) => s.enabled).length}
              </div>
              <div className="text-[11px] text-neutral-500 mt-1">
                {totalSkillUses > 0
                  ? `Taxa verificada: ${Math.round((totalSkillSuccess / totalSkillUses) * 100)}% (${totalSkillUses} usos)`
                  : `Tokens acumulados: ${totalTokens.toLocaleString('pt-BR')}`}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* 8-category memory breakdown */}
            <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold">
                Distribuição de memórias (8 categorias)
              </h3>
              <div className="space-y-2 text-xs">
                {(Object.keys(MEMORY_CAT_LABELS) as MemoryCategory[]).map((cat) => {
                  const count = memoryByCategory[cat];
                  const pct = activeMemories.length > 0 ? Math.round((count / activeMemories.length) * 100) : 0;
                  return (
                    <div key={cat} className="space-y-1">
                      <div className="flex justify-between">
                        <span className="text-neutral-700 dark:text-neutral-300">{MEMORY_CAT_LABELS[cat]}</span>
                        <span className="font-mono tabular-nums text-neutral-500">
                          {count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-neutral-100 dark:bg-neutral-900 overflow-hidden">
                        <div
                          className="h-full bg-neutral-900 dark:bg-neutral-200 rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Autonomous Evolution Boundaries (Section 26) */}
            <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold">
                Limites verificáveis da evolução autônoma
              </h3>
              <p className="text-xs text-neutral-500 leading-relaxed">
                O EPOCH não calcula notas artificiais de inteligência ou consciência. Toda evolução é medida em registros auditáveis abaixo:
              </p>
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-neutral-600 dark:text-neutral-400">Ciclos Dream Engine concluídos</span>
                  <span className="font-mono tabular-nums">
                    {dreamCycles.filter((d) => d.status === 'completed').length}
                  </span>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-neutral-600 dark:text-neutral-400">Reflexões pós-tarefa registradas</span>
                  <span className="font-mono tabular-nums">{reflections.length}</span>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-neutral-600 dark:text-neutral-400">Skills criadas autonomamente</span>
                  <span className="font-mono tabular-nums">
                    {skills.filter((s) => s.source === 'autonomous').length}
                  </span>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-neutral-600 dark:text-neutral-400">Auto-elevação de permissões</span>
                  <span className="font-mono text-neutral-900 dark:text-neutral-100">Bloqueado por arquitetura</span>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-neutral-600 dark:text-neutral-400">Alteração automática de faturamento</span>
                  <span className="font-mono text-neutral-900 dark:text-neutral-100">Bloqueado por arquitetura</span>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: COGNITIVE TIMELINE */}
      {tab === 'timeline' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="search"
              value={timelineQuery}
              onChange={(e) => setTimelineQuery(e.target.value)}
              placeholder="Filtrar eventos da linha do tempo..."
              className="flex-1 min-w-[220px] rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2 text-xs outline-none"
            />
            <select
              value={timelineCat}
              onChange={(e) => setTimelineCat(e.target.value as 'all' | CognitiveEventCategory)}
              aria-label="Filtrar categoria da linha do tempo"
              className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2 text-xs"
            >
              <option value="all">Todas as categorias ({timeline.length})</option>
              {(Object.keys(TIMELINE_CAT_LABELS) as CognitiveEventCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {TIMELINE_CAT_LABELS[cat]}
                </option>
              ))}
            </select>
          </div>

          {filteredTimeline.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-8 text-center text-xs text-neutral-500">
              Nenhum evento cognitivo registrado para este filtro. Interaja com o Assistente, execute o Dream Engine ou crie objetivos para construir o histórico evolutivo.
            </div>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]">
              {filteredTimeline.map((ev) => (
                <div key={ev.id} className="p-4 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{ev.title}</span>
                    <span className="font-mono text-[11px] text-neutral-500">
                      {TIMELINE_CAT_LABELS[ev.category] || ev.category} · relevância {Math.round((ev.relevance || 0) * 100)}%
                    </span>
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">{ev.summary}</p>
                  {ev.evidence && (
                    <div className="text-[11px] font-mono text-neutral-500">Evidência: {ev.evidence}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: EXPERIENCES & SELF-REFLECTIONS */}
      {tab === 'experiences' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold">
                Experiências estruturadas ({filteredExperiences.length})
              </h3>
              <label className="inline-flex items-center gap-1.5 text-xs text-neutral-500 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showArchivedExp}
                  onChange={(e) => setShowArchivedExp(e.target.checked)}
                />
                <span>Mostrar arquivadas</span>
              </label>
            </div>
            <input
              type="search"
              value={expSearch}
              onChange={(e) => setExpSearch(e.target.value)}
              placeholder="Buscar experiências por objetivo, estratégia ou evidência..."
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2 text-xs outline-none"
            />
            {filteredExperiences.length === 0 ? (
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-6 text-xs text-neutral-500">
                Nenhuma experiência registrada ainda. Tarefas relevantes com ferramentas ou múltiplas etapas geram experiências automaticamente.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredExperiences.map((exp) => (
                  <div
                    key={exp.id}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4 space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="font-medium text-sm text-neutral-950 dark:text-neutral-50">
                        {exp.objective}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-700">
                          {exp.outcome}
                        </span>
                        <button
                          type="button"
                          onClick={() => onArchiveExperience(exp.id, !exp.archived)}
                          title={exp.archived ? 'Desarquivar' : 'Arquivar'}
                          className="p-1 text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
                        >
                          <Archive className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteExperience(exp.id)}
                          aria-label={`Excluir experiência ${exp.objective}`}
                          className="p-1 text-neutral-500 hover:text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="text-neutral-600 dark:text-neutral-400">
                      <span className="font-medium text-neutral-800 dark:text-neutral-200">Estratégia:</span>{' '}
                      {exp.strategy}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-2.5">
                        <div className="font-mono text-[10px] text-neutral-500 uppercase">Avaliação do Agente</div>
                        <div className="mt-0.5 text-neutral-700 dark:text-neutral-300">{exp.agentAssessment}</div>
                      </div>
                      <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-2.5">
                        <div className="font-mono text-[10px] text-neutral-500 uppercase">Resultado Verificado</div>
                        <div className="mt-0.5 text-neutral-700 dark:text-neutral-300">{exp.verifiedOutcome}</div>
                      </div>
                    </div>
                    {exp.learnings && exp.learnings.length > 0 && (
                      <div className="text-[11px] font-mono text-neutral-500">
                        Aprendizados: {exp.learnings.join(' · ')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="lg:col-span-5 space-y-3">
            <h3 className="font-display text-sm font-semibold">
              Reflexões pós-tarefa ({reflections.length})
            </h3>
            {reflections.length === 0 ? (
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-6 text-xs text-neutral-500">
                Nenhuma reflexão gerada ainda. Interações triviais são ignoradas para economizar tokens.
              </div>
            ) : (
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]">
                {reflections.slice(0, 20).map((r) => (
                  <div key={r.id} className="p-4 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span>{r.objectiveAchieved ? 'Objetivo atingido' : 'Requer ajuste'}</span>
                      <span className="text-neutral-500">
                        {r.verifiedByToolEvidence ? 'Verificado por ferramenta' : 'Autoavaliação textual'}
                      </span>
                    </div>
                    <p className="text-neutral-700 dark:text-neutral-300">{r.planningFeedback}</p>
                    {r.costOptimizationNote && (
                      <div className="text-[11px] text-neutral-500">Economia: {r.costOptimizationNote}</div>
                    )}
                    {r.proposedSkillIdea && (
                      <div className="text-[11px] font-mono text-neutral-600 dark:text-neutral-400">
                        Ideia de skill: {r.proposedSkillIdea}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: DREAM ENGINE */}
      {tab === 'dream' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4">
            <div className="space-y-1">
              <h3 className="font-display text-sm font-semibold">
                Dream Engine — Consolidação cognitiva limitada e reversível
              </h3>
              <p className="text-xs text-neutral-500 leading-relaxed">
                Revisa memórias e experiências, arquiva duplicatas, sinaliza contradições, atualiza entidades do Grafo de Conhecimento e propõe skills instrucionais recorrentes com custo zero de tokens quando não há conteúdo novo. Nunca altera permissões ou políticas de segurança.
              </p>
            </div>

            <div className="flex flex-wrap items-end gap-4 text-xs">
              <label className="space-y-1">
                <span className="text-neutral-500 block">Modo de execução</span>
                <select
                  value={dreamMode}
                  onChange={(e) => setDreamMode(e.target.value as DreamCycleRecord['mode'])}
                  className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
                >
                  <option value="manual">Manual (sob demanda)</option>
                  <option value="adaptive">Adaptativo (somente se houver novidade)</option>
                  <option value="idle">Ocioso (econômico)</option>
                  <option value="periodic">Periódico</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-neutral-500 block">Limite máx. de operações</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={dreamMaxOps}
                  onChange={(e) => setDreamMaxOps(Math.min(50, Math.max(1, Number(e.target.value) || 10)))}
                  className="w-28 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 font-mono tabular-nums"
                />
              </label>

              <button
                type="button"
                disabled={dreamRunning}
                onClick={handleRunDream}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium disabled:opacity-40"
              >
                <Moon className="w-3.5 h-3.5" />
                {dreamRunning ? 'Consolidando...' : 'Executar ciclo Dream Engine'}
              </button>
            </div>
          </div>

          <section className="space-y-3">
            <h3 className="font-display text-sm font-semibold">
              Histórico auditável de ciclos ({dreamCycles.length})
            </h3>
            {dreamCycles.length === 0 ? (
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-6 text-xs text-neutral-500">
                Nenhum ciclo executado ainda.
              </div>
            ) : (
              <div className="space-y-3">
                {dreamCycles.map((cycle) => (
                  <div
                    key={cycle.id}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-mono">
                        <span className="font-semibold">{cycle.mode}</span> · status:{' '}
                        <span>{cycle.status}</span> · {cycle.operationsCount} op(s) · {cycle.tokensUsed} tokens ·{' '}
                        {cycle.durationMs}ms
                      </div>
                      {cycle.rollbackAvailable && !cycle.rolledBack && (
                        <button
                          type="button"
                          onClick={() => onRollbackDreamCycle(cycle)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-[11px]"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reverter memórias arquivadas
                        </button>
                      )}
                      {cycle.rolledBack && (
                        <span className="font-mono text-[11px] text-neutral-500">Revertido</span>
                      )}
                    </div>
                    <p className="text-neutral-700 dark:text-neutral-300">{cycle.summary}</p>
                    {cycle.changes && cycle.changes.length > 0 && (
                      <ul className="space-y-1 border-t border-neutral-200 dark:border-neutral-800 pt-2 font-mono text-[11px] text-neutral-500">
                        {cycle.changes.map((ch, idx) => (
                          <li key={`${ch.targetId}-${idx}`}>
                            [{ch.type}] {ch.summary}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 5: KNOWLEDGE GRAPH */}
      {tab === 'graph' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-neutral-500">
              {kgEntities.length} entidade(s) · {kgRelations.length} relação(ões) direcionada(s) · Usado ativamente na recuperação seletiva do Cognitive Engine.
            </div>
            <button
              type="button"
              onClick={handleExportGraph}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar Grafo (JSON)
            </button>
          </div>

          {duplicateEntityGroups.length > 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 space-y-2 text-xs">
              <div className="font-medium">
                {duplicateEntityGroups.length} grupo(s) de entidades duplicadas detectado(s):
              </div>
              {duplicateEntityGroups.map((grp, idx) => (
                <div key={idx} className="flex items-center justify-between gap-3">
                  <span>
                    {grp[0].name} ({grp[0].entityType}) — {grp.length} registros
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      for (const dup of grp.slice(1)) {
                        await onDeleteKgEntity(dup.id);
                      }
                      setNotice(`Duplicatas de '${grp[0].name}' removidas.`);
                    }}
                    className="px-2.5 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-[11px]"
                  >
                    Remover duplicatas
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Interactive SVG Graph + Selected Node Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4">
              {graphNodes.length === 0 ? (
                <div className="h-[360px] flex items-center justify-center text-xs text-neutral-500 text-center px-6">
                  Grafo de Conhecimento vazio. Adicione entidades e relações abaixo ou execute o Dream Engine após interações com ferramentas.
                </div>
              ) : (
                <svg
                  viewBox="0 0 720 380"
                  className="w-full h-[360px]"
                  role="img"
                  aria-label="Visualização interativa do Grafo de Conhecimento do EPOCH"
                >
                  {/* Directed edges */}
                  {kgRelations.map((rel) => {
                    const src = nodePosMap.get(rel.sourceEntityId);
                    const tgt = nodePosMap.get(rel.targetEntityId);
                    if (!src || !tgt) return null;
                    const highlighted =
                      selectedEntityId === rel.sourceEntityId ||
                      selectedEntityId === rel.targetEntityId;
                    const mx = (src.x + tgt.x) / 2;
                    const my = (src.y + tgt.y) / 2;
                    return (
                      <g key={rel.id}>
                        <line
                          x1={src.x}
                          y1={src.y}
                          x2={tgt.x}
                          y2={tgt.y}
                          stroke="currentColor"
                          className={
                            highlighted
                              ? 'text-neutral-900 dark:text-neutral-100'
                              : 'text-neutral-300 dark:text-neutral-700'
                          }
                          strokeWidth={highlighted ? 1.8 : 1}
                        />
                        <text
                          x={mx}
                          y={my - 4}
                          textAnchor="middle"
                          className="fill-neutral-500 text-[9px] font-mono select-none"
                        >
                          {rel.relationType}
                        </text>
                      </g>
                    );
                  })}

                  {/* Nodes */}
                  {graphNodes.map(({ entity, x, y }) => {
                    const active = entity.id === selectedEntityId;
                    return (
                      <g
                        key={entity.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`Entidade ${entity.name} (${entity.entityType})`}
                        transform={`translate(${x}, ${y})`}
                        onClick={() => {
                          setSelectedEntityId(entity.id);
                          onInspectEntity?.(entity);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedEntityId(entity.id);
                            onInspectEntity?.(entity);
                          }
                        }}
                        className="cursor-pointer focus:outline-none"
                      >
                        <circle
                          r={active ? 16 : 12}
                          className={
                            active
                              ? 'fill-neutral-950 dark:fill-neutral-100 stroke-neutral-500'
                              : 'fill-neutral-100 dark:fill-neutral-800 stroke-neutral-400 dark:stroke-neutral-600'
                          }
                          strokeWidth={1.5}
                        />
                        <text
                          y={26}
                          textAnchor="middle"
                          className="fill-neutral-800 dark:fill-neutral-200 text-[10px] font-medium select-none"
                        >
                          {entity.name.slice(0, 18)}
                        </text>
                        <text
                          y={37}
                          textAnchor="middle"
                          className="fill-neutral-500 text-[8px] font-mono select-none"
                        >
                          {entity.entityType}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>

            <div className="lg:col-span-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4 space-y-3 text-xs">
              <h3 className="font-display text-sm font-semibold">Inspetor da entidade</h3>
              {!selectedEntity ? (
                <p className="text-neutral-500">
                  Clique em um nó no grafo ao lado para inspecionar metadados, evidências e relações conectadas.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold">{selectedEntity.name}</div>
                      <div className="font-mono text-[11px] text-neutral-500">
                        {selectedEntity.entityType} · confiança {Math.round(selectedEntity.confidence * 100)}%
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await onDeleteKgEntity(selectedEntity.id);
                        setSelectedEntityId(null);
                      }}
                      aria-label={`Excluir entidade ${selectedEntity.name}`}
                      className="p-1 text-neutral-500 hover:text-red-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-neutral-600 dark:text-neutral-400">{selectedEntity.summary}</p>
                  {selectedEntity.evidence && (
                    <div className="text-[11px] font-mono text-neutral-500">
                      Evidência: {selectedEntity.evidence}
                    </div>
                  )}

                  <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5">
                    <div className="font-medium">Relações ({selectedEntityRels.length})</div>
                    {selectedEntityRels.length === 0 ? (
                      <p className="text-neutral-500">Sem relações registradas.</p>
                    ) : (
                      selectedEntityRels.map((r) => {
                        const srcName = kgEntities.find((e) => e.id === r.sourceEntityId)?.name || r.sourceEntityId;
                        const tgtName = kgEntities.find((e) => e.id === r.targetEntityId)?.name || r.targetEntityId;
                        return (
                          <div key={r.id} className="flex items-center justify-between gap-2 font-mono text-[11px]">
                            <span className="truncate">
                              {srcName} → {r.relationType} → {tgtName}
                            </span>
                            <button
                              type="button"
                              onClick={() => onDeleteKgRelation(r.id)}
                              className="text-neutral-400 hover:text-red-500"
                              aria-label="Excluir relação"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Add Entity & Add Relation Forms */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleAddEntity}
              className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3 text-xs"
            >
              <h3 className="font-display text-sm font-semibold">Adicionar entidade ao grafo</h3>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newEntName}
                  onChange={(e) => setNewEntName(e.target.value)}
                  placeholder="Nome (ex: Projeto Atlas)"
                  className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
                />
                <select
                  value={newEntType}
                  onChange={(e) => setNewEntType(e.target.value as KgEntityType)}
                  aria-label="Tipo de entidade"
                  className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
                >
                  {KG_ENTITY_TYPES.map((t) => (
                    <option key={t.id} value={t.id}>{t.label}</option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                value={newEntSummary}
                onChange={(e) => setNewEntSummary(e.target.value)}
                placeholder="Resumo factual da entidade"
                className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
              />
              <input
                type="text"
                value={newEntEvidence}
                onChange={(e) => setNewEntEvidence(e.target.value)}
                placeholder="Evidência / origem (opcional)"
                className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Adicionar entidade
              </button>
            </form>

            <form
              onSubmit={handleAddRelation}
              className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3 text-xs"
            >
              <h3 className="font-display text-sm font-semibold">Conectar entidades (relação direcionada)</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={relSourceId}
                  onChange={(e) => setRelSourceId(e.target.value)}
                  aria-label="Entidade de origem"
                  className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-2.5 py-2"
                >
                  <option value="">Origem...</option>
                  {kgEntities.map((e) => (
                    <option key={e.id} value={e.id}>{e.name}</option>
                  ))}
                </select>
                <select
                  value={relType}
                  onChange={(e) => setRelType(e.target.value as KgRelationType)}
                  aria-label="Tipo de relação"
                  className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-2.5 py-2"
                >
                  {KG_RELATION_TYPES.map((r) => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
                </select>
                <select
                  value={relTargetId}
                  onChange={(e) => setRelTargetId(e.target.value)}
                  aria-label="Entidade de destino"
                  className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-2.5 py-2"
                >
                  <option value="">Destino...</option>
                  {kgEntities.map((e) => (
                    <option key={e.id} value={e.id}>{e.name}</option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                value={relEvidence}
                onChange={(e) => setRelEvidence(e.target.value)}
                placeholder="Evidência que sustenta esta relação"
                className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
              />
              <button
                type="submit"
                disabled={kgEntities.length < 2}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 font-medium disabled:opacity-40"
              >
                <GitBranch className="w-3.5 h-3.5" />
                Criar relação
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
