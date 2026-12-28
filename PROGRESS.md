# PROGRESS.md — Registro de Implementação do EPOCH (v2.0.0 / Fases I–IV)

Este registro distingue com transparência o que foi **implementado**, **testado**, **parcialmente implementado** e o que **depende de runtime/configuração externa**.

---

## 1. Implementado

### Fase I — Fundação, Segurança Zero Trust e Workspace Real
- Provisionamento do Cloud Firestore e Firebase Authentication (configurado via `VITE_FIREBASE_*` / `firebase-applet-config.example.json`), esquema completo em `firebase-blueprint.json` e regras Zero Trust (`firestore.rules`) para proprietário único verificado (`EPOCH_OWNER_EMAIL`) com `audit_logs` imutável.
- Autenticação exclusiva Google OAuth 2.0 + verificação criptográfica server-side (`verifyIdToken`) vinculada ao identificador `sub`.
- Motores fundacionais: Agent Core com SSE e cancelamento, Planner Engine (DAG), Permission Engine Zero Trust (9 campos, 7 modos, políticas condicionais, interruptor de emergência), Tool Engine Google Workspace (Gmail, Drive, Docs, Sheets, Slides, Calendar, Tasks, Contacts), MCP Streamable HTTP, Heartbeat + Google Apps Script, compatibilidade OpenCode e Workspace real (Monaco Editor, OPFS, conversores reais e terminal Web Worker isolado).

### Fase II — Evolução Cognitiva
- **Cognitive Engine (`server/engines/cognitiveEngine.ts`):** Memória em 9 categorias (`episodic`, `semantic`, `procedural`, `operational`, `reflective`, `preference`, `relational`, `prospective`, `contextual`) com recuperação híbrida seletiva, detecção de conflitos e orçamento estrito de caracteres/tokens.
- **Experiences, Self-Reflection & Dream Engine:** Registro de experiências com evidência objetiva de ferramentas, gating adaptativo de reflexão e consolidação limitada por orçamento com rollback.
- **Knowledge Graph, Goals & Workflows:** Entidades e relações pessoais, objetivos de curto/médio/longo prazo com marcos verificáveis, editor visual de workflows, Research Engine aterrado em busca real, Privacy Firewall, Permission Simulator e Cofre de Credenciais server-side (AES-256-GCM).

### Fase III — Interface e Experiência Humana
- **Arquitetura de Informação Calma:** 6 áreas primárias (`Conversar`, `Trabalho`, `Conhecimento`, `Automação`, `Segurança`, `Sistema`) + HUD de 4 regiões (Rail de Navegação, Barra Superior Minimalista, Palco Principal e Inspector Contextual sob demanda).
- **Produtividade e Transparência:** Paleta de comandos global (`⌘K` / `Ctrl+K`), renderização rica de Markdown (com sanitização segura), saída de áudio/voz Web Speech API, modo foco, personalização de tema/densidade/cor de acento/fonte e cards de permissão explicáveis em linguagem humana.

### Fase IV — Refinamento, Hardening e Consolidação
- **Auditoria e Remoção de Dependência Vulnerável:** Removida a dependência direta `xlsx@0.18.5` (2 vulnerabilidades HIGH de Prototype Pollution e ReDoS), substituída por gerador OOXML `.xlsx` nativo e assíncrono baseado em `jszip` com sanitização de chaves de protótipo e escape XML em `src/utils/converters.ts`.
- **Hardening de Segurança e Confiabilidade no Backend:**
  - `assertSafeExternalUrl` endurecido contra credenciais embutidas na URL, endereços IPv6 mapeados para IPv4 (`::ffff:*`), IPv4 ofuscado (decimal, hexadecimal, octal) e metadados de nuvem; bloqueio de redirects (`redirect: 'error'`) em chamadas MCP e provedores externos; limpeza automática de memória no rate limiter.
  - **Propagação de contaminação contra Prompt Injection** no loop agêntico (`providerManager.ts` + `toolEngine.ts`): após leitura de conteúdo externo não confiável, qualquer ação externa mutável exige aprovação explícita mesmo com `allow_always`.
  - **Privacy Firewall pré-execução em ferramentas de saída** (`gmail_send_message`, `gmail_create_draft`, `docs_create_document`, `sheets_create_spreadsheet`, `calendar_create_event`, `mcp_call_tool`).
  - **Idempotência para ações externas irreversíveis (`ToolIdempotencyLedger`)** bloqueando envios/criações duplicadas no mesmo ciclo de execução.
  - **Histórico conversacional sanitizado** encaminhado também para provedores externos OpenAI-compatíveis e Anthropic.
