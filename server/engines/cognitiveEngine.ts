import type {
  DreamCycleChange,
  DreamCycleRecord,
  ExperienceRecord,
  GoalRecord,
  IntegrationRecord,
  KgEntityRecord,
  KgEntityType,
  KgRelationRecord,
  KgRelationType,
  MemoryCategory,
  MemoryRecord,
  PermissionRecord,
  PolicyRecord,
  ReflectionRecord,
  ResearchFinding,
  ResearchReport,
  SkillRecord,
  TaskRecord,
  ToolExecutionTrace,
  WorkflowNode,
  WorkflowRecord,
} from '../../src/types/epoch';
import { cosineSimilarity } from './plannerEngine';
import { evaluateToolPermission } from './permissionEngine';

// ============================================================================
// 1. TOKENIZATION & NORMALIZATION UTILITIES
// ============================================================================

const STOPWORDS = new Set([
  'para', 'como', 'mais', 'isso', 'essa', 'esse', 'esta', 'este', 'aqui', 'voce',
  'você', 'com', 'sem', 'por', 'que', 'uma', 'uns', 'das', 'dos', 'pelo', 'pela',
  'meu', 'minha', 'meus', 'minhas', 'seu', 'sua', 'sobre', 'hoje', 'ontem', 'amanha',
  'qual', 'quais', 'quem', 'onde', 'quando', 'fazer', 'preciso', 'quero', 'pode', 'poderia',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'have', 'will', 'into',
  'what', 'when', 'where', 'about', 'your', 'mine', 'need', 'want', 'could',
]);

const SHORT_DOMAIN_TOKENS = new Set(['ia', 'ai', 'ti', 'ui', 'ux', 'rh', 'qa', 'js', 'ts', 'db', 'ci', 'cd', 'os', 'ml', 'ip', 'pr']);

export function normalizeEntityName(name: string): string {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractTokens(text: string): string[] {
  return normalizeEntityName(text)
    .split(/\s+/)
    .filter((t) => (t.length >= 3 || SHORT_DOMAIN_TOKENS.has(t)) && !STOPWORDS.has(t));
}

function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

function getTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof val === 'object' && val !== null) {
    const maybeTs = val as { toMillis?: () => number; seconds?: number };
    if (typeof maybeTs.toMillis === 'function') return maybeTs.toMillis();
    if (typeof maybeTs.seconds === 'number') return maybeTs.seconds * 1000;
  }
  return 0;
}

// ============================================================================
// 2. ADVANCED MEMORY ENGINE (8 Categories + Hybrid Retrieval + Consolidation)
// ============================================================================

export const ALL_MEMORY_CATEGORIES: MemoryCategory[] = [
  'episodic',
  'semantic',
  'procedural',
  'operational',
  'reflective',
  'preference',
  'relational',
  'prospective',
  'contextual',
];

export interface HybridMemoryOptions {
  maxItems?: number;
  maxChars?: number;
  categories?: MemoryCategory[];
  queryEmbedding?: number[];
  memoryEmbeddings?: Record<string, number[]>;
  activeEntityNames?: string[];
  nowMs?: number;
}

export interface ScoredMemory extends MemoryRecord {
  score: number;
  matchSignals: string[];
}

/**
 * Hybrid selective memory retrieval across all 8 categories:
 * Combines textual overlap, optional semantic vector similarity, Knowledge Graph entity affinity,
 * temporal recency, relevance, confidence, and confirmed boost. Skips archived memories.
 */
