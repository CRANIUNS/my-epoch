import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  Globe,
  History,
  ListPlus,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Pause,
  Play,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AgentProfileRecord,
  ConversationRecord,
  MessageAttachment,
  MessageRecord,
  PermissionDecision,
  PermissionRequestRecord,
  PolicyConditions,
  ProviderConfigRecord,
  ToolExecutionTrace,
} from '../types/epoch';
import { GEMINI_VOICE_OPTIONS, useVoiceInteraction } from '../hooks/useVoice';
import { formatAudioTime } from '../utils/markdown';
import { formatToolTraceForHuman } from '../utils/uiExperience';
import { MarkdownContent } from './MarkdownContent';
import { PermissionPromptCard } from './PermissionPromptCard';

interface Props {
  conversations: ConversationRecord[];
  activeConversationId: string | null;
  messages: MessageRecord[];
  agents: AgentProfileRecord[];
  providers: ProviderConfigRecord[];
  serverProviderStatus: Record<string, { configured: boolean; enabled?: boolean }>;
  pendingRequests: PermissionRequestRecord[];
  selectedModel: string;
  selectedAgentId: string;
  isStreaming: boolean;
  streamingText: string;
  activePhase: string | null;
  liveToolTraces: ToolExecutionTrace[];
  retrievedMemoriesCount: number;
  emergencyStop: boolean;
  showSecondaryMeta: boolean;
  draftOverride?: string;
  onConsumeDraftOverride?: () => void;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (id: string) => void;
  onChangeModel: (modelId: string) => void;
  onChangeAgent: (agentId: string) => void;
  onSendMessage: (
    text: string,
    attachments: MessageAttachment[],
    enableWebGrounding: boolean
  ) => Promise<void>;
  onCreateBackgroundTask: (title: string, objective: string) => Promise<void>;
  onInspectTool: (trace: ToolExecutionTrace) => void;
  onInterrupt: () => void;
  onDecidePermission: (
    req: PermissionRequestRecord,
    decision: PermissionDecision,
    options?: { expiresAt?: string; conditions?: PolicyConditions }
  ) => Promise<void>;
}

const SLASH_COMMANDS = [
  { cmd: '/plano ', label: 'Estruturar plano', hint: 'Transformar objetivo em etapas verificáveis' },
  { cmd: '/pesquisa ', label: 'Pesquisa fundamentada', hint: 'Ativar busca web e separar fatos de inferências' },
  { cmd: '/agenda ', label: 'Consultar agenda', hint: 'Verificar compromissos no Google Calendar' },
  { cmd: '/skill ', label: 'Criar habilidade', hint: 'Propor nova skill SKILL.md reutilizável' },
  { cmd: '/resumo ', label: 'Resumo executivo', hint: 'Sintetizar pontos-chave e próximos passos' },
];

