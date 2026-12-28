import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { UnifiedNotice } from '../utils/uiExperience';

interface UnifiedToastProps {
  notices: UnifiedNotice[];
  onDismiss: (id: string) => void;
}

/**
 * Unified Subtle Feedback Channel (Section 23):
 * Displays only 'subtle_feedback' and 'critical_alert' notices so the same event
 * is never duplicated across modal + banner + toast + HUD simultaneously.
 */
export const UnifiedToast: React.FC<UnifiedToastProps> = ({ notices, onDismiss }) => {
  const visible = notices
    .filter((n) => n.channel === 'subtle_feedback' || n.channel === 'critical_alert')
    .slice(0, 2);

  if (visible.length === 0) return null;

  return (
    <div
      className="fixed bottom-16 md:bottom-5 right-4 z-40 flex flex-col gap-2 max-w-sm pointer-events-none"
      aria-live="polite"
    >
      {visible.map((n) => (
        <div
          key={n.id}
          role={n.severity === 'critical' ? 'alert' : 'status'}
          className={`pointer-events-auto flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-lg border text-xs shadow-sm ${
            n.severity === 'critical'
              ? 'bg-red-950/95 border-red-500/40 text-red-100'
              : 'bg-white dark:bg-[#141417] border-neutral-200 dark:border-neutral-800 text-neutral-900 dark:text-neutral-100'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0">
            {n.severity === 'critical' && (
              <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="min-w-0">
              <p className="font-medium truncate">
                {n.title}
                {n.count > 1 && (
                  <span className="ml-1.5 font-mono text-[11px] opacity-70 tabular-nums">
                    ({n.count}x)
                  </span>
                )}
              </p>
              {n.detail && <p className="opacity-75 mt-0.5 line-clamp-2">{n.detail}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onDismiss(n.id)}
            aria-label="Dispensar aviso"
            className="p-0.5 opacity-60 hover:opacity-100 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