export function hybridRetrieveMemories(
  query: string,
  memories: MemoryRecord[],
  options: HybridMemoryOptions = {}
): ScoredMemory[] {
  const maxItems = options.maxItems ?? 8;
  const maxChars = options.maxChars ?? 3600;
  const nowMs = options.nowMs ?? Date.now();
  const queryTokens = extractTokens(query);
  const entityNorms = (options.activeEntityNames || []).map(normalizeEntityName).filter(Boolean);
  const catFilter = options.categories && options.categories.length > 0 ? new Set(options.categories) : null;

  const scored: ScoredMemory[] = [];

  for (const mem of memories) {
    if (mem.archived) continue;
    if (catFilter && !catFilter.has(mem.category)) continue;

    const matchSignals: string[] = [];
    const corpusText = `${mem.title} ${mem.content} ${(mem.tags || []).join(' ')}`;
    const memTokens = extractTokens(corpusText);
    const memNorm = normalizeEntityName(corpusText);

    // 1. Textual overlap (clamped to [0, 1] so weighting stays balanced against semantic similarity)
    let textScore = 0;
    if (queryTokens.length > 0 && memTokens.length > 0) {
      const memSet = new Set(memTokens);
      let hits = 0;
      for (const qt of queryTokens) {
        if (memSet.has(qt)) hits += 1;
      }
      const rawOverlap = hits / Math.sqrt(queryTokens.length * Math.max(1, memTokens.length / 4));
      textScore = Math.min(1, rawOverlap);
      if (hits > 0) matchSignals.push('textual');
    }

    // 2. Semantic embedding cosine similarity (optional, when gemini-embedding-2 vectors exist)
    let semanticScore = 0;
    if (options.queryEmbedding && options.memoryEmbeddings?.[mem.id]) {
      semanticScore = Math.max(0, cosineSimilarity(options.queryEmbedding, options.memoryEmbeddings[mem.id]));
      if (semanticScore > 0.35) matchSignals.push('semantic');
    }

    // 3. Relational / Knowledge Graph entity boost
    let entityScore = 0;
    if (entityNorms.length > 0) {
      const matchedEntities = entityNorms.filter((en) => en.length >= 3 && memNorm.includes(en));
      if (matchedEntities.length > 0) {
        entityScore = Math.min(0.45, matchedEntities.length * 0.22);
        matchSignals.push('graph_entity');
      }
    }

    // 4. Temporal recency boost (decays gently over 30 days)
    const updatedMs = getTimestampMs(mem.updatedAt) || getTimestampMs(mem.createdAt);
    let recencyBoost = 0.08;
    if (updatedMs > 0) {
      const ageDays = Math.max(0, (nowMs - updatedMs) / 86_400_000);
      recencyBoost = 0.16 * Math.exp(-ageDays / 30);
    }

    // 5. Prospective, preference & contextual categories receive slight priority when relevant
    const categoryBonus =
      mem.category === 'prospective' || mem.category === 'contextual' || mem.category === 'preference' ? 0.06 : 0;

    // 6. Relevance, confidence, and confirmed distinction (inferences never outrank verified facts equally)
    const baseQuality =
      (mem.relevance ?? 0.7) * 0.25 +
      (mem.confidence ?? 0.7) * 0.15 +
      (mem.confirmed ? 0.15 : 0);

    // Exact title phrase bonus for high precision retrieval
    const titleNorm = normalizeEntityName(mem.title);
    const queryNorm = normalizeEntityName(query);
    let titleBonus = 0;
    if (titleNorm.length >= 4 && queryNorm.includes(titleNorm)) {
      titleBonus = 0.25;
      if (!matchSignals.includes('textual')) matchSignals.push('textual');
    }

    const totalScore =
      textScore * 0.65 +
      semanticScore * 0.55 +
      entityScore +
      titleBonus +
      recencyBoost +
      categoryBonus +
      baseQuality;

    // Require either a real match signal (above minimum threshold) or very high relevance confirmed prospective/preference item
    const isHighPriorityProspective =
      (mem.category === 'prospective' || mem.category === 'preference') &&
      mem.confirmed &&
      (mem.relevance ?? 0) >= 0.85;

    if ((matchSignals.length > 0 && totalScore >= 0.48) || isHighPriorityProspective) {
      scored.push({
        ...mem,
        score: Number(totalScore.toFixed(4)),
        matchSignals: matchSignals.length > 0 ? matchSignals : ['priority_context'],
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  const selected: ScoredMemory[] = [];
  let charBudget = 0;
  for (const item of scored) {
    if (selected.length >= maxItems) break;
    const itemLen = item.title.length + item.content.length + 40;
    if (charBudget + itemLen > maxChars && selected.length > 0) break;
    charBudget += itemLen;
    selected.push(item);
  }

  return selected;
}

export interface MemoryConsolidationAnalysis {
  duplicateGroups: Array<{ keepId: string; duplicateIds: string[]; reason: string }>;
  contradictions: Array<{ memoryAId: string; memoryBId: string; reason: string }>;
  expiredIds: string[];
}

const NEGATION_MARKERS = /\b(?:nao|não|nunca|jamais|evitar|recusar|desativar|proibido|sem|never|avoid|disable)\b/i;

/**
 * Detects duplicate memories, potential contradictions, and expired retention policies.
 * Never silently promotes inferences to confirmed facts.
 */
export function analyzeMemoryMaintenance(
  memories: MemoryRecord[],
  nowMs = Date.now()
): MemoryConsolidationAnalysis {
  const active = memories.filter((m) => !m.archived);
  const duplicateGroups: MemoryConsolidationAnalysis['duplicateGroups'] = [];
  const contradictions: MemoryConsolidationAnalysis['contradictions'] = [];
  const expiredIds: string[] = [];
  const claimedDuplicate = new Set<string>();

  // 1. Retention expiration check
  for (const mem of active) {
    const ts = getTimestampMs(mem.updatedAt) || getTimestampMs(mem.createdAt);
    if (ts <= 0) continue;
    const ageDays = (nowMs - ts) / 86_400_000;
    if (mem.retentionPolicy === 'session' && ageDays > 1) {
      expiredIds.push(mem.id);
    } else if (mem.retentionPolicy === '30d' && ageDays > 30) {
      expiredIds.push(mem.id);
    } else if (mem.retentionPolicy === '1y' && ageDays > 365) {
      expiredIds.push(mem.id);
    }
  }

  // 2. Duplicate & contradiction pairwise analysis (bounded for efficiency)
  const bounded = active.slice(0, 120);
  const tokenCache = bounded.map((m) => extractTokens(`${m.title} ${m.content}`));

  for (let i = 0; i < bounded.length; i += 1) {
    const a = bounded[i];
    if (claimedDuplicate.has(a.id)) continue;

    const dupIds: string[] = [];
    for (let j = i + 1; j < bounded.length; j += 1) {
      const b = bounded[j];
      if (claimedDuplicate.has(b.id)) continue;

      const sim = jaccardSimilarity(tokenCache[i], tokenCache[j]);
      const titleSame = normalizeEntityName(a.title) === normalizeEntityName(b.title);

      const negA = NEGATION_MARKERS.test(`${a.title} ${a.content}`);
      const negB = NEGATION_MARKERS.test(`${b.title} ${b.content}`);

      // Same topic with opposing polarity => contradiction (NOT duplicate)
      if ((titleSame || sim >= 0.45) && negA !== negB) {
        contradictions.push({
          memoryAId: a.id,
          memoryBId: b.id,
          reason: `Possível contradição entre "${a.title}" e "${b.title}" (polaridade oposta sobre o mesmo tema).`,
        });
        continue;
      }

      if (a.category === b.category && (sim >= 0.72 || (titleSame && sim >= 0.5))) {
        dupIds.push(b.id);
        claimedDuplicate.add(b.id);
      }
    }

    if (dupIds.length > 0) {
      // Prefer keeping confirmed memory with higher confidence
      const group = [a, ...dupIds.map((id) => bounded.find((m) => m.id === id)!)].filter(Boolean);
      group.sort((x, y) => {
        if (x.confirmed !== y.confirmed) return x.confirmed ? -1 : 1;
        return (y.confidence ?? 0) - (x.confidence ?? 0);
      });
      duplicateGroups.push({
        keepId: group[0].id,
        duplicateIds: group.slice(1).map((m) => m.id),
        reason: `Memórias redundantes na categoria '${a.category}' consolidadas em "${group[0].title}".`,
      });
    }
  }

  return { duplicateGroups, contradictions, expiredIds };
}

// ============================================================================
// 3. EXPERIENCE ENGINE
// ============================================================================

export interface ScoredExperience extends ExperienceRecord {
  score: number;
}

export function selectRelevantExperiences(
  query: string,
  experiences: ExperienceRecord[],
  maxItems = 4
): ScoredExperience[] {
  const queryTokens = extractTokens(query);
  if (queryTokens.length === 0) return [];

  const scored: ScoredExperience[] = [];
  for (const exp of experiences) {
    if (exp.archived) continue;
    const expTokens = extractTokens(
      `${exp.objective} ${exp.contextSummary} ${exp.strategy} ${(exp.toolsUsed || []).join(' ')} ${(exp.learnings || []).join(' ')}`
    );
    const sim = jaccardSimilarity(queryTokens, expTokens);
    if (sim <= 0.04) continue;

    // Weight both verified successes (to repeat) and failures (to avoid)
    const outcomeWeight = exp.outcome === 'success' ? 0.12 : exp.outcome === 'failed' ? 0.1 : 0.06;
    const score = sim * 0.7 + (exp.relevance ?? 0.7) * 0.15 + (exp.confidence ?? 0.7) * 0.1 + outcomeWeight;
    scored.push({ ...exp, score: Number(score.toFixed(4)) });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxItems);
}

export function buildExperienceGuidance(experiences: ScoredExperience[]): string {
  if (experiences.length === 0) return '';
  const lines: string[] = [];
  for (const exp of experiences) {
    const tag =
      exp.outcome === 'success'
        ? 'ESTRATÉGIA BEM-SUCEDIDA'
        : exp.outcome === 'failed'
          ? 'EVITAR REPETIÇÃO DE ERRO'
          : 'RESULTADO PARCIAL';
    const tools = exp.toolsUsed && exp.toolsUsed.length > 0 ? ` | Ferramentas: ${exp.toolsUsed.join(', ')}` : '';
    const errNote =
      exp.errorsEncountered && exp.errorsEncountered.length > 0
        ? ` | Erros anteriores: ${exp.errorsEncountered.slice(0, 2).join('; ')}`
        : '';
    const learningNote =
      exp.learnings && exp.learnings.length > 0
        ? ` | Aprendizado: ${exp.learnings[0]}`
        : '';
    lines.push(
      `- [${tag}] Objetivo: ${exp.objective} | Estratégia: ${exp.strategy}${tools}${errNote}${learningNote}`
    );
  }
  return lines.join('\n');
}

// ============================================================================
// 4. KNOWLEDGE GRAPH ENGINE
// ============================================================================

export function findDuplicateEntities(entities: KgEntityRecord[]): Array<{
  normalizedName: string;
  entityType: KgEntityType;
  entityIds: string[];
}> {
  const buckets = new Map<string, KgEntityRecord[]>();
  for (const e of entities) {
    const norm = e.normalizedName || normalizeEntityName(e.name);
    const key = `${e.entityType}::${norm}`;
    const list = buckets.get(key) || [];
    list.push(e);
    buckets.set(key, list);
  }

  const duplicates: Array<{ normalizedName: string; entityType: KgEntityType; entityIds: string[] }> = [];
  for (const [, list] of buckets.entries()) {
    if (list.length > 1) {
      duplicates.push({
        normalizedName: list[0].normalizedName || normalizeEntityName(list[0].name),
        entityType: list[0].entityType,
        entityIds: list.map((x) => x.id),
      });
    }
  }
  return duplicates;
}

export function queryGraphNeighborhood(
  query: string,
  entities: KgEntityRecord[],
  relations: KgRelationRecord[],
  maxEntities = 8
): {
  entities: KgEntityRecord[];
  relations: KgRelationRecord[];
} {
  const queryNorm = normalizeEntityName(query);
  const queryTokens = extractTokens(query);
  if (entities.length === 0 || (queryTokens.length === 0 && !queryNorm)) {
    return { entities: [], relations: [] };
  }

  const seedIds = new Set<string>();
  for (const e of entities) {
    const norm = e.normalizedName || normalizeEntityName(e.name);
    if (norm.length >= 3 && queryNorm.includes(norm)) {
      seedIds.add(e.id);
      continue;
    }
    const eTokens = extractTokens(`${e.name} ${e.summary}`);
    if (jaccardSimilarity(queryTokens, eTokens) >= 0.18) {
      seedIds.add(e.id);
    }
  }

  if (seedIds.size === 0) {
    return { entities: [], relations: [] };
  }

  // Expand 1-hop relations
  const relatedRels = relations.filter(
    (r) => seedIds.has(r.sourceEntityId) || seedIds.has(r.targetEntityId)
  );
  const neighborIds = new Set<string>(seedIds);
  for (const r of relatedRels) {
    if (neighborIds.size >= maxEntities) break;
    neighborIds.add(r.sourceEntityId);
    if (neighborIds.size < maxEntities) neighborIds.add(r.targetEntityId);
  }

  const selectedEntities = entities
    .filter((e) => neighborIds.has(e.id))
    .slice(0, maxEntities);
  const finalSet = new Set(selectedEntities.map((e) => e.id));
  const finalRels = relatedRels.filter(
    (r) => finalSet.has(r.sourceEntityId) && finalSet.has(r.targetEntityId)
  );

  return { entities: selectedEntities, relations: finalRels };
}

// ============================================================================
// 5. GOAL ENGINE (Verifiable Progress & Obstacles)
// ============================================================================

/**
 * Computes strictly verifiable goal progress from milestones or linked tasks.
 * Never fabricates arbitrary percentages.
 */
export function computeVerifiableGoalProgress(
  goal: Pick<GoalRecord, 'milestones' | 'relatedTaskIds' | 'status'>,
  tasks: TaskRecord[] = []
): number {
  if (goal.status === 'completed') return 100;

  const milestones = goal.milestones || [];
  if (milestones.length > 0) {
    const doneCount = milestones.filter((m) => m.completed).length;
    return Math.round((doneCount / milestones.length) * 100);
  }

  const linkedIds = goal.relatedTaskIds || [];
  if (linkedIds.length > 0) {
    const linked = tasks.filter((t) => linkedIds.includes(t.id));
    if (linked.length > 0) {
      const done = linked.filter((t) => t.status === 'completed').length;
      return Math.round((done / linked.length) * 100);
    }
  }

  return 0;
}

export function detectGoalObstacles(
  goals: GoalRecord[],
  nowMs = Date.now()
): Array<{ goalId: string; title: string; severity: 'warning' | 'urgent'; reason: string }> {
  const alerts: Array<{ goalId: string; title: string; severity: 'warning' | 'urgent'; reason: string }> = [];
  const activeGoals = goals.filter((g) => g.status === 'active');
  const goalMap = new Map(goals.map((g) => [g.id, g]));

  for (const g of activeGoals) {
    if (g.deadline) {
      const dueMs = Date.parse(g.deadline);
      if (!Number.isNaN(dueMs)) {
        const diffDays = (dueMs - nowMs) / 86_400_000;
        if (diffDays < 0) {
          alerts.push({
            goalId: g.id,
            title: g.title,
            severity: 'urgent',
            reason: `Prazo ultrapassado há ${Math.ceil(Math.abs(diffDays))} dia(s) (${g.deadline}).`,
          });
        } else if (diffDays <= 3) {
          alerts.push({
            goalId: g.id,
            title: g.title,
            severity: 'warning',
            reason: `Prazo próximo em ${Math.ceil(diffDays)} dia(s) (${g.deadline}) com progresso verificável de ${g.progressPercent}%.`,
          });
        }
      }
    }

    for (const depId of g.dependencies || []) {
      const dep = goalMap.get(depId);
      if (dep && dep.status !== 'completed') {
        alerts.push({
          goalId: g.id,
          title: g.title,
          severity: 'warning',
          reason: `Depende do objetivo "${dep.title}" (status atual: ${dep.status}).`,
        });
      }
    }
  }

  return alerts;
}

// ============================================================================
// 6. COGNITIVE ENGINE — SELECTIVE CONTEXT ASSEMBLY (Token-Budgeted)
// ============================================================================

export interface CognitiveContextInput {
  prompt: string;
  memories: MemoryRecord[];
  experiences: ExperienceRecord[];
  kgEntities: KgEntityRecord[];
  kgRelations: KgRelationRecord[];
  goals: GoalRecord[];
  tasks: TaskRecord[];
  skills: SkillRecord[];
  workflows?: WorkflowRecord[];
  integrations?: IntegrationRecord[];
  queryEmbedding?: number[];
  memoryEmbeddings?: Record<string, number[]>;
  maxTotalChars?: number;
  now?: Date;
}

export interface AssembledCognitiveContext {
  interactionMode: InteractionMode;
  contextBlock: string;
  selectedMemories: ScoredMemory[];
  selectedExperiences: ScoredExperience[];
  selectedEntities: KgEntityRecord[];
  selectedRelations: KgRelationRecord[];
  activeGoals: GoalRecord[];
  matchedWorkflows: WorkflowRecord[];
  stats: {
    memoriesUsed: number;
    experiencesUsed: number;
    kgEntitiesUsed: number;
    kgRelationsUsed: number;
    activeGoalsUsed: number;
    pendingTasksUsed: number;
    activeWorkflowsUsed: number;
    connectedIntegrationsCount: number;
    totalChars: number;
    estimatedTokens: number;
  };
}

/**
 * Coordinates Memory, Experience, Knowledge Graph, Goals, Tasks, Workflows, Integrations,
 * and Temporal Context with interaction-mode gating and strict token budgeting so only
 * high-signal context enters the LLM prompt.
 */
export function assembleCognitiveContext(
  input: CognitiveContextInput
): AssembledCognitiveContext {
  const maxTotalChars = input.maxTotalChars ?? 6200;
  const now = input.now ?? new Date();
  const interactionMode = classifyInteractionMode(input.prompt);
  const connectedIntegrations = (input.integrations || []).filter((i) => i.connected);

  // Fast-path for casual greetings/acknowledgments: skip heavy memory/KG/experience dumps
  if (interactionMode === 'casual') {
    const minimalBlock = `--- Contexto Temporal e Operacional ---\nData/Hora atual (UTC): ${now.toISOString()}\nModo detectado: casual (responda de forma direta e natural, sem acionar ferramentas ou planejamento desnecessário).`;
    return {
      interactionMode,
      contextBlock: minimalBlock,
      selectedMemories: [],
      selectedExperiences: [],
      selectedEntities: [],
      selectedRelations: [],
      activeGoals: [],
      matchedWorkflows: [],
      stats: {
        memoriesUsed: 0,
        experiencesUsed: 0,
        kgEntitiesUsed: 0,
        kgRelationsUsed: 0,
        activeGoalsUsed: 0,
        pendingTasksUsed: 0,
        activeWorkflowsUsed: 0,
        connectedIntegrationsCount: connectedIntegrations.length,
        totalChars: minimalBlock.length,
        estimatedTokens: Math.ceil(minimalBlock.length / 4),
      },
    };
  }

  // 1. Query Knowledge Graph neighborhood first so matched entities boost memory retrieval
  const kgNeighborhood = queryGraphNeighborhood(
    input.prompt,
    input.kgEntities || [],
    input.kgRelations || [],
    6
  );

  // 2. Hybrid Memory Retrieval across all categories (textual + optional vector embeddings + KG boost)
  const selectedMemories = hybridRetrieveMemories(input.prompt, input.memories || [], {
    maxItems: interactionMode === 'simple_query' ? 4 : 7,
    maxChars: Math.round(maxTotalChars * 0.4),
    activeEntityNames: kgNeighborhood.entities.map((e) => e.name),
    queryEmbedding: input.queryEmbedding,
    memoryEmbeddings: input.memoryEmbeddings,
    nowMs: now.getTime(),
  });

  // 3. Relevant Past Experiences (prioritizing successful strategies & avoiding past failures)
  const selectedExperiences =
    interactionMode === 'simple_query'
      ? selectRelevantExperiences(input.prompt, input.experiences || [], 1)
      : selectRelevantExperiences(input.prompt, input.experiences || [], 3);

  // 4. Active Goals (prioritized by urgency/relevance)
  const queryTokens = extractTokens(input.prompt);
  const activeGoals = (input.goals || [])
    .filter((g) => g.status === 'active')
    .sort((a, b) => {
      const simA = jaccardSimilarity(queryTokens, extractTokens(`${a.title} ${a.description}`));
      const simB = jaccardSimilarity(queryTokens, extractTokens(`${b.title} ${b.description}`));
      const prioRank = { urgent: 4, high: 3, medium: 2, low: 1 };
      return simB * 2 + prioRank[b.priority] * 0.25 - (simA * 2 + prioRank[a.priority] * 0.25);
    })
    .slice(0, interactionMode === 'simple_query' ? 2 : 4);

  // 5. Pending tasks snapshot
  const pendingTasks = (input.tasks || [])
    .filter((t) => t.status === 'queued' || t.status === 'running' || t.status === 'awaiting_permission')
    .slice(0, 4);

  // 6. Active Workflows cohesion (agent knows available automations)
  const matchedWorkflows = (input.workflows || [])
    .filter((w) => w.enabled)
    .sort((a, b) => {
      const sa = jaccardSimilarity(queryTokens, extractTokens(`${a.name} ${a.description}`));
      const sb = jaccardSimilarity(queryTokens, extractTokens(`${b.name} ${b.description}`));
      return sb - sa;
    })
    .slice(0, 3);

  const sections: string[] = [];
  sections.push(
    `--- Contexto Temporal e Operacional ---\nData/Hora atual (UTC): ${now.toISOString()}\nModo operacional detectado: ${interactionMode}` +
      (connectedIntegrations.length > 0
        ? `\nIntegrações Google conectadas nesta sessão: ${connectedIntegrations.map((i) => i.name).join(', ')}`
        : '\nIntegrações Google: nenhuma conectada atualmente (oriente o proprietário a conectar em Automação > Integrações se uma ação Google for pedida).')
  );

  if (activeGoals.length > 0) {
    sections.push(
      `--- Objetivos Ativos Relevantes (${activeGoals.length}) ---\n` +
        activeGoals
          .map(
            (g) =>
              `- [${g.horizon} | ${g.priority} | ${g.progressPercent}% verificado] ${g.title}${g.deadline ? ` (prazo: ${g.deadline})` : ''}: ${g.completionCriteria}`
          )
          .join('\n')
    );
  }

  if (selectedMemories.length > 0) {
    sections.push(
      `--- Memórias Recuperadas Seletivamente (${selectedMemories.length}) ---\n` +
        selectedMemories
          .map(
            (m) =>
              `[${m.category} | ${m.confirmed ? 'fato confirmado' : 'inferido'} | sinais: ${m.matchSignals.join(',')}] ${m.title}: ${m.content}`
          )
          .join('\n')
    );
  }

  if (selectedExperiences.length > 0) {
    sections.push(
      `--- Experiências Anteriores Relevantes (${selectedExperiences.length}) ---\n` +
        buildExperienceGuidance(selectedExperiences)
    );
  }

  if (kgNeighborhood.entities.length > 0) {
    const entityMap = new Map(kgNeighborhood.entities.map((e) => [e.id, e.name]));
    const relLines = kgNeighborhood.relations
      .slice(0, 8)
      .map(
        (r) =>
          `  • ${entityMap.get(r.sourceEntityId) || r.sourceEntityId} —[${r.relationType}]→ ${entityMap.get(r.targetEntityId) || r.targetEntityId}`
      );
    sections.push(
      `--- Grafo de Conhecimento (${kgNeighborhood.entities.length} entidades) ---\n` +
        kgNeighborhood.entities
          .map((e) => `- ${e.name} (${e.entityType}): ${e.summary}`)
          .join('\n') +
        (relLines.length > 0 ? `\nRelações:\n${relLines.join('\n')}` : '')
    );
  }

  if (pendingTasks.length > 0) {
    sections.push(
      `--- Tarefas Pendentes (${pendingTasks.length}) ---\n` +
        pendingTasks.map((t) => `- [${t.status} | ${t.priority}] ${t.title}`).join('\n')
    );
  }

  if (matchedWorkflows.length > 0) {
    sections.push(
      `--- Workflows Ativos Disponíveis (${matchedWorkflows.length}) ---\n` +
        matchedWorkflows
          .map((w) => `- ${w.name} (${w.triggerType}, ${w.nodes.length} etapas): ${w.description}`)
          .join('\n')
    );
  }

  // Enforce strict total char budget
  let contextBlock = sections.join('\n\n');
  if (contextBlock.length > maxTotalChars) {
    contextBlock = contextBlock.slice(0, maxTotalChars) + '\n[Contexto truncado para preservar orçamento de tokens]';
  }

  return {
    interactionMode,
    contextBlock,
    selectedMemories,
    selectedExperiences,
    selectedEntities: kgNeighborhood.entities,
    selectedRelations: kgNeighborhood.relations,
    activeGoals,
    matchedWorkflows,
    stats: {
      memoriesUsed: selectedMemories.length,
      experiencesUsed: selectedExperiences.length,
      kgEntitiesUsed: kgNeighborhood.entities.length,
      kgRelationsUsed: kgNeighborhood.relations.length,
      activeGoalsUsed: activeGoals.length,
      pendingTasksUsed: pendingTasks.length,
      activeWorkflowsUsed: matchedWorkflows.length,
      connectedIntegrationsCount: connectedIntegrations.length,
      totalChars: contextBlock.length,
      estimatedTokens: Math.ceil(contextBlock.length / 4),
    },
  };
}

// ============================================================================
// 7. SELF-REFLECTION ENGINE (Adaptive Gating + Objective Evidence Verification)
// ============================================================================

export interface ReflectionTriggerInput {
  prompt: string;
  responseText: string;
  toolEvents: ToolExecutionTrace[];
  iterations: number;
  linkedTaskOrGoal?: boolean;
}

/**
 * Adaptive reflection gating (Section 3):
 * Skips trivial conversational turns to preserve tokens and free-tier quotas.
 */
export function shouldTriggerReflection(input: ReflectionTriggerInput): {
  shouldReflect: boolean;
  reason: string;
} {
  if (input.linkedTaskOrGoal) {
    return { shouldReflect: true, reason: 'Execução vinculada a tarefa ou objetivo persistente.' };
  }
  if (input.toolEvents.length > 0) {
    return { shouldReflect: true, reason: `${input.toolEvents.length} ferramenta(s) acionada(s) durante a execução.` };
  }
  if (input.iterations > 1) {
    return { shouldReflect: true, reason: `Execução multi-iteração (${input.iterations} ciclos).` };
  }
  if (input.prompt.trim().length >= 180 && input.responseText.trim().length >= 450) {
    return { shouldReflect: true, reason: 'Solicitação e resposta substantivas justificam síntese de experiência.' };
  }
  return {
    shouldReflect: false,
    reason: 'Interação trivial sem ferramentas ou múltiplos passos; reflexão pulada para economizar recursos.',
  };
}

/**
 * Deterministic evidence-based reflection builder:
 * Clearly distinguishes agent assessment from objectively verified tool execution outcomes.
 */
export function buildDeterministicReflection(input: {
  prompt: string;
  responseText: string;
  toolEvents: ToolExecutionTrace[];
  iterations: number;
  taskId?: string;
}): {
  experience: Omit<ExperienceRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
  reflection: Omit<ReflectionRecord, 'id' | 'ownerId' | 'createdAt'>;
} {
  const executed = input.toolEvents.filter((t) => t.status === 'executed');
  const failed = input.toolEvents.filter((t) => t.status === 'failed');
  const denied = input.toolEvents.filter((t) => t.status === 'denied' || t.status === 'awaiting_permission');

  const hasToolEvidence = input.toolEvents.length > 0;
  const objectiveAchieved =
    failed.length === 0 && denied.length === 0 && input.responseText.trim().length > 0;

  let outcome: ExperienceRecord['outcome'] = 'success';
  if (failed.length > 0 && executed.length === 0) {
    outcome = 'failed';
  } else if (failed.length > 0 || denied.length > 0) {
    outcome = 'partial';
  }

  const toolsUsed = Array.from(new Set(input.toolEvents.map((t) => `${t.toolId}:${t.operation}`)));
  const effectiveTools = Array.from(new Set(executed.map((t) => `${t.toolId}:${t.operation}`)));
  const errorsEncountered = [
    ...failed.map((f) => `${f.toolId}:${f.operation} falhou (${f.summary})`),
    ...denied.map((d) => `${d.toolId}:${d.operation} bloqueado (${d.summary})`),
  ];

  const verifiedOutcome = hasToolEvidence
    ? `Verificado por rastros reais de ferramentas: ${executed.length} executada(s), ${failed.length} falha(s), ${denied.length} aguardando/negada(s).`
    : 'Nenhuma ferramenta externa foi executada; conclusão baseada apenas em raciocínio textual (não verificada externamente).';

  const agentAssessment = objectiveAchieved
    ? `Execução concluída em ${input.iterations} iteração(ões) atendendo à solicitação.`
    : `Execução incompleta ou bloqueada (${errorsEncountered.length} ocorrência(s)); requer ajuste de estratégia ou autorização.`;

  const planningFeedback =
    denied.length > 0
      ? 'Verificar permissões Zero Trust antecipadamente via Simulador ou solicitar aprovação antes de encadear passos dependentes.'
      : failed.length > 0
        ? 'Adicionar validação de pré-condições antes de invocar ferramentas sujeitas a falha.'
        : input.iterations > 3
          ? 'Consolidar chamadas de leitura em paralelo para reduzir número de iterações e consumo de tokens.'
          : 'Sequência de execução adequada e econômica.';

  const learnings: string[] = [];
  if (effectiveTools.length > 0) {
    learnings.push(`Ferramentas eficazes para este padrão: ${effectiveTools.join(', ')}.`);
  }
  if (errorsEncountered.length > 0) {
    learnings.push(`Evitar ou mitigar: ${errorsEncountered[0]}`);
  }

  const experience: Omit<ExperienceRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'> = {
    objective: input.prompt.slice(0, 320),
    contextSummary: `Ciclo de ${input.iterations} iteração(ões) com ${input.toolEvents.length} evento(s) de ferramenta.`,
    strategy:
      toolsUsed.length > 0
        ? `Pipeline com ferramentas: ${toolsUsed.join(' -> ')}`
        : 'Síntese direta com recuperação contextual seletiva',
    toolsUsed,
    outcome,
    errorsEncountered: errorsEncountered.slice(0, 10),
    solutionsApplied: executed.map((e) => e.summary).slice(0, 10),
    agentAssessment,
    verifiedOutcome,
    learnings,
    evidence: hasToolEvidence
      ? `Tool traces: ${input.toolEvents.map((t) => `${t.toolId}:${t.operation}=${t.status}`).join(', ')}`
      : 'Resposta textual sem chamadas de ferramenta.',
    relevance: hasToolEvidence || failed.length > 0 ? 0.85 : 0.65,
    confidence: hasToolEvidence ? 0.9 : 0.6,
    archived: false,
  };

  const reflection: Omit<ReflectionRecord, 'id' | 'ownerId' | 'createdAt'> = {
    taskId: input.taskId,
    objectiveAchieved,
    verifiedByToolEvidence: hasToolEvidence && executed.length > 0,
    inefficientSteps: input.iterations > 4 ? [`${input.iterations} iterações realizadas`] : [],
    effectiveTools,
    planningFeedback,
    costOptimizationNote:
      input.iterations > 2
        ? 'Reaproveitar memórias consolidadas e agrupar leituras reduz chamadas ao modelo.'
        : 'Consumo dentro do orçamento econômico gratuito.',
    proposedLearning: learnings[0],
    proposedSkillIdea:
      executed.length >= 2 && outcome === 'success'
        ? `Skill reutilizável combinando ${effectiveTools.slice(0, 3).join(' + ')}`
        : undefined,
  };

  return { experience, reflection };
}

// ============================================================================
// 8. DREAM ENGINE (Bounded Cognitive Consolidation Cycle)
// ============================================================================

export interface DreamCycleLimits {
  maxTokens: number;
  maxOps: number;
  maxDurationMs: number;
}

export interface DreamConsolidationResult {
  record: Omit<DreamCycleRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
  memoriesToArchive: string[];
  contradictionPairs: Array<{ memoryAId: string; memoryBId: string; reason: string }>;
  proposedEntities: Array<{
    name: string;
    normalizedName: string;
    entityType: KgEntityType;
    summary: string;
    evidence: string;
  }>;
  proposedRelations: Array<{
    sourceName: string;
    targetName: string;
    relationType: KgRelationType;
    label?: string;
    evidence: string;
  }>;
  proposedSkills: Array<{
    slug: string;
    name: string;
    description: string;
    markdown: string;
  }>;
}

/**
 * Dream Engine (Section 6):
 * Bounded background consolidation cycle.
 * - Skips immediately with zero cost when there is no relevant new content.
 * - Respects maxTokens, maxOps, and maxDurationMs caps.
 * - Produces an inspectable, rollback-compatible change log.
 * - NEVER grants permissions or mutates security policies.
 */
export function runDreamConsolidation(params: {
  mode: DreamCycleRecord['mode'];
  memories: MemoryRecord[];
  experiences: ExperienceRecord[];
  kgEntities: KgEntityRecord[];
  skills: SkillRecord[];
  limits?: Partial<DreamCycleLimits>;
  nowMs?: number;
}): DreamConsolidationResult {
  const startedAt = Date.now();
  const nowMs = params.nowMs ?? startedAt;
  const maxOps = Math.min(50, Math.max(1, params.limits?.maxOps ?? 20));
  const maxTokens = Math.max(0, params.limits?.maxTokens ?? 2000);
  const maxDurationMs = Math.min(30_000, Math.max(500, params.limits?.maxDurationMs ?? 8000));
  let estimatedTokensUsed = 0;

  const activeMemories = params.memories.filter((m) => !m.archived);
  const activeExperiences = params.experiences.filter((e) => !e.archived);

  if (activeMemories.length === 0 && activeExperiences.length === 0) {
    return {
      record: {
        mode: params.mode,
        status: 'skipped_no_content',
        experiencesReviewed: 0,
        memoriesConsolidated: 0,
        contradictionsDetected: 0,
        graphUpdates: 0,
        skillsProposed: 0,
        tokensUsed: 0,
        operationsCount: 0,
        durationMs: Date.now() - startedAt,
        summary: 'Ciclo Dream Engine encerrado sem custo: nenhuma memória ou experiência nova para consolidar.',
        changes: [],
        rollbackAvailable: false,
        rolledBack: false,
      },
      memoriesToArchive: [],
      contradictionPairs: [],
      proposedEntities: [],
      proposedRelations: [],
      proposedSkills: [],
    };
  }

  let ops = 0;
  const changes: DreamCycleChange[] = [];
  const memoriesToArchive: string[] = [];
  const proposedEntities: DreamConsolidationResult['proposedEntities'] = [];
  const proposedRelations: DreamConsolidationResult['proposedRelations'] = [];
  const proposedSkills: DreamConsolidationResult['proposedSkills'] = [];

  // 1. Memory deduplication, contradiction detection & retention expiry
  const maintenance = analyzeMemoryMaintenance(activeMemories, nowMs);

  for (const group of maintenance.duplicateGroups) {
    if (ops >= maxOps || Date.now() - startedAt > maxDurationMs) break;
    for (const dupId of group.duplicateIds) {
      if (ops >= maxOps) break;
      memoriesToArchive.push(dupId);
      ops += 1;
      changes.push({
        type: 'memory_consolidated',
        targetId: dupId,
        summary: `${group.reason} (arquivado ${dupId}, mantido ${group.keepId})`,
      });
    }
  }

  for (const expId of maintenance.expiredIds) {
    if (ops >= maxOps || Date.now() - startedAt > maxDurationMs) break;
    if (!memoriesToArchive.includes(expId)) {
      memoriesToArchive.push(expId);
      ops += 1;
      changes.push({
        type: 'memory_expired',
        targetId: expId,
        summary: `Memória expirada segundo política de retenção marcada para arquivamento.`,
      });
    }
  }

  for (const c of maintenance.contradictions) {
    if (ops >= maxOps || Date.now() - startedAt > maxDurationMs) break;
    ops += 1;
    changes.push({
      type: 'contradiction_flagged',
      targetId: `${c.memoryAId}:${c.memoryBId}`,
      summary: c.reason,
    });
  }

  // 2. Extract recurring tool patterns from successful experiences into Knowledge Graph & Skill candidates
  const existingEntityNorms = new Set(
    params.kgEntities.map((e) => e.normalizedName || normalizeEntityName(e.name))
  );
  const existingSkillSlugs = new Set(params.skills.map((s) => s.slug));
  const toolComboCounts = new Map<string, { count: number; sampleObj: string; tools: string[] }>();

  for (const exp of activeExperiences) {
    if (ops >= maxOps || Date.now() - startedAt > maxDurationMs) break;

    if (exp.outcome === 'success' && exp.toolsUsed && exp.toolsUsed.length > 0) {
      // Register tools used as KG entities if missing
      for (const toolKey of exp.toolsUsed.slice(0, 3)) {
        const norm = normalizeEntityName(toolKey);
        if (!existingEntityNorms.has(norm) && ops < maxOps) {
          existingEntityNorms.add(norm);
          proposedEntities.push({
            name: toolKey,
            normalizedName: norm,
            entityType: 'tool',
            summary: `Ferramenta utilizada com sucesso em experiências do EPOCH.`,
            evidence: `Experiência: ${exp.objective.slice(0, 120)}`,
          });
          ops += 1;
          changes.push({
            type: 'kg_entity_added',
            targetId: norm,
            summary: `Entidade de ferramenta '${toolKey}' identificada a partir de experiência verificada.`,
          });
        }
      }

      if (exp.toolsUsed.length >= 2) {
        const sortedTools = [...new Set(exp.toolsUsed.map((t) => normalizeEntityName(t)).filter(Boolean))].sort();
        // Propose co-occurrence relation between pairs of tools used together in successful experiences
        if (sortedTools.length >= 2 && ops < maxOps) {
          const [srcNorm, tgtNorm] = sortedTools;
          const relKey = `${srcNorm}->${tgtNorm}`;
          if (
            srcNorm !== tgtNorm &&
            !proposedRelations.some((r) => `${r.sourceName}->${r.targetName}` === relKey)
          ) {
            proposedRelations.push({
              sourceName: srcNorm,
              targetName: tgtNorm,
              relationType: 'related_to',
              label: 'co-utilizado em experiência',
              evidence: `Experiência: ${exp.objective.slice(0, 120)}`,
            });
            ops += 1;
            changes.push({
              type: 'kg_relation_added',
              targetId: relKey,
              summary: `Relação '${srcNorm}' ↔ '${tgtNorm}' identificada a partir de uso conjunto bem-sucedido.`,
            });
          }
        }
        const comboKey = [...exp.toolsUsed].sort().join('+');
        const cur = toolComboCounts.get(comboKey) || {
          count: 0,
          sampleObj: exp.objective,
          tools: exp.toolsUsed,
        };
        cur.count += 1;
        toolComboCounts.set(comboKey, cur);
      }
    }
  }

  // 3. Propose an instructional skill if a successful multi-tool pattern repeated >= 2 times
  for (const [comboKey, info] of toolComboCounts.entries()) {
    if (ops >= maxOps || info.count < 2) continue;
    const slug = `dream-${normalizeEntityName(comboKey).replace(/[^a-z0-9]+/g, '-').slice(0, 48)}`;
    if (existingSkillSlugs.has(slug)) continue;

    existingSkillSlugs.add(slug);
    const skillName = `Fluxo Recorrente (${info.tools.slice(0, 2).join(' + ')})`;
    const markdown = `---\nname: ${skillName}\ndescription: Padrão reutilizável consolidado pelo Dream Engine após ${info.count} execuções bem-sucedidas.\n---\n\n# ${skillName}\n\n## Quando utilizar\nQuando o objetivo envolver ${info.sampleObj.slice(0, 160)}.\n\n## Etapas recomendadas\n${info.tools.map((t, i) => `${i + 1}. Verificar permissão Zero Trust e executar \`${t}\`.`).join('\n')}\n\n## Limite de segurança\nEsta skill é estritamente instrucional e nunca concede permissões automaticamente.\n`;

    proposedSkills.push({
      slug,
      name: skillName,
      description: `Padrão consolidado a partir de ${info.count} experiências verificadas.`,
      markdown,
    });
    ops += 1;
    changes.push({
      type: 'skill_proposed',
      targetId: slug,
      summary: `Skill instrucional '${skillName}' proposta a partir de padrão recorrente (${info.count}x).`,
    });
  }

  const durationMs = Math.max(1, Date.now() - startedAt);
  const summary =
    changes.length === 0
      ? `Revisadas ${activeMemories.length} memórias e ${activeExperiences.length} experiências. Base já está consistente; nenhuma alteração necessária.`
      : `Ciclo concluído: ${memoriesToArchive.length} memória(s) consolidada(s)/expirada(s), ${maintenance.contradictions.length} contradição(ões) sinalizada(s), ${proposedEntities.length + proposedRelations.length} atualização(ões) de grafo e ${proposedSkills.length} skill(s) proposta(s).`;

  return {
    record: {
      mode: params.mode,
      status: 'completed',
      experiencesReviewed: activeExperiences.length,
      memoriesConsolidated: memoriesToArchive.length,
      contradictionsDetected: maintenance.contradictions.length,
      graphUpdates: proposedEntities.length + proposedRelations.length,
      skillsProposed: proposedSkills.length,
      tokensUsed: Math.min(maxTokens, estimatedTokensUsed), // Deterministic local consolidation consumes zero paid/free model tokens!
      operationsCount: ops,
      durationMs,
      summary,
      changes,
      rollbackAvailable: changes.length > 0,
      rolledBack: false,
    },
    memoriesToArchive,
    contradictionPairs: maintenance.contradictions,
    proposedEntities,
    proposedRelations,
    proposedSkills,
  };
}

// ============================================================================
// 9. WORKFLOW ENGINE (DAG Validation + Zero Trust Permission Gate)
// ============================================================================

export function validateWorkflowGraph(nodes: WorkflowNode[]): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { valid: false, errors: ['O workflow deve conter ao menos um nó.'] };
  }

  const idSet = new Set<string>();
  for (const n of nodes) {
    if (!n.id || !n.label) errors.push('Todos os nós precisam de id e rótulo.');
    if (idSet.has(n.id)) errors.push(`ID de nó duplicado: ${n.id}.`);
    idSet.add(n.id);
  }

  if (!nodes.some((n) => n.kind === 'trigger')) {
    errors.push('O workflow precisa de ao menos um nó do tipo trigger.');
  }

  // Check missing targets & cycles via DFS
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    const nexts = n.nextIds || [];
    for (const target of nexts) {
      if (!idSet.has(target)) {
        errors.push(`Nó '${n.id}' aponta para destino inexistente '${target}'.`);
      }
    }
    adj.set(n.id, nexts);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const next of adj.get(id) || []) {
      if (hasCycle(next)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };

  for (const n of nodes) {
    if (hasCycle(n.id)) {
      errors.push(`Ciclo infinito detectado envolvendo o nó '${n.id}'.`);
      break;
    }
  }

  return { valid: errors.length === 0, errors };
}

