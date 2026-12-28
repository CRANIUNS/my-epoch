import * as yaml from 'js-yaml';
import JSZip from 'jszip';
import { marked } from 'marked';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export type SupportedFormat = 'json' | 'yaml' | 'csv' | 'xml' | 'toml' | 'markdown' | 'html' | 'txt' | 'pdf' | 'xlsx';

/**
 * Prevents path traversal in virtual workspace paths & ZIP archive entries.
 */
export function sanitizeWorkspacePath(rawPath: string): string {
  const normalized = rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
  return normalized || 'untitled.txt';
}

export function jsonToXml(obj: unknown, rootName = 'root'): string {
  const esc = (s: string) =>
    s
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

  const safeTag = (key: string) => {
    const cleaned = key.replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleaned) return 'item';
    return /^[a-zA-Z_]/.test(cleaned) ? cleaned : `n_${cleaned}`;
  };

  function renderNode(key: string, val: unknown, indent: string): string {
    const tag = safeTag(key);
    if (val === null || val === undefined) return `${indent}<${tag} />`;
    if (Array.isArray(val)) {
      return val.map((item) => renderNode(tag, item, indent)).join('\n');
    }
    if (typeof val === 'object') {
      const inner = Object.entries(val as Record<string, unknown>)
        .map(([k, v]) => renderNode(k, v, indent + '  '))
        .join('\n');
      return `${indent}<${tag}>\n${inner}\n${indent}</${tag}>`;
    }
    return `${indent}<${tag}>${esc(String(val))}</${tag}>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n${renderNode(rootName, obj, '')}`;
}

export function jsonToToml(obj: Record<string, unknown>): string {
  const formatKey = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k));
  const formatVal = (v: unknown): string | null => {
    if (v === null || v === undefined) return null; // TOML has no null type
    if (typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : null;
    if (Array.isArray(v)) {
      const items = v.map(formatVal).filter((x): x is string => x !== null);
      return `[${items.join(', ')}]`;
    }
    if (typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>)
        .map(([ik, iv]) => {
          const fv = formatVal(iv);
          return fv === null ? null : `${formatKey(ik)} = ${fv}`;
        })
        .filter((x): x is string => x !== null);
      return `{ ${entries.join(', ')} }`;
    }
    return null;
  };

  const lines: string[] = [];
  const tables: Array<[string, Record<string, unknown>]> = [];

  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      tables.push([k, v as Record<string, unknown>]);
    } else {
      const fv = formatVal(v);
      if (fv !== null) lines.push(`${formatKey(k)} = ${fv}`);
    }
  }

  for (const [section, sub] of tables) {
    lines.push('', `[${formatKey(section)}]`);
    for (const [sk, sv] of Object.entries(sub)) {
      const fv = formatVal(sv);
      if (fv !== null) lines.push(`${formatKey(sk)} = ${fv}`);
    }
  }
  return lines.join('\n');
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeRowObject<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (!FORBIDDEN_KEYS.has(k)) {
      clean[k] = v;
    }
  }
  return clean;
}

/**
 * Safe, zero-dependency RFC-4180 CSV parser (eliminates SheetJS CSV parsing ReDoS/prototype exposure).
 */
export function parseCsvToObjects(rawCsvText: string): Array<Record<string, string>> {
  const csvText = rawCsvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const nonEmpty = rows.filter((r) => r.some((cell) => cell.trim() !== ''));
  if (nonEmpty.length < 2) return [];
  const headers = nonEmpty[0].map((h, idx) => {
    const trimmed = h.trim() || `col_${idx + 1}`;
    return FORBIDDEN_KEYS.has(trimmed) ? `col_${idx + 1}` : trimmed;
  });

  return nonEmpty.slice(1).map((cells) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = cells[idx] ?? '';
    });
    return obj;
  });
}

export function objectsToCsv(rows: Array<Record<string, unknown>>): string {
  const safeRows = rows
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object' && !Array.isArray(r))
    .map(sanitizeRowObject);
  const headers = Array.from(new Set(safeRows.flatMap((r) => Object.keys(r))));
  const esc = (v: unknown) => {
    let s =
      v === null || v === undefined
        ? ''
        : typeof v === 'object'
          ? JSON.stringify(v)
          : String(v);
    // Neutralize CSV formula injection in spreadsheet apps
    if (/^[=+\-@\t\r]/.test(s)) {
      s = `'${s}`;
    }
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    headers.map(esc).join(','),
    ...safeRows.map((r) => headers.map((h) => esc(r[h])).join(',')),
  ];
  return lines.join('\n');
}

function sanitizeExportedHtml(rawHtml: string): string {
  return rawHtml
    .replace(/<(script|style|iframe|object|embed|svg|math|form|meta|link|base)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|meta|link|base|input|button)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(href|src|action|formaction|xlink:href)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*'|(?:\s*(?:javascript|vbscript|data:text\/html)[^\s>]*))/gi, '');
}

