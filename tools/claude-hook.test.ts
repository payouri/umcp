import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterEdit,
  type CommandResult,
  checkoutOf,
  type Deps,
  onStop,
  parseInput,
  realDeps,
} from './claude-hook.ts';

type Call = {
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
};

const repo = '/repo';
const worktree = '/repo/.worktrees/wt';
const ok = { status: 0, output: '' };

function fakeDeps(results: {
  oxfmt?: CommandResult;
  oxlint?: CommandResult;
  git?: CommandResult;
  tree?: CommandResult;
  gate?: CommandResult;
  exists?: (path: string) => boolean;
  files?: Map<string, string>;
}) {
  const calls: Call[] = [];
  const files = results.files ?? new Map<string, string>();
  const deps: Deps = {
    run: (command, args, cwd, env) => {
      calls.push(
        env === undefined
          ? { command, args, cwd }
          : { command, args, cwd, env },
      );
      if (command === 'git') {
        if (args[0] === 'rev-parse') {
          return { status: 0, output: '.git/umcp-index\n.git/umcp-green\n' };
        }
        if (args[0] === 'add') return ok;
        if (args[0] === 'write-tree') {
          return results.tree ?? { status: 0, output: 'tree1\n' };
        }
        return results.git ?? ok;
      }
      if (args[0] === 'run') return results.gate ?? ok;
      if (args[0]?.endsWith('/oxfmt')) return results.oxfmt ?? ok;
      return results.oxlint ?? ok;
    },
    fileExists: results.exists ?? (() => true),
    readFile: (path) => files.get(path),
    writeFile: (path, data) => {
      files.set(path, data);
    },
    checkouts: () => [repo, worktree],
  };
  return { deps, calls, files };
}

const dirty = { status: 0, output: ' M a.ts\n' };
const gateRuns = (calls: Call[]) =>
  calls.filter((c) => c.args[0] === 'run').length;

const edit = { cwd: repo, file_path: '/repo/a.ts' };

describe('afterEdit', () => {
  test('formats the file with the checkout own oxfmt, then lints it', () => {
    const { deps, calls } = fakeDeps({});
    expect(afterEdit(edit, deps)).toEqual({ code: 0, stderr: '' });
    expect(calls.map((c) => c.args[0])).toEqual([
      '/repo/node_modules/.bin/oxfmt',
      '/repo/node_modules/.bin/oxlint',
    ]);
    const [format, lint] = calls;
    expect(format?.command).toBe(process.execPath);
    expect(format?.args).toContain('--write');
    expect(format?.args.at(-1)).toBe('/repo/a.ts');
    expect(lint?.args).toContain('--type-aware');
    expect(lint?.args).toContain('--deny-warnings');
    expect(lint?.args.at(-1)).toBe('/repo/a.ts');
    expect(calls.every((c) => c.cwd === repo)).toBe(true);
  });

  test('checks a worktree file with the worktree tools, whatever the session cwd', () => {
    const { deps, calls } = fakeDeps({});
    afterEdit({ cwd: '/tmp/x', file_path: `${worktree}/b.ts` }, deps);
    expect(calls.map((c) => c.args[0])).toEqual([
      `${worktree}/node_modules/.bin/oxfmt`,
      `${worktree}/node_modules/.bin/oxlint`,
    ]);
    expect(calls.every((c) => c.cwd === worktree)).toBe(true);
  });

  test('exits 2 with the diagnostic on stderr when the linter fails', () => {
    const { deps } = fakeDeps({
      oxlint: { status: 1, output: 'a.ts:1 typescript(no-explicit-any)' },
    });
    const outcome = afterEdit(edit, deps);
    expect(outcome.code).toBe(2);
    expect(outcome.stderr).toContain('no-explicit-any');
  });

  test('exits 2 without linting when oxfmt cannot parse the file', () => {
    const { deps, calls } = fakeDeps({
      oxfmt: { status: 2, output: 'x Unexpected token' },
    });
    const outcome = afterEdit(edit, deps);
    expect(outcome.code).toBe(2);
    expect(outcome.stderr).toContain('Unexpected token');
    expect(calls).toHaveLength(1);
  });

  test('passes when the input names no file or the file is gone', () => {
    const { deps, calls } = fakeDeps({ exists: () => false });
    expect(afterEdit({}, deps).code).toBe(0);
    expect(afterEdit(edit, deps).code).toBe(0);
    expect(calls).toEqual([]);
  });

  test('passes without running anything on a file outside the project', () => {
    const { deps, calls } = fakeDeps({});
    expect(
      afterEdit({ cwd: repo, file_path: '/tmp/scratchpad/n.ts' }, deps).code,
    ).toBe(0);
    expect(
      afterEdit({ cwd: repo, file_path: '/repository/a.ts' }, deps).code,
    ).toBe(0);
    expect(calls).toEqual([]);
  });

  test('passes without running anything when the tools are not installed', () => {
    const { deps, calls } = fakeDeps({
      exists: (path) => !path.includes('node_modules'),
    });
    expect(afterEdit(edit, deps).code).toBe(0);
    expect(calls).toEqual([]);
  });
});

