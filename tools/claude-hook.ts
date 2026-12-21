import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import {
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';
import { fileURLToPath } from 'node:url';

// Claude Code hooks that hand the model what the CI would say later. Exit 2
// is the only failing code Claude Code reports back to the model, with
// stderr as the message: exit 1 is ignored, so nothing here maps a failure
// to 1 and nothing swallows a diagnostic.
//
// Commands only ever run inside a checkout of this project (the project
// itself or one of its git worktrees), never in whatever directory the
// session happens to be in: that directory can hold a stranger's
// node_modules/.bin, package.json scripts or .git/config.

export type HookInput = {
  cwd?: string;
  stop_hook_active?: boolean;
  file_path?: string;
};

export type CommandResult = { status: number; output: string };

export type Deps = {
  run: (command: string, args: string[], cwd: string) => CommandResult;
  fileExists: (path: string) => boolean;
  /** The project root first, then its git worktrees, as absolute paths. */
  checkouts: () => string[];
};

export type HookOutcome = { code: 0 | 2; stderr: string };

const pass: HookOutcome = { code: 0, stderr: '' };

function fail(stderr: string): HookOutcome {
  return { code: 2, stderr: stderr.endsWith('\n') ? stderr : `${stderr}\n` };
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return !rel.startsWith('..') && !isAbsolute(rel);
}

/** The deepest checkout holding `path`, so a worktree wins over the root. */
export function checkoutOf(path: string, checkouts: string[]) {
  return checkouts
    .filter((root) => isInside(root, path))
    .sort((a, b) => b.length - a.length)[0];
}

/**
 * What the lint script checks, run on one file: format first, so the linter
 * sees the code as it will be committed. A tool exits 0 on a file its config
 * ignores, as the lint script skips it too.
 */
function fileSteps(root: string, file: string): string[][] {
  const bin = (name: string) => join(root, 'node_modules', '.bin', name);
  return [
    [bin('oxfmt'), '--write', '--no-error-on-unmatched-pattern', file],
    [
      bin('biome'),
      'lint',
      '--error-on-warnings',
      '--no-errors-on-unmatched',
      file,
    ],
  ];
}

export function afterEdit(input: HookInput, deps: Deps): HookOutcome {
  if (input.file_path === undefined) return pass;
  const file = resolve(input.cwd ?? '', input.file_path);
  // The tools panic or wander on a path outside their root, and CI never
  // sees such a file.
  const root = checkoutOf(file, deps.checkouts());
  if (root === undefined || !deps.fileExists(file)) return pass;
  const steps = fileSteps(root, file);
  // Without `bun install` there are no tools to ask. The stop gate says so.
  if (!steps.every(([tool]) => tool !== undefined && deps.fileExists(tool))) {
    return pass;
  }
  for (const args of steps) {
    const result = deps.run(process.execPath, args, root);
    if (result.status !== 0) return fail(result.output);
  }
  return pass;
}

export function onStop(input: HookInput, deps: Deps): HookOutcome {
  // The model already got one round of feedback: let it stop rather than loop.
  if (input.stop_hook_active === true) return pass;
  const checkouts = deps.checkouts();
  const root =
    (input.cwd === undefined
      ? undefined
      : checkoutOf(resolve(input.cwd), checkouts)) ?? checkouts[0];
  if (root === undefined) return fail('claude-hook: no project checkout');
  const changes = deps.run('git', ['status', '--porcelain'], root);
  if (changes.status !== 0) return fail(changes.output);
  if (changes.output.trim() === '') return pass;
  // `check` is the gate of AGENTS.md, "Avant de dire fini".
  const gate = deps.run(process.execPath, ['run', 'check'], root);
  return gate.status === 0 ? pass : fail(gate.output);
}

/** Reads the hook payload without trusting its shape. */
export function parseInput(raw: string): HookInput {
  if (raw.trim() === '') return {};
  const data: unknown = JSON.parse(raw);
  if (typeof data !== 'object' || data === null) return {};
  const input: HookInput = {};
  if ('cwd' in data && typeof data.cwd === 'string') input.cwd = data.cwd;
  if ('stop_hook_active' in data && data.stop_hook_active === true) {
    input.stop_hook_active = true;
  }
  if (
    'tool_input' in data &&
    typeof data.tool_input === 'object' &&
    data.tool_input !== null &&
    'file_path' in data.tool_input &&
    typeof data.tool_input.file_path === 'string'
  ) {
    input.file_path = data.tool_input.file_path;
  }
  return input;
}

function toResult(r: ReturnType<typeof spawnSync>): CommandResult {
  return {
    status: r.status ?? 1,
    output: `${r.stdout}${r.stderr}${r.error ? String(r.error) : ''}`,
  };
}

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

// Scripts that call `bun` get the interpreter running this hook, never
// whatever older Bun comes first on the PATH.
const env = {
  ...process.env,
  PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
};

export const realDeps: Deps = {
  run: (command, args, cwd) =>
    toResult(spawnSync(command, args, { cwd, env, encoding: 'utf8' })),
  fileExists: existsSync,
  checkouts: () => {
    const list = spawnSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: projectRoot,
      encoding: 'utf8',
    });
    const worktrees =
      list.status === 0
        ? list.stdout
            .split('\n')
            .filter((line) => line.startsWith('worktree '))
            .map((line) => line.slice('worktree '.length))
        : [];
    return worktrees.length > 0 ? worktrees : [resolve(projectRoot)];
  },
};

function hookNamed(name: string | undefined) {
  if (name === 'after-edit') return afterEdit;
  if (name === 'stop') return onStop;
  return undefined;
}

if (import.meta.main) {
  try {
    const name = process.argv[2];
    const hook = hookNamed(name);
    if (hook === undefined) {
      throw new Error(`unknown hook "${name}", expected after-edit or stop`);
    }
    const outcome = hook(parseInput(readFileSync(0, 'utf8')), realDeps);
    if (outcome.stderr) process.stderr.write(outcome.stderr);
    process.exit(outcome.code);
  } catch (error) {
    process.stderr.write(`claude-hook: ${String(error)}\n`);
    process.exit(2);
  }
}