export interface WorkflowPermissionCheckReport {
  allAllowed: boolean;
  nodeResults: Array<{
    nodeId: string;
    label: string;
    kind: WorkflowNode['kind'];
    status: 'ready' | 'allowed' | 'requires_approval' | 'denied';
    reason: string;
  }>;
}

/**
 * Evaluates EVERY tool_action node in a workflow using the exact Zero Trust Permission Engine.
 */
export function evaluateWorkflowPermissions(params: {
  workflow: Pick<WorkflowRecord, 'name' | 'nodes'>;
  emergencyStop: boolean;
  permissions: PermissionRecord[];
  policies: PolicyRecord[];
}): WorkflowPermissionCheckReport {
  const nodeResults: WorkflowPermissionCheckReport['nodeResults'] = [];
  let allAllowed = true;

  for (const node of params.workflow.nodes) {
    if (node.kind === 'approval') {
      nodeResults.push({
        nodeId: node.id,
        label: node.label,
        kind: node.kind,
        status: 'requires_approval',
        reason: 'Etapa explícita de aprovação humana configurada no workflow.',
      });
      allAllowed = false;
      continue;
    }

    if (node.kind !== 'tool_action') {
      nodeResults.push({
        nodeId: node.id,
        label: node.label,
        kind: node.kind,
        status: 'ready',
        reason: 'Nó interno de controle ou raciocínio pronto.',
      });
      continue;
    }

    const toolId = node.toolId || 'unknown';
    const operation = node.operation || 'execute';
    const evalRes = evaluateToolPermission({
      emergencyStop: params.emergencyStop,
      permissions: params.permissions,
      policies: params.policies,
      context: {
        toolId,
        operation,
        resource: node.configSummary || '*',
        purpose: `Workflow '${params.workflow.name}' -> nó '${node.label}'`,
        dataAccessed: node.configSummary || toolId,
        possibleEffects: `Execução automatizada do nó '${node.label}'`,
        dataDestination: toolId,
        riskLevel: operation.includes('send') || operation.includes('delete') ? 'high' : 'medium',
      },
    });

    if (evalRes.allowed) {
      nodeResults.push({
        nodeId: node.id,
        label: node.label,
        kind: node.kind,
        status: 'allowed',
        reason: evalRes.reason,
      });
    } else {
      allAllowed = false;
      nodeResults.push({
        nodeId: node.id,
        label: node.label,
        kind: node.kind,
        status: evalRes.deniedPermanently || params.emergencyStop ? 'denied' : 'requires_approval',
        reason: evalRes.reason,
      });
    }
  }

  return { allAllowed, nodeResults };
}

