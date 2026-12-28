import React from 'react';
import { Lock, Moon, Sun } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface Props {
  onSignIn: () => void;
  isSigningIn: boolean;
  errorMessage: string | null;
  theme: 'light' | 'dark' | 'system';
  onToggleTheme: () => void;
}

const PILLARS = [
  { name: 'LEARN', desc: 'Aprender com experiências e resultados' },
  { name: 'REMEMBER', desc: 'Memória persistente entre sessões' },
  { name: 'PLAN', desc: 'Planos executáveis com checkpoints' },
  { name: 'ACT', desc: 'Ações reais via ferramentas autorizadas' },
  { name: 'EVOLVE', desc: 'Skills SKILL.md versionadas' },
  { name: 'PERSIST', desc: 'Continuidade em segundo plano' },
  { name: 'RESPECT', desc: 'Zero Trust e controle total do proprietário' },
];

export const PrivateAuthGate: React.FC<Props> = ({
  onSignIn,
  isSigningIn,
  errorMessage,
  theme,
  onToggleTheme,
}) => {
  return (
    <div className="min-h-screen flex flex-col bg-neutral-50 dark:bg-[#0a0a0b] text-neutral-950 dark:text-neutral-100">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
          <img
            src="/icon.svg"
            alt="EPOCH"
            className="w-7 h-7 rounded-md ring-1 ring-neutral-900/10 dark:ring-neutral-700"
          />
          <span className="font-display text-base font-semibold tracking-tight">
            EPOCH
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Alternar tema claro e escuro"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-neutral-100 transition"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-8 sm:py-12">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-x-12 gap-y-6 lg:gap-y-6 items-start">
          <div className="lg:col-span-7 space-y-4 sm:space-y-6">
            <p className="text-xs font-mono text-neutral-500 dark:text-neutral-400 tracking-wide">
              Personal Autonomous Agent
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight leading-tight text-neutral-950 dark:text-neutral-50">
              Assistência pessoal persistente, sob seu controle absoluto.
            </h1>
            <p className="text-sm sm:text-base text-neutral-600 dark:text-neutral-400 leading-relaxed max-w-xl">
              EPOCH aprende, lembra, planeja, executa ferramentas reais e evolui
              habilidades com arquitetura Zero Trust: nenhuma permissão
              operacional começa ativada e toda ação sensível é validada no
              backend.
            </p>
          </div>

          <div className="lg:col-span-5 lg:row-span-2 lg:self-center">
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-6 sm:p-7 space-y-5 sm:space-y-6">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Acesso privado restrito</span>
                </div>
                <h2 className="font-display text-lg font-semibold text-neutral-950 dark:text-neutral-50">
                  Autenticação do proprietário
                </h2>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  Acesso exclusivo à conta Google autorizada do proprietário.
                  Permissões do Google Workspace não são solicitadas no login
                  inicial — elas podem ser conectadas individualmente depois em
                  Integrações.
                </p>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 leading-relaxed"
                >
                  {errorMessage}
                </div>
              )}

              <button
                type="button"
                onClick={onSignIn}
                disabled={isSigningIn}
                className="gsi-material-button w-full"
              >
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      style={{ display: 'block' }}
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  </div>
                  <span className="gsi-material-button-contents">
                    {isSigningIn ? 'Verificando identidade...' : 'Entrar com Google'}
                  </span>
                </div>
              </button>

              <p className="text-[11px] text-neutral-500 dark:text-neutral-500 leading-relaxed">
                Identidade verificada criptograficamente no servidor via
                Firebase Auth ID Token e vinculada ao identificador Google{' '}
                <code className="font-mono">sub</code>. Sem cadastro público ou
                senhas.
              </p>
            </div>
          </div>

          <div className="lg:col-span-7 pt-4 border-t border-neutral-200 dark:border-neutral-800 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3">
            {PILLARS.map((p) => (
              <div key={p.name} className="text-xs leading-relaxed">
                <span className="font-mono font-semibold text-neutral-900 dark:text-neutral-100">
                  {p.name}
                </span>
                <span className="mx-1.5 text-neutral-400" aria-hidden="true">
                  ·
                </span>
                <span className="text-neutral-600 dark:text-neutral-400">
                  {p.desc}
                </span>
              </div>
            ))}
          </div>
        </div>
      </main>

      <footer className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-500">
        <span>EPOCH — Persistent Personal Intelligence</span>
        <span>Zero Trust · R$ 0 Free-Tier Architecture</span>
      </footer>
    </div>
  );
};