export const AssistantView: React.FC<Props> = ({
  conversations,
  activeConversationId,
  messages,
  agents,
  providers,
  serverProviderStatus,
  pendingRequests,
  selectedModel,
  selectedAgentId,
  isStreaming,
  streamingText,
  activePhase,
  liveToolTraces,
  retrievedMemoriesCount,
  emergencyStop,
  showSecondaryMeta,
  draftOverride,
  onConsumeDraftOverride,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onChangeModel,
  onChangeAgent,
  onSendMessage,
  onCreateBackgroundTask,
  onInspectTool,
  onInterrupt,
  onDecidePermission,
}) => {
  const [draft, setDraft] = useState('');
  const [queuedFollowUp, setQueuedFollowUp] = useState<string | null>(null);
  const [searchConv, setSearchConv] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [showContextControls, setShowContextControls] = useState(false);
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const [webGrounding, setWebGrounding] = useState(false);
  const [taskCreatedNotice, setTaskCreatedNotice] = useState<string | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const voice = useVoiceInteraction((transcript) => {
    setDraft((prev) => (prev ? `${prev} ${transcript}` : transcript));
  });

  useEffect(() => {
    if (draftOverride) {
      setDraft(draftOverride);
      onConsumeDraftOverride?.();
    }
  }, [draftOverride, onConsumeDraftOverride]);

  // Auto-resize composer textarea up to 160px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(160, el.scrollHeight)}px`;
  }, [draft]);

  // Execute queued follow-up instruction cleanly as soon as current run settles
  useEffect(() => {
    if (!isStreaming && queuedFollowUp) {
      const nextText = queuedFollowUp;
      setQueuedFollowUp(null);
      void onSendMessage(nextText, [], webGrounding);
    }
  }, [isStreaming, queuedFollowUp, onSendMessage, webGrounding]);

  // Smart sticky auto-scroll: only pull down when user is near the bottom
  useEffect(() => {
    if (isNearBottom) {
      bottomRef.current?.scrollIntoView({ behavior: isStreaming ? 'auto' : 'smooth' });
    }
  }, [messages.length, streamingText, liveToolTraces.length, isNearBottom, isStreaming]);

  const handleScrollStream = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsNearBottom(distanceFromBottom < 96);
  };

  const filteredConvs = conversations.filter((c) =>
    c.title.toLowerCase().includes(searchConv.toLowerCase())
  );

  const activeConversation = conversations.find((c) => c.id === activeConversationId);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []).slice(0, 4);
    const loaded: MessageAttachment[] = [];
    const skippedNames: string[] = [];
    for (const file of picked) {
      if (file.size > 4 * 1024 * 1024) {
        skippedNames.push(file.name);
        continue;
      }
      if (
        file.type.startsWith('image/') ||
        file.type === 'application/pdf' ||
        file.type.startsWith('audio/')
      ) {
        const b64 = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => {
            const res = String(reader.result || '');
            resolve(res.includes(',') ? res.split(',')[1] : res);
          };
          reader.readAsDataURL(file);
        });
        loaded.push({
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          base64Data: b64,
        });
      } else {
        const text = await file.text();
        loaded.push({
          name: file.name,
          mimeType: file.type || 'text/plain',
          sizeBytes: file.size,
          textContent: text.slice(0, 16000),
        });
      }
    }
    if (skippedNames.length > 0) {
      setTaskCreatedNotice(
        `Anexo(s) acima do limite de 4 MB ignorado(s): ${skippedNames.join(', ')}.`
      );
      setTimeout(() => setTaskCreatedNotice(null), 5000);
    }
    setAttachments((prev) => [...prev, ...loaded].slice(0, 5));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean) return;

    // During active execution, treat submit as a clearly queued follow-up instruction
    if (isStreaming) {
      setQueuedFollowUp((prev) => (prev ? `${prev}\n${clean}` : clean));
      setDraft('');
      return;
    }

    const lower = clean.toLowerCase();
    let useSearch = webGrounding;
    let promptText = clean;
    if (lower.startsWith('/pesquisa ')) {
      useSearch = true;
      promptText = clean.slice('/pesquisa '.length).trim();
    } else if (lower.startsWith('/plano ')) {
      promptText = `Estruture um plano detalhado em etapas verificáveis (com dependências e critérios de conclusão) para:\n${clean.slice('/plano '.length).trim()}`;
    } else if (lower.startsWith('/agenda ')) {
      promptText = `Consulte minha agenda no Google Calendar e analise o seguinte pedido:\n${clean.slice('/agenda '.length).trim()}`;
    } else if (lower.startsWith('/skill ')) {
      promptText = `Proponha uma nova habilidade reutilizável no formato SKILL.md (com frontmatter YAML name/description e instruções claras) para:\n${clean.slice('/skill '.length).trim()}`;
    } else if (lower.startsWith('/resumo ')) {
      promptText = `Produza um resumo executivo objetivo com pontos-chave, decisões e próximos passos para:\n${clean.slice('/resumo '.length).trim()}`;
    }

    const toSendAtts = [...attachments];
    setDraft('');
    setAttachments([]);
    setIsNearBottom(true);
    await onSendMessage(promptText, toSendAtts, useSearch);
  };

  const handleQueueAsSeparateTask = async () => {
    const clean = draft.trim();
    if (!clean) return;
    await onCreateBackgroundTask(clean.slice(0, 80), clean);
    setDraft('');
    setTaskCreatedNotice('Nova tarefa registrada em Atividade sem interromper a execução atual.');
    setTimeout(() => setTaskCreatedNotice(null), 4000);
  };

  const modelOptions = [
    { value: 'gemini::gemini-helium', label: 'Gemini Helium (Padrão)' },
    { value: 'gemini::gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite' },
    { value: 'gemini::gemini-2.5-flash', label: 'Gemini 2.5 Flash (API Pública)' },
    { value: 'gemini::gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite (API Pública)' },
    ...providers
      .filter((p) => p.enabled && Boolean(serverProviderStatus[p.providerType]?.configured))
      .map((p) => ({
        value: `${p.providerType}::${p.modelId}`,
        label: `${p.label} (${p.modelId})`,
      })),
  ];

  const currentModelShort =
    modelOptions.find((m) => m.value === selectedModel)?.label.split(' (')[0] || 'Gemini Helium';
  const showSlashMenu = draft.startsWith('/') && !draft.includes(' ') && draft.length <= 12;
  const matchingSlash = showSlashMenu
    ? SLASH_COMMANDS.filter((c) => c.cmd.toLowerCase().startsWith(draft.toLowerCase()))
    : [];

  return (
    <div className="h-[calc(100dvh-3rem-3.5rem-env(safe-area-inset-bottom))] md:h-[calc(100dvh-3rem)] flex relative">
      {/* Collapsible Conversation History Rail (progressive disclosure) */}
      {showHistory && (
        <aside
          aria-label="Histórico de conversas"
          className="w-64 shrink-0 border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0e0e10] flex flex-col absolute md:static inset-y-0 left-0 z-30 shadow-lg md:shadow-none"
        >
          <div className="p-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onNewConversation();
                setShowHistory(false);
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md epoch-accent-bg px-3 py-1.5 text-xs font-medium hover:opacity-90 transition whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Nova conversa
            </button>
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              aria-label="Ocultar histórico"
              className="p-1.5 rounded-md text-neutral-500 hover:text-neutral-950 dark:hover:text-neutral-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-3 py-2 border-b border-neutral-200 dark:border-neutral-800">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="search"
                value={searchConv}
                onChange={(e) => setSearchConv(e.target.value)}
                placeholder="Filtrar conversas..."
                aria-label="Filtrar histórico de conversas"
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-md bg-neutral-100 dark:bg-neutral-900 border border-transparent focus:border-neutral-400 dark:focus:border-neutral-600 outline-none"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
            {filteredConvs.length === 0 ? (
              <p className="px-2.5 py-6 text-xs text-neutral-500">
                Nenhuma conversa salva ainda.
              </p>
            ) : (
              filteredConvs.map((c) => {
                const active = c.id === activeConversationId;
                return (
                  <div
                    key={c.id}
                    className={`group flex items-center justify-between gap-1 rounded-md px-2.5 py-2 text-xs transition ${
                      active
                        ? 'bg-neutral-200/75 dark:bg-neutral-800 text-neutral-950 dark:text-neutral-50 font-medium'
                        : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(c.id);
                        setShowHistory(false);
                      }}
                      className="flex-1 text-left truncate"
                    >
                      {c.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Excluir a conversa "${c.title}" e suas mensagens?`)) {
                          onDeleteConversation(c.id);
                        }
                      }}
                      aria-label={`Excluir conversa ${c.title}`}
                      className="opacity-70 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 p-1 text-neutral-400 hover:text-red-500 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Main Conversational Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Quiet Contextual Sub-bar */}
        <div className="h-11 px-4 sm:px-6 border-b border-neutral-200/80 dark:border-neutral-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              aria-expanded={showHistory}
              aria-label="Alternar histórico de conversas"
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition whitespace-nowrap shrink-0"
            >
              <History className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Histórico</span>
              {conversations.length > 0 && (
                <span className="font-mono text-[11px] tabular-nums opacity-65">
                  {conversations.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onNewConversation}
              aria-label="Iniciar nova conversa"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Nova</span>
            </button>

            {activeConversation && (
              <span className="text-xs text-neutral-500 truncate hidden md:inline pl-2 border-l border-neutral-200 dark:border-neutral-800">
                {activeConversation.title}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setWebGrounding((v) => !v)}
              aria-pressed={webGrounding}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs transition whitespace-nowrap ${
                webGrounding
                  ? 'epoch-accent-bg font-medium'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Web</span>
            </button>

            <button
              type="button"
              onClick={() => setShowContextControls((v) => !v)}
              aria-expanded={showContextControls}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs transition whitespace-nowrap ${
                showContextControls
                  ? 'bg-neutral-200/80 dark:bg-neutral-800 text-neutral-950 dark:text-neutral-50 font-medium'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{currentModelShort}</span>
            </button>
          </div>
        </div>

        {/* Progressive-Disclosure Controls Drawer (Model, Agent, Voice settings) */}
        {showContextControls && (
          <div className="px-4 sm:px-6 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/90 dark:bg-[#111113] flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-2 text-neutral-500">
              <span>Modelo</span>
              <select
                value={selectedModel}
                onChange={(e) => onChangeModel(e.target.value)}
                aria-label="Selecionar modelo de inteligência artificial"
                className="rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0e0e10] text-neutral-900 dark:text-neutral-100 px-2.5 py-1 text-xs outline-none"
              >
                {modelOptions.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-2 text-neutral-500">
              <span>Agente</span>
              <select
                value={selectedAgentId}
                onChange={(e) => onChangeAgent(e.target.value)}
                aria-label="Selecionar perfil de agente"
                className="rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0e0e10] text-neutral-900 dark:text-neutral-100 px-2.5 py-1 text-xs outline-none"
              >
                <option value="default">EPOCH Core</option>
                {agents
                  .filter((a) => a.enabled)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </label>

            <label className="flex items-center gap-2 text-neutral-500">
              <span>Áudio</span>
              <select
                value={voice.ttsEngine}
                onChange={(e) => voice.setTtsEngine(e.target.value as 'gemini' | 'browser')}
                aria-label="Selecionar motor de voz"
                className="rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0e0e10] text-neutral-900 dark:text-neutral-100 px-2 py-1 text-xs"
              >
                <option value="gemini">Gemini Neural TTS</option>
                {voice.isBrowserTtsSupported && <option value="browser">Voz do navegador</option>}
              </select>
            </label>

            {voice.ttsEngine === 'gemini' && (
              <label className="flex items-center gap-2 text-neutral-500">
                <span>Voz</span>
                <select
                  value={voice.geminiVoice}
                  onChange={(e) => voice.setGeminiVoice(e.target.value)}
                  aria-label="Selecionar voz Gemini"
                  className="rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0e0e10] text-neutral-900 dark:text-neutral-100 px-2 py-1 text-xs"
                >
                  {GEMINI_VOICE_OPTIONS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="inline-flex items-center gap-2 cursor-pointer text-neutral-600 dark:text-neutral-400">
              <input
                type="checkbox"
                checked={voice.voiceAuthorized}
                onChange={(e) => voice.setVoiceAuthorized(e.target.checked)}
              />
              <span>Autorizar ditado por microfone</span>
            </label>

            {voice.voiceError && (
              <p className="w-full text-amber-700 dark:text-amber-400">{voice.voiceError}</p>
            )}
          </div>
        )}

        {/* Active Audio Playback Strip (visible only when audio is active) */}
        {voice.activeMessageId &&
          (voice.audioStatus === 'loading' ||
            voice.audioStatus === 'playing' ||
            voice.audioStatus === 'paused') && (
            <div className="px-4 sm:px-6 py-2 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-100/80 dark:bg-neutral-900/80 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                {voice.audioStatus === 'loading' ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <button
                    type="button"
                    onClick={() => void voice.togglePlayPause()}
                    aria-label={voice.audioStatus === 'playing' ? 'Pausar áudio' : 'Retomar áudio'}
                    className="w-7 h-7 rounded-full epoch-accent-bg inline-flex items-center justify-center shrink-0 hover:opacity-90 transition"
                  >
                    {voice.audioStatus === 'playing' ? (
                      <Pause className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5 ml-0.5" />
                    )}
                  </button>
                )}

                <span className="text-neutral-900 dark:text-neutral-100 truncate">
                  {voice.audioStatus === 'loading'
                    ? `Sintetizando áudio (${voice.geminiVoice})...`
                    : voice.audioStatus === 'playing'
                      ? 'Reproduzindo resposta'
                      : 'Áudio pausado'}
                </span>
              </div>

              {voice.activeEngineUsed === 'gemini' && voice.duration > 0 && (
                <div className="flex items-center gap-2.5 flex-1 max-w-xs">
                  <span className="font-mono text-[11px] tabular-nums text-neutral-500">
                    {formatAudioTime(voice.currentTime)}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={voice.duration}
                    step={0.1}
                    value={Math.min(voice.currentTime, voice.duration)}
                    onChange={(e) => voice.seek(Number(e.target.value))}
                    aria-label="Progresso do áudio"
                    className="flex-1 accent-neutral-900 dark:accent-neutral-100 h-1 cursor-pointer"
                  />
                  <span className="font-mono text-[11px] tabular-nums text-neutral-500">
                    {formatAudioTime(voice.duration)}
                  </span>
                </div>
              )}

              <button
                type="button"
                onClick={voice.stopSpeaking}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition"
              >
                <VolumeX className="w-3.5 h-3.5" />
                Parar
              </button>
            </div>
          )}

        {/* Editorial Reading Stream */}
        <div
          ref={scrollContainerRef}
          onScroll={handleScrollStream}
          className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 relative"
        >
          <div className="max-w-3xl mx-auto space-y-6">
            {messages.length === 0 && !isStreaming && (
              <div className="py-12 sm:py-20 space-y-6">
                <div className="space-y-2 max-w-xl">
                  <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
                    No que vamos trabalhar agora?
                  </h2>
                  <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    Converse naturalmente, anexe documentos ou delegue ações no Google Workspace. Ações sensíveis sempre pedem sua autorização antes de executar.
                  </p>
                </div>

                <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border-t border-b border-neutral-200 dark:border-neutral-800">
                  {[
                    'Analise meus objetivos ativos e proponha as prioridades da semana.',
                    'Consulte meus e-mails não respondidos no Gmail e prepare rascunhos objetivos.',
                    'Liste meus compromissos dos próximos 7 dias no Calendar e aponte conflitos.',
                    'Crie uma habilidade SKILL.md para padronizar resumos executivos de reuniões.',
                  ].map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setDraft(example)}
                      className="w-full text-left py-3 px-1 flex items-center justify-between gap-4 text-xs sm:text-sm text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white transition group"
                    >
                      <span>{example}</span>
                      <ChevronRight className="w-4 h-4 text-neutral-400 opacity-50 group-hover:opacity-100 shrink-0 transition" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => {
              const isThisActive = voice.activeMessageId === m.id;
              const isThisLoading = isThisActive && voice.audioStatus === 'loading';
              const isThisPlaying = isThisActive && voice.audioStatus === 'playing';
              const cachedAudio = voice.cachedAudioMap[m.id];

              if (m.role === 'user') {
                return (
                  <article key={m.id} className="flex flex-col items-end space-y-1.5">
                    <div className="max-w-[85%] sm:max-w-[78%] rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 px-4 py-2.5 text-sm leading-relaxed text-neutral-950 dark:text-neutral-50 whitespace-pre-wrap">
                      {m.content}
                    </div>
                    {m.attachments && m.attachments.length > 0 && (
                      <span className="text-[11px] font-mono text-neutral-500">
                        {m.attachments.map((a) => a.name).join(' · ')}
                      </span>
                    )}
                  </article>
                );
              }

              return (
                <article
                  key={m.id}
                  className="space-y-3 pb-4 border-b border-neutral-200/60 dark:border-neutral-800/60 last:border-b-0"
                >
                  {/* Human-friendly compact tool actions (click to inspect technical details in Contextual Panel) */}
                  {m.toolEvents && m.toolEvents.length > 0 && (
                    <div className="space-y-1">
                      {m.toolEvents.map((t) => {
                        const human = formatToolTraceForHuman(t);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => onInspectTool(t)}
                            className="w-full text-left flex items-center justify-between gap-3 py-1.5 px-2.5 rounded-md bg-neutral-100/70 dark:bg-neutral-900/70 hover:bg-neutral-200/60 dark:hover:bg-neutral-800/80 text-xs transition"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              {human.tone === 'success' ? (
                                <CheckCircle2
                                  className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                                  aria-hidden="true"
                                />
                              ) : human.tone === 'warning' ? (
                                <AlertTriangle
                                  className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                                  aria-hidden="true"
                                />
                              ) : (
                                <XCircle
                                  className="w-3.5 h-3.5 shrink-0 text-red-600 dark:text-red-400"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="truncate text-neutral-800 dark:text-neutral-200">
                                {human.compactSummary}
                              </span>
                            </span>
                            <span className="text-[11px] text-neutral-500 whitespace-nowrap shrink-0">
                              Detalhes
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Clean borderless editorial assistant prose */}
                  <div className="text-sm leading-relaxed text-neutral-900 dark:text-neutral-100">
                    <MarkdownContent content={m.content} />
                  </div>

                  {/* Subtle message footer controls (voice playback & optional metadata) */}
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-500 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(m.content).then(() => {
                          setCopiedMsgId(m.id);
                          setTimeout(() => setCopiedMsgId((prev) => (prev === m.id ? null : prev)), 1800);
                        }).catch(() => undefined);
                      }}
                      aria-label="Copiar resposta em Markdown"
                      className="inline-flex items-center gap-1 hover:text-neutral-950 dark:hover:text-neutral-100 transition"
                    >
                      {copiedMsgId === m.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedMsgId === m.id ? 'Copiado' : 'Copiar'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void voice.speak(m.content, m.id)}
                      disabled={isThisLoading}
                      aria-label={isThisPlaying ? 'Pausar áudio da resposta' : 'Ouvir resposta em áudio'}
                      className="inline-flex items-center gap-1 hover:text-neutral-950 dark:hover:text-neutral-100 transition"
                    >
                      {isThisLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : isThisPlaying ? (
                        <Pause className="w-3.5 h-3.5" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                      <span>{isThisLoading ? 'Gerando áudio...' : isThisPlaying ? 'Pausar' : 'Ouvir'}</span>
                    </button>

                    {cachedAudio && (
                      <a
                        href={cachedAudio.url}
                        download={`epoch-audio-${m.id}.wav`}
                        className="inline-flex items-center gap-1 hover:text-neutral-950 dark:hover:text-neutral-100 transition"
                      >
                        <Download className="w-3 h-3" />
                        <span>WAV</span>
                      </a>
                    )}

                    {showSecondaryMeta && m.modelId && (
                      <span className="font-mono opacity-70">{m.modelId}</span>
                    )}
                  </div>
                </article>
              );
            })}

            {/* Inline Pending Zero Trust Permission Requests */}
            {pendingRequests.map((req) => (
              <PermissionPromptCard
                key={req.id}
                request={req}
                onDecide={onDecidePermission}
              />
            ))}

            {/* Live Streaming Output */}
            {isStreaming && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 text-xs text-neutral-500">
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {activePhase || 'Processando...'}
                      {retrievedMemoriesCount > 0
                        ? ` · ${retrievedMemoriesCount} memória(s) em contexto`
                        : ''}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={onInterrupt}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-red-500/40 text-red-700 dark:text-red-400 hover:bg-red-500/10 text-xs font-medium shrink-0"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Interromper
                  </button>
                </div>

                {liveToolTraces.length > 0 && (
                  <div className="space-y-1">
                    {liveToolTraces.map((t) => {
                      const human = formatToolTraceForHuman(t);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onInspectTool(t)}
                          className="w-full text-left flex items-center justify-between gap-3 py-1.5 px-2.5 rounded-md bg-neutral-100/70 dark:bg-neutral-900/70 text-xs"
                        >
                          <span className="truncate text-neutral-800 dark:text-neutral-200">
                            {human.compactSummary}
                          </span>
                          <span className="text-[11px] text-neutral-500 shrink-0">Detalhes</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {streamingText && (
                  <div className="text-sm leading-relaxed text-neutral-900 dark:text-neutral-100">
                    <MarkdownContent content={streamingText} />
                  </div>
                )}
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {/* Clean Contextual Composer (Section 10) */}
        <div className="border-t border-neutral-200 dark:border-neutral-800 px-4 sm:px-8 py-3 bg-white dark:bg-[#0e0e10]">
          <form onSubmit={handleSubmit} className="max-w-3xl mx-auto space-y-2 relative">
            {taskCreatedNotice && (
              <p className="text-xs text-emerald-700 dark:text-emerald-400">{taskCreatedNotice}</p>
            )}

            {queuedFollowUp && (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-md bg-neutral-100 dark:bg-neutral-900 text-xs text-neutral-700 dark:text-neutral-300">
                <span className="truncate">
                  Instrução adicional na fila: &ldquo;{queuedFollowUp}&rdquo;
                </span>
                <button
                  type="button"
                  onClick={() => setQueuedFollowUp(null)}
                  aria-label="Cancelar instrução adicional"
                  className="text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Floating scroll-to-bottom button when scrolled up */}
            {!isNearBottom && (
              <div className="absolute -top-12 right-0 z-10">
                <button
                  type="button"
                  onClick={() => {
                    setIsNearBottom(true);
                    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-neutral-300 dark:border-neutral-700 bg-white/95 dark:bg-[#18181b]/95 px-3 py-1.5 text-[11px] font-medium shadow-md hover:bg-neutral-100 dark:hover:bg-neutral-800 transition"
                >
                  <ArrowDown className="w-3 h-3" />
                  Voltar ao final
                </button>
              </div>
            )}

            {/* Slash quick command popover */}
            {matchingSlash.length > 0 && (
              <div
                role="listbox"
                aria-label="Comandos rápidos"
                className="absolute bottom-full left-0 right-0 mb-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] shadow-lg overflow-hidden z-20"
              >
                {matchingSlash.map((item, idx) => (
                  <button
                    key={item.cmd}
                    role="option"
                    aria-selected={idx === slashIndex % matchingSlash.length}
                    type="button"
                    onMouseEnter={() => setSlashIndex(idx)}
                    onClick={() => setDraft(item.cmd)}
                    className={`w-full text-left px-3.5 py-2 flex items-center justify-between gap-3 text-xs transition ${
                      idx === slashIndex % matchingSlash.length
                        ? 'bg-neutral-100 dark:bg-neutral-900'
                        : 'hover:bg-neutral-50 dark:hover:bg-neutral-900/60'
                    }`}
                  >
                    <span className="font-mono font-medium text-neutral-900 dark:text-neutral-100">
                      {item.cmd.trim()}
                    </span>
                    <span className="text-neutral-500 truncate">{item.hint}</span>
                  </button>
                ))}
              </div>
            )}

            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 text-xs">
                {attachments.map((att, idx) => (
                  <span
                    key={`${att.name}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 px-2 py-0.5 font-mono text-[11px]"
                  >
                    <span className="truncate max-w-[160px]">{att.name}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remover anexo ${att.name}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-end gap-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#111113] p-1.5 focus-within:border-neutral-500 transition">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                onChange={handleFilePick}
                className="hidden"
                aria-label="Anexar arquivos"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Anexar arquivo"
                className="p-2 rounded-lg text-neutral-500 hover:text-neutral-950 dark:hover:text-neutral-100 transition shrink-0"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!voice.voiceAuthorized) {
                    setShowContextControls(true);
                    return;
                  }
                  if (voice.isListening) voice.stopListening();
                  else voice.startListening();
                }}
                aria-label={voice.isListening ? 'Parar ditado por voz' : 'Ditar mensagem por voz'}
                className={`p-2 rounded-lg transition shrink-0 ${
                  voice.isListening
                    ? 'bg-red-600 text-white'
                    : 'text-neutral-500 hover:text-neutral-950 dark:hover:text-neutral-100'
                }`}
              >
                {voice.isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setSlashIndex(0);
                }}
                onKeyDown={(e) => {
                  if (matchingSlash.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setSlashIndex((i) => (i + 1) % matchingSlash.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setSlashIndex((i) => (i - 1 + matchingSlash.length) % matchingSlash.length);
                      return;
                    }
                    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                      e.preventDefault();
                      setDraft(matchingSlash[slashIndex % matchingSlash.length].cmd);
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmit(e);
                  }
                }}
                placeholder={
                  emergencyStop
                    ? 'Autonomia suspensa — conversa informativa disponível (ferramentas bloqueadas)...'
                    : isStreaming
                      ? 'Envie uma instrução adicional para após esta etapa, ou registre como nova tarefa...'
                      : 'Escreva para o EPOCH ou digite / para comandos rápidos...'
                }
                className="flex-1 resize-none bg-transparent text-sm px-2 py-1.5 outline-none max-h-40 min-h-[36px]"
              />

              {isStreaming && draft.trim() && (
                <button
                  type="button"
                  onClick={() => void handleQueueAsSeparateTask()}
                  title="Criar como nova tarefa independente em Atividade"
                  aria-label="Criar nova tarefa independente"
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition shrink-0 whitespace-nowrap"
                >
                  <ListPlus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Nova tarefa</span>
                </button>
              )}

              {isStreaming && !draft.trim() ? (
                <button
                  type="button"
                  onClick={onInterrupt}
                  aria-label="Cancelar execução atual"
                  className="p-2 rounded-lg bg-red-600 text-white hover:opacity-90 transition shrink-0"
                >
                  <Square className="w-4 h-4 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!draft.trim()}
                  aria-label={isStreaming ? 'Enfileirar instrução adicional' : 'Enviar mensagem'}
                  className="p-2 rounded-lg epoch-accent-bg disabled:opacity-35 hover:opacity-90 transition shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