// ============================================================================
// 10. MULTI-AGENT DELEGATION BOUNDARY & BROWSER AGENT HONESTY MATRIX
// ============================================================================

/**
 * Ensures a delegated subagent NEVER exceeds owner-granted permissions.
 * Returns the strict intersection of active owner permissions and subagent's allowed tool IDs.
 */
export function intersectSubagentPermissions(
  ownerPermissions: PermissionRecord[],
  subagentAllowedTools: string[] | undefined
): PermissionRecord[] {
  const activeOwnerPerms = ownerPermissions.filter((p) => p.active);
  if (!subagentAllowedTools || subagentAllowedTools.length === 0) {
    // By default, read-only / zero extra privilege unless explicitly listed
    return [];
  }
  const allowSet = new Set(subagentAllowedTools.map((t) => t.toLowerCase()));
  return activeOwnerPerms.filter(
    (p) =>
      allowSet.has(p.toolId.toLowerCase()) ||
      allowSet.has(`${p.toolId}:${p.operation}`.toLowerCase())
  );
}

export const BROWSER_AGENT_CAPABILITIES = [
  {
    capability: 'Pesquisa Web com Fontes Verificáveis (Google Search Grounding)',
    status: 'native' as const,
    details: 'Executada via Gemini Google Search Grounding com extração real de citações URL, separando fatos de inferências.',
  },
  {
    capability: 'Validação SSRF e Leitura Segura de Endpoints HTTPS',
    status: 'native' as const,
    details: 'O backend bloqueia IPs privados/loopback/metadata (169.254.169.254) e consulta APIs autorizadas.',
  },
  {
    capability: 'Navegação Interativa (Cliques, Formulários, Sessões Autenticadas)',
    status: 'external_runtime' as const,
    details: 'Exige servidor MCP externo autorizado com Playwright/Chromium isolado. O EPOCH nunca simula cliques ou preenchimentos fictícios.',
  },
  {
    capability: 'Captura de Dados Sensíveis / Login Automático em Sites de Terceiros',
    status: 'blocked_by_policy' as const,
    details: 'Desativado por segurança Zero Trust; credenciais de terceiros nunca são enviadas ao modelo nem automatizadas sem autorização explícita.',
  },
];