- **Coesão Cognitiva, Inteligência Comportamental e Personalidade:**
  - Classificação de modo de interação (`casual`, `simple_query`, `operational`, `complex_plan`) com fast-path econômico para conversas casuais.
  - Coesão real do agente central com integrações Google conectadas e workflows ativos.
  - 10 dimensões configuráveis de estilo de comunicação (`InteractionStyleConfig`) na interface de Personalização, com limite inviolável preservando Zero Trust e vedando simulação de sentimentos/consciência.
  - **Proactivity Precision Gate** tratando o silêncio como decisão operacional de primeira classe e **auditoria de qualidade do conhecimento** (`auditKnowledgeQuality`).
- **Backup Completo (SHA-256), Recuperação Segura e Observabilidade Verificável:**
  - `src/utils/backupRecovery.ts`: Exportação completa dos 10 domínios (`epoch-backup-v1`), remoção recursiva de credenciais/tokens/permissões, verificação de integridade SHA-256 na restauração (nunca reativa permissões revogadas nem desliga `emergencyStop`) e envio opcional autorizado ao Google Drive.
  - `GET /api/system/observability` + ring buffer redatado no backend e `src/utils/maturityMetrics.ts` exibindo métricas estritamente verificáveis em *Sistema > Configurações* (sem escores artificiais de inteligência).

### v2.0.0 — Auditoria Profunda e Evolução 10x (Ondas 1–6)
- **Higiene e Build de Produção:** Removidos artefatos `.aistudio/` e `dev-dist/` (adicionados ao `.gitignore`), `esbuild` atualizado para `^0.28.0` (compatível com Vite 8 sem `--legacy-peer-deps`), `vite.config.ts` com `manualChunks` e `devOptions.enabled: false`, e pipeline completo `npm run build` gerando `dist/` e `dist/server.mjs` (`npm start`).
- **Segurança Backend, SSRF & Cofre v2:** `server/security.ts` corrigido contra falso positivo em hostnames `fc`/`fd`/`fe80`, bloqueio de `metadata.goog`/`instance-data`/NAT64/6to4/IPv4 abreviado, `assertSafeExternalUrlWithDns`, escape de `</?UNTRUSTED_EXTERNAL_DATA>`, `timingSafeEqual` SHA-256 para heartbeat, `sign_in_provider` + `verifyOwnerBearerHeader`, `createRateLimiter` isolado com cap LRU (2000), e CSP/HSTS endurecidos. `server/engines/providerVault.ts` desacoplado com `EPOCH_VAULT_MASTER_KEY`, formato AES-256-GCM v2 com salt aleatório + AAD (`epoch-vault-v2`), escrita atômica (`tmp + rename`), migração única de v1 (`epoch-provider-vault-v1`), `FREELLM_*` e `clearApiKey`/`clearBaseUrl`.
- **Motores de IA, MCP e Ferramentas:** `server/engines/mcpManager.ts` reescrito para Streamable HTTP `2025-03-26` (`Mcp-Session-Id`, `notifications/initialized`, leitor SSE incremental por `id`, auto-init). `server/engines/providerManager.ts` com modelos Gemini configuráveis via `.env` sem sobrescrever `gemini-*` válidos, `parseModelJson`, `detectPlanCycles` corrigido, `embedTexts` por item, bloqueio de `customBaseUrl` em provedores catalogados, clonagem de `activePermissions` com consumo de `allow_once`, `normalizeAnthropicMessages` e tool-calling OpenAI/Anthropic. `server/engines/toolEngine.ts` com `TAINT_GUARDED_TOOLS`, Firewall `require_approval`, `ToolIdempotencyLedger` atômico (sem TOCTOU), validação multi-destinatário, RFC 2047 no Gmail, escape `\\` no Drive, propagação de erros em Docs/Sheets + `valueInputOption=RAW` e `detectCalendarConflicts`. Criado `server/engines/workflowExecutor.ts` (executor DAG sob Zero Trust).
- **Memória 9 Categorias & Firestore Endurecido:** Suporte unificado a `prospective` e `preference` (9 categorias) e `backup` em `audit_logs` (14 categorias). `firestore.rules` endurecido (sem deploy automático — atualizado localmente) com `sign_in_provider == 'google.com'`, `allow delete: if false` em 8 coleções imutáveis, deleção em cascata segura em `messages`, `expiresAt` em `allow_timed`, monotonicidade em `usage`, `successCount <= usageCount`, caps de mapas e `isHttpsUrl`. Criado `firestore.indexes.json` e sincronizado `FIRESTORE_LIMITS` + `localReturn()` ISO em `src/services/firestoreRepo.ts` com deleções em lote (`writeBatch`) e `increment()`.
- **Frontend, Sandbox e UX:** `WorkspaceView.tsx` migrado de `Worker(blob)` para `<iframe sandbox="allow-scripts">` (null-origin com token `postMessage`), `ResizeObserver` no xterm e controle de alterações não salvas. `App.tsx` com guards contra race condition em streams/troca de conversa, cleanup completo no logout, payload enxuto em `/api/agent/stream`, backup/restore completo (todos os domínios + `messages`), `prefers-color-scheme` dinâmico e remoção de import/faixa duplicada. Melhorias de acessibilidade e UX em `AssistantView`, `ContextualPanel`, `CommandPalette`, `MarkdownContent`, `PWAInstallButton`, `GoalsWorkflowsView`, `ActivityTasksView`, `MemorySkillsAgentsView`, `IntegrationsMcpView`, `CognitiveEvolutionView`, `Phase3Hubs` e `PrivacyModelsSettingsView`.