/**
 * Genuine text-based format conversions (never fakes conversions by renaming extensions).
 */
export function convertTextFormat(
  content: string,
  from: 'json' | 'yaml' | 'csv' | 'markdown' | 'txt',
  to: 'json' | 'yaml' | 'csv' | 'xml' | 'toml' | 'html' | 'txt'
): { ok: true; output: string; mimeType: string; extension: string } | { ok: false; error: string } {
  try {
    if (from === 'markdown' && to === 'html') {
      const rendered = String(marked.parse(content, { async: false }));
      const safeHtml = sanitizeExportedHtml(rendered);
      return { ok: true, output: safeHtml, mimeType: 'text/html', extension: 'html' };
    }

    if (from === 'txt' && to === 'txt') {
      return { ok: true, output: content, mimeType: 'text/plain', extension: 'txt' };
    }

    let parsed: unknown;
    if (from === 'json') {
      parsed = JSON.parse(content);
    } else if (from === 'yaml') {
      parsed = yaml.load(content);
    } else if (from === 'csv') {
      parsed = parseCsvToObjects(content);
    } else {
      return {
        ok: false,
        error: `Conversão direta de ${from.toUpperCase()} para ${to.toUpperCase()} não é suportada nativamente.`,
      };
    }

    if (to === 'json') {
      return {
        ok: true,
        output: JSON.stringify(parsed, null, 2),
        mimeType: 'application/json',
        extension: 'json',
      };
    }
    if (to === 'yaml') {
      return {
        ok: true,
        output: yaml.dump(parsed, { indent: 2 }),
        mimeType: 'application/x-yaml',
        extension: 'yaml',
      };
    }
    if (to === 'xml') {
      return {
        ok: true,
        output: jsonToXml(parsed, 'epoch_document'),
        mimeType: 'application/xml',
        extension: 'xml',
      };
    }
    if (to === 'toml') {
      const obj =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : { items: parsed };
      return {
        ok: true,
        output: jsonToToml(obj),
        mimeType: 'application/toml',
        extension: 'toml',
      };
    }
    if (to === 'csv') {
      const rows = Array.isArray(parsed)
        ? parsed.map((item) =>
            item && typeof item === 'object' && !Array.isArray(item)
              ? (item as Record<string, unknown>)
              : { value: item }
          )
        : parsed && typeof parsed === 'object'
          ? [parsed as Record<string, unknown>]
          : [{ value: parsed }];
      return {
        ok: true,
        output: objectsToCsv(rows),
        mimeType: 'text/csv',
        extension: 'csv',
      };
    }
    return {
      ok: false,
      error: `Conversão de ${from.toUpperCase()} para ${to.toUpperCase()} indisponível.`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao converter arquivo.',
    };
  }
}

/**
 * Generates a real binary PDF from text using pdf-lib.
 */
