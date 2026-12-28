import { assertSafeExternalUrlWithDns, redactSecrets, wrapUntrustedExternalData } from '../security';
import type { McpToolDescriptor } from '../../src/types/epoch';

interface JsonRpcResponse {
  jsonrpc: string;
  id?: string | number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpCallOptions {
  timeoutMs?: number;
  sessionId?: string;
  authHeaders?: Record<string, string>;
}

let nextJsonRpcId = 1;

function parseSseJsonRpcMatch(
  rawBuffer: string,
  expectedId: number | string
): { matched: JsonRpcResponse | null; remaining: string } {
  const normalized = rawBuffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remaining = blocks.pop() ?? '';

  for (const block of blocks) {
    const dataLines = block
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    const payload = dataLines.join('\n').trim();
    if (!payload) continue;
    try {
      const parsed = JSON.parse(payload) as JsonRpcResponse;
      if (parsed && (parsed.id === expectedId || String(parsed.id) === String(expectedId))) {
        return { matched: parsed, remaining };
      }
    } catch {
      // Ignore malformed SSE event chunks / keep-alives
    }
  }
  return { matched: null, remaining };
}

async function readSseForRpcId(
  res: Response,
  expectedId: number
): Promise<JsonRpcResponse | null> {
  if (!res.body) {
    const text = await res.text();
    return parseSseJsonRpcMatch(`${text}\n\n`, expectedId).matched;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        const { matched, remaining } = parseSseJsonRpcMatch(buffer, expectedId);
        buffer = remaining;
        if (matched) {
          await reader.cancel().catch(() => undefined);
          return matched;
        }
      }
      if (done) break;
    }
    if (buffer.trim()) {
      const { matched } = parseSseJsonRpcMatch(`${buffer}\n\n`, expectedId);
      if (matched) return matched;
    }
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function mcpJsonRpcCall(
  endpointUrl: string,
  method: string,
  params: Record<string, unknown> = {},
  options: McpCallOptions = {},
  isNotification = false
): Promise<
  | { ok: true; result: Record<string, unknown>; sessionId?: string }
  | { ok: false; error: string }
> {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const safe = await assertSafeExternalUrlWithDns(endpointUrl);
  if (!safe.ok) {
    return { ok: false, error: safe.reason };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const requestId = nextJsonRpcId++;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'User-Agent': 'EPOCH-MCP-Client/2.0',
    ...(options.authHeaders || {}),
  };
  if (options.sessionId) {
    headers['Mcp-Session-Id'] = options.sessionId;
  }

  const body = isNotification
    ? { jsonrpc: '2.0', method, params }
    : { jsonrpc: '2.0', id: requestId, method, params };

  try {
    const res = await fetch(safe.url.toString(), {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const returnedSessionId = res.headers.get('mcp-session-id') || options.sessionId;

    if (!res.ok) {
      return { ok: false, error: `Servidor MCP retornou HTTP ${res.status}.` };
    }

    if (isNotification || res.status === 202 || res.status === 204) {
      return { ok: true, result: {}, sessionId: returnedSessionId };
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    let parsed: JsonRpcResponse | null = null;

    if (contentType.includes('text/event-stream')) {
      parsed = await readSseForRpcId(res, requestId);
    } else {
      const rawText = await res.text();
      if (!rawText.trim()) {
        return { ok: true, result: {}, sessionId: returnedSessionId };
      }
      parsed = JSON.parse(rawText) as JsonRpcResponse;
    }

    if (!parsed) {
      return { ok: false, error: 'Resposta MCP não contém JSON-RPC 2.0 válido correspondente à requisição.' };
    }
    if (parsed.error) {
      return {
        ok: false,
        error: redactSecrets(`MCP Erro ${parsed.error.code}: ${parsed.error.message}`),
      };
    }
    return { ok: true, result: parsed.result || {}, sessionId: returnedSessionId };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, error: `Timeout de conexão MCP (${timeoutMs}ms).` };
    }
    return {
      ok: false,
      error: redactSecrets(err instanceof Error ? err.message : 'Falha na chamada MCP.'),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function initializeMcpSession(
  endpointUrl: string,
  authHeaders?: Record<string, string>,
  timeoutMs = 12_000
): Promise<
  | { ok: true; sessionId?: string; serverInfo?: { name?: string; version?: string } }
  | { ok: false; error: string }
> {
  const initRes = await mcpJsonRpcCall(
    endpointUrl,
    'initialize',
    {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'EPOCH', version: '2.0.0' },
    },
    { authHeaders, timeoutMs }
  );

  if (!initRes.ok) {
    return { ok: false, error: initRes.error };
  }

  // Send Streamable HTTP notifications/initialized handshake (non-fatal if server ignores notifications)
  await mcpJsonRpcCall(
    endpointUrl,
    'notifications/initialized',
    {},
    { sessionId: initRes.sessionId, authHeaders, timeoutMs: Math.min(timeoutMs, 5000) },
    true
  ).catch(() => undefined);

  return {
    ok: true,
    sessionId: initRes.sessionId,
    serverInfo: initRes.result.serverInfo as { name?: string; version?: string } | undefined,
  };
}

export interface McpDiscoveryResult {
  ok: boolean;
  error?: string;
  sessionId?: string;
  serverInfo?: { name?: string; version?: string };
  tools: McpToolDescriptor[];
  resources: Array<{ uri: string; name: string; mimeType?: string }>;
  prompts: Array<{ name: string; description?: string }>;
}

/**
 * Spec-compliant Streamable HTTP MCP discovery:
 * initialize -> Mcp-Session-Id -> notifications/initialized -> tools/list, resources/list, prompts/list.
 */
export async function discoverMcpServer(
  endpointUrl: string,
  options: { authHeaders?: Record<string, string>; timeoutMs?: number } = {}
): Promise<McpDiscoveryResult> {
  const init = await initializeMcpSession(endpointUrl, options.authHeaders, options.timeoutMs);
  if (!init.ok) {
    return { ok: false, error: init.error, tools: [], resources: [], prompts: [] };
  }

  const callOpts: McpCallOptions = {
    sessionId: init.sessionId,
    authHeaders: options.authHeaders,
    timeoutMs: options.timeoutMs,
  };

  const [toolsRes, resourcesRes, promptsRes] = await Promise.all([
    mcpJsonRpcCall(endpointUrl, 'tools/list', {}, callOpts),
    mcpJsonRpcCall(endpointUrl, 'resources/list', {}, callOpts),
    mcpJsonRpcCall(endpointUrl, 'prompts/list', {}, callOpts),
  ]);

  const tools = toolsRes.ok && Array.isArray(toolsRes.result.tools)
    ? (toolsRes.result.tools as Array<Record<string, unknown>>).slice(0, 100).map((t) => ({
        name: String(t.name || ''),
        description: typeof t.description === 'string' ? t.description.slice(0, 400) : undefined,
        inputSchema:
          t.inputSchema && typeof t.inputSchema === 'object'
            ? (t.inputSchema as Record<string, unknown>)
            : undefined,
      }))
    : [];

  const resources = resourcesRes.ok && Array.isArray(resourcesRes.result.resources)
    ? (resourcesRes.result.resources as Array<Record<string, unknown>>).slice(0, 100).map((r) => ({
        uri: String(r.uri || ''),
        name: String(r.name || r.uri || ''),
        mimeType: typeof r.mimeType === 'string' ? r.mimeType : undefined,
      }))
    : [];

  const prompts = promptsRes.ok && Array.isArray(promptsRes.result.prompts)
    ? (promptsRes.result.prompts as Array<Record<string, unknown>>).slice(0, 100).map((p) => ({
        name: String(p.name || ''),
        description: typeof p.description === 'string' ? p.description.slice(0, 400) : undefined,
      }))
    : [];

  return {
    ok: true,
    sessionId: init.sessionId,
    serverInfo: init.serverInfo,
    tools,
    resources,
    prompts,
  };
}

/**
 * Executes a remote MCP tool with proper Streamable HTTP session handshake
 * and wraps output inside an untrusted-data boundary.
 */
export async function executeMcpTool(
  endpointUrl: string,
  toolName: string,
  args: Record<string, unknown>,
  options: McpCallOptions = {}
): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
  let sessionId = options.sessionId;
  if (!sessionId) {
    const init = await initializeMcpSession(endpointUrl, options.authHeaders, options.timeoutMs);
    if (!init.ok) {
      return { ok: false, error: init.error };
    }
    sessionId = init.sessionId;
  }

  const res = await mcpJsonRpcCall(
    endpointUrl,
    'tools/call',
    {
      name: toolName,
      arguments: args,
    },
    { ...options, sessionId }
  );
  if (!res.ok) return res;
  const serialized = JSON.stringify(res.result, null, 2);
  return {
    ok: true,
    output: wrapUntrustedExternalData(`mcp:${toolName}`, serialized),
  };
}