### Google Ecosystem Integration Repair
- **Provisionamento OAuth Oficial:** OAuth Client configurado no projeto `<seu-projeto-gcp>` para os 13 escopos mínimos do Google Workspace (Gmail, Drive, Docs, Sheets, Slides, Calendar, Tasks, Contacts), preservando `firestoreDatabaseId` (`FIREBASE_DATABASE_ID`).
- **Camada Centralizada (`server/engines/googleIntegrationLayer.ts`):** Consolida cliente HTTP Google API com proteção de cota gratuita por serviço, taxonomia estruturada de 9 estados diagnósticos, introspecção de token via `POST oauth2.googleapis.com/tokeninfo` (sem token na URL), renovação offline opcional para Cloud Run autônomo (com detecção de expiração de 7 dias em Modo de Teste), revogação remota (`oauth2.googleapis.com/revoke`) e sondagens somente leitura não destrutivas para os 13 serviços centrais + avaliação honesta (sem simulação) de Forms, Meet, Keep, Photos e Maps.
- **Expansão Real das Ferramentas do Agente (`server/engines/toolEngine.ts`):** Adicionadas 12 novas ferramentas operacionais reais (`gmail_read_message`, `drive_upload_file`, `drive_download_file`, `drive_move_file`, `docs_read_document`, `docs_edit_document`, `sheets_read_range`, `sheets_update_range`, `sheets_append_rows`, `slides_edit_presentation`, `calendar_update_event`, `gtasks_complete_task`), aliases (`gmail.read`, `drive.upload`, etc.), Zero Trust, Privacy Firewall e Idempotência em todas.
- **Rotas & UI de Diagnóstico:** Adicionados `GET /api/google/diagnostics`, `POST /api/google/test/:serviceId` e `POST /api/google/revoke`, integrados em *Automação > Integrações* e em *Configurações > Sistema* (com ações Conectar/Reconectar, Testar, Testar tudo e Revogar).

---

## 2. Testado Automatizadamente (`npm test`)

