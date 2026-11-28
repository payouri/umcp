import { describe, expect, spyOn, test } from 'bun:test';
import { HELP } from './help.ts';
import { run } from './main.ts';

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

  test('help names the five subcommands', () => {
    for (const name of ['serve', 'modules', 'install', 'uninstall', 'token']) {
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

  test('a command that cannot do its job exits with code 1 and says why', async () => {
    const err = capture('stderr');
    const code = await run(['install']);
    err.restore();
    expect(code).toBe(1);
    expect(err.text()).toContain(
      'umcp install: install copies the compiled binary',
    );
  });
});
