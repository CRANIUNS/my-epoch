import React, { useEffect, useRef, useState } from 'react';
import Editor from '@monaco-editor/react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import {
  Archive,
  Download,
  FileCode,
  FilePlus,
  MessageSquare,
  Play,
  RefreshCw,
  Save,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import type { WorkspaceFileRecord } from '../types/epoch';
import {
  convertTextFormat,
  createZipArchive,
  deleteOpfsFile,
  extractZipArchive,
  generateRealPdfBytes,
  generateRealXlsxBytes,
  parseCsvToObjects,
  readOpfsFile,
  sanitizeWorkspacePath,
  writeOpfsFile,
} from '../utils/converters';

interface Props {
  files: WorkspaceFileRecord[];
  theme: 'light' | 'dark' | 'system';
  initialSelectedFileId?: string | null;
  onOpenAssistantForFile?: (file: WorkspaceFileRecord) => void;
  onCreateFile: (input: {
    path: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    storageLocation: WorkspaceFileRecord['storageLocation'];
    contentPreview?: string;
  }) => Promise<WorkspaceFileRecord>;
  onUpdateFile: (
    fileId: string,
    patch: Partial<Pick<WorkspaceFileRecord, 'name' | 'path' | 'contentPreview' | 'sizeBytes' | 'version'>>
  ) => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void>;
}

function inferMonacoLanguage(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    json: 'json',
    jsonc: 'json',
    yaml: 'yaml',
    yml: 'yaml',
    md: 'markdown',
    html: 'html',
    xml: 'xml',
    css: 'css',
    py: 'python',
    sql: 'sql',
    csv: 'plaintext',
    toml: 'ini',
  };
  return map[ext] || 'plaintext';
}

