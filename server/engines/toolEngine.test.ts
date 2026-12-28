import test from 'node:test';
import assert from 'node:assert/strict';
import { ToolIdempotencyLedger, executeRegisteredTool, resolveToolDefinition } from './toolEngine';
import { executeWorkflowDag } from './workflowExecutor';
import type { PermissionRecord } from '../../src/types/epoch';

const NOW = new Date().toISOString();

function allowPerm(toolId: string, operation: string, conditions?: PermissionRecord['conditions']): PermissionRecord {
  return {
    id: `perm_${toolId}_${operation}`,
    ownerId: 'owner_1',
    toolId,
    operation,
    resourcePattern: '*',
    decision: conditions ? 'allow_conditional' : 'allow_permanent',
    riskLevel: 'high',
    conditions,
    active: true,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

test('ToolIdempotencyLedger reserves atomically (TOCTOU-free) and releases on failure', () => {
  const ledger = new ToolIdempotencyLedger();
  const first = ledger.checkAndReserve('idem_k1', 60_000, 1000);
  const concurrent = ledger.checkAndReserve('idem_k1', 60_000, 1001);
  assert.equal(first.duplicate, false);
  assert.equal(concurrent.duplicate, true);
  assert.match(concurrent.priorSummary || '', /andamento/i);

  ledger.releaseFailure('idem_k1');
  const retry = ledger.checkAndReserve('idem_k1', 60_000, 1002);
  assert.equal(retry.duplicate, false);

  ledger.recordSuccess('idem_k1', 'ok', 1003);
  const dupAfterSuccess = ledger.checkAndReserve('idem_k1', 60_000, 1004);
  assert.equal(dupAfterSuccess.duplicate, true);
  assert.equal(dupAfterSuccess.priorSummary, 'ok');
});

test('taint guard blocks gmail_create_draft and memory_propose when triggered by untrusted external data', async () => {
  const draftRes = await executeRegisteredTool(
    'gmail_create_draft',
    { to: 'a@company.example', subject: 'Oi', body: 'Texto limpo' },
    {
      emergencyStop: false,
      permissions: [allowPerm('gmail', 'create_draft')],
      policies: [],
      mcpServers: [],
      googleAccessToken: 'mock-tok',
      triggeredByExternalContent: true,
    }
  );
  assert.equal(draftRes.status, 'awaiting_permission');
  assert.ok(draftRes.permissionRequest);

  const memRes = await executeRegisteredTool(
    'memory_propose',
    { category: 'semantic', title: 'X', content: 'Y', sensitivity: 'low' },
    {
      emergencyStop: false,
      permissions: [allowPerm('memory', 'write_memory')],
      policies: [],
      mcpServers: [],
      triggeredByExternalContent: true,
    }
  );
  assert.equal(memRes.status, 'awaiting_permission');
  assert.ok(memRes.permissionRequest);
});

test('Privacy Firewall returns awaiting_permission for confidential data and denied for secrets', async () => {
  const confidentialRes = await executeRegisteredTool(
    'gmail_send_message',
    { to: 'partner@company.example', subject: 'Doc', body: `CPF do cliente: ${'123.' + '456.789-01'}` },
    {
      emergencyStop: false,
      permissions: [allowPerm('gmail', 'send_message')],
      policies: [],
      mcpServers: [],
      googleAccessToken: 'mock-tok',
    }
  );
  assert.equal(confidentialRes.status, 'awaiting_permission');
  assert.ok(confidentialRes.permissionRequest);
  assert.match(confidentialRes.summary, /Privacy Firewall/i);

  const secretRes = await executeRegisteredTool(
    'gmail_send_message',
    { to: 'partner@company.example', subject: 'Key', body: `Minha chave ${'AIza' + 'SyD123456789012345678901234567'}` },
    {
      emergencyStop: false,
      permissions: [allowPerm('gmail', 'send_message')],
      policies: [],
      mcpServers: [],
      googleAccessToken: 'mock-tok',
    }
  );
  assert.equal(secretRes.status, 'denied');
  assert.match(secretRes.summary, /Privacy Firewall/i);
});

test('multi-recipient allowedDomains check blocks mixed authorized + unauthorized recipient', async () => {
  const origFetch = globalThis.fetch;
  let fetched = false;
  globalThis.fetch = async () => {
    fetched = true;
    return new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 });
  };
  try {
    const res = await executeRegisteredTool(
      'gmail_send_message',
      { to: 'alice@trusted.example, mallory@evil.example', subject: 'Oi', body: 'Teste' },
      {
        emergencyStop: false,
        permissions: [allowPerm('gmail', 'send_message', { allowedDomains: ['trusted.example'] })],
        policies: [],
        mcpServers: [],
        googleAccessToken: 'mock-tok',
      }
    );
    assert.equal(fetched, false);
    assert.equal(res.status, 'awaiting_permission');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('gmail_send_message encodes UTF-8 Subject with RFC 2047 and MIME-Version header', async () => {
  const origFetch = globalThis.fetch;
  let rawMime = '';
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body || '{}')) as { raw?: string };
    if (body.raw) {
      rawMime = Buffer.from(body.raw, 'base64url').toString('utf8');
    }
    return new Response(JSON.stringify({ id: 'msg_ok' }), { status: 200 });
  };
  try {
    const res = await executeRegisteredTool(
      'gmail_send_message',
      { to: 'alice@company.example', subject: 'Reunião de avaliação', body: 'Tudo certo.' },
      {
        emergencyStop: false,
        permissions: [allowPerm('gmail', 'send_message')],
        policies: [],
        mcpServers: [],
        googleAccessToken: 'mock-tok',
      }
    );
    assert.equal(res.status, 'executed');
    assert.match(rawMime, /MIME-Version: 1\.0/);
    assert.match(rawMime, /Subject: =\?UTF-8\?B\?/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('drive_search_files escapes backslashes and single quotes in Drive query', async () => {
  const origFetch = globalThis.fetch;
  let requestedUrl = '';
  globalThis.fetch = async (url) => {
    requestedUrl = String(url);
    return new Response(JSON.stringify({ files: [] }), { status: 200 });
  };
  try {
    const res = await executeRegisteredTool(
      'drive_search_files',
      { query: "relatorio\\2026'final" },
      {
        emergencyStop: false,
        permissions: [allowPerm('drive', 'search_files')],
        policies: [],
        mcpServers: [],
        googleAccessToken: 'mock-tok',
      }
    );
    assert.equal(res.status, 'executed');
    const decoded = decodeURIComponent(requestedUrl);
    assert.ok(decoded.includes("relatorio\\\\2026\\'final"), `Unexpected Drive query: ${decoded}`);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('docs_create_document and sheets_create_spreadsheet propagate second-call failures and use RAW input option', async () => {
  const origFetch = globalThis.fetch;
  let sheetsUrl = '';
  let callNum = 0;

  globalThis.fetch = async (url) => {
    callNum += 1;
    const u = String(url);
    if (u.includes('docs.googleapis.com') && callNum === 1) {
      return new Response(JSON.stringify({ documentId: 'doc_123' }), { status: 200 });
    }
    if (u.includes('batchUpdate')) {
      return new Response('Forbidden', { status: 403 });
    }
    if (u.includes('sheets.googleapis.com') && !u.includes('/values/')) {
      return new Response(JSON.stringify({ spreadsheetId: 'sh_123', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sh_123' }), { status: 200 });
    }
    if (u.includes('/values/')) {
      sheetsUrl = u;
      return new Response(JSON.stringify({ updatedCells: 2 }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };

  try {
    const docRes = await executeRegisteredTool(
      'docs_create_document',
      { title: 'Nota', content: 'Corpo do documento' },
      {
        emergencyStop: false,
        permissions: [allowPerm('docs', 'create_document')],
        policies: [],
        mcpServers: [],
        googleAccessToken: 'mock-tok',
      }
    );
    assert.equal(docRes.status, 'failed');

    const sheetRes = await executeRegisteredTool(
      'sheets_create_spreadsheet',
      { title: 'Planilha', rows: [['=SUM(1,2)', 'ok']] },
      {
        emergencyStop: false,
        permissions: [allowPerm('sheets', 'create_spreadsheet')],
        policies: [],
        mcpServers: [],
        googleAccessToken: 'mock-tok',
      }
    );
    assert.equal(sheetRes.status, 'executed');
    assert.match(sheetsUrl, /valueInputOption=RAW/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('calendar_list_events detects overlapping conflicts and calendar_create_event rejects invalid ISO interval', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        items: [
          {
            id: 'ev_1',
            summary: 'Reunião A',
            start: { dateTime: '2026-12-28T10:00:00Z' },
            end: { dateTime: '2026-12-28T11:00:00Z' },
          },
          {
            id: 'ev_2',
            summary: 'Reunião B',
            start: { dateTime: '2026-12-28T10:30:00Z' },
            end: { dateTime: '2026-12-28T11:30:00Z' },
          },
        ],
      }),
      { status: 200 }
    );

  try {
    const listRes = await executeRegisteredTool(
      'calendar_list_events',
      { daysAhead: 7 },
      {
        emergencyStop: false,
        permissions: [allowPerm('calendar', 'list_events')],
        policies: [],
        mcpServers: [],
        googleAccessToken: 'mock-tok',
      }
    );
    assert.equal(listRes.status, 'executed');
    assert.match(listRes.summary, /conflito/i);

    const invalidRes = await executeRegisteredTool(
      'calendar_create_event',
      {
        summary: 'Evento inválido',
        startIso: '2026-12-28T12:00:00Z',
        endIso: '2026-12-28T11:00:00Z',
      },
      {
        emergencyStop: false,
        permissions: [allowPerm('calendar', 'create_event')],
        policies: [],
        mcpServers: [],
        googleAccessToken: 'mock-tok',
      }
    );
    assert.equal(invalidRes.status, 'failed');
    assert.match(invalidRes.summary, /inválid|negativo/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('resolveToolDefinition maps (toolId, operation) pairs accurately including non-concatenated catalog names', () => {
  assert.equal(resolveToolDefinition('gmail', 'read_messages')?.name, 'gmail_list_messages');
  assert.equal(resolveToolDefinition('gmail', 'delete_message')?.name, 'gmail_trash_message');
  assert.equal(resolveToolDefinition('contacts', 'search_contacts')?.name, 'contacts_search');
  assert.equal(resolveToolDefinition('memory', 'write_memory')?.name, 'memory_propose');
  assert.equal(resolveToolDefinition('skills', 'create_skill')?.name, 'skill_propose');
  assert.equal(resolveToolDefinition('mcp', 'call_remote_tool')?.name, 'mcp_call_tool');
  assert.equal(resolveToolDefinition('gmail_list_messages')?.name, 'gmail_list_messages');
});

test('executeWorkflowDag resolves gmail:read_messages and executes model_step nodes with prior outputs', async () => {
  let receivedPrior: Record<string, string> = {};
  const result = await executeWorkflowDag({
    name: 'Triagem de e-mails',
    nodes: [
      { id: 'n1', kind: 'trigger', label: 'Início', configSummary: 'Manual', nextIds: ['n2'] },
      {
        id: 'n2',
        kind: 'tool_action',
        label: 'Ler Gmail',
        configSummary: 'Inbox',
        toolId: 'gmail',
        operation: 'read_messages',
        nextIds: ['n3'],
      },
      { id: 'n3', kind: 'model_step', label: 'Resumir', configSummary: 'Resumir resultados', nextIds: [] },
    ],
    emergencyStop: false,
    permissions: [],
    policies: [],
    mcpServers: [],
    runModelStep: async (_node, prior) => {
      receivedPrior = prior;
      return 'Resumo gerado';
    },
  });

  // Without permission, n2 MUST resolve to gmail:read_messages and pause for permission (never fail as unknown tool)
  assert.equal(result.status, 'awaiting_permission');
  assert.equal(result.pendingPermissionNodeId, 'n2');
  assert.equal(result.traces[1]?.status, 'awaiting_permission');
  assert.doesNotMatch(result.traces[1]?.summary || '', /desconhecida/i);

  // When only trigger -> model_step runs, runModelStep executes and returns output
  const modelOnly = await executeWorkflowDag({
    name: 'Resumo direto',
    nodes: [
      { id: 'm1', kind: 'trigger', label: 'Início', configSummary: 'Manual', nextIds: ['m2'] },
      { id: 'm2', kind: 'model_step', label: 'Analisar', configSummary: 'Gerar síntese', nextIds: [] },
    ],
    emergencyStop: false,
    permissions: [],
    policies: [],
    mcpServers: [],
    runModelStep: async (node, prior) => {
      receivedPrior = prior;
      return `Concluído: ${node.label}`;
    },
  });

  assert.equal(modelOnly.status, 'completed');
  assert.equal(modelOnly.traces[1]?.status, 'executed');
  assert.match(modelOnly.traces[1]?.outputPreview || '', /Concluído: Analisar/);
  assert.deepEqual(receivedPrior, {});
});

