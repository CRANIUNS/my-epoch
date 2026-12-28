import React from 'react';

interface State {
  hasError: boolean;
  message: string;
  details?: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = error.message || 'Erro inesperado na aplicação.';
    let details: string | undefined;
    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed.error && parsed.operationType) {
        message = `Permissão ou erro de persistência (${parsed.operationType} em ${parsed.path || 'Firestore'}).`;
        details = parsed.error;
      }
    } catch {
      // plain error string
    }
    return { hasError: true, message, details };
  }

  componentDidCatch(error: Error) {
    console.error('EPOCH ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-[#0a0a0b] p-6">
          <div className="max-w-lg w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl p-8">
            <h1 className="font-display text-lg font-semibold text-neutral-950 dark:text-neutral-50">
              Interrupção de execução no EPOCH
            </h1>
            <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-400">
              {this.state.message}
            </p>
            {this.state.details && (
              <pre className="mt-4 p-3 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-xs font-mono text-neutral-700 dark:text-neutral-300 overflow-x-auto">
                {this.state.details}
              </pre>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 px-4 py-2 text-sm font-medium rounded-lg bg-neutral-950 text-white dark:bg-neutral-100 dark:text-neutral-950 hover:opacity-90 transition"
            >
              Recarregar EPOCH
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
