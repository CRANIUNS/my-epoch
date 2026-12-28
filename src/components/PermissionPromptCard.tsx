import React, { useState } from 'react';
import { ChevronDown, ChevronRight, ShieldAlert } from 'lucide-react';
import type {
  ActionPreviewPayload,
  PermissionDecision,
  PermissionRequestRecord,
  PolicyConditions,
} from '../types/epoch';
import { formatToolDisplayName } from '../utils/uiExperience';

interface Props {
  request: PermissionRequestRecord & { actionPreview?: ActionPreviewPayload };
  onDecide: (
    request: PermissionRequestRecord,
    decision: PermissionDecision,
    options?: { expiresAt?: string; conditions?: PolicyConditions }
  ) => Promise<void>;
}

const RISK_LABEL: Record<PermissionRequestRecord['riskLevel'], string> = {
  low: 'Baixo',
  medium: 'Moderado',
  high: 'Alto',
  critical: 'Crítico',
};

/**
 * Progressive, Neutral Zero Trust Permission Prompt (Section 13):
 * - Leads with plain-language summary (what, why, data, effects, destination)
 * - Technical resource & Action Preview details expandable on demand (critical irreversibility shown upfront)
 * - Neutral button weights: never nudges user toward overly permissive options
 */
export const PermissionPromptCard: React.FC<Props> = ({ request, onDecide }) => {
  const [busy, setBusy] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [showTimed, setShowTimed] = useState(false);
  const [hours, setHours] = useState(2);
  const [showCond, setShowCond] = useState(false);
  const [domainFilter, setDomainFilter] = useState('');
  const [windowStart, setWindowStart] = useState('08:00');
  const [windowEnd, setWindowEnd] = useState('20:00');

  const serviceName = formatToolDisplayName(request.toolId);
  const opLabel = request.operation.replace(/_/g, ' ');
  const isIrreversible = request.actionPreview?.reversibility === 'irreversible_external';

  const handle = async (
    decision: PermissionDecision,
    options?: { expiresAt?: string; conditions?: PolicyConditions }
  ) => {
    setBusy(true);
    try {
      await onDecide(request, decision, options);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label={`Solicitação de autorização para ${serviceName}`}
      className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] p-4 space-y-3.5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-400">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <span>Autorização necessária</span>
            <span aria-hidden="true">·</span>
            <span>Risco {RISK_LABEL[request.riskLevel].toLowerCase()}</span>
          </div>
          <h3 className="font-display text-sm font-semibold text-neutral-950 dark:text-neutral-50">
            {serviceName} — {opLabel}
          </h3>
        </div>
        {isIrreversible && (
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 shrink-0">
            Ação externa irreversível
          </span>
        )}
      </div>

      {/* Essential human-readable summary */}
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2 text-xs border-t border-neutral-200 dark:border-neutral-800 pt-3">
        <div>
          <dt className="text-neutral-500">Por quê</dt>
          <dd className="text-neutral-900 dark:text-neutral-100 mt-0.5">{request.purpose}</dd>
        </div>
        <div>
          <dt className="text-neutral-500">Dados envolvidos</dt>
          <dd className="text-neutral-900 dark:text-neutral-100 mt-0.5">{request.dataAccessed}</dd>
        </div>
        <div>
          <dt className="text-neutral-500">Possíveis efeitos</dt>
          <dd className="text-neutral-900 dark:text-neutral-100 mt-0.5">{request.possibleEffects}</dd>
        </div>
        <div>
          <dt className="text-neutral-500">Destino</dt>
          <dd className="text-neutral-900 dark:text-neutral-100 mt-0.5">
            {request.dataDestination || 'Sessão privada do EPOCH'}
          </dd>
        </div>
      </dl>

      {/* Expandable technical details & Action Preview */}
      <div>
        <button
          type="button"
          onClick={() => setShowDetails((v) => !v)}
          aria-expanded={showDetails}
          className="inline-flex items-center gap-1 text-[11px] text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200 transition"
        >
          {showDetails ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          <span>Detalhes técnicos e impacto</span>
        </button>

        {showDetails && (
          <div className="mt-2.5 pt-2.5 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-[11px] text-neutral-600 dark:text-neutral-400">
            <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono">
              <span>Ferramenta: {request.toolId}:{request.operation}</span>
              <span>Recurso: {request.resource}</span>
            </div>
            {request.actionPreview && (
              <div className="space-y-1">
                <p>
                  Classificação dos dados:{' '}
                  <strong className="font-mono text-neutral-800 dark:text-neutral-200">
                    {request.actionPreview.dataClassification}
                  </strong>{' '}
                  ·{' '}
                  {request.actionPreview.reversibility === 'irreversible_external'
                    ? 'Irreversível (externo)'
                    : request.actionPreview.reversibility === 'partially_reversible'
                      ? 'Parcialmente reversível'
                      : 'Reversível (interno)'}
                </p>
                <p>{request.actionPreview.consequences}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Primary neutral choices (neither choice visually coerces permanent elevation) */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
        <button
          type="button"
          disabled={busy}
          onClick={() => handle('allow_once')}
          className="px-3 py-1.5 text-xs font-medium rounded-md border border-neutral-900 dark:border-neutral-200 text-neutral-950 dark:text-neutral-50 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition whitespace-nowrap"
        >
          Permitir uma vez
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => handle('deny')}
          className="px-3 py-1.5 text-xs font-medium rounded-md border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition whitespace-nowrap"
        >
          Negar
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setShowMoreOptions((v) => !v)}
          aria-expanded={showMoreOptions}
          className="px-2.5 py-1.5 text-xs text-neutral-500 hover:text-neutral-950 dark:hover:text-neutral-100 transition whitespace-nowrap"
        >
          {showMoreOptions ? 'Menos opções' : 'Outras opções de escopo'}
        </button>
      </div>

      {showMoreOptions && (
        <div className="space-y-3 pt-2 border-t border-neutral-100 dark:border-neutral-900">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => handle('allow_session')}
              className="px-2.5 py-1.5 text-xs rounded-md border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition whitespace-nowrap"
            >
              Durante esta sessão
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setShowTimed((v) => !v);
                setShowCond(false);
              }}
              className="px-2.5 py-1.5 text-xs rounded-md border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition whitespace-nowrap"
            >
              Por período
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setShowCond((v) => !v);
                setShowTimed(false);
              }}
              className="px-2.5 py-1.5 text-xs rounded-md border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition whitespace-nowrap"
            >
              Sob condições
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handle('allow_permanent')}
              className="px-2.5 py-1.5 text-xs rounded-md border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition whitespace-nowrap"
            >
              Permitir permanentemente
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handle('deny_permanent')}
              className="px-2.5 py-1.5 text-xs rounded-md border border-red-500/40 text-red-700 dark:text-red-400 hover:bg-red-500/10 transition whitespace-nowrap"
            >
              Negar permanentemente
            </button>
          </div>

          {showTimed && (
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="text-neutral-600 dark:text-neutral-400">
                Autorizar por (horas):
              </label>
              <input
                type="number"
                min={1}
                max={168}
                value={hours}
                onChange={(e) => setHours(Number(e.target.value) || 1)}
                className="w-20 rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1 font-mono tabular-nums"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  handle('allow_timed', {
                    expiresAt: new Date(Date.now() + hours * 3600_000).toISOString(),
                  })
                }
                className="px-3 py-1 rounded-md epoch-accent-bg font-medium"
              >
                Confirmar período
              </button>
            </div>
          )}

          {showCond && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div>
                <label className="block text-neutral-500 mb-1">Domínio permitido</label>
                <input
                  type="text"
                  value={domainFilter}
                  onChange={(e) => setDomainFilter(e.target.value)}
                  placeholder="ex: gmail.com"
                  className="w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1"
                />
              </div>
              <div>
                <label className="block text-neutral-500 mb-1">Horário inicial</label>
                <input
                  type="time"
                  value={windowStart}
                  onChange={(e) => setWindowStart(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1 font-mono"
                />
              </div>
              <div>
                <label className="block text-neutral-500 mb-1">Horário final</label>
                <input
                  type="time"
                  value={windowEnd}
                  onChange={(e) => setWindowEnd(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1 font-mono"
                />
              </div>
              <div className="sm:col-span-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    handle('allow_conditional', {
                      conditions: {
                        timeWindowStart: windowStart,
                        timeWindowEnd: windowEnd,
                        allowedDomains: domainFilter.trim() ? [domainFilter.trim()] : undefined,
                      },
                    })
                  }
                  className="px-3 py-1 rounded-md epoch-accent-bg font-medium"
                >
                  Confirmar condição
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