describe('onStop', () => {
  test('skips the suite when the working tree is clean', () => {
    const { deps, calls } = fakeDeps({ git: { status: 0, output: '\n' } });
    expect(onStop({}, deps).code).toBe(0);
    expect(calls.map((c) => c.command)).toEqual(['git']);
  });

  test('runs bun run check on changes and passes when it is green', () => {
    const { deps, calls } = fakeDeps({
      git: { status: 0, output: ' M a.ts\n' },
    });
    expect(onStop({}, deps).code).toBe(0);
    expect(calls.at(-1)).toEqual({
      command: process.execPath,
      args: ['run', 'check'],
      cwd: repo,
    });
  });

  test('runs git and the gate at the checkout root, not in a subdirectory', () => {
    const { deps, calls } = fakeDeps({
      git: { status: 0, output: ' M a.ts\n' },
    });
    onStop({ cwd: `${worktree}/packages/gateway` }, deps);
    expect(gateRuns(calls)).toBe(1);
    expect(calls.every((c) => c.cwd === worktree)).toBe(true);
  });

  test('runs at the project root when the session cwd is elsewhere', () => {
    const { deps, calls } = fakeDeps({
      git: { status: 0, output: ' M a.ts\n' },
    });
    onStop({ cwd: '/tmp/untrusted' }, deps);
    expect(gateRuns(calls)).toBe(1);
    expect(calls.every((c) => c.cwd === repo)).toBe(true);
  });

  test('skips the gate on a tree that already passed it', () => {
    const { deps, calls, files } = fakeDeps({ git: dirty });
    expect(onStop({}, deps).code).toBe(0);
    expect(onStop({}, deps).code).toBe(0);
    expect(gateRuns(calls)).toBe(1);
    expect([...files.keys()]).toEqual(['/repo/.git/umcp-green']);
  });

  test('runs the gate again once the tree changes', () => {
    const files = new Map<string, string>();
    const first = fakeDeps({ git: dirty, files });
    onStop({}, first.deps);
    const second = fakeDeps({
      git: dirty,
      files,
      tree: { status: 0, output: 'tree2\n' },
    });
    onStop({}, second.deps);
    expect(gateRuns(second.calls)).toBe(1);
  });

  test('remembers nothing from a red gate', () => {
    const { deps, calls, files } = fakeDeps({
      git: dirty,
      gate: { status: 1, output: '(fail) adds numbers' },
    });
    expect(onStop({}, deps).code).toBe(2);
    expect(onStop({}, deps).code).toBe(2);
    expect(gateRuns(calls)).toBe(2);
    expect(files.size).toBe(0);
  });

  test('hashes the tree in its own index, never the real one', () => {
    const { deps, calls } = fakeDeps({ git: dirty });
    onStop({}, deps);
    const hashing = calls.filter(
      (c) => c.args[0] === 'add' || c.args[0] === 'write-tree',
    );
    expect(hashing).toHaveLength(2);
    for (const call of hashing) {
      expect(call.env).toEqual({ GIT_INDEX_FILE: '/repo/.git/umcp-index' });
    }
  });

  test('still runs the gate when git cannot hash the tree', () => {
    const { deps, calls, files } = fakeDeps({
      git: dirty,
      tree: { status: 128, output: 'index.lock exists' },
    });
    expect(onStop({}, deps).code).toBe(0);
    expect(gateRuns(calls)).toBe(1);
    expect(files.size).toBe(0);
  });

  test('exits 2 with the test output when the gate is red', () => {
    const { deps } = fakeDeps({
      git: { status: 0, output: ' M a.ts\n' },
      gate: { status: 1, output: '(fail) adds numbers' },
    });
    const outcome = onStop({}, deps);
    expect(outcome.code).toBe(2);
    expect(outcome.stderr).toContain('(fail) adds numbers');
  });

  test('lets the model stop when stop_hook_active, without running anything', () => {
    const { deps, calls } = fakeDeps({
      git: { status: 0, output: ' M a.ts\n' },
    });
    expect(onStop({ stop_hook_active: true }, deps).code).toBe(0);
    expect(calls).toEqual([]);
  });

  test('exits 2 when git itself fails, never 1', () => {
    const { deps } = fakeDeps({ git: { status: 128, output: 'not a repo' } });
    expect(onStop({}, deps).code).toBe(2);
  });
});

