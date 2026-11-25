import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UsageError } from '../usage.ts';
import { parseInstallArgs } from './install.ts';

describe('parseInstallArgs', () => {
  test('defaults', () => {
    expect(parseInstallArgs([])).toEqual({
      atBoot: false,
      tokenTo: 'settings',
      noClaude: false,
    });
  });

  test('reads every option', () => {
    expect(
      parseInstallArgs(['--at-boot', '--token-to', 'stdout', '--no-claude']),
    ).toEqual({ atBoot: true, tokenTo: 'stdout', noClaude: true });
  });

  test('rejects an unknown token target', () => {
    expect(() => parseInstallArgs(['--token-to', 'file'])).toThrow(UsageError);
  });
});

const unitPath = join(import.meta.dir, 'install', 'umcp.service');

describe('umcp.service witness unit', () => {
  test('is committed and loads the sealed credential', async () => {
    const unit = await readFile(unitPath, 'utf8');
    expect(unit).toContain('LoadCredentialEncrypted=universal-mcp-key');
    expect(unit).toContain('ExecStart=%h/.local/bin/umcp serve --port 7337');
    expect(unit).toContain('Type=exec');
    expect(unit).toContain('WantedBy=default.target');
  });
});
