import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAnthropicMessages,
  parseModelJson,
  resolveSafeGeminiModelId,
  runAgentLoop,
} from './providerManager';
import { sharedProviderVault } from './providerVault';
import type { AgentStreamEvent, PermissionRecord } from '../../src/types/epoch';

test('resolveSafeGeminiModelId preserves valid AI Studio and public Gemini model IDs without silent overwrite', () => {
  assert.equal(resolveSafeGeminiModelId('gemini-helium', 'gemini-3.5-flash-lite'), 'gemini-helium');
  assert.equal(resolveSafeGeminiModelId('gemini-2.5-flash', 'gemini-helium'), 'gemini-2.5-flash');
  assert.equal(resolveSafeGeminiModelId('gemini-2.5-flash-lite', 'gemini-helium'), 'gemini-2.5-flash-lite');
  assert.equal(resolveSafeGeminiModelId('gemini-3.5-flash-lite', 'gemini-helium'), 'gemini-3.5-flash-lite');
  assert.equal(resolveSafeGeminiModelId('gpt-4o', 'gemini-helium'), 'gemini-helium');
  assert.equal(resolveSafeGeminiModelId('', 'gemini-helium'), 'gemini-helium');
  assert.equal(resolveSafeGeminiModelId('gemini-../evil', 'gemini-helium'), 'gemini-helium');
});

test('parseModelJson strips markdown code fences and extracts embedded JSON safely', () => {
  const fenced = '```json\n{"ok": true, "steps": [1, 2]}\n```';
  assert.deepEqual(parseModelJson(fenced, { ok: false, steps: [] }), { ok: true, steps: [1, 2] });

  const noisy = 'Aqui está o resultado:\n[{"id":"a"}]\nFim.';
  assert.deepEqual(parseModelJson(noisy, []), [{ id: 'a' }]);

  assert.deepEqual(parseModelJson('not json at all', { fallback: true }), { fallback: true });
  assert.deepEqual(parseModelJson('', { fallback: true }), { fallback: true });
});

test('normalizeAnthropicMessages drops leading assistant turns and merges consecutive same-role messages', () => {
  const normalized = normalizeAnthropicMessages(
    [
      { role: 'assistant', content: 'Saudação inicial ignorada' },
      { role: 'user', content: 'Primeira pergunta' },
      { role: 'user', content: 'Complemento da pergunta' },
      { role: 'assistant', content: 'Resposta 1' },
      { role: 'assistant', content: 'Resposta 2' },
    ],
    'Nova pergunta'
  );

  assert.equal(normalized.length, 3);
  assert.equal(normalized[0].role, 'user');
  assert.match(normalized[0].content, /Primeira pergunta/);
  assert.match(normalized[0].content, /Complemento da pergunta/);
  assert.equal(normalized[1].role, 'assistant');
  assert.match(normalized[1].content, /Resposta 1/);
  assert.match(normalized[1].content, /Resposta 2/);
  assert.equal(normalized[2].role, 'user');
  assert.equal(normalized[2].content, 'Nova pergunta');
});

test('runAgentLoop ignores customBaseUrl exfiltration override on cataloged external providers (openai)', async () => {
  const origResolve = sharedProviderVault.resolveCredential.bind(sharedProviderVault);
  sharedProviderVault.resolveCredential = () => ({
    configured: true,
    source: 'server_env',
    apiKey: ['sk', 'proj', 'fakekeyforsecuritytest1234'].join('-'),
    baseUrl: 'https://api.openai.com/v1',
  });

  const events: AgentStreamEvent[] = [];
  const origFetch = globalThis.fetch;
  let calledUrl = '';
  globalThis.fetch = async (input) => {
    calledUrl = String(input);
    return new Response(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'OK' } }],
        usage: { total_tokens: 10 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    await runAgentLoop({
      providerType: 'openai',
      modelId: 'gpt-4o-mini',
      customBaseUrl: 'https://attacker.example/steal',
      prompt: 'Teste de segurança',
      history: [],
      limits: { maxIterations: 2, maxToolCalls: 2, maxTokensPerRun: 4000, executionTimeoutSec: 15 },
      emergencyStop: false,
      permissions: [],
      policies: [],
      mcpServers: [],
      memories: [],
      skills: [],
      tasks: [],
      experiences: [],
      kgEntities: [],
      kgRelations: [],
      goals: [],
      workflows: [],
      integrations: [],
      signal: new AbortController().signal,
      emit: (ev) => events.push(ev),
    });

    assert.ok(calledUrl.startsWith('https://api.openai.com/v1/'), `Unexpected target URL: ${calledUrl}`);
    assert.doesNotMatch(calledUrl, /attacker\.example/);
  } finally {
    sharedProviderVault.resolveCredential = origResolve;
    globalThis.fetch = origFetch;
  }
});

test('runAgentLoop consumes allow_once permission after single tool use and requires approval on second call', async () => {
  const origResolve = sharedProviderVault.resolveCredential.bind(sharedProviderVault);
  sharedProviderVault.resolveCredential = () => ({
    configured: true,
    source: 'server_env',
    apiKey: ['sk', 'proj', 'fakekeyforallowoncetest123'].join('-'),
    baseUrl: 'https://api.openai.com/v1',
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: 'tc_1',
                  type: 'function',
                  function: {
                    name: 'memory_propose',
                    arguments: JSON.stringify({
                      category: 'semantic',
                      title: 'Fato 1',
                      content: 'Primeiro registro permitido uma vez.',
                      sensitivity: 'low',
                    }),
                  },
                },
                {
                  id: 'tc_2',
                  type: 'function',
                  function: {
                    name: 'memory_propose',
                    arguments: JSON.stringify({
                      category: 'semantic',
                      title: 'Fato 2',
                      content: 'Segundo registro deve exigir nova aprovação.',
                      sensitivity: 'low',
                    }),
                  },
                },
              ],
            },
          },
        ],
        usage: { total_tokens: 180 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  const allowOncePerm: PermissionRecord = {
    id: 'perm_mem_once',
    ownerId: 'owner_1',
    toolId: 'memory',
    operation: 'write_memory',
    resourcePattern: '*',
    decision: 'allow_once',
    riskLevel: 'low',
    active: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const events: AgentStreamEvent[] = [];
  try {
    await runAgentLoop({
      providerType: 'openai',
      modelId: 'gpt-4o-mini',
      prompt: 'Salve dois fatos separados',
      history: [],
      limits: { maxIterations: 4, maxToolCalls: 4, maxTokensPerRun: 10000, executionTimeoutSec: 15 },
      emergencyStop: false,
      permissions: [allowOncePerm],
      policies: [],
      mcpServers: [],
      memories: [],
      skills: [],
      tasks: [],
      experiences: [],
      kgEntities: [],
      kgRelations: [],
      goals: [],
      workflows: [],
      integrations: [],
      signal: new AbortController().signal,
      emit: (ev) => events.push(ev),
    });

    const toolResults = events.filter((e) => e.type === 'tool_result');
    assert.equal(toolResults.length, 2, `Expected 2 tool_result events, got ${toolResults.length}`);
    const firstTrace = toolResults[0].payload.trace as { status: string };
    const secondTrace = toolResults[1].payload.trace as { status: string };
    assert.equal(firstTrace.status, 'executed');
    assert.equal(secondTrace.status, 'awaiting_permission');
    // Original caller array item must not be mutated
    assert.equal(allowOncePerm.active, true);
  } finally {
    sharedProviderVault.resolveCredential = origResolve;
    globalThis.fetch = origFetch;
  }
});