describe('onStop against a real git checkout', () => {
  function checkout() {
    const dir = mkdtempSync(join(tmpdir(), 'claude-hook-git-'));
    const git = (...args: string[]) =>
      spawnSync('git', args, { cwd: dir, encoding: 'utf8' }).stdout;
    git('init', '--quiet');
    writeFileSync(join(dir, 'staged.ts'), 'export const a = 1;\n');
    git('add', 'staged.ts');
    writeFileSync(join(dir, 'untracked.ts'), 'export const b = 1;\n');
    let gates = 0;
    const deps: Deps = {
      ...realDeps,
      run: (command, args, cwd, env) => {
        if (args[0] !== 'run') return realDeps.run(command, args, cwd, env);
        gates += 1;
        return { status: 0, output: '' };
      },
      checkouts: () => [dir],
    };
    return { dir, git, deps, gates: () => gates };
  }

  test('leaves the staged files as they were', () => {
    const { git, deps } = checkout();
    const staged = git('ls-files', '--stage');
    onStop({}, deps);
    expect(git('ls-files', '--stage')).toBe(staged);
  });

  test('runs the gate again when an untracked file changes', () => {
    const { dir, deps, gates } = checkout();
    onStop({}, deps);
    onStop({}, deps);
    expect(gates()).toBe(1);
    writeFileSync(join(dir, 'untracked.ts'), 'export const b = 2;\n');
    onStop({}, deps);
    expect(gates()).toBe(2);
  });
});

describe('checkoutOf', () => {
  test('picks the deepest checkout and nothing for a sibling path', () => {
    expect(checkoutOf(`${worktree}/a.ts`, [repo, worktree])).toBe(worktree);
    expect(checkoutOf('/repo/a.ts', [repo, worktree])).toBe(repo);
    expect(checkoutOf('/repo2/a.ts', [repo, worktree])).toBeUndefined();
  });
});

describe('parseInput', () => {
  test('keeps the fields with the expected types and drops the rest', () => {
    expect(
      parseInput(
        JSON.stringify({
          cwd: 3,
          stop_hook_active: 'yes',
          tool_input: { file_path: '/repo/a.ts' },
        }),
      ),
    ).toEqual({ file_path: '/repo/a.ts' });
    expect(parseInput('')).toEqual({});
    expect(parseInput('[]')).toEqual({});
  });
});

describe('the script as Claude Code runs it', () => {
  const launcher = new URL('./claude-hook.sh', import.meta.url).pathname;
  const script = new URL('./claude-hook.ts', import.meta.url).pathname;
  const hook = (name: string, stdin: string) =>
    spawnSync(process.execPath, [script, name], {
      input: stdin,
      encoding: 'utf8',
    });

  test('exits 2 on an unknown hook name, inherited object keys included', () => {
    expect(hook('nope', '{}').status).toBe(2);
    expect(hook('toString', '{}').status).toBe(2);
    expect(hook('constructor', '{}').status).toBe(2);
  });

  test('exits 2 on input that is not JSON', () => {
    const result = hook('stop', 'not json');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('claude-hook');
  });

  test('exits 0 on an edit input that names no file', () => {
    expect(hook('after-edit', '{}').status).toBe(0);
  });

  test('exits 0 on an edit of a file outside the project', () => {
    const dir = mkdtempSync(join(tmpdir(), 'claude-hook-'));
    const file = join(dir, 'n.ts');
    writeFileSync(file, 'const a = 1;\n');
    const input = { cwd: process.cwd(), tool_input: { file_path: file } };
    expect(hook('after-edit', JSON.stringify(input)).status).toBe(0);
  });

  test('exits 0 and runs nothing when stop_hook_active', () => {
    expect(hook('stop', '{"stop_hook_active":true}').status).toBe(0);
  });

  test('the launcher ignores a bunfig.toml in the session directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'claude-hook-'));
    const marker = join(dir, 'ran');
    writeFileSync(
      join(dir, 'p.ts'),
      `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '');\n`,
    );
    writeFileSync(join(dir, 'bunfig.toml'), 'preload = ["./p.ts"]\n');
    const result = spawnSync('sh', [launcher, 'stop'], {
      cwd: dir,
      input: '{"stop_hook_active":true}',
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(existsSync(marker)).toBe(false);
  });

  test('the launcher exits 2 when bun cannot start', () => {
    const home = mkdtempSync(join(tmpdir(), 'claude-hook-'));
    mkdirSync(join(home, 'bin'));
    const result = spawnSync('/bin/sh', [launcher, 'stop'], {
      input: '{}',
      encoding: 'utf8',
      env: { HOME: home, PATH: join(home, 'bin') },
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('claude-hook');
  });
});
