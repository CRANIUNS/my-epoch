import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  convertTextFormat,
  createZipArchive,
  extractZipArchive,
  generateRealPdfBytes,
  generateRealXlsxBytes,
  sanitizeWorkspacePath,
} from './converters';

describe('Workspace Converters & Archive Safety', () => {
  it('sanitizes workspace paths against traversal attacks', () => {
    assert.equal(sanitizeWorkspacePath('../../etc/passwd'), 'etc/passwd');
    assert.equal(sanitizeWorkspacePath('\\windows\\..\\secret.txt'), 'windows/secret.txt');
    assert.equal(sanitizeWorkspacePath('///'), 'untitled.txt');
    assert.equal(sanitizeWorkspacePath('docs/notes.md'), 'docs/notes.md');
  });

  it('performs genuine JSON <-> YAML <-> CSV <-> XML <-> TOML conversions', () => {
    const jsonInput = JSON.stringify([
      { name: 'EPOCH', pillar: 'PLAN' },
      { name: 'Hermes', pillar: 'REMEMBER' },
    ]);

    const toYaml = convertTextFormat(jsonInput, 'json', 'yaml');
    assert.equal(toYaml.ok, true);
    if (toYaml.ok) {
      assert.ok(toYaml.output.includes('pillar: PLAN'));
      const backToJson = convertTextFormat(toYaml.output, 'yaml', 'json');
      assert.equal(backToJson.ok, true);
      if (backToJson.ok) {
        assert.deepEqual(JSON.parse(backToJson.output), JSON.parse(jsonInput));
      }
    }

    const toCsv = convertTextFormat(jsonInput, 'json', 'csv');
    assert.equal(toCsv.ok, true);
    if (toCsv.ok) {
      assert.ok(toCsv.output.includes('EPOCH,PLAN'));
      const csvToJson = convertTextFormat(toCsv.output, 'csv', 'json');
      assert.equal(csvToJson.ok, true);
      if (csvToJson.ok) {
        const parsed = JSON.parse(csvToJson.output);
        assert.equal(parsed[0].name, 'EPOCH');
      }
    }

    const toXml = convertTextFormat('{"agent":"EPOCH","free":true}', 'json', 'xml');
    assert.equal(toXml.ok, true);
    if (toXml.ok) {
      assert.ok(toXml.output.includes('<?xml version="1.0"'));
      assert.ok(toXml.output.includes('<agent>EPOCH</agent>'));
    }

    const toToml = convertTextFormat('{"agent":"EPOCH","limits":{"cost":0}}', 'json', 'toml');
    assert.equal(toToml.ok, true);
    if (toToml.ok) {
      assert.ok(toToml.output.includes('agent = "EPOCH"'));
      assert.ok(toToml.output.includes('[limits]'));
    }
  });

  it('converts Markdown to sanitized HTML stripping script tags', () => {
    const res = convertTextFormat('# EPOCH\n<script>alert(1)</script>\nTexto seguro.', 'markdown', 'html');
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.ok(res.output.includes('<h1>EPOCH</h1>'));
      assert.ok(!res.output.includes('<script>'));
    }
  });

  it('generates genuine binary PDF and XLSX files', async () => {
    const pdfBytes = await generateRealPdfBytes('Relatório EPOCH', 'Linha 1\nLinha 2');
    const header = new TextDecoder().decode(pdfBytes.slice(0, 5));
    assert.equal(header, '%PDF-');
    assert.ok(pdfBytes.byteLength > 200);

    const xlsxBytes = await generateRealXlsxBytes([{ task: 'Revisão', status: 'ok' }]);
    // XLSX is a ZIP container starting with PK\x03\x04
    assert.equal(xlsxBytes[0], 0x50);
    assert.equal(xlsxBytes[1], 0x4b);
    assert.ok(xlsxBytes.byteLength > 500);
  });

  it('roundtrips ZIP archives safely and enforces zip-bomb / file-count limits', async () => {
    const archive = await createZipArchive([
      { path: '../evil/notes.md', content: '# Safe Content' },
      { path: 'data/config.json', content: '{"ok":true}' },
    ]);
    const extracted = await extractZipArchive(archive);
    assert.equal(extracted.length, 2);
    assert.equal(extracted[0].path, 'evil/notes.md');
    assert.equal(extracted[0].content, '# Safe Content');

    await assert.rejects(
      () => extractZipArchive(archive, 5, 50),
      /zip bomb/i
    );

    await assert.rejects(
      () => extractZipArchive(archive, 1024 * 1024, 1),
      /mais de 1 arquivos/i
    );
  });
});
