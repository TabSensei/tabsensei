import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';

test('adding a CommandId without dispatch handling fails the production typecheck', () => {
  const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, '.');
  const host = ts.createCompilerHost(parsed.options);
  const read = host.readFile.bind(host);
  // Virtual source mutation only: preserve the working tree and real catalog.
  host.readFile = path => {
    const source = read(path);
    return path.replaceAll('\\', '/').endsWith('/core/commands.ts')
      ? source?.replace('export const COMMANDS = [', "export const COMMANDS = [{ id: 'unhandled-test', label: 'Unhandled' },")
      : source;
  };
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram(parsed.fileNames, parsed.options, host));
  assert.ok(diagnostics.some(diagnostic => diagnostic.code === 2322 &&
    diagnostic.file?.fileName.endsWith('select-tabs.ts') &&
    ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ').includes('never')),
  'An unhandled command must fail assignment to never in select-tabs.ts');
});
