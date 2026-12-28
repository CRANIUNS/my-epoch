# EPOCH — Personal Autonomous Agent (`v2.0.0`)

Assistente pessoal autônomo, privado e persistente construído com **React 19**, **Vite 8**, **Express 4**, **TypeScript**, **Cloud Firestore**, **Firebase Authentication** e **Google Gemini** (`@google/genai`).

---

## Objetivo

Oferecer um assistente pessoal único com arquitetura **Zero Trust** (acesso restrito ao proprietário via conta Google verificada), memória cognitiva persistente, planejamento em DAG com checkpoints, integração incremental com Google Workspace, execução de ferramentas sob controle de permissões e cofre criptografado de credenciais no servidor.

- **Acesso privado (fail-closed):** exige `EPOCH_OWNER_EMAIL` / `VITE_EPOCH_OWNER_EMAIL` e verificação de e-mail Google (`email_verified == true`, provedor `google.com`). Sem configuração explícita, o acesso é negado.
- **34 coleções Firestore** protegidas por [`firestore.rules`](firestore.rules) e índices em [`firestore.indexes.json`](firestore.indexes.json).
- **9 categorias de memória cognitiva:** `episodic`, `semantic`, `procedural`, `operational`, `reflective`, `preference`, `relational`, `prospective`, `contextual`.

---

## Arquitetura

| Camada | Arquivos / Diretórios | Responsabilidade |
|--------|-----------------------|------------------|
| Frontend (PWA) | `src/App.tsx`, `src/components/*`, `src/hooks/*`, `src/utils/*` | Interface em 6 áreas primárias, paleta de comandos, Monaco Editor, terminal `xterm.js` em iframe isolado, conversores no navegador e backup/restauração |
| Serviços Cliente | `src/services/firebase.ts`, `src/services/firestoreRepo.ts`, `src/services/apiClient.ts` | Autenticação Google/OAuth incremental em memória, leitura/escrita tipada nas 34 coleções e comunicação com a API |
| Backend HTTP | `server.ts`, `server/security.ts` | Servidor Express + Vite (dev), verificação de ID Token Firebase (`verifyIdToken`), headers CSP, rate limiter, proteção SSRF e endpoint `/api/internal/heartbeat` |
| Motores (`server/engines/`) | `cognitiveEngine.ts`, `plannerEngine.ts`, `permissionEngine.ts`, `privacyFirewall.ts`, `providerManager.ts`, `providerVault.ts`, `toolEngine.ts`, `googleIntegrationLayer.ts`, `mcpManager.ts`, `workflowExecutor.ts` | Orquestração cognitiva, DAG/heartbeat, Zero Trust, Privacy Firewall, cofre AES-256-GCM v2, ferramentas Google Workspace, MCP remoto Streamable HTTP e workflows |
| Segurança Firestore | `firestore.rules`, `firestore.indexes.json`, `firebase-blueprint.json` | Regras Zero Trust, índices compostos e schema completo das 34 coleções |

---

## Tecnologias Utilizadas

- **Frontend:** React 19, Vite 8, Tailwind CSS 4, `lucide-react`, `@monaco-editor/react`, `@xterm/xterm`, `vite-plugin-pwa`, `marked`, `js-yaml`, `jszip`, `pdf-lib`
- **Backend:** Node.js 20+, Express 4, `esbuild`, `tsx`, `dotenv`, `firebase-admin`, `@google/genai`
- **Banco e Auth:** Firebase Authentication + Cloud Firestore
- **Qualidade:** TypeScript (`tsc --noEmit`), ESLint (`@firebase/eslint-plugin-security-rules`), `node:test` via `tsx`

---

## Instalação

### Pré-requisitos

- **Node.js 20+** e **npm**
- Projeto Firebase/Google Cloud com Authentication (Google) e Cloud Firestore habilitados
- Chave da API Gemini (`GEMINI_API_KEY`)

### Clonar e instalar

```bash
git clone https://github.com/CRANIUNS/my-epoch.git
cd my-epoch
npm install
```

---

## Configuração

1. Copie `.env.example` para `.env.local`:

   ```bash
   cp .env.example .env.local
   ```

