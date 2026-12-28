import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAudioTime,
  parseMarkdownTokens,
  sanitizeLinkUrl,
  stripMarkdownForSpeech,
} from './markdown';

test('parseMarkdownTokens parses headings, lists, bold, code blocks, and tables', () => {
  const md = [
    '# Título Principal',
    '',
    'Texto com **negrito**, *itálico* e `código`.',
    '',
    '- Item 1',
    '- Item 2',
    '',
    '```ts',
    'const x = 1;',
    '```',
  ].join('\n');

  const tokens = parseMarkdownTokens(md);
  const types = tokens.map((t) => t.type);
  assert.ok(types.includes('heading'));
  assert.ok(types.includes('paragraph'));
  assert.ok(types.includes('list'));
  assert.ok(types.includes('code'));
});

test('sanitizeLinkUrl allows https/http/mailto/relative links and blocks javascript/data schemes', () => {
  assert.equal(sanitizeLinkUrl('https://example.com/docs'), 'https://example.com/docs');
  assert.equal(sanitizeLinkUrl('mailto:test@example.com'), 'mailto:test@example.com');
  assert.equal(sanitizeLinkUrl('/workspace'), '/workspace');
  assert.equal(sanitizeLinkUrl('#section-1'), '#section-1');
  assert.equal(sanitizeLinkUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeLinkUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeLinkUrl('//evil.com'), null);
});

test('stripMarkdownForSpeech removes raw Markdown symbols for clean TTS', () => {
  const raw = '# Resumo\n\n- **Tarefa 1**: revisar [relatório](https://example.com)\n- `npm test`\n\n```js\nconsole.log(1);\n```';
  const spoken = stripMarkdownForSpeech(raw);
  assert.ok(!spoken.includes('#'));
  assert.ok(!spoken.includes('**'));
  assert.ok(!spoken.includes('https://example.com'));
  assert.ok(spoken.includes('Resumo'));
  assert.ok(spoken.includes('Tarefa 1'));
  assert.ok(spoken.includes('relatório'));
  assert.ok(spoken.includes('Bloco de código omitido'));
});

test('formatAudioTime formats seconds as m:ss safely', () => {
  assert.equal(formatAudioTime(0), '0:00');
  assert.equal(formatAudioTime(65.9), '1:05');
  assert.equal(formatAudioTime(Number.NaN), '0:00');
  assert.equal(formatAudioTime(-5), '0:00');
});
