import type { MemoryCategory, MemoryRecord, PlanStep } from '../../src/types/epoch';

// ============================================================================
// 1. PLANNER ENGINE — DAG Dependencies, Parallelism, Checkpoints & Backoff
// ============================================================================

export function detectPlanCycles(steps: PlanStep[]): string[] | null {
  const stepMap = new Map(steps.map((s) => [s.id, s]));
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function dfs(id: string, trail: string[]): string[] | null {
    if (visiting.has(id)) return [...trail, id];
    if (visited.has(id)) return null;
    visiting.add(id);
    const step = stepMap.get(id);
    if (step) {
      for (const dep of step.dependsOn) {
        if (stepMap.has(dep)) {
          const cycle = dfs(dep, [...trail, id]);
          if (cycle) return cycle;
        }
      }
    }
    visiting.delete(id);
    visited.add(id);
    return null;
  }

  for (const step of steps) {
    const cycle = dfs(step.id, []);
    if (cycle) return cycle;
  }
  return null;
}

/**
 * Returns the next batch of steps whose dependencies are all completed (supports parallel execution).
 */
export function getReadyPlanSteps(steps: PlanStep[]): PlanStep[] {
  const completedIds = new Set(
    steps.filter((s) => s.status === 'completed').map((s) => s.id)
  );
  return steps.filter(
    (s) =>
      s.status === 'pending' &&
      s.dependsOn.every((depId) => completedIds.has(depId))
  );
}

export function calculateBackoffMs(attempt: number, baseMs = 2000, maxMs = 300_000): number {
  const safeAttempt = Math.max(0, Math.min(attempt, 12));
  return Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
}

// ============================================================================
// 2. MEMORY ENGINE — Hermes-Inspired Retrieval, Deduplication & Conflict Check
// ============================================================================

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3)
  );
}