// ============================================================================
// 11. RESEARCH REPORT PARSING HELPER (Honest Fact vs Inference Separation)
// ============================================================================

export function sanitizeResearchReport(
  query: string,
  rawParsed: Record<string, unknown>,
  realUrlCitations: Array<{ title: string; url: string }>
): ResearchReport {
  const validUrlSet = new Set(realUrlCitations.map((r) => r.url));
  const rawFindings = Array.isArray(rawParsed.findings)
    ? (rawParsed.findings as Array<Record<string, unknown>>)
    : [];

  const findings: ResearchFinding[] = rawFindings.slice(0, 12).map((f) => {
    const rawKind = String(f.kind || 'inference');
    const kind: ResearchFinding['kind'] =
      rawKind === 'fact' || rawKind === 'inference' || rawKind === 'opinion' || rawKind === 'hypothesis'
        ? rawKind
        : 'inference';

    const candidateUrl = typeof f.sourceUrl === 'string' ? f.sourceUrl : undefined;
    // Never allow fabricated URLs: only keep URLs actually present in real grounding citations
    const verifiedUrl = candidateUrl && validUrlSet.has(candidateUrl) ? candidateUrl : undefined;
    const matchedCitation = verifiedUrl
      ? realUrlCitations.find((c) => c.url === verifiedUrl)
      : undefined;

    return {
      claim: String(f.claim || '').slice(0, 500),
      // Downgrade unverified 'fact' claims when grounded search returned no supporting URL
      kind: kind === 'fact' && realUrlCitations.length === 0 ? 'hypothesis' : kind,
      evidence: String(f.evidence || 'Sem evidência adicional registrada.').slice(0, 500),
      sourceUrl: verifiedUrl,
      sourceTitle: matchedCitation?.title,
    };
  });

  const contradictions = Array.isArray(rawParsed.contradictions)
    ? rawParsed.contradictions.map((c) => String(c).slice(0, 300)).slice(0, 6)
    : [];

  return {
    query: query.slice(0, 400),
    generatedAt: new Date().toISOString(),
    strategy: String(rawParsed.strategy || 'Pesquisa estruturada com verificação de fontes').slice(0, 300),
    summary: String(rawParsed.summary || 'Pesquisa concluída.').slice(0, 2000),
    findings,
    contradictions,
    references: realUrlCitations.slice(0, 12),
    groundedWithSearch: realUrlCitations.length > 0,
  };
}

