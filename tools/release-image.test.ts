import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Runs the shell steps of release-image.yml against stubs of docker, curl
// and gh.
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
let dir: string;
let notes: string;
let hub: string;
let calls: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function stub(name: string, body: string) {
  writeFileSync(join(dir, name), `#!/bin/sh\n${body}`);
  chmodSync(join(dir, name), 0o755);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'umcp-release-image-'));
  notes = join(dir, 'release-notes');
  // Docker Hub: one file per tag, which holds the digest the tag names.
  hub = join(dir, 'hub');
  calls = join(dir, 'docker-calls');
  mkdirSync(hub);
  mkdirSync(join(dir, 'digest'));
  writeFileSync(notes, 'Changes\n');
  writeFileSync(calls, '');
  writeFileSync(join(dir, 'digest/amd64'), 'sha256:amd64');
  writeFileSync(join(dir, 'digest/arm64'), 'sha256:arm64');
  // Like the registry, it refuses a tag that exists, right or wrong.
  stub(
    'docker',
    `echo "$*" >> '${calls}'
case "$*" in
  'buildx imagetools create --dry-run '*) shift 4; printf '{%s}\\n' "$*" ;;
  'buildx imagetools create '*)
    shift 3
    tags=
    while [ "$1" = --tag ]; do tags="$tags \${2#*:}"; shift 2; done
    digest="sha256:$(printf '{%s}' "$*" | sha256sum | cut -d ' ' -f 1)"
    for tag in $tags; do
      [ ! -e "$HUB/$tag" ] || exit 1
      echo "$digest" > "$HUB/$tag"
      [ -z "$PUSH_STOPS" ] || exit 1
    done ;;
  'buildx imagetools inspect '*)
    [ -z "$INSPECT_FAILS" ] || exit 1
    echo '${DIGEST}' ;;
  'buildx create '* | 'buildx build '*) ;;
  *) exit 2 ;;
esac
`,
  );
  stub(
    'curl',
    `for url; do :; done
case $url in
  https://auth.docker.io/*) printf '{"token":"t"}' ;;
  *) if [ -e "$HUB/\${url##*/}" ]; then
      printf '200 %s' "$(cat "$HUB/\${url##*/}")"
    else
      printf '404 '
    fi ;;
esac
`,
  );
  stub(
    'gh',
    `case "$2" in
  view) cat '${notes}' ;;
  edit) cp "$5" '${notes}' ;;
  *) exit 2 ;;
esac
`,
  );
});

// The shell GitHub gives a `run` step.
function run(source: string, env: Record<string, string> = {}) {
  return spawnSync('bash', ['-e', '-c', source], {
    cwd: root,
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env['PATH']}`,
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: join(dir, 'output'),
      IMAGE: 'owner/repo',
      VERSION: 'v1.2.3',
      SHA: 'abc123',
      DOCKERHUB_USERNAME: 'owner',
      DOCKERHUB_TOKEN: 'secret',
      HUB: hub,
      ...env,
    },
  });
}

const tagged = () =>
  Object.fromEntries(
    readdirSync(hub).map((tag) => [tag, readFileSync(join(hub, tag), 'utf8')]),
  );
const pushes = () =>
  readFileSync(calls, 'utf8')
    .split('\n')
    .filter((call) => call.startsWith('buildx imagetools create --tag'));

describe('release-image', () => {
  test('preflight turns the release tag into the version of the build', () => {
    const check = script('preflight', 'Refuse a tag that is not vX.Y.Z');
    expect(run(check, { VERSION: '1.2.3' }).status).not.toBe(0);
    expect(run(check).status).toBe(0);
    expect(readFileSync(join(dir, 'output'), 'utf8')).toBe('version=1.2.3\n');
  });

  // Only the call counts: with no real build, there is no digest to read back.
  test('build gives the version to the image', () => {
    run(script('build', 'Build and push by digest'), {
      ARCH: 'amd64',
      UMCP_BUILD_VERSION: '1.2.3',
    });
    expect(readFileSync(calls, 'utf8')).toContain(
      ' --build-arg UMCP_BUILD_VERSION=1.2.3 ',
    );
  });

  test('notes reads the digest itself and can be rerun', () => {
    const add = script('notes', 'Add the digest to the release notes');
    expect(run(add, { INSPECT_FAILS: '1' }).status).not.toBe(0);
    expect(readFileSync(notes, 'utf8')).toBe('Changes\n');

    expect(run(add).status).toBe(0);
    expect(run(add).status).toBe(0);
    expect(
      readFileSync(notes, 'utf8').split(`owner/repo@${DIGEST}`),
    ).toHaveLength(2);
  });
});

// The publish job only runs on Linux, and so does its sha256sum.
describe.skipIf(process.platform !== 'linux')('tagging the manifest', () => {
  const tag = script('publish', 'Tag the multi-arch manifest');

  test('puts both tags on the same manifest', () => {
    expect(run(tag).status).toBe(0);
    const { abc123, 'v1.2.3': version, ...others } = tagged();
    expect(abc123).toStartWith('sha256:');
    expect(version).toBe(abc123);
    expect(others).toEqual({});
  });

  test('a rerun adds the tag that a stopped push left out', () => {
    expect(run(tag, { PUSH_STOPS: '1' }).status).not.toBe(0);
    const { abc123 = '', ...others } = tagged();
    expect(abc123).toStartWith('sha256:');
    expect(others).toEqual({});

    expect(run(tag).status).toBe(0);
    expect(tagged()).toEqual({ abc123, 'v1.2.3': abc123 });
    expect(pushes()[1]).not.toContain('abc123');
  });

  test('a rerun pushes nothing once both tags are there', () => {
    expect(run(tag).status).toBe(0);
    expect(run(tag).status).toBe(0);
    expect(pushes()).toHaveLength(1);
  });

  test.each(['abc123', 'v1.2.3'])(
    'pushes nothing when %s names another manifest',
    (taken) => {
      writeFileSync(join(hub, taken), DIGEST);
      const result = run(tag);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(`${taken} already exists`);
      expect(pushes()).toEqual([]);
      expect(tagged()).toEqual({ [taken]: DIGEST });
    },
  );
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