export function jaccardSimilarity(a: string, b: string): number {
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length === 0 || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Retrieves ONLY the top-K contextually relevant memories for the current task (never sends all memories).
 */
export function selectRelevantMemories(
  query: string,
  memories: MemoryRecord[],
  options: { maxItems?: number; maxChars?: number; categories?: MemoryCategory[] } = {}
): Array<MemoryRecord & { score: number }> {
  const maxItems = options.maxItems ?? 6;
  const maxChars = options.maxChars ?? 3600;
  const allowedCats = options.categories ? new Set(options.categories) : null;

  const hasQuery = query.trim().length > 0;
  const scored = memories
    .filter((m) => !allowedCats || allowedCats.has(m.category))
    .map((m) => {
      const lexical = jaccardSimilarity(query, `${m.title} ${m.content} ${(m.tags || []).join(' ')}`);
      const confirmedBoost = m.confirmed ? 0.15 : 0;
      const score = Number((lexical * 0.6 + m.relevance * 0.25 + m.confidence * 0.15 + confirmedBoost).toFixed(4));
      return { ...m, lexical, score };
    })
    .filter((m) => (!hasQuery || m.lexical > 0) && m.score >= 0.18)
    .sort((a, b) => b.score - a.score)
    .map(({ lexical: _lexical, ...rest }) => rest);

  const selected: Array<MemoryRecord & { score: number }> = [];
  let charBudget = 0;
  for (const item of scored) {
    if (selected.length >= maxItems) break;
    const len = item.title.length + item.content.length;
    if (charBudget + len > maxChars && selected.length > 0) continue;
    selected.push(item);
    charBudget += len;
  }
  return selected;
}

/**
 * Detects duplicate or potentially conflicting memory entries before insertion.
 */
export function analyzeMemoryCandidate(
  candidate: { title: string; content: string; category: MemoryCategory },
  existing: MemoryRecord[]
): {
  duplicateOfId: string | null;
  conflictWithId: string | null;
  similarity: number;
} {
  let bestSim = 0;
  let duplicateOfId: string | null = null;
  let conflictWithId: string | null = null;

  const negationRx = /\b(não|nao|nunca|jamais|not|never|avoid|evitar|odeio|hate|desativar|disable)\b/i;
  const candidateNeg = negationRx.test(candidate.content);

  for (const mem of existing) {
    if (mem.category !== candidate.category) continue;
    const titleSim = jaccardSimilarity(candidate.title, mem.title);
    const bodySim = jaccardSimilarity(candidate.content, mem.content);
    const combined = titleSim * 0.45 + bodySim * 0.55;

    if (combined > bestSim) {
      bestSim = combined;
      if (combined >= 0.78) {
        duplicateOfId = mem.id;
      } else if (titleSim >= 0.5 && candidateNeg !== negationRx.test(mem.content)) {
        conflictWithId = mem.id;
      }
    }
  }

  return { duplicateOfId, conflictWithId, similarity: Number(bestSim.toFixed(3)) };
}

// ============================================================================
// 3. SKILL ENGINE — SKILL.md Parser, Validator & Executable Code Detection
// ============================================================================

export interface ParsedSkillMd {
  valid: boolean;
  errors: string[];
  name: string;
  slug: string;
  description: string;
  kind: 'instruction' | 'workflow' | 'executable';
  requiredPermissions: string[];
  hasExecutableBlocks: boolean;
}

export function parseAndValidateSkillMd(markdown: string): ParsedSkillMd {
  const errors: string[] = [];
  const trimmed = markdown.trim();
  if (!trimmed) {
    return {
      valid: false,
      errors: ['Conteúdo SKILL.md vazio.'],
      name: '',
      slug: '',
      description: '',
      kind: 'instruction',
      requiredPermissions: [],
      hasExecutableBlocks: false,
    };
  }

  let name = '';
  let description = '';
  const requiredPermissions: string[] = [];

  const fmMatch = /^---\s*\n([\s\S]*?)\n---/.exec(trimmed);
  if (fmMatch) {
    const fm = fmMatch[1];
    const nameM = /^name:\s*["']?(.+?)["']?\s*$/m.exec(fm);
    const descM = /^description:\s*["']?(.+?)["']?\s*$/m.exec(fm);
    const permsM = /^permissions:\s*\[([^\]]*)\]\s*$/m.exec(fm);
    if (nameM) name = nameM[1].trim();
    if (descM) description = descM[1].trim();
    if (permsM) {
      permsM[1]
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean)
        .forEach((p) => requiredPermissions.push(p));
    } else {
      // Support multi-line YAML permissions list
      const multiPermsM = /^permissions:\s*\n((?:\s*-\s*.+\n?)+)/m.exec(fm);
      if (multiPermsM) {
        multiPermsM[1]
          .split('\n')
          .map((line) => line.replace(/^\s*-\s*/, '').trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean)
          .forEach((p) => requiredPermissions.push(p));
      }
    }
  } else {
    const h1 = /^#\s+(.+)$/m.exec(trimmed);
    if (h1) name = h1[1].trim();
    errors.push('Frontmatter YAML (--- name / description ---) recomendado para compatibilidade plena com SKILL.md.');
  }

  if (!name) errors.push('Nome da skill não encontrado (defina `name:` no frontmatter ou `# Título`).');
  if (!description) {
    const firstPara = trimmed
      .replace(/^---[\s\S]*?---/, '')
      .replace(/^#.*$/gm, '')
      .trim()
      .split(/\n\s*\n/)[0];
    description = (firstPara || '').slice(0, 240);
  }

  const slug = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64) || 'custom-skill';

  const hasExecutableBlocks = /```(bash|sh|shell|python|py|js|javascript|ts|typescript)\b/i.test(trimmed);
  const hasWorkflowMarkers = /\b(passo\s*1|step\s*1|workflow|fluxo|depend[eê]ncia)\b/i.test(trimmed);

  const kind: 'instruction' | 'workflow' | 'executable' = hasExecutableBlocks
    ? 'executable'
    : hasWorkflowMarkers
      ? 'workflow'
      : 'instruction';

  const warnings = errors.filter((e) => e.includes('recomendado'));
  const fatalErrors = errors.filter((e) => !e.includes('recomendado'));
  return {
    valid: fatalErrors.length === 0,
    errors: [...fatalErrors, ...warnings],
    name,
    slug,
    description: description || 'Skill personalizada EPOCH.',
    kind,
    requiredPermissions,
    hasExecutableBlocks,
  };
}

// ============================================================================
// 4. OPENCODE COMPATIBILITY ENGINE — opencode.jsonc & Compatibility Matrix
// ============================================================================

export function stripJsonComments(input: string): string {
  let result = '';
  let inString = false;
  let escaped = false;
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      result += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      result += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    result += ch;
    i += 1;
  }
  // Strip trailing commas before } or ] ONLY outside quoted JSON strings
  let out = '';
  let outInString = false;
  let outEscaped = false;
  for (let j = 0; j < result.length; j += 1) {
    const ch = result[j];
    if (outInString) {
      out += ch;
      if (outEscaped) outEscaped = false;
      else if (ch === '\\') outEscaped = true;
      else if (ch === '"') outInString = false;
      continue;
    }
    if (ch === '"') {
      outInString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < result.length && /\s/.test(result[k])) k += 1;
      if (result[k] === '}' || result[k] === ']') continue;
    }
    out += ch;
  }
  return out;
}

export interface ParsedOpenCodeConfig {
  ok: boolean;
  error?: string;
  model?: string;
  instructions: string[];
  mcpServers: Array<{
    name: string;
    transport: 'streamable_http' | 'stdio_unavailable';
    endpointUrl: string;
  }>;
  agents: Array<{
    name: string;
    description: string;
    model?: string;
    prompt?: string;
  }>;
}

export function parseOpenCodeJsonc(raw: string): ParsedOpenCodeConfig {
  try {
    const clean = stripJsonComments(raw);
    const parsed = JSON.parse(clean) as Record<string, unknown>;
    const instructions = Array.isArray(parsed.instructions)
      ? parsed.instructions.filter((x): x is string => typeof x === 'string')
      : [];

    const mcpServers: ParsedOpenCodeConfig['mcpServers'] = [];
    if (parsed.mcp && typeof parsed.mcp === 'object') {
      for (const [name, cfg] of Object.entries(parsed.mcp as Record<string, Record<string, unknown>>)) {
        if (cfg.type === 'remote' && typeof cfg.url === 'string') {
          mcpServers.push({ name, transport: 'streamable_http', endpointUrl: cfg.url });
        } else if (cfg.type === 'local' || Array.isArray(cfg.command)) {
          mcpServers.push({
            name,
            transport: 'stdio_unavailable',
            endpointUrl: Array.isArray(cfg.command) ? `stdio://${cfg.command.join(' ')}` : 'stdio://local',
          });
        }
      }
    }

    const agents: ParsedOpenCodeConfig['agents'] = [];
    if (parsed.agent && typeof parsed.agent === 'object') {
      for (const [name, cfg] of Object.entries(parsed.agent as Record<string, Record<string, unknown>>)) {
        agents.push({
          name,
          description: typeof cfg.description === 'string' ? cfg.description : 'Agente importado do OpenCode',
          model: typeof cfg.model === 'string' ? cfg.model : undefined,
          prompt: typeof cfg.prompt === 'string' ? cfg.prompt : undefined,
        });
      }
    }

    return {
      ok: true,
      model: typeof parsed.model === 'string' ? parsed.model : undefined,
      instructions,
      mcpServers,
      agents,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao analisar opencode.jsonc.',
      instructions: [],
      mcpServers: [],
      agents: [],
    };
  }
}

