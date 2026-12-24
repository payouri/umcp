import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const workflow = resolve(
  import.meta.dir,
  '../.github/workflows/release-binaries.yml',
);

let root: string;
let runs = 0;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'umcp-release-binaries-'));
});
afterAll(() => rm(root, { recursive: true, force: true }));

/** The shell of the `run: |` block of the step named `name`. */
async function script(name: string): Promise<string> {
  const yaml = await readFile(workflow, 'utf8');
  const step = yaml.split(`- name: ${name}\n`)[1] ?? '';
  const block = /^( +)run: \|\n((?:\1 .*\n|\n)+)/m.exec(step)?.[2];
  if (block === undefined) throw new Error(`no step "${name}" with a script`);
  return block;
}

async function file(dir: string, path: string, contents: string) {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), contents);
}

// As GitHub runs a `run:` block.
async function run(name: string, cwd: string, env: Record<string, string>) {
  return spawnSync('bash', ['-e', '-c', await script(name)], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env['PATH'], ...env },
  });
}

describe('the tag of the release', () => {
  async function version(tag: string) {
    const dir = join(root, `tag-${runs++}`);
    await file(dir, 'output', '');
    const result = await run('Refuse a tag that is not vX.Y.Z', dir, {
      TAG: tag,
      GITHUB_OUTPUT: join(dir, 'output'),
    });
    const output = await readFile(join(dir, 'output'), 'utf8');
    return { status: result.status, output };
  }

  test('gives its number to the build', async () => {
    expect(await version('v1.7.0')).toEqual({
      status: 0,
      output: 'version=1.7.0\n',
    });
  });

  test.each(['1.7.0', 'v1.7', 'v1.7.0-rc.1', 'nightly'])(
    'refuses %s',
    async (tag) => {
      const { status, output } = await version(tag);
      expect(status).not.toBe(0);
      expect(output).toBe('');
    },
  );
});

// The attach job only runs on Linux, and so does its sha256sum.
describe.skipIf(process.platform !== 'linux')('gathering the assets', () => {
  async function parts(licenses: Record<string, string>) {
    const dir = join(root, `gather-${runs++}`);
    for (const [target, text] of Object.entries(licenses)) {
      const part = `parts/umcp-${target}`;
      await file(dir, `${part}/umcp-${target}`, target);
      await file(dir, `${part}/THIRD_PARTY_LICENSES.txt`, text);
      await file(dir, `${part}/LICENSE-bun.md`, 'bun');
    }
    return dir;
  }
  const same = {
    'linux-x64': 'l',
    'linux-arm64': 'l',
    'darwin-arm64': 'l',
    // A leg added to the matrix, unknown to the attach job.
    'darwin-x64': 'l',
  };

  test('takes and checksums the binary of every part', async () => {
    const dir = await parts(same);
    const result = await run('Gather the assets and their checksums', dir, {});
    expect(result.status).toBe(0);
    const sums = await readFile(join(dir, 'assets/SHA256SUMS'), 'utf8');
    for (const target of Object.keys(same)) {
      expect(await readdir(join(dir, 'assets'))).toContain(`umcp-${target}`);
      expect(sums).toContain(`  umcp-${target}\n`);
    }
  });

  test('refuses a part whose license file differs', async () => {
    const dir = await parts({ ...same, 'darwin-x64': 'other' });
    const result = await run('Gather the assets and their checksums', dir, {});
    expect(result.status).not.toBe(0);
  });
});

describe('attaching the assets', () => {
  async function attach(release: { assets: string; viewFails?: boolean }) {
    const dir = join(root, `attach-${runs++}`);
    for (const name of [
      'umcp-linux-x64',
      'THIRD_PARTY_LICENSES.txt',
      'LICENSE-bun.md',
      'SHA256SUMS',
    ]) {
      await file(dir, `assets/${name}`, name);
    }
    // Stands for the GitHub CLI: it lists the release's assets and logs uploads.
    await file(
      dir,
      'bin/gh',
      `#!/bin/sh
case "$2" in
  view) [ -z "$VIEW_FAILS" ] || exit 1; printf '%s' "$ASSETS" ;;
  upload) echo "$@" >> uploads ;;
esac
`,
    );
    await chmod(join(dir, 'bin/gh'), 0o755);
    const result = await run('Attach them to the release', dir, {
      PATH: `${join(dir, 'bin')}:${process.env['PATH']}`,
      TAG: 'v1.2.3',
      GITHUB_REPOSITORY: 'owner/repo',
      ASSETS: release.assets,
      VIEW_FAILS: release.viewFails ? '1' : '',
    });
    const uploads = await readFile(join(dir, 'uploads'), 'utf8').catch(
      () => '',
    );
    return { status: result.status, uploads: uploads.trim().split('\n') };
  }

  test('uploads the checksums after everything they cover', async () => {
    // What a first upload that stopped halfway leaves behind.
    const { status, uploads } = await attach({ assets: 'umcp-linux-x64\n' });
    expect(status).toBe(0);
    expect(uploads).toHaveLength(2);
    expect(uploads[0]).toContain('assets/umcp-linux-x64');
    expect(uploads[0]).not.toContain('SHA256SUMS');
    expect(uploads[1]).toContain('assets/SHA256SUMS');
  });

  test('leaves a release that already has its checksums untouched', async () => {
    const { status, uploads } = await attach({
      assets: 'umcp-linux-x64\nSHA256SUMS\n',
    });
    expect(status).not.toBe(0);
    expect(uploads).toEqual(['']);
  });

  test('uploads nothing when GitHub does not list the assets', async () => {
    const { status, uploads } = await attach({ assets: '', viewFails: true });
    expect(status).not.toBe(0);
    expect(uploads).toEqual(['']);
  });
});
