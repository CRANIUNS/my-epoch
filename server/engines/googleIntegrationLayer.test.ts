import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGoogleEcosystemDiagnostics,
  classifyGoogleApiError,
  EVALUATED_EXTRA_GOOGLE_SERVICES,
  GOOGLE_CORE_SERVICES,
  GOOGLE_STATUS_LABELS,
  inspectGoogleAccessToken,
  probeGoogleService,
  resetGoogleIntegrationRuntimeStateForTests,
  resolveServerOfflineGoogleToken,
  revokeGoogleAccessToken,
} from './googleIntegrationLayer';
import {
  executeRegisteredTool,
  resolveToolDefinition,
  ToolIdempotencyLedger,
} from './toolEngine';
import type { PermissionRecord } from '../../src/types/epoch';

function allowPerm(toolId: string, operation: string): PermissionRecord {
  return {
    id: `perm-${toolId}-${operation}`,
    ownerId: 'owner-1',
    toolId,
    operation,
    resourcePattern: '*',
    decision: 'allow_permanent',
    riskLevel: 'medium',
    active: true,
  };
}

function mockJsonResponse(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('Google Integration Layer: classifies all structured Google API errors accurately and redacts secrets', () => {
  assert.equal(Object.keys(GOOGLE_STATUS_LABELS).length, 9);

  const expired = classifyGoogleApiError(401, { error: { message: 'Invalid Credentials' } }, 'Gmail');
  assert.equal(expired.status, 'token_expired');

  const disabled = classifyGoogleApiError(
    403,
    {
      error: {
        message: 'Gmail API has not been used in project 123 before or it is disabled.',
        details: [{ reason: 'SERVICE_DISABLED' }],
      },
    },
    'Gmail'
  );
  assert.equal(disabled.status, 'api_disabled');

  const scope = classifyGoogleApiError(
    403,
    {
      error: {
        message: 'Request had insufficient authentication scopes.',
        details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
      },
    },
    'Gmail',
    'https://www.googleapis.com/auth/gmail.send'
  );
  assert.equal(scope.status, 'partially_authorized');

  const quota = classifyGoogleApiError(
    429,
    { error: { message: 'Rate Limit Exceeded', errors: [{ reason: 'rateLimitExceeded' }] } },
    'Google Drive'
  );
  assert.equal(quota.status, 'quota_exceeded');
  assert.equal(quota.retryable, true);

  const unavailable = classifyGoogleApiError(503, { error: { message: 'Backend Error' } }, 'Google Calendar');
  assert.equal(unavailable.status, 'temporarily_unavailable');
  assert.equal(unavailable.retryable, true);

  const badReq = classifyGoogleApiError(400, { error: { message: 'Invalid range syntax' } }, 'Google Sheets');
  assert.equal(badReq.status, 'implementation_error');

  const leakCheck = classifyGoogleApiError(
    401,
    { error: { message: 'Failed with token ya29.a0ARrdaM_secret_value_1234567890' } },
    'Gmail'
  );
  assert.ok(!leakCheck.userMessage.includes('ya29.a0ARrdaM_secret'));
});

test('Google Integration Layer: token introspection uses POST form body (never exposes token in URL)', async () => {
  resetGoogleIntegrationRuntimeStateForTests();
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedMethod = '';
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedMethod = init?.method || 'GET';
      return mockJsonResponse(200, {
        scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.readonly',
        expires_in: '3500',
        email: 'owner@my-epoch.dev',
      });
    }) as typeof fetch;

    const info = await inspectGoogleAccessToken('ya29.test_access_token_xyz', true);
    assert.equal(info.valid, true);
    assert.equal(capturedMethod, 'POST');
    assert.equal(capturedUrl, 'https://oauth2.googleapis.com/tokeninfo');
    assert.ok(!capturedUrl.includes('ya29.'));
    assert.equal(info.grantedScopes.length, 2);
    assert.equal(info.expiresInSec, 3500);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Google Integration Layer: non-destructive probes distinguish operational, api_disabled, and partially_authorized', async () => {
  resetGoogleIntegrationRuntimeStateForTests();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('oauth2.googleapis.com/tokeninfo')) {
        return mockJsonResponse(200, {
          scope: [
            'https://www.googleapis.com/auth/gmail.readonly',
            'https://www.googleapis.com/auth/documents',
            'https://www.googleapis.com/auth/spreadsheets',
          ].join(' '),
          expires_in: '2400',
        });
      }
      if (url.includes('gmail.googleapis.com/gmail/v1/users/me/profile')) {
        return mockJsonResponse(200, { emailAddress: 'owner@my-epoch.dev' });
      }
      if (url.includes('docs.googleapis.com/v1/documents/epoch_readonly_health_probe')) {
        // 404 on non-existent probe ID means Docs API IS enabled & authorized (no doc created!)
        return mockJsonResponse(404, { error: { message: 'Requested entity was not found.' } });
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/epoch_readonly_health_probe')) {
        return mockJsonResponse(403, {
          error: {
            message: 'Google Sheets API has not been used in project before or it is disabled.',
            details: [{ reason: 'SERVICE_DISABLED' }],
          },
        });
      }
      return mockJsonResponse(404, {});
    }) as typeof fetch;

    const gmailProbe = await probeGoogleService('gmail', 'ya29.probe_token_1');
    assert.equal(gmailProbe.status, 'partially_authorized'); // only 1/4 gmail scopes granted
    assert.equal(gmailProbe.missingScopes.length, 3);

    const docsProbe = await probeGoogleService('docs', 'ya29.probe_token_1');
    assert.equal(docsProbe.status, 'operational'); // 404 proves API enabled + full scope granted

    const sheetsProbe = await probeGoogleService('sheets', 'ya29.probe_token_1');
    assert.equal(sheetsProbe.status, 'api_disabled');
    assert.equal(sheetsProbe.ownerActionRequired, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Google Integration Layer: standalone offline refresh handles valid token and 7-day Testing Mode invalid_grant', async () => {
  resetGoogleIntegrationRuntimeStateForTests();
  const originalFetch = globalThis.fetch;
  const prevId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const prevSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const prevRefresh = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;

  try {
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'real-client-id-1234567890.apps.googleusercontent.com';
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = ['GOCSPX', 'real-secret-value-12345678'].join('-');
    process.env.GOOGLE_OAUTH_REFRESH_TOKEN = '1//0gRealRefreshTokenValue1234567890';

    // 1. Valid refresh
    globalThis.fetch = (async () =>
      mockJsonResponse(200, {
        access_token: 'ya29.refreshed_offline_token',
        expires_in: 3600,
        scope: 'https://www.googleapis.com/auth/calendar.readonly',
      })) as typeof fetch;

    const okRes = await resolveServerOfflineGoogleToken();
    assert.equal(okRes.ok, true);
    assert.equal(okRes.accessToken, 'ya29.refreshed_offline_token');

    // 2. Expired 7-day Testing Mode refresh token
    resetGoogleIntegrationRuntimeStateForTests();
    globalThis.fetch = (async () =>
      mockJsonResponse(400, {
        error: 'invalid_grant',
        error_description: 'Token has been expired or revoked.',
      })) as typeof fetch;

    const expiredRes = await resolveServerOfflineGoogleToken();
    assert.equal(expiredRes.ok, false);
    assert.equal(expiredRes.expiredRefreshToken, true);
    assert.ok(expiredRes.error?.includes('7 dias'));
  } finally {
    globalThis.fetch = originalFetch;
    if (prevId === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    else process.env.GOOGLE_OAUTH_CLIENT_ID = prevId;
    if (prevSecret === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    else process.env.GOOGLE_OAUTH_CLIENT_SECRET = prevSecret;
    if (prevRefresh === undefined) delete process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
    else process.env.GOOGLE_OAUTH_REFRESH_TOKEN = prevRefresh;
  }
});

test('Google Integration Layer: revocation calls official Google endpoint and reports extra services honestly', async () => {
  resetGoogleIntegrationRuntimeStateForTests();
  const originalFetch = globalThis.fetch;
  let calledRevoke = false;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input) === 'https://oauth2.googleapis.com/revoke') {
        calledRevoke = true;
        return new Response('', { status: 200 });
      }
      return mockJsonResponse(404, {});
    }) as typeof fetch;

    const rev = await revokeGoogleAccessToken('ya29.revoke_me_token');
    assert.equal(calledRevoke, true);
    assert.equal(rev.ok, true);
    assert.equal(rev.revokedRemote, true);

    const snap = await buildGoogleEcosystemDiagnostics(undefined);
    assert.equal(snap.services.length, GOOGLE_CORE_SERVICES.length);
    assert.equal(snap.evaluatedExtraServices.length, EVALUATED_EXTRA_GOOGLE_SERVICES.length);
    for (const extra of snap.evaluatedExtraServices) {
      assert.equal(extra.implemented, false);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Expanded Real Google Agent Tools: resolve aliases and execute all 12 new operations under Zero Trust', async () => {
  resetGoogleIntegrationRuntimeStateForTests();
  // Verify dot-alias resolution for all requested agent operations
  assert.equal(resolveToolDefinition('gmail.read')?.name, 'gmail_read_message');
  assert.equal(resolveToolDefinition('drive.upload')?.name, 'drive_upload_file');
  assert.equal(resolveToolDefinition('drive.download')?.name, 'drive_download_file');
  assert.equal(resolveToolDefinition('drive.move')?.name, 'drive_move_file');
  assert.equal(resolveToolDefinition('docs.read')?.name, 'docs_read_document');
  assert.equal(resolveToolDefinition('docs.edit')?.name, 'docs_edit_document');
  assert.equal(resolveToolDefinition('sheets.read')?.name, 'sheets_read_range');
  assert.equal(resolveToolDefinition('sheets.update')?.name, 'sheets_update_range');
  assert.equal(resolveToolDefinition('sheets.append')?.name, 'sheets_append_rows');
  assert.equal(resolveToolDefinition('slides.edit')?.name, 'slides_edit_presentation');
  assert.equal(resolveToolDefinition('calendar.update')?.name, 'calendar_update_event');
  assert.equal(resolveToolDefinition('tasks.complete')?.name, 'gtasks_complete_task');

  // Zero Trust: without explicit permission, even read tools must await owner approval
  const blocked = await executeRegisteredTool(
    'gmail_read_message',
    { messageId: 'm-1' },
    {
      emergencyStop: false,
      permissions: [],
      policies: [],
      mcpServers: [],
      googleAccessToken: 'ya29.valid',
    }
  );
  assert.equal(blocked.status, 'awaiting_permission');

  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });

      if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/msg-99?format=full')) {
        const bodyB64 = Buffer.from('Conteúdo de teste não destrutivo', 'utf8').toString('base64url');
        return mockJsonResponse(200, {
          id: 'msg-99',
          threadId: 'th-1',
          snippet: 'Conteúdo de teste',
          payload: {
            mimeType: 'text/plain',
            headers: [
              { name: 'Subject', value: 'Assunto Teste' },
              { name: 'From', value: 'test@example.com' },
            ],
            body: { data: bodyB64 },
          },
        });
      }
      if (url.includes('upload/drive/v3/files?uploadType=multipart')) {
        return mockJsonResponse(200, { id: 'file-up-1', name: 'nota.md', mimeType: 'text/markdown' });
      }
      if (url.includes('drive/v3/files/file-dl-1?fields=id,name,mimeType,size')) {
        return mockJsonResponse(200, { id: 'file-dl-1', name: 'doc.gdoc', mimeType: 'application/vnd.google-apps.document' });
      }
      if (url.includes('drive/v3/files/file-dl-1/export?mimeType=text%2Fplain')) {
        return new Response('Texto exportado do Google Doc', { status: 200 });
      }
      if (url.includes('drive/v3/files/file-mv-1?fields=id,name,parents')) {
        return mockJsonResponse(200, { id: 'file-mv-1', name: 'rel.txt', parents: ['old-folder'] });
      }
      if (url.includes('drive/v3/files/file-mv-1?addParents=new-folder')) {
        return mockJsonResponse(200, { id: 'file-mv-1', name: 'rel.txt', parents: ['new-folder'] });
      }
      if (url.includes('docs.googleapis.com/v1/documents/doc-1') && method === 'GET') {
        return mockJsonResponse(200, {
          documentId: 'doc-1',
          title: 'Plano EPOCH',
          body: { content: [{ paragraph: { elements: [{ textRun: { content: 'Linha 1\n' } }] } }] },
        });
      }
      if (url.includes('docs.googleapis.com/v1/documents/doc-1:batchUpdate')) {
        return mockJsonResponse(200, { documentId: 'doc-1', replies: [{}] });
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sh-1/values/A1%3AB2') && method === 'GET') {
        return mockJsonResponse(200, { range: 'A1:B2', values: [['Nome', 'Status'], ['EPOCH', 'OK']] });
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sh-1/values/A1%3AB2?valueInputOption=RAW') && method === 'PUT') {
        return mockJsonResponse(200, { updatedCells: 2 });
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sh-1/values/A1:append?valueInputOption=RAW')) {
        return mockJsonResponse(200, { updates: { updatedRows: 1 } });
      }
      if (url.includes('slides.googleapis.com/v1/presentations/sl-1:batchUpdate')) {
        return mockJsonResponse(200, { presentationId: 'sl-1', replies: [{}] });
      }
      if (url.includes('calendar/v3/calendars/primary/events/ev-1') && method === 'PATCH') {
        return mockJsonResponse(200, { id: 'ev-1', summary: 'Reunião Atualizada', htmlLink: 'https://calendar.google.com/event' });
      }
      if (url.includes('tasks/v1/lists/@default/tasks/tk-1') && method === 'PATCH') {
        return mockJsonResponse(200, { id: 'tk-1', status: 'completed' });
      }
      return mockJsonResponse(404, { error: { message: `Unexpected mock URL: ${url}` } });
    }) as typeof fetch;

    const baseCtx = {
      emergencyStop: false,
      policies: [],
      mcpServers: [],
      googleAccessToken: 'ya29.valid_test_token',
      idempotencyLedger: new ToolIdempotencyLedger(),
    };

    const r1 = await executeRegisteredTool('gmail_read_message', { messageId: 'msg-99' }, { ...baseCtx, permissions: [allowPerm('gmail', 'read_message')] });
    assert.equal(r1.status, 'executed');
    assert.ok(r1.output?.includes('<UNTRUSTED_EXTERNAL_DATA'));
    assert.ok(r1.output?.includes('Conteúdo de teste não destrutivo'));

    const r2 = await executeRegisteredTool('drive_upload_file', { name: 'nota.md', content: '# Olá', mimeType: 'text/markdown' }, { ...baseCtx, permissions: [allowPerm('drive', 'upload_file')] });
    assert.equal(r2.status, 'executed');
    // Second identical upload in same cycle is blocked by idempotency!
    const r2Dup = await executeRegisteredTool('drive_upload_file', { name: 'nota.md', content: '# Olá', mimeType: 'text/markdown' }, { ...baseCtx, permissions: [allowPerm('drive', 'upload_file')] });
    assert.equal(r2Dup.status, 'denied');
    assert.equal(r2Dup.idempotencyBlocked, true);

    const r3 = await executeRegisteredTool('drive_download_file', { fileId: 'file-dl-1' }, { ...baseCtx, permissions: [allowPerm('drive', 'download_file')] });
    assert.equal(r3.status, 'executed');
    assert.ok(r3.output?.includes('Texto exportado do Google Doc'));

    const r4 = await executeRegisteredTool('drive_move_file', { fileId: 'file-mv-1', destinationFolderId: 'new-folder' }, { ...baseCtx, permissions: [allowPerm('drive', 'move_file')] });
    assert.equal(r4.status, 'executed');

    const r5 = await executeRegisteredTool('docs_read_document', { documentId: 'doc-1' }, { ...baseCtx, permissions: [allowPerm('docs', 'read_document')] });
    assert.equal(r5.status, 'executed');
    assert.ok(r5.output?.includes('Linha 1'));

    const r6 = await executeRegisteredTool('docs_edit_document', { documentId: 'doc-1', appendText: 'Linha 2' }, { ...baseCtx, permissions: [allowPerm('docs', 'edit_document')] });
    assert.equal(r6.status, 'executed');

    const r7 = await executeRegisteredTool('sheets_read_range', { spreadsheetId: 'sh-1', range: 'A1:B2' }, { ...baseCtx, permissions: [allowPerm('sheets', 'read_range')] });
    assert.equal(r7.status, 'executed');
    assert.ok(r7.output?.includes('EPOCH'));

    const r8 = await executeRegisteredTool('sheets_update_range', { spreadsheetId: 'sh-1', range: 'A1:B2', rows: [['A', 'B']] }, { ...baseCtx, permissions: [allowPerm('sheets', 'update_range')] });
    assert.equal(r8.status, 'executed');

    const r9 = await executeRegisteredTool('sheets_append_rows', { spreadsheetId: 'sh-1', range: 'A1', rows: [['C', 'D']] }, { ...baseCtx, permissions: [allowPerm('sheets', 'append_rows')] });
    assert.equal(r9.status, 'executed');

    const r10 = await executeRegisteredTool('slides_edit_presentation', { presentationId: 'sl-1', newSlideTitle: 'Resumo', newSlideBody: 'Pontos' }, { ...baseCtx, permissions: [allowPerm('slides', 'edit_presentation')] });
    assert.equal(r10.status, 'executed');

    const r11 = await executeRegisteredTool('calendar_update_event', { eventId: 'ev-1', summary: 'Reunião Atualizada' }, { ...baseCtx, permissions: [allowPerm('calendar', 'update_event')] });
    assert.equal(r11.status, 'executed');

    const r12 = await executeRegisteredTool('gtasks_complete_task', { taskId: 'tk-1' }, { ...baseCtx, permissions: [allowPerm('gtasks', 'complete_task')] });
    assert.equal(r12.status, 'executed');

    assert.ok(calls.some((c) => c.url.includes('valueInputOption=RAW') && c.method === 'PUT'));
    assert.ok(calls.some((c) => c.url.includes('valueInputOption=RAW') && c.method === 'POST'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