// ============================================================================
// 12. PHASE IV — BEHAVIORAL INTELLIGENCE, PERSONALITY & PROACTIVITY GATE
// ============================================================================

export type InteractionMode = 'casual' | 'simple_query' | 'operational' | 'complex_plan';

const CASUAL_PHRASE =
  '(?:oi|ol[aá]|hey|hi|hello|bom dia|boa tarde|boa noite|tudo bem|tudo certo|e a[ií]|valeu|obrigad[oa]|ok|certo|beleza|perfeito|entendi|show|legal|tchau|at[eé] mais)';
const CASUAL_ONLY_RX = new RegExp(`^${CASUAL_PHRASE}(?:[\\s,!]+${CASUAL_PHRASE}){0,2}[!?.,\\s]*$`, 'i');

const OPERATIONAL_HINTS_RX =
  /\b(envi[ae]|agend[ae]|cri[ae]|busqu?e|pesquis[ae]|list[ae]|verifiqu?e|confer[ia]|e-?mail|gmail|calendar|agenda|drive|docs|sheets|planilha|tarefa|task|workflow|mcp|arquivo|documento|relat[oó]rio|lembr[ae]|salve|memoriz)\b/i;

const COMPLEX_PLAN_RX =
  /\b(planej[ae]|estrutur[ae]|etapas|passo a passo|roadmap|cronograma|auditoria|compar[ae]|analis[ae] completa|migra[çc][aã]o|arquitetura|estrat[eé]gia)\b/i;

