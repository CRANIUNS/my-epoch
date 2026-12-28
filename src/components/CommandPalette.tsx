import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search, ShieldAlert, X } from 'lucide-react';
import {
  searchEpochIndex,
  type SearchCorpusInput,
  type SearchResultItem,
} from '../utils/uiExperience';

interface CommandPaletteProps {
  open: boolean;
  corpus: SearchCorpusInput;
  onClose: () => void;
  onSelect: (item: SearchResultItem) => void;
}

/**
 * Universal Search & Command Palette (Section 22):
 * - Triggered via Cmd/Ctrl+K or visible search trigger
 * - Searches conversations, files, memories, skills, tasks, goals, workflows, agents, integrations, settings, and commands
 * - Never silently executes sensitive actions; marks unavailable items honestly
 */
export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  corpus,
  onClose,
  onSelect,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const results = useMemo(() => searchEpochIndex(query, corpus, 16), [query, corpus]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const timer = setTimeout(() => inputRef.current?.focus(), 20);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-cmd-idx="${activeIndex}"]`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  if (!open) return null;

  const moveSelection = (delta: 1 | -1) => {
    if (results.length === 0) return;
    let next = activeIndex;
    for (let i = 0; i < results.length; i += 1) {
      next = (next + delta + results.length) % results.length;
      if (!results[next].disabledReason) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveSelection(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveSelection(-1);
    } else if (e.key === 'Enter' && results[activeIndex]) {
      e.preventDefault();
      const chosen = results[activeIndex];
      if (!chosen.disabledReason) {
        onSelect(chosen);
        onClose();
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/50"
      role="dialog"
      aria-modal="true"
      aria-label="Busca universal e paleta de comandos"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 px-4 h-12 border-b border-neutral-200 dark:border-neutral-800">
          <Search className="w-4 h-4 text-neutral-400 shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar conversas, memórias, arquivos, skills, objetivos ou comandos..."
            aria-label="Pesquisar no EPOCH"
            className="flex-1 bg-transparent text-sm text-neutral-950 dark:text-neutral-50 placeholder:text-neutral-400 outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar busca"
            className="p-1 rounded text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div ref={listRef} className="max-h-[52vh] overflow-y-auto py-1.5" role="listbox">
          {results.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-neutral-500">
              Nenhum item encontrado para &ldquo;{query}&rdquo;.
            </div>
          ) : (
            results.map((item, idx) => {
              const selected = idx === activeIndex;
              const disabled = Boolean(item.disabledReason);
              return (
                <button
                  key={item.id}
                  data-cmd-idx={idx}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={disabled}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    if (disabled) return;
                    onSelect(item);
                    onClose();
                  }}
                  className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 transition ${
                    selected
                      ? 'bg-neutral-100 dark:bg-neutral-900'
                      : 'hover:bg-neutral-50 dark:hover:bg-neutral-900/60'
                  } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-medium text-neutral-950 dark:text-neutral-50 truncate">
                        {item.title}
                      </span>
                      <span className="text-[11px] text-neutral-500 shrink-0">
                        · {item.kindLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-neutral-500 truncate mt-0.5">
                      {disabled ? item.disabledReason : item.subtitle}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-[11px] text-neutral-400">
                    {item.requiresConfirmation && (
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-500" aria-label="Requer confirmação" />
                    )}
                    {selected && !disabled && <CornerDownLeft className="w-3.5 h-3.5" aria-hidden="true" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-[11px] text-neutral-500">
          <span>↑↓ navegar · Enter abrir · Esc fechar</span>
          <span>Operações sensíveis sempre respeitam Zero Trust</span>
        </div>
      </div>
    </div>
  );
};