export async function generateRealPdfBytes(title: string, bodyText: string): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595;
  const pageHeight = 842;
  const margin = 48;
  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  // Normalize common Unicode punctuation before dropping non-WinAnsi glyphs
  const safeStr = (s: string) =>
    s
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2022/g, '*')
      .replace(/\u2026/g, '...')
      .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

  const wrapWords = (text: string, maxChars = 84): string[] => {
    if (!text) return [''];
    const words = text.split(' ');
    const out: string[] = [];
    let line = '';
    for (const word of words) {
      if (!line) {
        if (word.length <= maxChars) {
          line = word;
        } else {
          for (let i = 0; i < word.length; i += maxChars) {
            out.push(word.slice(i, i + maxChars));
          }
        }
      } else if (line.length + 1 + word.length <= maxChars) {
        line += ` ${word}`;
      } else {
        out.push(line);
        if (word.length <= maxChars) {
          line = word;
        } else {
          line = '';
          for (let i = 0; i < word.length; i += maxChars) {
            out.push(word.slice(i, i + maxChars));
          }
        }
      }
    }
    if (line) out.push(line);
    return out;
  };

  page.drawText(safeStr(title.slice(0, 90)), {
    x: margin,
    y,
    size: 16,
    font: boldFont,
    color: rgb(0.08, 0.08, 0.09),
  });
  y -= 28;

  const lines = bodyText.split('\n');
  for (const rawLine of lines) {
    const safeLine = safeStr(rawLine);
    const wrapped = wrapWords(safeLine, 84);
    for (const seg of wrapped) {
      if (y < margin + 16) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        y = pageHeight - margin;
      }
      page.drawText(seg, {
        x: margin,
        y,
        size: 10,
        font,
        color: rgb(0.15, 0.15, 0.17),
      });
      y -= 15;
    }
  }

  return pdfDoc.save();
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function columnIndexToLetters(colIdx: number): string {
  let n = colIdx + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/**
 * Generates a real binary OOXML XLSX workbook using JSZip (eliminates vulnerable xlsx@0.18.5).
 */
export async function generateRealXlsxBytes(
  rows: Array<Record<string, unknown>>,
  sheetName = 'EPOCH'
): Promise<Uint8Array> {
  const safeRows = rows.map(sanitizeRowObject);
  const headers = Array.from(new Set(safeRows.flatMap((r) => Object.keys(r))));
  const cleanSheetName = escapeXmlAttr((sheetName || 'EPOCH').replace(/[\\/*?:[\]]/g, '').slice(0, 31) || 'EPOCH');

  const sheetRowXml: string[] = [];
  if (headers.length > 0) {
    const headerCells = headers
      .map((h, ci) => `<c r="${columnIndexToLetters(ci)}1" t="inlineStr"><is><t xml:space="preserve">${escapeXmlAttr(h)}</t></is></c>`)
      .join('');
    sheetRowXml.push(`<row r="1">${headerCells}</row>`);

    safeRows.forEach((row, ri) => {
      const rowNum = ri + 2;
      const cells = headers
        .map((h, ci) => {
          const ref = `${columnIndexToLetters(ci)}${rowNum}`;
          const val = row[h];
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}"><v>${val}</v></c>`;
          }
          if (typeof val === 'boolean') {
            return `<c r="${ref}" t="b"><v>${val ? 1 : 0}</v></c>`;
          }
          const str =
            val === null || val === undefined
              ? ''
              : typeof val === 'object'
                ? JSON.stringify(val)
                : String(val);
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXmlAttr(str)}</t></is></c>`;
        })
        .join('');
      sheetRowXml.push(`<row r="${rowNum}">${cells}</row>`);
    });
  }

  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${cleanSheetName}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${sheetRowXml.join('')}</sheetData>
</worksheet>`
  );

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * Compresses workspace files into a real ZIP archive with path sanitization.
 */
export async function createZipArchive(
  files: Array<{ path: string; content: string }>
): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const f of files.slice(0, 100)) {
    zip.file(sanitizeWorkspacePath(f.path), f.content);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * Extracts a ZIP archive safely with zip-bomb and path-traversal protection.
 */
export async function extractZipArchive(
  bytes: Uint8Array,
  maxTotalBytes = 10 * 1024 * 1024,
  maxFiles = 50
): Promise<Array<{ path: string; content: string; sizeBytes: number }>> {
  const zip = await JSZip.loadAsync(bytes);
  const results: Array<{ path: string; content: string; sizeBytes: number }> = [];
  let totalBytes = 0;

  for (const [entryName, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    if (results.length >= maxFiles) {
      throw new Error(`Limite de segurança: arquivo ZIP contém mais de ${maxFiles} arquivos.`);
    }
    // Pre-check uncompressed header size before decompressing into memory
    const declaredSize = Number(
      (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize || 0
    );
    if (declaredSize > 0 && totalBytes + declaredSize > maxTotalBytes) {
      throw new Error('Limite de segurança excedido ao descompactar ZIP (proteção contra zip bomb).');
    }
    const safePath = sanitizeWorkspacePath(entryName);
    const contentBytes = await entry.async('uint8array');
    totalBytes += contentBytes.byteLength;
    if (totalBytes > maxTotalBytes) {
      throw new Error('Limite de segurança excedido ao descompactar ZIP (proteção contra zip bomb).');
    }
    const content = new TextDecoder('utf-8', { fatal: false }).decode(contentBytes);
    results.push({ path: safePath, content, sizeBytes: contentBytes.byteLength });
  }
  return results;
}

/**
 * Origin Private File System (OPFS) local persistence helper using nested directories
 * (prevents collisions like `a/b.txt` overwriting `a_b.txt`).
 */
async function resolveOpfsParent(
  fileName: string,
  create: boolean
): Promise<{ dir: FileSystemDirectoryHandle; leaf: string } | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
  let dir = await navigator.storage.getDirectory();
  const segments = sanitizeWorkspacePath(fileName).split('/').filter(Boolean);
  if (segments.length === 0) return null;
  const leaf = segments.pop()!;
  for (const seg of segments) {
    dir = await dir.getDirectoryHandle(seg, { create });
  }
  return { dir, leaf };
}

export async function writeOpfsFile(fileName: string, content: string): Promise<boolean> {
  try {
    const resolved = await resolveOpfsParent(fileName, true);
    if (!resolved) return false;
    const handle = await resolved.dir.getFileHandle(resolved.leaf, { create: true });
    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export async function readOpfsFile(fileName: string): Promise<string | null> {
  try {
    const resolved = await resolveOpfsParent(fileName, false);
    if (!resolved) return null;
    const handle = await resolved.dir.getFileHandle(resolved.leaf);
    const file = await handle.getFile();
    return await file.text();
  } catch {
    return null;
  }
}

export async function deleteOpfsFile(fileName: string): Promise<boolean> {
  try {
    const resolved = await resolveOpfsParent(fileName, false);
    if (!resolved) return false;
    await resolved.dir.removeEntry(resolved.leaf);
    return true;
  } catch {
    return false;
  }
}