export interface OpenCodeCompatibilityItem {
  feature: string;
  status: 'native' | 'partial' | 'adapted' | 'external_runtime' | 'not_implemented';
  notes: string;
}

export const OPENCODE_COMPATIBILITY_MATRIX: OpenCodeCompatibilityItem[] = [
  {
    feature: 'AGENTS.md (instruções persistentes)',
    status: 'native',
    notes: 'Carregado diretamente no contexto do Agent Core e editável no painel Agentes.',
  },
  {
    feature: 'SKILL.md (habilidades reutilizáveis)',
    status: 'native',
    notes: 'Parser de frontmatter YAML, versionamento, rollback e validação Zero Trust.',
  },
  {
    feature: 'opencode.json / opencode.jsonc (importação/exportação)',
    status: 'native',
    notes: 'Suporte a comentários JSONC, agentes personalizados, instruções e servidores MCP remotos.',
  },
  {
    feature: 'Agentes personalizados, subagentes e comandos',
    status: 'native',
    notes: 'Armazenados no Firestore com roteamento de modelo e restrições de ferramentas.',
  },
  {
    feature: 'Servidores MCP remotos (Streamable HTTP)',
    status: 'native',
    notes: 'Descoberta real de ferramentas/recursos/prompts via JSON-RPC 2.0 com proteção SSRF.',
  },
  {
    feature: 'Provedores compatíveis com OpenAI / Anthropic / Ollama',
    status: 'adapted',
    notes: 'Roteamento server-side com chaves gerenciadas no cofre criptografado AES-256-GCM (.epoch-vault/) ou variáveis de ambiente.',
  },
  {
    feature: 'Instância remota do OpenCode Server',
    status: 'partial',
    notes: 'Importação/exportação de configurações disponível; proxy de sessão remota requer endpoint HTTPS autenticado.',
  },
  {
    feature: 'Servidores MCP locais via stdio',
    status: 'external_runtime',
    notes: 'Indisponível em Cloud Run web serverless; requer runtime isolado externo autorizado.',
  },
  {
    feature: 'Plugins nativos com acesso ao sistema de arquivos do host',
    status: 'not_implemented',
    notes: 'Bloqueado por segurança Zero Trust na arquitetura 100% web sem instalação local.',
  },
];