2. Preencha as variáveis principais em `.env.local`:
   - **Backend obrigatórias:**
     - `EPOCH_OWNER_EMAIL` — seu e-mail Google verificado
     - `EPOCH_HEARTBEAT_SECRET` — segredo aleatório (`>= 16` caracteres) para `POST /api/internal/heartbeat`
     - `GEMINI_API_KEY` — chave da API Google Gemini
   - **Firebase (Backend):** `FIREBASE_PROJECT_ID`, `FIREBASE_DATABASE_ID` (ou crie `firebase-applet-config.json` local a partir de [`firebase-applet-config.example.json`](firebase-applet-config.example.json); esse arquivo está no `.gitignore`)
   - **Firebase / Auth (Frontend — Vite):** `VITE_EPOCH_OWNER_EMAIL`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_MEASUREMENT_ID`, `VITE_FIREBASE_DATABASE_ID`
   - **Opcionais:** `EPOCH_VAULT_MASTER_KEY`, `EPOCH_TIMEZONE`, overrides de modelos Gemini, provedores externos de IA (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `OLLAMA_BASE_URL`, etc.) e OAuth offline do Google Workspace (`GOOGLE_OAUTH_*`).

3. **Antes de publicar as regras no Firebase:** substitua `'owner@example.com'` pelo seu e-mail Google verificado em [`firestore.rules`](firestore.rules) (linhas da função `isAuthorizedOwner` e `isValidUserProfile`) e ajuste `firestore.rules.test.ts` se executar o teste contra suas regras personalizadas.

---

## Execução, Lint e Testes

```bash
# Desenvolvimento (Express + middleware Vite na porta 3000)
npm run dev

# Checagem de tipos TypeScript
npm run lint

# Lint das regras de segurança do Firestore
npm run lint:rules

# Executar as 13 suítes de testes automatizados (node:test + tsx)
npm test

# Build de produção (frontend em dist/ + servidor em dist/server.mjs)
npm run build

# Executar build de produção
npm start
```

---

## Documentação Adicional

- [`AGENTS.md`](AGENTS.md) — Pilares arquiteturais, invariantes Zero Trust e mapa modular.
- [`PROGRESS.md`](PROGRESS.md) — Histórico do que foi implementado, testado e limites conhecidos.
- [`security_spec.md`](security_spec.md) — Especificação de segurança Firestore (34 coleções e cenários adversariais).
- [`firebase-blueprint.json`](firebase-blueprint.json) — Schema completo das 34 coleções.

---

## Estado Atual e Limitações Conhecidas

- **Execução autônoma offline via Heartbeat:** `/api/internal/heartbeat` opera com validação em tempo constante, idempotência e lock. Sem conta de serviço IAM no Firebase Admin SDK, a leitura/escrita no Firestore ocorre pelas sessões autenticadas no cliente.
- **Observabilidade em memória:** o ring buffer de `/api/system/observability` reinicia a cada reinicialização/cold start do servidor.
- **Terminal no Workspace:** `xterm.js` executa JavaScript isolado em `<iframe sandbox="allow-scripts">` (null-origin, sem acesso a DOM/storage nem shell Linux/bash).
- **MCP:** apenas servidores remotos via Streamable HTTP (HTTPS) com proteção SSRF são suportados (sem `stdio` local).
- **Conversão de formatos:** apenas formatos suportados pelas bibliotecas incluídas (JSON, YAML, CSV, XML, TOML, Markdown→HTML, PDF, XLSX OOXML e ZIP).
- **Nota de segurança:** chaves de API de provedores externos permanecem exclusivamente no servidor (cofre `.epoch-vault/` AES-256-GCM v2 ou variáveis de ambiente) e são redatadas em logs e backups.

---

## Licença

Este projeto é distribuído sob a **MIT License** — consulte [`LICENSE`](LICENSE) para o texto integral (`Copyright (c) 2026 CRANIUNS`).

Ela permite uso pessoal e comercial, modificação, distribuição e sublicenciamento, desde que o aviso de copyright e o texto da licença sejam preservados nas cópias ou partes substanciais do software.
