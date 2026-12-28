import { marked, type Token, type TokensList } from 'marked';

/**
 * Validates Markdown link URLs against javascript:, data:, vbscript: injection.
 * Returns a safe href or null if rejected.
 */
export function sanitizeLinkUrl(rawHref: string | undefined | null): string | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('#') || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Parses GFM Markdown into structured AST tokens using marked.lexer.
 */
export function parseMarkdownTokens(markdown: string): TokensList {
  return marked.lexer(markdown || '', { gfm: true, breaks: true });
}

/**
 * Converts Markdown prose into clean, natural plain text suitable for TTS playback.
 * Removes raw symbols (#, **, *, `, >, -, links) so speech engines read fluidly.
 */
export function stripMarkdownForSpeech(markdown: string, maxChars = 3500): string {
  if (!markdown) return '';
  return markdown
    // Replace fenced code blocks with a concise spoken notice
    .replace(/```[\s\S]*?```/g, ' Bloco de código omitido na leitura. ')
    // Replace inline code backticks keeping the identifier
    .replace(/`([^`]+)`/g, '$1')
    // Replace markdown images ![alt](url) -> alt
    .replace(/!\[([^\]]*)\]\((?:[^)(]+|\([^)(]*\))*\)/g, '$1')
    // Replace markdown links [label](url) -> label
    .replace(/\[([^\]]+)\]\((?:[^)(]+|\([^)(]*\))*\)/g, '$1')
    // Strip ATX heading markers
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    // Strip blockquote markers
    .replace(/^\s{0,3}>\s?/gm, '')
    // Strip horizontal rules
    .replace(/^\s{0,3}([-*_])\s*(\1\s*){2,}$/gm, '')
    // Strip task list checkboxes and list markers
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    // Strip table separator lines and pipes
    .replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, '')
    .replace(/\|/g, ', ')
    // Strip bold / italic / strikethrough markers without corrupting snake_case identifiers
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|\s)\*([^*\n]+)\*(?=$|[\s.,!?;:])/g, '$1$2')
    .replace(/(^|\s)_([^_\n]+)_(?=$|[\s.,!?;:])/g, '$1$2')
    .replace(/~~(.*?)~~/g, '$1')
    // Clean only real HTML tags (preserve math comparisons like `a < b && c > d`)
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\/?>/g, ' ')
    // Normalize whitespace & newlines into readable pauses
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxChars);
}

/**
 * Formats seconds into mm:ss for audio player timers.
 */
export function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export type MarkdownToken = Token;
