# AGENTS.md — EPOCH Personal Autonomous Agent

> **Premissa Central:** Será um sistema de assistência pessoal persistente, capaz de aprender, planejar, executar e evoluir sob seu controle.

Este documento define os princípios permanentes, decisões arquiteturais, garantias de segurança e limites técnicos reais do projeto **EPOCH** após a conclusão das Fases I, II, III e IV (Refinamento e Consolidação). Nenhuma evolução futura pode violar estas regras sem autorização explícita do proprietário.

---

## 1. Sete Pilares Arquiteturais

1. **LEARN** — Extrair aprendizados reais de interações, resultados verificados por ferramentas e feedback do proprietário (nunca dados inventados), consolidando experiências, reflexões e padrões em ciclos controlados.
2. **REMEMBER** — Persistir memória estruturada em **9 categorias cognitivas** (`episodic`, `semantic`, `procedural`, `operational`, `reflective`, `preference`, `relational`, `prospective`, `contextual`) e Grafo de Conhecimento pessoal no Cloud Firestore, com recuperação híbrida seletiva, detecção de contradições, auditoria de qualidade e orçamento estrito de tokens.
3. **PLAN** — Decompor objetivos complexos em DAGs executáveis com detecção de ciclos, etapas paralelas, checkpoints, backoff exponencial e classificação de modo de interação (`casual`, `simple_query`, `operational`, `complex_plan`) para evitar planejamento excessivo em conversas simples.
4. **ACT** — Executar ações reais por meio de adaptadores Google Workspace (Gmail, Drive, Docs, Sheets, Slides, Calendar, Tasks, Contacts), servidores MCP remotos (Streamable HTTP) e ferramentas locais no Workspace Web, com **idempotência contra duplicação de operações externas irreversíveis** e **Privacy Firewall pré-execução**.
5. **EVOLVE** — Criar, versionar, evoluir e reverter habilidades no padrão `SKILL.md` e consolidar conhecimento via Dream Engine limitado por orçamento, mantendo **separação estrita entre evolução de capacidade e escalonamento de privilégios**.
6. **PERSIST** — Operar de forma contínua via Cloud Firestore (**34 coleções**), OPFS/IndexedDB no navegador, backup completo interoperável com integridade **SHA-256** (com opção de envio autorizado ao Google Drive) e ciclo periódico de heartbeat (`POST /api/internal/heartbeat`) acionável gratuitamente via Google Apps Script.
7. **RESPECT** — Aplicar Zero Trust absoluto: zero permissões padrão, consentimento granular transparente em 9 campos, interruptor de emergência instantâneo, gate de proatividade com silêncio como decisão saudável, estilo de comunicação configurável pelo proprietário (sem simular sentimentos ou consciência) e trilha de auditoria imutável.

---

## 2. Invariantes de Segurança (Zero Trust)

- **Acesso estritamente privado:** Somente a conta Google verificada `EPOCH_OWNER_EMAIL` (`email_verified == true`, vinculada ao identificador permanente `sub`) é autorizada tanto no backend (`server/security.ts`) quanto nas regras do Firestore (`firestore.rules`).
- **Sem cadastro público e sem senha:** Autenticação exclusiva via Google OAuth 2.0 + Firebase Authentication.
- **Zero permissões por padrão:** Toda operação externa exige autorização explícita prévia (ou política condicional aprovada) e é reavaliada antes de cada execução em `server/engines/permissionEngine.ts`.
- **Proteção contra Prompt Injection com propagação de contaminação (taint guard):** Todo conteúdo externo (Gmail, Drive, Calendar, Tasks, Contacts, MCP) é encapsulado em `<UNTRUSTED_EXTERNAL_DATA>`. Quando conteúdo externo não confiável entra em um turno do agente, qualquer ação externa mutável subsequente no mesmo turno exige aprovação explícita do proprietário — mesmo que exista concessão `allow_always`.
- **Privacy Firewall pré-execução e idempotência:** Argumentos de saída em ferramentas externas (`gmail_send_message`, `gmail_create_draft`, `docs_create_document`, `sheets_create_spreadsheet`, `calendar_create_event`, `mcp_call_tool`) são inspecionados pelo Privacy Firewall antes de qualquer chamada de rede; ações externas irreversíveis idênticas no mesmo ciclo são bloqueadas pelo `ToolIdempotencyLedger`.
- **Defesa SSRF endurecida:** `assertSafeExternalUrl` bloqueia IPs privados/loopback, credenciais embutidas na URL (`user:pass@`), literais IPv6 mapeados para IPv4 (`::ffff:*`), ofuscação decimal/hexadecimal/octal (`2130706433`, `0x7f000001`, `0177.0.0.1`), endpoints de metadados de nuvem e redirecionamentos HTTP (`redirect: 'error'`) em MCP e provedores externos.
- **Consentimento OAuth incremental:** O login inicial solicita apenas identidade básica. Escopos Google Workspace são solicitados sob demanda na seção *Automação > Integrações* e mantidos apenas em memória.
- **Segredos exclusivamente server-side:** Chaves de API nunca são expostas no frontend, nunca são exportadas em backups e são automaticamente redatadas nos logs e na observabilidade estruturada.
- **Backup seguro:** Backups JSON (`epoch-backup-v1`) excluem credenciais, tokens OAuth, permissões ativas, políticas e `emergencyStop`, e verificam integridade via checksum SHA-256 na restauração.
- **Auditoria append-only:** Documentos da coleção `audit_logs` são imutáveis (`allow update, delete: if false` em `firestore.rules`).