function triggerDownload(bytes: Uint8Array | string, fileName: string, mimeType: string) {
  const blob =
    typeof bytes === 'string'
      ? new Blob([bytes], { type: mimeType })
      : new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Runs untrusted JS inside a truly isolated null-origin `<iframe sandbox="allow-scripts">`
 * (NO `allow-same-origin`!). Cannot access parent DOM, IndexedDB (Firebase Auth tokens),
 * OPFS, cookies, localStorage, or authenticated `/api/*` endpoints.
 */
function runSandboxedIframeJs(
  code: string,
  timeoutMs = 3000
): Promise<{ logs: string[]; result: string; error?: string }> {
  return new Promise((resolve) => {
    const runToken = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.display = 'none';

    const escapeForScriptTag = (raw: string) =>
      JSON.stringify(raw)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
    const serializedCode = escapeForScriptTag(code);
    const serializedToken = escapeForScriptTag(runToken);
    iframe.srcdoc = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval';"></head><body><script>
      (function () {
        const logs = [];
        const token = ${serializedToken};
        const safeConsole = {
          log: function () { logs.push(Array.prototype.slice.call(arguments).map(function (x) { try { return typeof x === 'object' ? JSON.stringify(x) : String(x); } catch (e) { return String(x); } }).join(' ')); },
          warn: function () { logs.push('[warn] ' + Array.prototype.slice.call(arguments).join(' ')); },
          error: function () { logs.push('[error] ' + Array.prototype.slice.call(arguments).join(' ')); }
        };
        try {
          const fn = new Function('console', '"use strict";\\n' + ${serializedCode});
          const out = fn(safeConsole);
          const resultStr = out === undefined ? '' : (typeof out === 'object' ? JSON.stringify(out, null, 2) : String(out));
          window.parent.postMessage({ __epochSandboxToken: token, logs: logs, result: resultStr }, '*');
        } catch (err) {
          window.parent.postMessage({ __epochSandboxToken: token, logs: logs, result: '', error: err && err.message ? err.message : String(err) }, '*');
        }
      })();
    <\/script></body></html>`;

    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      iframe.remove();
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ logs: [], result: '', error: `Timeout do sandbox isolado (${timeoutMs}ms).` });
    }, timeoutMs);

    const onMessage = (ev: MessageEvent) => {
      if (settled) return;
      if (ev.source !== iframe.contentWindow) return;
      const data = ev.data as { __epochSandboxToken?: string; logs?: string[]; result?: string; error?: string } | null;
      if (!data || data.__epochSandboxToken !== runToken) return;
      settled = true;
      cleanup();
      resolve({
        logs: Array.isArray(data.logs) ? data.logs.slice(0, 200) : [],
        result: typeof data.result === 'string' ? data.result.slice(0, 20000) : '',
        error: typeof data.error === 'string' ? data.error : undefined,
      });
    };

    window.addEventListener('message', onMessage);
    document.body.appendChild(iframe);
  });
}

export const WorkspaceView: React.FC<Props> = ({
  files,
  theme,
  initialSelectedFileId,
  onOpenAssistantForFile,
  onCreateFile,
  onUpdateFile,
  onDeleteFile,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedFileId || files[0]?.id || null
  );
  const [editorValue, setEditorValue] = useState<string>(files[0]?.contentPreview || '');
  const [savedSnapshot, setSavedSnapshot] = useState<string>(files[0]?.contentPreview || '');
  const [newPath, setNewPath] = useState('');
  const [mode, setMode] = useState<'editor' | 'converter' | 'sandbox'>('editor');
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [runningSandbox, setRunningSandbox] = useState(false);
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)').matches : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

  useEffect(() => {
    if (initialSelectedFileId && files.some((f) => f.id === initialSelectedFileId)) {
      setSelectedId(initialSelectedFileId);
    } else if (!selectedId && files.length > 0) {
      setSelectedId(files[0].id);
    } else if (selectedId && !files.some((f) => f.id === selectedId)) {
      const next = files[0] || null;
      setSelectedId(next?.id || null);
      setEditorValue(next?.contentPreview || '');
      setSavedSnapshot(next?.contentPreview || '');
    }
  }, [initialSelectedFileId, files, selectedId]);

  // Converter state
  const [fromFmt, setFromFmt] = useState<'json' | 'yaml' | 'csv' | 'markdown' | 'txt'>('json');
  const [toFmt, setToFmt] = useState<'json' | 'yaml' | 'csv' | 'xml' | 'toml' | 'html' | 'pdf' | 'xlsx'>('yaml');

  // xterm.js isolated iframe sandbox
  const termContainerRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<XTerm | null>(null);

  const selectedFile = files.find((f) => f.id === selectedId) || null;
  const isDirty = Boolean(selectedFile) && editorValue !== savedSnapshot;

  useEffect(() => {
    let active = true;
    if (!selectedFile) return;
    const firestoreContent = selectedFile.contentPreview || '';
    setEditorValue(firestoreContent);
    setSavedSnapshot(firestoreContent);
    // Hydrate from OPFS if firestore preview is empty
    if (!firestoreContent && selectedFile.storageLocation === 'opfs_local') {
      void readOpfsFile(selectedFile.path).then((local) => {
        if (active && local !== null) {
          setEditorValue(local);
          setSavedSnapshot(local);
        }
      });
    }
    return () => {
      active = false;
    };
  }, [selectedFile?.id]);

  useEffect(() => {
    if (mode !== 'sandbox' || !termContainerRef.current) return;
    const container = termContainerRef.current;
    const term = new XTerm({
      fontFamily: 'JetBrains Mono, monospace',
      fontSize: 12,
      cursorBlink: false,
      theme: {
        background: '#0a0a0b',
        foreground: '#e4e4e7',
        cursor: '#fafafa',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    fit.fit();
    term.writeln('EPOCH — Sandbox JS Isolado (iframe origem nula, sem DOM/IndexedDB/OPFS/rede, timeout 3s)');
    term.writeln('Nota real: Shell nativo do sistema (Bash/Python/Git CLI) indisponível sem runtime remoto isolado.');
    term.writeln('Use o botão "Executar arquivo atual no Sandbox JS" para rodar código JavaScript com isolamento real.');
    term.writeln('');
    xtermRef.current = term;

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => fit.fit()) : null;
    ro?.observe(container);
    const onResize = () => fit.fit();
    window.addEventListener('resize', onResize);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
      term.dispose();
      xtermRef.current = null;
    };
  }, [mode]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const safePath = sanitizeWorkspacePath(newPath.trim() || 'nota.md');
    const name = safePath.split('/').pop() || safePath;
    const initial = name.endsWith('.json')
      ? '{\n  "projeto": "EPOCH",\n  "status": "ativo"\n}\n'
      : `# ${name}\n`;
    const created = await onCreateFile({
      path: safePath,
      name,
      mimeType: name.endsWith('.json') ? 'application/json' : 'text/plain',
      sizeBytes: initial.length,
      storageLocation: 'firestore_text',
      contentPreview: initial,
    });
    await writeOpfsFile(safePath, initial);
    setSelectedId(created.id);
    setEditorValue(initial);
    setNewPath('');
    setNotice(`Arquivo '${safePath}' criado e sincronizado com Firestore + OPFS local.`);
  };

  const handleSave = async () => {
    if (!selectedFile) return;
    setSaving(true);
    try {
      await onUpdateFile(selectedFile.id, {
        contentPreview: editorValue,
        sizeBytes: new Blob([editorValue]).size,
        version: selectedFile.version + 1,
      });
      await writeOpfsFile(selectedFile.path, editorValue);
      setSavedSnapshot(editorValue);
      setNotice(`Salvo '${selectedFile.path}' (v${selectedFile.version + 1}).`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Erro ao salvar arquivo.');
    } finally {
      setSaving(false);
    }
  };

  const handleSelectFile = (nextId: string) => {
    if (nextId === selectedId) return;
    if (isDirty && !window.confirm('Há alterações não salvas no arquivo atual. Descartar e trocar?')) {
      return;
    }
    setSelectedId(nextId);
  };

  const handleDeleteWithCleanup = async (file: WorkspaceFileRecord) => {
    if (!window.confirm(`Excluir permanentemente o arquivo '${file.path}'?`)) return;
    await onDeleteFile(file.id);
    await deleteOpfsFile(file.path);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (file.name.toLowerCase().endsWith('.zip')) {
        const buf = new Uint8Array(await file.arrayBuffer());
        const entries = await extractZipArchive(buf);
        for (const item of entries.slice(0, 10)) {
          await onCreateFile({
            path: item.path,
            name: item.path.split('/').pop() || item.path,
            mimeType: 'text/plain',
            sizeBytes: item.sizeBytes,
            storageLocation: 'firestore_text',
            contentPreview: item.content.slice(0, 60000),
          });
        }
        setNotice(`ZIP descompactado com segurança: ${Math.min(entries.length, 10)} arquivo(s) importado(s).`);
      } else {
        const text = await file.text();
        const safePath = sanitizeWorkspacePath(file.name);
        const created = await onCreateFile({
          path: safePath,
          name: safePath,
          mimeType: file.type || 'text/plain',
          sizeBytes: file.size,
          storageLocation: 'firestore_text',
          contentPreview: text.slice(0, 60000),
        });
        setSelectedId(created.id);
        setEditorValue(text.slice(0, 60000));
        setNotice(`Arquivo '${safePath}' importado.`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Erro ao importar arquivo.');
    }
    e.target.value = '';
  };

  const handleExportZip = async () => {
    if (files.length === 0) return;
    const bytes = await createZipArchive(
      files.map((f) => ({ path: f.path, content: f.contentPreview || '' }))
    );
    triggerDownload(bytes, 'epoch-workspace.zip', 'application/zip');
    setNotice('Workspace compactado em epoch-workspace.zip.');
  };

  const handleConvert = async () => {
    if (!editorValue.trim()) {
      setNotice('Selecione ou escreva conteúdo no editor antes de converter.');
      return;
    }
    const baseName = (selectedFile?.name || 'documento').replace(/\.[^.]+$/, '');
    try {
      if (toFmt === 'pdf') {
        const pdfBytes = await generateRealPdfBytes(baseName, editorValue);
        triggerDownload(pdfBytes, `${baseName}.pdf`, 'application/pdf');
        setNotice(`PDF real gerado via pdf-lib (${pdfBytes.length} bytes).`);
        return;
      }
      if (toFmt === 'xlsx') {
        let rows: Array<Record<string, unknown>> = [];
        if (fromFmt === 'json') {
          const parsed = JSON.parse(editorValue);
          rows = Array.isArray(parsed) ? parsed : [parsed];
        } else if (fromFmt === 'csv') {
          rows = parseCsvToObjects(editorValue);
        } else {
          setNotice('Para gerar XLSX real, o formato de origem deve ser JSON ou CSV.');
          return;
        }
        const xlsxBytes = await generateRealXlsxBytes(rows, baseName);
        triggerDownload(
          xlsxBytes,
          `${baseName}.xlsx`,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        setNotice(`Planilha XLSX real gerada (${xlsxBytes.length} bytes).`);
        return;
      }

      const res = convertTextFormat(editorValue, fromFmt, toFmt);
      if (!res.ok) {
        setNotice(res.error);
        return;
      }
      const nextName = `${baseName}.${res.extension}`;
      const created = await onCreateFile({
        path: nextName,
        name: nextName,
        mimeType: res.mimeType,
        sizeBytes: res.output.length,
        storageLocation: 'firestore_text',
        contentPreview: res.output,
      });
      setSelectedId(created.id);
      setEditorValue(res.output);
      setMode('editor');
      setNotice(`Conversão real concluída: '${nextName}'.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Erro na conversão.');
    }
  };

  const handleRunSandbox = async () => {
    const term = xtermRef.current;
    if (!term || runningSandbox) return;
    setRunningSandbox(true);
    try {
      term.writeln(`$ sandbox-js run ${selectedFile?.name || 'buffer.js'}`);
      const res = await runSandboxedIframeJs(editorValue, 3000);
      for (const line of res.logs) term.writeln(`  ${line}`);
      if (res.result) term.writeln(`=> ${res.result}`);
      if (res.error) term.writeln(`! Erro: ${res.error}`);
      term.writeln('');
    } finally {
      setRunningSandbox(false);
    }
  };

  return (
    <div className="h-[calc(100dvh-3rem-3.5rem-env(safe-area-inset-bottom))] md:h-[calc(100dvh-3rem)] flex flex-col lg:flex-row">
      {/* File Explorer */}
      <aside className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-neutral-200 dark:border-neutral-800 flex flex-col max-h-56 lg:max-h-none">
        <form onSubmit={handleCreate} className="p-3 border-b border-neutral-200 dark:border-neutral-800 flex gap-1.5">
          <input
            type="text"
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            placeholder="arquivo.ts / dados.json"
            aria-label="Nome do novo arquivo"
            className="flex-1 min-w-0 rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 text-xs outline-none"
          />
          <button
            type="submit"
            aria-label="Criar arquivo"
            className="p-1.5 rounded-md bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 shrink-0"
          >
            <FilePlus className="w-4 h-4" />
          </button>
        </form>

        <div className="px-3 py-2 border-b border-neutral-200 dark:border-neutral-800 flex items-center gap-2">
          <label className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 px-2 py-1 text-[11px] cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-800">
            <Upload className="w-3 h-3" />
            Importar / ZIP
            <input type="file" onChange={handleImportFile} className="hidden" />
          </label>
          <button
            type="button"
            onClick={handleExportZip}
            disabled={files.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 px-2 py-1 text-[11px] disabled:opacity-40"
          >
            <Archive className="w-3 h-3" />
            ZIP
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {files.length === 0 ? (
            <p className="px-2 py-4 text-xs text-neutral-500">
              Workspace vazio. Crie ou importe arquivos para editar com Monaco Editor ou converter localmente.
            </p>
          ) : (
            files.map((f) => (
              <div
                key={f.id}
                className={`group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-xs ${
                  f.id === selectedId
                    ? 'bg-neutral-200/80 dark:bg-neutral-800 text-neutral-950 dark:text-neutral-50 font-medium'
                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectFile(f.id)}
                  className="flex-1 text-left truncate font-mono"
                >
                  {f.path}
                  {f.id === selectedId && isDirty ? ' •' : ''}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteWithCleanup(f)}
                  aria-label={`Excluir arquivo ${f.path}`}
                  className="opacity-70 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 p-1 text-neutral-400 hover:text-red-500 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Main Workspace Surface */}
      <div className="flex-1 flex flex-col min-w-0">
        <div className="px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900">
            <button
              type="button"
              onClick={() => setMode('editor')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md ${
                mode === 'editor'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-950 dark:text-neutral-50'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <FileCode className="w-3.5 h-3.5" />
              Monaco Editor
            </button>
            <button
              type="button"
              onClick={() => setMode('converter')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md ${
                mode === 'converter'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-950 dark:text-neutral-50'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Conversor Real
            </button>
            <button
              type="button"
              onClick={() => setMode('sandbox')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md ${
                mode === 'sandbox'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-950 dark:text-neutral-50'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              xterm.js Sandbox
            </button>
          </div>

          <div className="flex items-center gap-2">
            {selectedFile && (
              <>
                <span className="text-[11px] font-mono tabular-nums text-neutral-500 hidden sm:inline">
                  {selectedFile.storageLocation === 'google_drive'
                    ? 'Remoto (Drive)'
                    : 'Edição local'}{' '}
                  · v{selectedFile.version} · {selectedFile.sizeBytes} B
                </span>
                {onOpenAssistantForFile && (
                  <button
                    type="button"
                    onClick={() => onOpenAssistantForFile(selectedFile)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 transition whitespace-nowrap"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Assistente</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md epoch-accent-bg text-xs font-medium hover:opacity-90 transition whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Salvando...' : 'Salvar'}
                </button>
                <button
                  type="button"
                  onClick={() => triggerDownload(editorValue, selectedFile.name, selectedFile.mimeType)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 transition whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Baixar</span>
                </button>
              </>
            )}
          </div>
        </div>

        {notice && (
          <div className="px-4 py-2 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-100/70 dark:bg-neutral-900/60 text-xs text-neutral-700 dark:text-neutral-300">
            {notice}
          </div>
        )}

        {mode === 'editor' && (
          <div className="flex-1 min-h-[360px]">
            <Editor
              height="100%"
              language={inferMonacoLanguage(selectedFile?.name || 'notes.md')}
              value={editorValue}
              onChange={(val) => setEditorValue(val ?? '')}
              theme={resolvedTheme === 'light' ? 'light' : 'vs-dark'}
              options={{
                minimap: { enabled: false },
                fontSize: 13,
                fontFamily: 'JetBrains Mono, monospace',
                wordWrap: 'on',
                padding: { top: 14 },
              }}
            />
          </div>
        )}

        {mode === 'converter' && (
          <div className="p-6 max-w-2xl space-y-5">
            <div>
              <h3 className="font-display text-base font-semibold">
                Conversão real no navegador (zero simulação)
              </h3>
              <p className="text-xs text-neutral-500 mt-1 leading-relaxed">
                Converte o conteúdo atual do editor usando bibliotecas reais (<code className="font-mono">js-yaml</code>, <code className="font-mono">jszip</code>/OOXML para planilhas <code className="font-mono">.xlsx</code>, <code className="font-mono">pdf-lib</code> e <code className="font-mono">marked</code>). Formatos binários proprietários que exigem LibreOffice/FFmpeg nativo (ex: DOCX/PPTX/vídeo) permanecem indisponíveis até que um runtime remoto isolado seja conectado.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <label className="space-y-1.5">
                <span className="text-neutral-500 block">Formato de origem</span>
                <select
                  value={fromFmt}
                  onChange={(e) => setFromFmt(e.target.value as typeof fromFmt)}
                  className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
                >
                  <option value="json">JSON</option>
                  <option value="yaml">YAML</option>
                  <option value="csv">CSV</option>
                  <option value="markdown">Markdown</option>
                  <option value="txt">Texto simples (TXT)</option>
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-neutral-500 block">Formato de destino</span>
                <select
                  value={toFmt}
                  onChange={(e) => setToFmt(e.target.value as typeof toFmt)}
                  className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-3 py-2"
                >
                  <option value="yaml">YAML</option>
                  <option value="json">JSON</option>
                  <option value="csv">CSV</option>
                  <option value="xml">XML</option>
                  <option value="toml">TOML</option>
                  <option value="html">HTML (de Markdown)</option>
                  <option value="pdf">PDF real (pdf-lib)</option>
                  <option value="xlsx">Planilha XLSX real (JSZip / OOXML)</option>
                </select>
              </label>
            </div>

            <button
              type="button"
              onClick={handleConvert}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Executar conversão real
            </button>
          </div>
        )}

        {mode === 'sandbox' && (
          <div className="flex-1 flex flex-col p-4 gap-3 bg-[#0a0a0b]">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-300">
              <span>
                Runtime isolado em iframe de origem nula (sem acesso ao DOM, IndexedDB, OPFS, cookies ou endpoints autenticados).
              </span>
              <button
                type="button"
                disabled={runningSandbox}
                onClick={handleRunSandbox}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-100 text-neutral-950 font-medium disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                {runningSandbox ? 'Executando...' : 'Executar arquivo atual no Sandbox JS'}
              </button>
            </div>
            <div ref={termContainerRef} className="flex-1 min-h-[300px] rounded-lg overflow-hidden border border-neutral-800 p-2" />
          </div>
        )}
      </div>
    </div>
  );
};