// ============================================================================
// 5. HEARTBEAT IDEMPOTENCY, QUIET HOURS & DISTRIBUTED LOCK LOGIC
// ============================================================================

export function isWithinQuietHours(
  now: Date,
  start?: string,
  end?: string,
  timezone?: string
): boolean {
  if (!start || !end) return false;
  const parse = (v: string) => {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v.trim());
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  const s = parse(start);
  const e = parse(end);
  if (s === null || e === null) return false;
  let cur = now.getHours() * 60 + now.getMinutes();
  if (timezone) {
    try {
      const formatted = new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(now);
      const m = /^(\d{2}):(\d{2})$/.exec(formatted);
      if (m) cur = Number(m[1]) * 60 + Number(m[2]);
    } catch {
      // fallback to local clock
    }
  }
  return s <= e ? cur >= s && cur <= e : cur >= s || cur <= e;
}

export class HeartbeatCoordinator {
  private activeLockUntil = 0;
  private processedKeys = new Map<string, number>();

  acquireLock(idempotencyKey: string, ttlMs = 240_000, nowMs = Date.now()): {
    acquired: boolean;
    reason?: string;
  } {
    // Prune expired idempotency keys
    for (const [k, exp] of this.processedKeys.entries()) {
      if (nowMs > exp) this.processedKeys.delete(k);
    }

    if (this.processedKeys.has(idempotencyKey)) {
      return { acquired: false, reason: 'Execução duplicada ignorada (idempotência).' };
    }

    if (nowMs < this.activeLockUntil) {
      return { acquired: false, reason: 'Ciclo de heartbeat já em andamento (lock ativo).' };
    }

    this.activeLockUntil = nowMs + ttlMs;
    this.processedKeys.set(idempotencyKey, nowMs + Math.max(ttlMs, 600_000));
    return { acquired: true };
  }

  releaseLock() {
    this.activeLockUntil = 0;
  }
}

export function buildAppsScriptSnippet(appUrl: string): string {
  const safeBase = (appUrl || 'https://your-epoch-service.run.app').replace(/\/$/, '');
  return `// Google Apps Script — EPOCH Heartbeat (Gratuito, gatilho a cada 5 minutos)
// Configure EPOCH_HEARTBEAT_SECRET nas Propriedades do Script (Project Settings > Script Properties).

function epochHeartbeat() {
  const props = PropertiesService.getScriptProperties();
  const secret = props.getProperty('EPOCH_HEARTBEAT_SECRET');
  if (!secret) {
    throw new Error('Defina EPOCH_HEARTBEAT_SECRET nas Propriedades do Script.');
  }

  const slotKey = 'hb-' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd-HHmm');
  const response = UrlFetchApp.fetch('${safeBase}/api/internal/heartbeat', {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: {
      'X-Epoch-Heartbeat-Secret': secret,
      'X-Idempotency-Key': slotKey
    },
    payload: JSON.stringify({
      trigger: 'google_apps_script',
      triggeredAt: new Date().toISOString()
    })
  });

  Logger.log('EPOCH Heartbeat [' + response.getResponseCode() + ']: ' + response.getContentText());
}

function installFiveMinuteTrigger() {
  ScriptApp.newTrigger('epochHeartbeat').timeBased().everyMinutes(5).create();
}`;
}
