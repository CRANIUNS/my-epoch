import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  History,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AgentProfileRecord,
  MemoryCategory,
  MemoryRecord,
  SkillRecord,
  SkillVersionRecord,
  UserSettingsRecord,
} from '../types/epoch';
import { embedMemoryTexts } from '../services/apiClient';

const MEMORY_CATEGORIES: Array<{ id: MemoryCategory; label: string; desc: string }> = [
  { id: 'episodic', label: 'Episódica', desc: 'Conversas, experiências, eventos e resultados' },
  { id: 'semantic', label: 'Semântica', desc: 'Conhecimentos, preferências e projetos ativos' },
  { id: 'procedural', label: 'Procedural', desc: 'Métodos e estratégias bem-sucedidas' },
  { id: 'operational', label: 'Operacional', desc: 'Planos, pendências e checkpoints' },
  { id: 'reflective', label: 'Reflexiva', desc: 'Erros anteriores, soluções e melhorias' },
  { id: 'preference', label: 'Preferência', desc: 'Preferências e hábitos declarados pelo proprietário' },
  { id: 'relational', label: 'Relacional', desc: 'Relações entre pessoas, projetos, empresas e ferramentas' },
  { id: 'prospective', label: 'Prospectiva', desc: 'Lembretes futuros, intenções e compromissos' },
  { id: 'contextual', label: 'Contextual', desc: 'Contexto atual de trabalho, foco e restrições' },
];

function cosine(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const d = Math.sqrt(na) * Math.sqrt(nb);
  return d === 0 ? 0 : dot / d;
}

// ============================================================================
// MEMORY VIEW (Hermes-Inspired Persistent Memory)
// ============================================================================

interface MemoryProps {
  memories: MemoryRecord[];
  settings: UserSettingsRecord | null;
  onCreateMemory: (input: {
    category: MemoryCategory;
    title: string;
    content: string;
    origin: string;
    evidence?: string;
    confirmed: boolean;
    sensitivity: MemoryRecord['sensitivity'];
    retentionPolicy: MemoryRecord['retentionPolicy'];
  }) => Promise<void>;
  onUpdateMemory: (id: string, patch: Partial<MemoryRecord>) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  onUpdateAutoCategories: (cats: MemoryCategory[]) => Promise<void>;
}