---

## 3. Meta Financeira: R$ 0 (Somente Cotas Gratuitas)

- **Banco de Dados e Auth:** Cloud Firestore e Firebase Authentication nas cotas gratuitas.
- **Modelos Gemini padrão:** Modelos elegíveis à camada gratuita (`gemini-helium`, `gemini-3.5-flash-lite`, `gemini-embedding-2`) via `@google/genai` server-side.
- **Agendamento autônomo:** Google Apps Script com gatilho de 5 minutos chamando `/api/internal/heartbeat` autenticado por `X-Epoch-Heartbeat-Secret` + `X-Idempotency-Key`.

---

## 4. Mapa Modular do Código

- `server.ts` — Servidor Express + Vite middleware (porta 3000), rotas protegidas `/api/*`, streaming SSE, observabilidade (`/api/system/observability`) e endpoint de heartbeat.
- `server/security.ts` — Verificação criptográfica de Firebase ID Tokens (`verifyIdToken`), allowlist privada, redação de segredos, guard SSRF endurecido, rate limiter com limpeza de memória, ring buffer de observabilidade estruturada e headers CSP/segurança.
- `server/engines/cognitiveEngine.ts` — Motor Cognitivo central: classificação de modo de interação, recuperação híbrida em 8 categorias, experiências, Grafo de Conhecimento, objetivos, workflows e integrações conectadas, Self-Reflection Engine, Dream Engine limitado por orçamento, diretivas de estilo de interação, Proactivity Precision Gate e auditoria de qualidade do conhecimento.
- `server/engines/permissionEngine.ts` — Avaliador Zero Trust, políticas condicionais, interruptor de emergência e fronteira de privilégios de skills.
- `server/engines/privacyFirewall.ts` — Classificador e bloqueador de dados sensíveis e credenciais em fluxos de saída.
- `server/engines/plannerEngine.ts` — DAG do Planner, deduplicação de memória, parser `SKILL.md`, parser `opencode.jsonc`, matriz OpenCode e coordenador de heartbeat.
- `server/engines/toolEngine.ts` — Catálogo granular Google Workspace REST (25 operações), ponte MCP, `ToolIdempotencyLedger`, taint guard de prompt injection e inspeção Privacy Firewall pré-execução.
- `server/engines/googleIntegrationLayer.ts` — Camada centralizada de integração Google (taxonomia de 9 estados diagnósticos, introspecção OAuth via POST, renovação offline opcional para Cloud Run, guarda de cota gratuita, sondagens somente leitura não destrutivas e revogação remota).
- `server/engines/mcpManager.ts` — Cliente real MCP Streamable HTTP (JSON-RPC 2.0) com descoberta de tools/resources/prompts e bloqueio de redirects.
- `server/engines/providerManager.ts` — Roteamento multi-provedor (Gemini padrão + provedores OpenAI-compatíveis/Anthropic com histórico sanitizado e `redirect: 'error'`), loop agêntico SSE e compilador de políticas.
- `src/services/firebase.ts` e `src/services/firestoreRepo.ts` — Cliente Firestore, OAuth incremental e repositório das 34 coleções.
- `src/utils/backupRecovery.ts` e `src/utils/maturityMetrics.ts` — Backup interoperável SHA-256 livre de credenciais, restauração segura e métricas verificáveis de linha de base operacional.
- `src/utils/converters.ts` — Conversões reais no navegador (JSON, YAML, CSV, XML, TOML, Markdown→HTML, PDF via `pdf-lib`, XLSX nativo OOXML via `jszip`, ZIP via `jszip`) e persistência OPFS.
- `src/utils/uiExperience.ts` — Arquitetura de navegação em 6 áreas primárias, HUD em 4 regiões, preferências visuais e 10 dimensões de estilo de interação.
- `src/components/*` — Interface PWA calma e hierarquizada (6 áreas primárias + paleta de comandos `⌘K`/`Ctrl+K` + inspector sob demanda + Workspace com Monaco Editor e terminal Web Worker isolado).

