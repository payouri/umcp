import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Runs the shell steps of release-image.yml against stubs of docker and gh.
const root = resolve(import.meta.dir, '..');

interface Workflow {
  jobs: Record<string, { steps: { name?: string; run?: string }[] }>;
}
const workflow = (
  (await import(join(root, '.github/workflows/release-image.yml'))) as {
    default: Workflow;
  }
).default;

function script(job: string, name: string) {
  const step = workflow.jobs[job]?.steps.find((s) => s.name === name);
  if (step?.run === undefined) throw new Error(`no step ${job}: ${name}`);
  return step.run;
}

const DIGEST = `sha256:${'a'.repeat(64)}`;
const dir = mkdtempSync(join(tmpdir(), 'umcp-release-image-'));
const notes = join(dir, 'release-notes');
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => writeFileSync(notes, 'Changes\n'));

mkdirSync(join(dir, 'digest'));
writeFileSync(join(dir, 'digest/amd64'), DIGEST);
writeFileSync(join(dir, 'digest/arm64'), DIGEST);
writeFileSync(
  join(dir, 'docker'),
  `#!/bin/sh
case "$*" in
  'buildx imagetools create '*) ;;
  'buildx imagetools inspect '*)
    [ -z "$INSPECT_FAILS" ] || exit 1
    echo '${DIGEST}' ;;
  *) exit 2 ;;
esac
`,
);
writeFileSync(
  join(dir, 'gh'),
  `#!/bin/sh
case "$2" in
  view) cat '${notes}' ;;
  edit) cp "$5" '${notes}' ;;
  *) exit 2 ;;
esac
`,
);
chmodSync(join(dir, 'docker'), 0o755);
chmodSync(join(dir, 'gh'), 0o755);

// The shell GitHub gives a `run` step.
function run(source: string, inspectFails = false) {
  return spawnSync('bash', ['-e', '-c', source], {
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env['PATH']}`,
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: join(dir, 'output'),
      IMAGE: 'owner/repo',
      VERSION: 'v1.2.3',
      SHA: 'abc123',
      INSPECT_FAILS: inspectFails ? '1' : '',
    },
  });
}

describe('release-image', () => {
  // A rerun of publish is refused once a tag exists: nothing that can fail on
  // its own may follow the push in that job.
  test('publish does not read the registry back after tagging', () => {
    const tag = script('publish', 'Tag the multi-arch manifest');
    expect(run(tag, true).status).toBe(0);
  });

  test('notes reads the digest itself and can be rerun', () => {
    const add = script('notes', 'Add the digest to the release notes');
    expect(run(add, true).status).not.toBe(0);
    expect(readFileSync(notes, 'utf8')).toBe('Changes\n');

    expect(run(add).status).toBe(0);
    expect(run(add).status).toBe(0);
    expect(
      readFileSync(notes, 'utf8').split(`owner/repo@${DIGEST}`),
    ).toHaveLength(2);
  });
});

describe('Dockerfile', () => {
  const images = readFileSync(join(root, 'Dockerfile'), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('FROM '))
    .map((line) => line.split(' ')[1] ?? '');

  // The image pushed is built apart from the one the e2e ran against.
  test('pins every base image by digest', () => {
    expect(images).not.toHaveLength(0);
    for (const image of images) {
      expect(image).toMatch(/^[^@]+:[^@]+@sha256:[0-9a-f]{64}$/);
    }
  });

  test('builds with the Bun of packageManager', () => {
    const { packageManager } = JSON.parse(
      readFileSync(join(root, 'package.json'), 'utf8'),
    ) as { packageManager: string };
    const version = packageManager.split('@')[1];
    expect(images[0]).toStartWith(`oven/bun:${version}@`);
  });
});