export const MemoryView: React.FC<MemoryProps> = ({
  memories,
  settings,
  onCreateMemory,
  onUpdateMemory,
  onDeleteMemory,
  onUpdateAutoCategories,
}) => {
  const [filterCat, setFilterCat] = useState<'all' | MemoryCategory>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [semanticOrder, setSemanticOrder] = useState<Record<string, number> | null>(null);
  const [searchingSem, setSearchingSem] = useState(false);

  const [category, setCategory] = useState<MemoryCategory>('semantic');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [evidence, setEvidence] = useState('');
  const [sensitivity, setSensitivity] = useState<MemoryRecord['sensitivity']>('low');
  const [retentionPolicy, setRetentionPolicy] = useState<MemoryRecord['retentionPolicy']>('permanent');
  const [notice, setNotice] = useState<string | null>(null);

  const autoCats = settings?.memoryAutoCategories || ['episodic', 'operational'];

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    await onCreateMemory({
      category,
      title: title.trim(),
      content: content.trim(),
      origin: 'manual_owner',
      evidence: evidence.trim() || undefined,
      confirmed: true,
      sensitivity,
      retentionPolicy,
    });
    setTitle('');
    setContent('');
    setEvidence('');
    setNotice('Memória confirmada salva no Firestore.');
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const list = Array.isArray(parsed) ? parsed : [];
      const validCats = new Set(MEMORY_CATEGORIES.map((c) => c.id));
      let imported = 0;
      for (const item of list.slice(0, 30)) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const t = String(rec.title || '').trim();
        const c = String(rec.content || '').trim();
        if (!t || !c) continue;
        const cat = validCats.has(String(rec.category) as MemoryCategory)
          ? (String(rec.category) as MemoryCategory)
          : 'semantic';
        await onCreateMemory({
          category: cat,
          title: t.slice(0, 160),
          content: c.slice(0, 4000),
          origin: 'json_import',
          evidence: typeof rec.evidence === 'string' ? rec.evidence.slice(0, 500) : 'Importado via JSON',
          confirmed: Boolean(rec.confirmed),
          sensitivity:
            rec.sensitivity === 'medium' || rec.sensitivity === 'high' ? rec.sensitivity : 'low',
          retentionPolicy:
            rec.retentionPolicy === 'session' || rec.retentionPolicy === '30d' || rec.retentionPolicy === '1y'
              ? rec.retentionPolicy
              : 'permanent',
        });
        imported += 1;
      }
      setNotice(`${imported} memória(s) importada(s) do JSON com sucesso.`);
    } catch {
      setNotice('Falha ao importar JSON de memórias. Verifique se o arquivo é uma lista JSON válida.');
    }
    e.target.value = '';
  };

  const handleSemanticSearch = async () => {
    if (!searchText.trim() || memories.length === 0) return;
    setSearchingSem(true);
    setNotice(null);
    try {
      const pool = filterCat === 'all' ? memories.filter((m) => !m.archived) : memories.filter((m) => !m.archived && m.category === filterCat);
      const subset = pool.slice(0, 15);
      const vectors = await embedMemoryTexts([
        searchText.trim(),
        ...subset.map((m) => `${m.title}. ${m.content}`),
      ]);
      const qVec = vectors[0] || [];
      const scores: Record<string, number> = {};
      subset.forEach((m, idx) => {
        scores[m.id] = cosine(qVec, vectors[idx + 1] || []);
      });
      setSemanticOrder(scores);
      setNotice(
        pool.length > subset.length
          ? `Busca semântica aplicada às ${subset.length} memórias mais recentes de ${pool.length} (filtre por categoria para refinar).`
          : `Busca semântica executada em ${subset.length} memória(s) via Gemini Embedding.`
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Falha na busca semântica.');
    } finally {
      setSearchingSem(false);
    }
  };

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(memories, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'epoch-memories.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const visible = memories
    .filter((m) => (showArchived ? true : !m.archived))
    .filter((m) => filterCat === 'all' || m.category === filterCat)
    .filter((m) => {
      if (!searchText.trim() || semanticOrder) return true;
      const q = searchText.toLowerCase();
      return m.title.toLowerCase().includes(q) || m.content.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      if (!semanticOrder) return 0;
      return (semanticOrder[b.id] || 0) - (semanticOrder[a.id] || 0);
    });

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <div>
          <h2 className="font-display text-xl font-semibold">Sistema de memória persistente (8 categorias)</h2>
          <p className="text-xs text-neutral-500 mt-1">
            Recuperação híbrida seletiva (textual, semântica, grafo e temporal). Inferências nunca são tratadas como fatos confirmados sem validação.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium cursor-pointer">
            <span>Importar JSON</span>
            <input type="file" accept="application/json" onChange={handleImportJson} className="hidden" />
          </label>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar JSON
          </button>
        </div>
      </div>

      {/* Category auto-formation policy */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4 space-y-2">
        <div className="text-xs font-medium">
          Formação automática autorizada por categoria (as demais exigem aprovação explícita):
        </div>
        <div className="flex flex-wrap gap-4 text-xs pt-1">
          {MEMORY_CATEGORIES.map((c) => {
            const checked = autoCats.includes(c.id);
            return (
              <label key={c.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => {
                    const next = checked
                      ? autoCats.filter((x) => x !== c.id)
                      : [...autoCats, c.id];
                    void onUpdateAutoCategories(next);
                  }}
                />
                <span>{c.label}</span>
              </label>
            );
          })}
        </div>
      </div>

      {/* Add Memory Form */}
      <form
        onSubmit={handleAdd}
        className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3"
      >
        <h3 className="font-display text-sm font-semibold">Registrar memória confirmada</h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as MemoryCategory)}
            aria-label="Categoria da memória"
            className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
          >
            {MEMORY_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Título conciso"
            className="sm:col-span-1 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
          />
          <select
            value={sensitivity}
            onChange={(e) => setSensitivity(e.target.value as MemoryRecord['sensitivity'])}
            aria-label="Sensibilidade"
            className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
          >
            <option value="low">Sensibilidade baixa</option>
            <option value="medium">Sensibilidade média</option>
            <option value="high">Sensibilidade alta</option>
          </select>
          <select
            value={retentionPolicy}
            onChange={(e) => setRetentionPolicy(e.target.value as MemoryRecord['retentionPolicy'])}
            aria-label="Retenção"
            className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
          >
            <option value="permanent">Retenção permanente</option>
            <option value="1y">1 ano</option>
            <option value="30d">30 dias</option>
            <option value="session">Apenas sessão</option>
          </select>
        </div>
        <textarea
          rows={2}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Informação, preferência, método, relação ou compromisso prospectivo..."
          className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm outline-none"
        />
        <input
          type="text"
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
          placeholder="Evidência ou fonte de suporte (opcional)"
          className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-1.5 text-xs outline-none"
        />
        <div className="flex items-center justify-between gap-3">
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            Salvar memória
          </button>
          <label className="inline-flex items-center gap-1.5 text-xs text-neutral-500 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            <span>Exibir memórias arquivadas</span>
          </label>
        </div>
      </form>

      {/* Search + Category filter */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
              setSemanticOrder(null);
            }}
            placeholder="Buscar memórias por texto ou significado..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] text-xs outline-none"
          />
        </div>
        <button
          type="button"
          onClick={handleSemanticSearch}
          disabled={searchingSem || !searchText.trim()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium disabled:opacity-40"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {searchingSem ? 'Buscando...' : 'Busca semântica (Embedding 2)'}
        </button>
        <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900">
          <button
            type="button"
            onClick={() => setFilterCat('all')}
            className={`px-2.5 py-1 text-xs rounded-md ${
              filterCat === 'all' ? 'bg-white dark:bg-neutral-800 font-medium' : 'text-neutral-500'
            }`}
          >
            Todas ({memories.length})
          </button>
          {MEMORY_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setFilterCat(c.id)}
              className={`px-2.5 py-1 text-xs rounded-md ${
                filterCat === c.id ? 'bg-white dark:bg-neutral-800 font-medium' : 'text-neutral-500'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {notice && <p className="text-xs text-neutral-600 dark:text-neutral-400">{notice}</p>}

      {visible.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-8 text-center text-xs text-neutral-500">
          Nenhuma memória encontrada para este filtro.
        </div>
      ) : (
        <div className="divide-y divide-neutral-200 dark:divide-neutral-800 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]">
          {visible.map((m) => (
            <div key={m.id} className="p-4 flex items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="text-sm font-medium">{m.title}</div>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  {m.content}
                </p>
                <div className="text-[11px] font-mono text-neutral-500">
                  {m.category} · {m.confirmed ? 'Confirmado' : 'Inferido'} · Sensibilidade: {m.sensitivity} · Retenção: {m.retentionPolicy} · Origem: {m.origin}
                  {m.archived ? ' · Arquivada' : ''}
                  {semanticOrder && semanticOrder[m.id] !== undefined
                    ? ` · Similaridade: ${(semanticOrder[m.id] * 100).toFixed(0)}%`
                    : ''}
                </div>
                {m.evidence && (
                  <div className="text-[11px] font-mono text-neutral-500">Evidência: {m.evidence}</div>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!m.confirmed && (
                  <button
                    type="button"
                    onClick={() => onUpdateMemory(m.id, { confirmed: true })}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 text-xs"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Confirmar fato
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onUpdateMemory(m.id, { archived: !m.archived })}
                  className="px-2 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 text-[11px]"
                >
                  {m.archived ? 'Restaurar' : 'Arquivar'}
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteMemory(m.id)}
                  aria-label={`Excluir memória ${m.title}`}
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
  );
};

// ============================================================================
// SKILLS VIEW (SKILL.md Evolution, Versioning & Rollback)
// ============================================================================

interface SkillsProps {
  skills: SkillRecord[];
  versions: SkillVersionRecord[];
  onCreateSkill: (input: {
    slug: string;
    name: string;
    description: string;
    kind: SkillRecord['kind'];
    markdown: string;
    requiredPermissions?: string[];
    source: SkillRecord['source'];
  }) => Promise<void>;
  onUpdateSkill: (skill: SkillRecord, nextMd: string, changelog: string) => Promise<void>;
  onToggleSkill: (id: string, enabled: boolean) => Promise<void>;
  onDeleteSkill: (id: string) => Promise<void>;
}

const SAMPLE_SKILL_TEMPLATE = `---
name: Resumo Executivo de Reuniões
description: Padroniza atas de reuniões com decisões, responsáveis e prazos objetivos.
permissions: []
---

# Resumo Executivo de Reuniões

## Procedimento
1. Extraia os tópicos discutidos sem inventar fatos ausentes.
2. Liste decisões aprovadas separadamente de itens pendentes.
3. Atribua responsável e prazo explícito para cada ação.
`;

export const SkillsView: React.FC<SkillsProps> = ({
  skills,
  versions,
  onCreateSkill,
  onUpdateSkill,
  onToggleSkill,
  onDeleteSkill,
}) => {
  const [markdown, setMarkdown] = useState(SAMPLE_SKILL_TEMPLATE);
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [changelog, setChangelog] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const selectedSkill = skills.find((s) => s.id === selectedSkillId) || null;
  const skillHistory = versions
    .filter((v) => v.skillId === selectedSkillId)
    .sort((a, b) => b.version - a.version);

  const handleSaveSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    const nameMatch = /^name:\s*(.+)$/m.exec(markdown) || /^#\s+(.+)$/m.exec(markdown);
    const descMatch = /^description:\s*(.+)$/m.exec(markdown);
    const name = nameMatch?.[1]?.trim() || 'Skill Personalizada';
    const description = descMatch?.[1]?.trim() || 'Habilidade reutilizável em formato SKILL.md.';
    const hasCode = /```(bash|sh|python|js|ts|javascript|typescript)\b/i.test(markdown);
    const kind: SkillRecord['kind'] = hasCode ? 'executable' : 'instruction';
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'skill';
    const permsMatch = /^permissions:\s*\[([^\]]*)\]/m.exec(markdown);
    const requiredPermissions = permsMatch
      ? permsMatch[1].split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
      : undefined;

    if (selectedSkill) {
      await onUpdateSkill(selectedSkill, markdown, changelog || `Atualização v${selectedSkill.version + 1}`);
      setChangelog('');
      setNotice(`Skill '${selectedSkill.name}' atualizada para v${selectedSkill.version + 1}.`);
    } else {
      await onCreateSkill({
        slug,
        name,
        description,
        kind,
        markdown,
        requiredPermissions,
        source: 'user',
      });
      setNotice(
        hasCode
          ? `Skill '${name}' salva desativada por conter código executável (requer revisão de segurança explícita antes de ativar).`
          : `Skill '${name}' registrada sem concessão automática de privilégios.`
      );
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <div className="border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <h2 className="font-display text-xl font-semibold">Skills e evolução autônoma (SKILL.md)</h2>
        <p className="text-xs text-neutral-500 mt-1">
          Crie, versione e faça rollback de habilidades reutilizáveis. Nenhuma skill herda ou concede permissões operacionais automaticamente.
        </p>
      </div>

      {notice && (
        <div className="rounded-lg border border-neutral-300 dark:border-neutral-700 px-4 py-2.5 text-xs">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold">Biblioteca ({skills.length})</h3>
            <button
              type="button"
              onClick={() => {
                setSelectedSkillId(null);
                setMarkdown(SAMPLE_SKILL_TEMPLATE);
              }}
              className="text-xs underline text-neutral-500 hover:text-neutral-950 dark:hover:text-neutral-100"
            >
              Nova skill
            </button>
          </div>
          {skills.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-6 text-xs text-neutral-500">
              Nenhuma skill cadastrada ainda. Use o editor ao lado para criar sua primeira SKILL.md.
            </div>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]">
              {skills.map((s) => (
                <div key={s.id} className="p-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSkillId(s.id);
                        setMarkdown(s.markdown);
                      }}
                      className="text-left"
                    >
                      <div className="text-sm font-medium">{s.name}</div>
                      <div className="text-[11px] font-mono text-neutral-500">
                        v{s.version} · {s.kind} · {s.category || 'geral'} · {s.enabled ? 'Ativa' : 'Desativada'}
                        {(s.usageCount || 0) > 0
                          ? ` · ${s.usageCount} uso(s) (${Math.round(((s.successCount || 0) / (s.usageCount || 1)) * 100)}% sucesso)`
                          : ''}
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onToggleSkill(s.id, !s.enabled)}
                        className="px-2 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-[11px]"
                      >
                        {s.enabled ? 'Desativar' : 'Ativar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSkill(s.id)}
                        aria-label={`Excluir skill ${s.name}`}
                        className="p-1 text-neutral-500 hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-neutral-500">{s.description}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 space-y-4">
          <form
            onSubmit={handleSaveSkill}
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold">
                {selectedSkill ? `Editando: ${selectedSkill.name} (v${selectedSkill.version})` : 'Editor SKILL.md'}
              </h3>
            </div>
            <textarea
              rows={12}
              value={markdown}
              onChange={(e) => setMarkdown(e.target.value)}
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent p-3 text-xs font-mono outline-none"
            />
            {selectedSkill && (
              <input
                type="text"
                value={changelog}
                onChange={(e) => setChangelog(e.target.value)}
                placeholder="Resumo da alteração para o histórico de versões"
                className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-xs outline-none"
              />
            )}
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium"
            >
              {selectedSkill ? `Publicar versão v${selectedSkill.version + 1}` : 'Criar skill'}
            </button>
          </form>

          {selectedSkill && skillHistory.length > 0 && (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <History className="w-3.5 h-3.5" />
                Histórico e rollback
              </div>
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
                {skillHistory.map((v) => (
                  <div key={v.id} className="py-2 flex items-center justify-between gap-3">
                    <div>
                      <span className="font-mono font-medium">v{v.version}</span>
                      <span className="mx-2 text-neutral-400">·</span>
                      <span className="text-neutral-600 dark:text-neutral-400">{v.changelog}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMarkdown(v.markdown);
                        void onUpdateSkill(selectedSkill, v.markdown, `Rollback para v${v.version}`).then(() => {
                          setNotice(`Skill '${selectedSkill.name}' restaurada para v${v.version}.`);
                        });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-[11px]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restaurar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// AGENTS & OPENCODE COMPATIBILITY VIEW
// ============================================================================

interface AgentsProps {
  agents: AgentProfileRecord[];
  settings: UserSettingsRecord | null;
  opencodeMatrix: Array<{
    feature: string;
    status: 'native' | 'partial' | 'adapted' | 'external_runtime' | 'not_implemented';
    notes: string;
  }>;
  onCreateAgent: (input: {
    name: string;
    role: AgentProfileRecord['role'];
    description: string;
    instructions: string;
    modelId: string;
  }) => Promise<void>;
  onDeleteAgent: (id: string) => Promise<void>;
  onSaveOpenCodeFiles: (agentsMd: string, opencodeJson: string) => Promise<void>;
}

const MATRIX_STATUS_LABEL: Record<string, string> = {
  native: 'Suportado nativamente',
  partial: 'Parcial',
  adapted: 'Adaptado',
  external_runtime: 'Requer runtime externo',
  not_implemented: 'Não implementado',
};

export const AgentsView: React.FC<AgentsProps> = ({
  agents,
  settings,
  opencodeMatrix,
  onCreateAgent,
  onDeleteAgent,
  onSaveOpenCodeFiles,
}) => {
  const [name, setName] = useState('');
  const [role, setRole] = useState<AgentProfileRecord['role']>('subagent');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [modelId, setModelId] = useState('gemini-helium');

  const [agentsMd, setAgentsMd] = useState(settings?.agentsMd || '');
  const [opencodeJson, setOpencodeJson] = useState(settings?.opencodeJson || '');
  const [notice, setNotice] = useState<string | null>(null);

  React.useEffect(() => {
    if (settings?.agentsMd !== undefined) setAgentsMd(settings.agentsMd);
  }, [settings?.agentsMd]);
  React.useEffect(() => {
    if (settings?.opencodeJson !== undefined) setOpencodeJson(settings.opencodeJson);
  }, [settings?.opencodeJson]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onCreateAgent({
      name: name.trim(),
      role,
      description: description.trim(),
      instructions: instructions.trim(),
      modelId,
    });
    setName('');
    setDescription('');
    setInstructions('');
    setNotice('Perfil de agente criado.');
  };

  const handleSaveConfigs = async () => {
    await onSaveOpenCodeFiles(agentsMd, opencodeJson);
    setNotice('AGENTS.md e opencode.json salvos no Firestore.');
  };

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-8">
      <div className="border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <h2 className="font-display text-xl font-semibold">Agentes, Subagentes e Compatibilidade OpenCode</h2>
        <p className="text-xs text-neutral-500 mt-1">
          Configure perfis de subagentes, comandos personalizados, <code className="font-mono">AGENTS.md</code> e <code className="font-mono">opencode.jsonc</code>.
        </p>
      </div>

      {notice && (
        <div className="rounded-lg border border-neutral-300 dark:border-neutral-700 px-4 py-2.5 text-xs">
          {notice}
        </div>
      )}

      {/* Custom Agents CRUD */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3"
        >
          <h3 className="font-display text-sm font-semibold">Novo agente / subagente / comando</h3>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nome do agente"
              className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as AgentProfileRecord['role'])}
              aria-label="Papel do agente"
              className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
            >
              <option value="subagent">Subagente</option>
              <option value="primary">Agente principal</option>
              <option value="command">Comando personalizado</option>
            </select>
          </div>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Descrição curta"
            className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-xs"
          />
          <select
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            aria-label="Modelo padrão do agente"
            className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2 text-xs"
          >
            <option value="gemini-helium">gemini-helium (Gratuito)</option>
            <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Gratuito)</option>
          </select>
          <textarea
            rows={4}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Instruções persistentes do agente..."
            className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent p-3 text-xs outline-none"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium"
          >
            Adicionar agente
          </button>
        </form>

        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-3">
          <h3 className="font-display text-sm font-semibold">Perfis registrados ({agents.length})</h3>
          {agents.length === 0 ? (
            <p className="text-xs text-neutral-500">
              Nenhum agente personalizado criado ainda. O EPOCH Core padrão está ativo.
            </p>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
              {agents.map((a) => (
                <div key={a.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium text-neutral-950 dark:text-neutral-50">
                      {a.name}{' '}
                      <span className="font-mono text-neutral-500">· {a.role} · {a.modelId}</span>
                    </div>
                    <p className="text-neutral-500 mt-0.5">{a.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteAgent(a.id)}
                    aria-label={`Excluir agente ${a.name}`}
                    className="p-1 text-neutral-500 hover:text-red-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* AGENTS.md & opencode.jsonc */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold">Configurações persistentes OpenCode</h3>
          <button
            type="button"
            onClick={handleSaveConfigs}
            className="px-3.5 py-1.5 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium"
          >
            Salvar AGENTS.md e opencode.jsonc
          </button>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <label className="space-y-1.5 text-xs">
            <span className="font-mono text-neutral-500">AGENTS.md</span>
            <textarea
              rows={10}
              value={agentsMd}
              onChange={(e) => setAgentsMd(e.target.value)}
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent p-3 font-mono text-xs outline-none"
            />
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="font-mono text-neutral-500">opencode.jsonc</span>
            <textarea
              rows={10}
              value={opencodeJson}
              onChange={(e) => setOpencodeJson(e.target.value)}
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent p-3 font-mono text-xs outline-none"
            />
          </label>
        </div>
      </div>

      {/* OpenCode Compatibility Matrix */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] overflow-hidden">
        <div className="p-4 border-b border-neutral-200 dark:border-neutral-800">
          <h3 className="font-display text-sm font-semibold">Matriz de compatibilidade OpenCode</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Recurso</th>
                <th className="px-4 py-2.5 font-medium">Nível de suporte</th>
                <th className="px-4 py-2.5 font-medium">Detalhes reais</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {opencodeMatrix.map((row) => (
                <tr key={row.feature}>
                  <td className="px-4 py-2.5 font-medium text-neutral-900 dark:text-neutral-100">
                    {row.feature}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                    {MATRIX_STATUS_LABEL[row.status] || row.status}
                  </td>
                  <td className="px-4 py-2.5 text-neutral-600 dark:text-neutral-400">
                    {row.notes}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
