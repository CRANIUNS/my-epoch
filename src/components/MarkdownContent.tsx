import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { Token, Tokens } from 'marked';
import { parseMarkdownTokens, sanitizeLinkUrl } from '../utils/markdown';

interface Props {
  content: string;
  className?: string;
}

const CodeBlock: React.FC<{ text: string; lang?: string }> = ({ text, lang }) => {
  const [copied, setCopied] = useState(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <div className="my-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-950 text-neutral-100 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-neutral-800 bg-neutral-900/90 text-[11px] text-neutral-400">
        <span className="font-mono uppercase tracking-wider">{lang || 'código'}</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copiar bloco de código"
          className="inline-flex items-center gap-1 text-neutral-400 hover:text-neutral-100 transition"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copiado' : 'Copiar'}</span>
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-xs font-mono leading-relaxed">
        <code>{text}</code>
      </pre>
    </div>
  );
};

function renderInlineTokens(tokens: Token[] | undefined, keyPrefix: string): React.ReactNode {
  if (!tokens || tokens.length === 0) return null;

  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-i-${idx}`;
    switch (token.type) {
      case 'text': {
        const t = token as Tokens.Text;
        if (t.tokens && t.tokens.length > 0) {
          return <React.Fragment key={key}>{renderInlineTokens(t.tokens, key)}</React.Fragment>;
        }
        return <React.Fragment key={key}>{t.text}</React.Fragment>;
      }
      case 'escape': {
        const t = token as Tokens.Escape;
        return <React.Fragment key={key}>{t.text}</React.Fragment>;
      }
      case 'strong': {
        const t = token as Tokens.Strong;
        return (
          <strong key={key} className="font-semibold text-neutral-950 dark:text-neutral-50">
            {renderInlineTokens(t.tokens, key)}
          </strong>
        );
      }
      case 'em': {
        const t = token as Tokens.Em;
        return (
          <em key={key} className="italic">
            {renderInlineTokens(t.tokens, key)}
          </em>
        );
      }
      case 'del': {
        const t = token as Tokens.Del;
        return (
          <del key={key} className="line-through text-neutral-500">
            {renderInlineTokens(t.tokens, key)}
          </del>
        );
      }
      case 'codespan': {
        const t = token as Tokens.Codespan;
        return (
          <code
            key={key}
            className="font-mono text-[0.85em] px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800/90 border border-neutral-200/80 dark:border-neutral-700/80 text-neutral-900 dark:text-neutral-100"
          >
            {t.text}
          </code>
        );
      }
      case 'link': {
        const t = token as Tokens.Link;
        const safeHref = sanitizeLinkUrl(t.href);
        const label = t.tokens && t.tokens.length > 0 ? renderInlineTokens(t.tokens, key) : t.text;
        if (!safeHref) {
          return <span key={key}>{label}</span>;
        }
        const isExternal = safeHref.startsWith('http://') || safeHref.startsWith('https://');
        return (
          <a
            key={key}
            href={safeHref}
            title={t.title || undefined}
            target={isExternal ? '_blank' : undefined}
            rel={isExternal ? 'noopener noreferrer' : undefined}
            className="underline decoration-neutral-400 dark:decoration-neutral-500 underline-offset-2 hover:text-neutral-950 dark:hover:text-white transition"
          >
            {label}
          </a>
        );
      }
      case 'image': {
        const t = token as Tokens.Image;
        const safeSrc = sanitizeLinkUrl(t.href);
        if (!safeSrc || safeSrc.startsWith('mailto:')) {
          return <span key={key}>{t.text || 'Imagem'}</span>;
        }
        return (
          <a
            key={key}
            href={safeSrc}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 underline decoration-neutral-400 underline-offset-2 text-xs"
          >
            {t.text || safeSrc}
          </a>
        );
      }
      case 'br':
        return <br key={key} />;
      case 'html': {
        // Never inject raw HTML; display safely as plain text if present
        const t = token as Tokens.HTML;
        return <React.Fragment key={key}>{t.raw}</React.Fragment>;
      }
      default: {
        const raw = 'raw' in token && typeof token.raw === 'string' ? token.raw : '';
        return <React.Fragment key={key}>{raw}</React.Fragment>;
      }
    }
  });
}

function renderBlockTokens(tokens: Token[], keyPrefix: string): React.ReactNode {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-b-${idx}`;
    switch (token.type) {
      case 'space':
        return null;
      case 'heading': {
        const t = token as Tokens.Heading;
        const children = renderInlineTokens(t.tokens, key);
        if (t.depth === 1) {
          return (
            <h2
              key={key}
              className="font-display text-lg font-semibold tracking-tight text-neutral-950 dark:text-neutral-50 mt-4 first:mt-0 mb-2 pb-1 border-b border-neutral-200 dark:border-neutral-800"
            >
              {children}
            </h2>
          );
        }
        if (t.depth === 2) {
          return (
            <h2
              key={key}
              className="font-display text-base font-semibold tracking-tight text-neutral-950 dark:text-neutral-50 mt-4 first:mt-0 mb-1.5"
            >
              {children}
            </h2>
          );
        }
        if (t.depth === 3) {
          return (
            <h3
              key={key}
              className="font-display text-sm font-semibold text-neutral-950 dark:text-neutral-100 mt-3 first:mt-0 mb-1"
            >
              {children}
            </h3>
          );
        }
        return (
          <h4
            key={key}
            className="font-display text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 mt-3 first:mt-0 mb-1"
          >
            {children}
          </h4>
        );
      }
      case 'paragraph': {
        const t = token as Tokens.Paragraph;
        return (
          <p key={key} className="my-2 first:mt-0 last:mb-0 leading-relaxed">
            {renderInlineTokens(t.tokens, key)}
          </p>
        );
      }
      case 'text': {
        const t = token as Tokens.Text;
        if (t.tokens && t.tokens.length > 0) {
          return <span key={key}>{renderInlineTokens(t.tokens, key)}</span>;
        }
        return <span key={key}>{t.text}</span>;
      }
      case 'list': {
        const t = token as Tokens.List;
        const ListTag = t.ordered ? 'ol' : 'ul';
        const listStyle = t.ordered ? 'list-decimal' : 'list-disc';
        return (
          <ListTag
            key={key}
            start={t.ordered && typeof t.start === 'number' ? t.start : undefined}
            className={`${listStyle} pl-5 my-2.5 space-y-1.5 marker:text-neutral-400 dark:marker:text-neutral-500`}
          >
            {t.items.map((item, itemIdx) => {
              const itemKey = `${key}-li-${itemIdx}`;
              const isTask = Boolean(item.task);
              return (
                <li
                  key={itemKey}
                  className={`leading-relaxed ${isTask ? 'list-none -ml-5 flex items-start gap-2' : ''}`}
                >
                  {isTask && (
                    <input
                      type="checkbox"
                      checked={Boolean(item.checked)}
                      readOnly
                      tabIndex={-1}
                      aria-label={item.checked ? 'Concluído' : 'Pendente'}
                      className="mt-1 rounded border-neutral-400 dark:border-neutral-600 accent-neutral-900 dark:accent-neutral-100"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    {renderBlockTokens(item.tokens, itemKey)}
                  </div>
                </li>
              );
            })}
          </ListTag>
        );
      }
      case 'code': {
        const t = token as Tokens.Code;
        return <CodeBlock key={key} text={t.text} lang={t.lang} />;
      }
      case 'blockquote': {
        const t = token as Tokens.Blockquote;
        return (
          <blockquote
            key={key}
            className="my-3 pl-3.5 border-l-2 border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 italic"
          >
            {renderBlockTokens(t.tokens, key)}
          </blockquote>
        );
      }
      case 'hr':
        return (
          <hr key={key} className="my-4 border-neutral-200 dark:border-neutral-800" />
        );
      case 'table': {
        const t = token as Tokens.Table;
        return (
          <div
            key={key}
            className="my-3 overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800"
          >
            <table className="w-full text-xs border-collapse">
              <thead className="bg-neutral-100 dark:bg-neutral-900">
                <tr>
                  {t.header.map((cell, ci) => (
                    <th
                      key={`${key}-th-${ci}`}
                      style={{ textAlign: t.align[ci] || 'left' }}
                      className="px-3 py-2 font-semibold text-neutral-900 dark:text-neutral-100 border-b border-neutral-200 dark:border-neutral-800"
                    >
                      {renderInlineTokens(cell.tokens, `${key}-th-${ci}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {t.rows.map((row, ri) => (
                  <tr key={`${key}-tr-${ri}`}>
                    {row.map((cell, ci) => (
                      <td
                        key={`${key}-td-${ri}-${ci}`}
                        style={{ textAlign: t.align[ci] || 'left' }}
                        className="px-3 py-2 text-neutral-700 dark:text-neutral-300"
                      >
                        {renderInlineTokens(cell.tokens, `${key}-td-${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case 'html': {
        const t = token as Tokens.HTML;
        return (
          <p key={key} className="my-2 whitespace-pre-wrap">
            {t.raw}
          </p>
        );
      }
      default: {
        const raw = 'raw' in token && typeof token.raw === 'string' ? token.raw : '';
        if (!raw.trim()) return null;
        return (
          <p key={key} className="my-2 whitespace-pre-wrap">
            {raw}
          </p>
        );
      }
    }
  });
}

export const MarkdownContent: React.FC<Props> = ({ content, className = '' }) => {
  const tokens = useMemo(() => parseMarkdownTokens(content), [content]);

  return (
    <div className={`epoch-markdown text-sm leading-relaxed break-words ${className}`}>
      {renderBlockTokens(tokens, 'md')}
    </div>
  );
};
