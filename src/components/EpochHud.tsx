import React from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Clock,
  Loader2,
  OctagonAlert,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import type { HudBehaviorId, HudSnapshot, PrimaryAreaId, RouteTarget } from '../utils/uiExperience';

interface EpochHudProps {
  hud: HudSnapshot;
  behavior: HudBehaviorId;
  activeArea: PrimaryAreaId;
  onNavigate: (target: RouteTarget) => void;
}

/**
 * Adaptive Heads-Up Display (Section 8):
 * - Minimal quiet text footprint when idle
 * - Expands discreetly only when a real operational state demands awareness
 * - Avoids repeating what is already prominently shown in the active workspace
 * - Never renders fake progress percentages or decorative pulsing dots
 */
export const EpochHud: React.FC<EpochHudProps> = ({
  hud,
  behavior,
  activeArea,
  onNavigate,
}) => {
  // Never hide critical safety/offline states even if user chose 'hidden'
  const isCritical = hud.severity === 'critical' || hud.state === 'offline' || hud.state === 'awaiting_permission';
  if (behavior === 'hidden' && !isCritical) {
    return null;
  }

  // Avoid duplicating active streaming status when user is already looking straight at the Assistant stream
  if (
    hud.compact &&
    behavior === 'minimal'
  ) {
    return (
      <span
        className="text-xs text-neutral-500 dark:text-neutral-400 whitespace-nowrap shrink-0 select-none"
        aria-live="polite"
      >
        {hud.label}
      </span>
    );
  }

  if (hud.compact) {
    return (
      <button
        type="button"
        onClick={() => onNavigate(hud.targetRoute)}
        className="inline-flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 transition whitespace-nowrap shrink-0"
        title="Abrir central de atividade"
        aria-live="polite"
      >
        <span>{hud.label}</span>
      </button>
    );
  }

  const suppressRedundantDetail =
    activeArea === 'assistant' &&
    (hud.state === 'executing' || hud.state === 'planning');

  const toneClasses =
    hud.severity === 'critical'
      ? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
      : hud.severity === 'warning'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
        : 'epoch-accent-soft text-neutral-900 dark:text-neutral-100';

  const renderIcon = () => {
    if (hud.state === 'offline') return <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    if (hud.state === 'suspended') return <OctagonAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    if (hud.state === 'awaiting_permission') return <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    if (hud.state === 'error' || hud.state === 'quota_limited') {
      return <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    }
    if (hud.state === 'executing' || hud.state === 'planning' || hud.state === 'consolidating') {
      return <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />;
    }
    return <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  };

  return (
    <button
      type="button"
      onClick={() => onNavigate(hud.targetRoute)}
      aria-live="polite"
      className={`inline-flex items-center gap-2 max-w-[420px] px-2.5 py-1 rounded-md border text-xs transition hover:opacity-90 ${toneClasses}`}
    >
      {renderIcon()}
      <span className="font-medium whitespace-nowrap shrink-0">{hud.label}</span>
      {!suppressRedundantDetail && behavior !== 'minimal' && (
        <>
          <span aria-hidden="true" className="opacity-40 hidden sm:inline">·</span>
          <span className="truncate hidden sm:inline opacity-90">{hud.detail}</span>
        </>
      )}
      {hud.verifiableStepText && behavior !== 'minimal' && (
        <span className="font-mono text-[11px] tabular-nums opacity-75 whitespace-nowrap shrink-0 hidden md:inline">
          ({hud.verifiableStepText})
        </span>
      )}
      <ChevronRight className="w-3 h-3 opacity-55 shrink-0" aria-hidden="true" />
    </button>
  );
};