---

## 5. Variáveis de Ambiente e Cofre de Credenciais

Consulte `.env.example` para detalhes:
- **Obrigatórias:**
  - `EPOCH_OWNER_EMAIL` (padrão privado: `EPOCH_OWNER_EMAIL`)
  - `EPOCH_HEARTBEAT_SECRET` (segredo real >= 16 caracteres para o Google Apps Script; placeholders são rejeitados)
- **Recomendadas / Opcionais de runtime:**
  - `EPOCH_VAULT_MASTER_KEY` (chave mestra dedicada >= 16 chars para o cofre AES-256-GCM v2; desacoplada do heartbeat)
  - `EPOCH_TIMEZONE` (fuso horário IANA padrão, ex.: `America/Sao_Paulo`)
  - `EPOCH_DEFAULT_GEMINI_MODEL`, `EPOCH_FAST_GEMINI_MODEL`, `EPOCH_EMBEDDING_MODEL`, `EPOCH_TTS_MODEL` (sobrescrevem os modelos padrão sem reescrever `gemini-*` válidos)
- **Integração nativa Google AI Studio (injetadas automaticamente pelo runtime):**
  - `GEMINI_API_KEY` (provedor padrão gratuito do EPOCH)
  - `APP_URL` (URL pública do serviço Cloud Run)
- **Provedores externos de IA (100% opcionais):**
  - OpenAI, Anthropic, OpenRouter, Ollama, FreeLLM e Custom OpenAI começam desativados quando ausentes e podem ser ativados pelo cofre criptografado AES-256-GCM server-side (`.epoch-vault/`) ou variáveis de ambiente.

---

## 6. Limitações Reais e Transparência

- **Starter Tier / Firebase Admin SDK:** A verificação de identidade no backend (`verifyIdToken`) funciona em todas as camadas sem IAM adicional; leitura/escrita no Firestore ocorre pelo SDK do cliente protegido por `firestore.rules`. O endpoint `/api/internal/heartbeat` coordena locks/idempotência e registra observabilidade no servidor sem acessar documentos privados do Firestore quando não há conta de serviço configurada.
- **Observabilidade em memória no backend:** O ring buffer estruturado (`/api/system/observability`) é leve e reinicia a cada reinicialização do container serverless, complementando as coleções persistentes do Firestore (`audit_logs`, `usage_metrics`, `tasks`, `experiences`).
- **Terminal no Workspace:** O terminal `xterm.js` executa JavaScript real dentro de um **iframe isolado com `sandbox="allow-scripts"` (null-origin)** no navegador (sem acesso ao DOM/storage da origem, sem sistema operacional ou shell Linux/bash).
- **MCP `stdio` local e plugins de sistema de arquivos:** Indisponíveis por design na arquitetura 100% web serverless; apenas servidores MCP remotos via Streamable HTTP (HTTPS) são suportados.
- **Conversão de formatos:** Somente conversões reais suportadas por bibliotecas incluídas (JSON, YAML, CSV, XML, TOML, Markdown→HTML, PDF, XLSX OOXML via `jszip`, ZIP) são executadas; formatos que exigem binários nativos (DOCX/PPTX/vídeo) permanecem indisponíveis sem runtime externo isolado.