Todas as **13 suítes automatizadas** executadas via `node:test` + `tsx` (**101 testes, 101 aprovados, 0 falhas**):
1. `server/security.test.ts` — Falsos positivos `fc`/`fd`/`fe80`, HTTPS/SSRF/IPv4 abreviado, neutralização de tags `UNTRUSTED_EXTERNAL_DATA`, heartbeat SHA-256, redação de segredos, rate limiter isolado e cofre AES-256-GCM v2 (escrita atômica, `clearApiKey` e migração v1).
2. `server/engines/engines.test.ts` — Identidade privada, segredo de heartbeat, redação de segredos, SSRF, Permission Engine Zero Trust, Planner DAG, Memory Engine, `SKILL.md`, `opencode.jsonc` e `HeartbeatCoordinator`.
3. `server/engines/phase2.test.ts` — Cognitive Engine (9 categorias: `prospective` + `preference`), experiências, Self-Reflection, Dream Engine, Knowledge Graph, Goals, Privacy Firewall, Permission Simulator e Research Engine.
4. `server/engines/phase4.test.ts` — SSRF adversarial (IPv6 mapeado, IPv4 decimal/hex/octal, credenciais na URL, metadados), taint guard de Prompt Injection, Privacy Firewall pré-execução em ferramentas externas, `ToolIdempotencyLedger`, modo casual fast-path, coesão de integrações/workflows, estilo de interação, Proactivity Precision Gate, auditoria de conhecimento e redação na observabilidade.
5. `server/engines/providerManager.test.ts` — `resolveSafeGeminiModelId`, `parseModelJson`, `normalizeAnthropicMessages`, bloqueio de `customBaseUrl` em provedor catalogado (`openai`) e consumo único de `allow_once` sem mutar permissões do chamador.
6. `server/engines/mcpManager.test.ts` — Handshake Streamable HTTP (`initialize`, `Mcp-Session-Id`, `notifications/initialized`), leitor SSE incremental por `id`, auto-init e bloqueio SSRF.
7. `server/engines/toolEngine.test.ts` — `ToolIdempotencyLedger` atômico (sem TOCTOU), taint guard em `gmail_create_draft`/`memory_propose`, Firewall `awaiting_permission` vs `denied`, validação multi-destinatário, RFC 2047 no Gmail, escape `\\` no Drive, falha em 2ª chamada Docs/Sheets + `valueInputOption=RAW`, conflitos em `calendar_list_events` e rejeição de intervalo inválido em `calendar_create_event`.
8. `server/engines/googleIntegrationLayer.test.ts` — Taxonomia de 9 estados e classificação de erros Google API (`401`, `403 SERVICE_DISABLED`, `403 SCOPE_INSUFFICIENT`, `429`, `503`, `400`), introspecção via POST sem vazamento em URL, sondagens não destrutivas, renovação offline + detecção de expiração de 7 dias, revogação remota e execução das 12 novas ferramentas Google sob Zero Trust e idempotência.
9. `src/utils/converters.test.ts` — Path traversal, JSON/YAML/CSV/XML/TOML, Markdown→HTML seguro, PDF real, XLSX OOXML real via `jszip` e proteção contra zip bomb.
10. `src/utils/markdown.test.ts` — Renderização Markdown segura contra XSS e formatação rica.
11. `src/utils/uiExperience.test.ts` — Arquitetura de navegação em 6 áreas, paleta de comandos, roteador unificado de notificações (incl. `simple_action` em `important_only` vs `all`) e normalização de preferências.
12. `src/utils/backupRecovery.test.ts` — Backup completo com SHA-256, stripping recursivo de credenciais/permissões, detecção de adulteração, restauração segura, honestidade na ausência de token Drive e `computeMaturityBaseline`.
13. `firestore.rules.test.ts` — Cobertura das 34 coleções em `firebase-blueprint.json`, invariantes Dirty Dozen + hardening v2.0 e paridade `FIRESTORE_LIMITS` (`firestoreRepo.ts`) `<=` limites de `firestore.rules`.

Validações executadas (todas com exit 0):
- `npm run lint` (`tsc --noEmit`) — 0 erros.
- `npm run lint:rules` (`eslint firestore.rules`) — 0 erros.
- `npm test` — 101/101 testes aprovados, 0 falhas.
- `npm run build` (`vite build && npm run build:server`) — compilação completa sem erros.

---

## 3. Parcialmente Implementado (Limites de Camada Gratuita / Serverless)

- **Execução autônoma offline via Heartbeat:** `/api/internal/heartbeat` opera com segredo em tempo constante, idempotência, lock e registro de observabilidade. Na camada gratuita sem conta de serviço IAM no Firebase Admin SDK, a leitura/escrita no Firestore ocorre nas sessões autenticadas do cliente; execução autônoma offline completa sobre documentos do Firestore requer credencial de conta de serviço no Cloud Run (mantendo custo R$ 0 dentro das cotas gratuitas).
- **Observabilidade de runtime:** O ring buffer de `/api/system/observability` é em memória por instância do servidor (reinicia no cold start), complementando os dados duráveis no Firestore.
- **Proxy de instância remota do OpenCode Server:** Importação/exportação de `opencode.jsonc`, `AGENTS.md`, `SKILL.md`, agentes e MCPs remotos é nativa; proxy direto de sessões requer endpoint HTTPS externo do usuário.

---

## 4. Pendente / Requer Configuração Externa do Proprietário

- **Gatilho de 5 minutos no Google Apps Script:** Configurar `EPOCH_HEARTBEAT_SECRET` no ambiente e instalar o snippet em *Sistema > Configurações*.
- **Autorização OAuth incremental do Google Workspace:** Conectar cada serviço desejado (Gmail, Drive, Docs, Sheets, Slides, Calendar, Tasks, Contacts) em *Automação > Integrações*.
- **Provedores externos de IA (opcional):** Cadastrar chaves no Cofre de Credenciais (*Sistema > Modelos*) ou via variáveis de ambiente server-side.
- **Servidores MCP locais (`stdio`) e conversões binárias nativas (DOCX/PPTX/vídeo):** Exigem runtime externo isolado caso o proprietário deseje habilitá-los no futuro.
