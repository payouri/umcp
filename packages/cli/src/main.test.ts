import { describe, expect, spyOn, test } from 'bun:test';
import { parseInstallArgs } from './commands/install.ts';
import { parseModulesArgs } from './commands/modules.ts';
import { parseServeArgs } from './commands/serve.ts';
import { parseUninstallArgs } from './commands/uninstall.ts';
import { HELP } from './help.ts';
import { run } from './main.ts';
import { UsageError } from './usage.ts';

function capture(stream: 'stdout' | 'stderr') {
  const chunks: string[] = [];
  const spy = spyOn(process[stream], 'write').mockImplementation((chunk) => {
    chunks.push(String(chunk));
    return true;
  });
  return { text: () => chunks.join(''), restore: () => spy.mockRestore() };
}

describe('run', () => {
  test('prints the help without argument', async () => {
    const out = capture('stdout');
    const code = await run([]);
    out.restore();
    expect(code).toBe(0);
    expect(out.text()).toBe(HELP);
  });

  test('help names the four subcommands', () => {
    for (const name of ['serve', 'modules', 'install', 'uninstall']) {
      expect(HELP).toContain(`umcp ${name}`);
    }
  });

  test('rejects an unknown command with exit code 2', async () => {
    const err = capture('stderr');
    const code = await run(['nope']);
    err.restore();
    expect(code).toBe(2);
    expect(err.text()).toContain('unknown command "nope"');
  });

  test('does not route inherited object keys', async () => {
    const err = capture('stderr');
    const code = await run(['constructor']);
    err.restore();
    expect(code).toBe(2);
  });

  test('turns a bad option into a usage error', async () => {
    const err = capture('stderr');
    const code = await run(['serve', '--nope']);
    err.restore();
    expect(code).toBe(2);
  });

  test('a valid stub reports it is not implemented', async () => {
    const err = capture('stderr');
    const code = await run(['install']);
    err.restore();
    expect(code).toBe(1);
    expect(err.text()).toContain('not implemented');
  });
});

describe('serve', () => {
  test('defaults', () => {
    expect(parseServeArgs([])).toEqual({
      port: 7337,
      logFormat: 'json',
    });
  });

  test('reads every option', () => {
    expect(
      parseServeArgs(['--port', '9000', '--log-format', 'pretty']),
    ).toEqual({ port: 9000, logFormat: 'pretty' });
  });

  test('rejects --log-payloads, which nothing implements yet', () => {
    expect(() => parseServeArgs(['--log-payloads'])).toThrow(UsageError);
  });

  test.each([['0'], ['70000'], ['abc'], ['1.5']])('rejects port %s', (port) => {
    expect(() => parseServeArgs(['--port', port])).toThrow(UsageError);
  });

  test('rejects an unknown log format', () => {
    expect(() => parseServeArgs(['--log-format', 'xml'])).toThrow(UsageError);
  });
});

describe('modules', () => {
  test('reads the module name', () => {
    expect(parseModulesArgs(['fs'])).toEqual({ module: 'fs' });
  });

  test('needs exactly one module', () => {
    expect(() => parseModulesArgs([])).toThrow(UsageError);
    expect(() => parseModulesArgs(['fs', 'other'])).toThrow(UsageError);
  });
});

describe('install', () => {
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

describe('uninstall', () => {
  test('purge is off by default', () => {
    expect(parseUninstallArgs([])).toEqual({ purge: false });
    expect(parseUninstallArgs(['--purge'])).toEqual({ purge: true });
  });
});