/**
 * Classifies interaction intent so casual conversations skip heavy memory/KG dumps
 * and unnecessary planning overhead while operational/complex tasks receive full context.
 */
export function classifyInteractionMode(prompt: string): InteractionMode {
  const trimmed = String(prompt || '').trim();
  if (!trimmed) return 'casual';
  if (trimmed.length <= 42 && CASUAL_ONLY_RX.test(trimmed)) {
    return 'casual';
  }
  if (COMPLEX_PLAN_RX.test(trimmed) || trimmed.length >= 260) {
    return 'complex_plan';
  }
  if (OPERATIONAL_HINTS_RX.test(trimmed)) {
    return 'operational';
  }
  return 'simple_query';
}

export interface InteractionStyleConfig {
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

export const DEFAULT_INTERACTION_STYLE: InteractionStyleConfig = {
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

/**
 * Compiles owner-controlled interaction style directives.
 * Strictly affects tone/formatting — NEVER overrides Zero Trust security, truthfulness, or permissions,
 * and explicitly prohibits artificial emotions or simulated consciousness.
 */
export function buildInteractionStyleDirectives(
  raw?: Partial<InteractionStyleConfig>
): string {
  const cfg: InteractionStyleConfig = { ...DEFAULT_INTERACTION_STYLE, ...(raw || {}) };
  return [
    '--- Estilo de Interação Configurado pelo Proprietário ---',
    `- Formalidade: ${cfg.formality} | Objetividade: ${cfg.objectivity} | Profundidade: ${cfg.depth}`,
    `- Vocabulário: ${cfg.vocabulary} | Estilo: ${cfg.communicationStyle} | Organização: ${cfg.organizationStyle}`,
    `- Nível de detalhe: ${cfg.detailLevel} | Sugestões: ${cfg.suggestionFrequency} | Proatividade: ${cfg.proactivity}`,
    `- Comportamento diante de erros: ${cfg.errorBehavior}`,
    '- Limite inviolável: este estilo ajusta apenas comunicação e apresentação; NUNCA reduz segurança, veracidade ou permissões Zero Trust, e NUNCA simula sentimentos, amizade artificial ou consciência.',
  ].join('\n');
}

export interface ProactivityGateInput {
  emergencyStop: boolean;
  proactivityEnabled: boolean;
  inQuietHours: boolean;
  quotaNearLimit: boolean;
  relevanceScore: number; // 0..1
  urgency: 'low' | 'medium' | 'high' | 'critical';
  recentProactiveAlertsLastHour: number;
  hasPermissionToAct: boolean;
}

/**
 * Proactivity Precision Gate (Section 7):
 * Evaluates relevance, urgency, quiet hours, quota, and permissions.
 * Silence ('silent') is explicitly treated as a first-class, healthy operational decision.
 */
export function evaluateProactivityDecision(input: ProactivityGateInput): {
  action: 'silent' | 'suggest' | 'act_within_permissions';
  reason: string;
} {
  if (input.emergencyStop) {
    return { action: 'silent', reason: 'Silêncio obrigatório: interruptor de emergência ativo.' };
  }
  if (!input.proactivityEnabled && input.urgency !== 'critical') {
    return { action: 'silent', reason: 'Silêncio respeitado: proatividade desativada pelo proprietário.' };
  }
  if (input.inQuietHours && input.urgency !== 'critical') {
    return { action: 'silent', reason: 'Silêncio respeitado: dentro do horário de silêncio configurado.' };
  }
  if (input.quotaNearLimit && input.urgency !== 'critical') {
    return { action: 'silent', reason: 'Silêncio econômico: cotas gratuitas próximas do limite.' };
  }
  if (input.recentProactiveAlertsLastHour >= 3 && input.urgency !== 'critical') {
    return { action: 'silent', reason: 'Silêncio anti-ruído: limite recente de notificações proativas atingido.' };
  }
  if (input.relevanceScore < 0.65 && (input.urgency === 'low' || input.urgency === 'medium')) {
    return { action: 'silent', reason: 'Silêncio por baixa relevância: sem necessidade de interromper o proprietário.' };
  }
  if (input.hasPermissionToAct && input.relevanceScore >= 0.8 && (input.urgency === 'high' || input.urgency === 'critical')) {
    return {
      action: 'act_within_permissions',
      reason: 'Alta relevância/urgência com permissão explícita ativa.',
    };
  }
  return {
    action: 'suggest',
    reason: 'Evento relevante sem permissão autônoma ampla: apresentar sugestão objetiva ao proprietário.',
  };
}

/**
 * Audits Knowledge Graph relation integrity (orphan endpoints or self-loops) and oversized/low-value memories.
 */
export function auditKnowledgeQuality(params: {
  memories: MemoryRecord[];
  kgEntities: KgEntityRecord[];
  kgRelations: KgRelationRecord[];
}): {
  oversizedMemoryIds: string[];
  lowConfidenceUnconfirmedIds: string[];
  inconsistentRelationIds: string[];
} {
  const oversizedMemoryIds: string[] = [];
  const lowConfidenceUnconfirmedIds: string[] = [];

  for (const m of params.memories) {
    if (m.archived) continue;
    if ((m.content || '').length > 1800) {
      oversizedMemoryIds.push(m.id);
    }
    if (!m.confirmed && (m.confidence ?? 0.5) < 0.45 && (m.relevance ?? 0.5) < 0.5) {
      lowConfidenceUnconfirmedIds.push(m.id);
    }
  }

  const entityIds = new Set(params.kgEntities.map((e) => e.id));
  const inconsistentRelationIds: string[] = [];
  for (const r of params.kgRelations) {
    if (
      r.sourceEntityId === r.targetEntityId ||
      !entityIds.has(r.sourceEntityId) ||
      !entityIds.has(r.targetEntityId)
    ) {
      inconsistentRelationIds.push(r.id);
    }
  }

  return { oversizedMemoryIds, lowConfidenceUnconfirmedIds, inconsistentRelationIds };
}
