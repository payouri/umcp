import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const script = resolve(import.meta.dir, 'check-image-tags.sh');
const bin = mkdtempSync(join(tmpdir(), 'umcp-check-image-tags-'));
afterAll(() => rmSync(bin, { recursive: true, force: true }));

// The real Docker Hub would ask for the credentials of the release.
writeFileSync(
  join(bin, 'curl'),
  `#!/bin/sh
for url; do :; done
case $url in
  https://auth.docker.io/*)
    [ -z "$AUTH_FAILS" ] || exit 22
    printf '%s' "$ANSWER" ;;
  */manifests/v1.2.3) printf '%s %s' "$STATUS_VERSION" "$DIGEST_VERSION" ;;
  *) printf '%s ' "$STATUS_SHA" ;;
esac
`,
);
chmodSync(join(bin, 'curl'), 0o755);
// The script must not need jq: no prerequisite of the repo asks for it.
writeFileSync(join(bin, 'jq'), '#!/bin/sh\nexit 127\n');
chmodSync(join(bin, 'jq'), 0o755);

function check(hub: {
  version?: string;
  sha?: string;
  authFails?: boolean;
  token?: string;
  answer?: string;
  versionDigest?: string;
  allow?: string;
}) {
  const allow = hub.allow === undefined ? [] : ['--allow-digest', hub.allow];
  const args = [script, ...allow, 'owner/repo', 'abc123', 'v1.2.3'];
  return spawnSync('sh', args, {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env['PATH']}`,
      DOCKERHUB_USERNAME: 'owner',
      DOCKERHUB_TOKEN: hub.token ?? 'secret',
      STATUS_VERSION: hub.version ?? '404',
      STATUS_SHA: hub.sha ?? '404',
      DIGEST_VERSION: hub.versionDigest ?? '',
      AUTH_FAILS: hub.authFails ? '1' : '',
      ANSWER: hub.answer ?? '{"token":"t"}',
    },
  });
}

describe('check-image-tags', () => {
  test('passes when Docker Hub has neither tag', () => {
    const result = check({});
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('abc123\nv1.2.3\n');
  });

  test('refuses a tag that already exists', () => {
    for (const result of [check({ sha: '200' }), check({ version: '200' })]) {
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('already exists');
    }
  });

  test('lets a tag that names the allowed digest be, and lists the other', () => {
    const published = { version: '200', versionDigest: 'sha256:a' };
    const result = check({ ...published, allow: 'sha256:a' });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('abc123\n');

    expect(check(published).status).not.toBe(0);
    for (const hub of [
      { ...published, allow: 'sha256:b' },
      { version: '200', allow: 'sha256:a' },
      { ...published, allow: '' },
    ]) {
      expect(check(hub).status).not.toBe(0);
    }
  });

  test('refuses when Docker Hub does not say whether the tag exists', () => {
    for (const status of ['401', '429', '500', '000']) {
      expect(check({ version: status }).status).not.toBe(0);
    }
  });

  test('reads the token among the other fields of the answer', () => {
    const answer = '{"access_token":"a","token": "t","expires_in":300}';
    expect(check({ answer }).status).toBe(0);
  });

  test('refuses an answer that carries no token', () => {
    const result = check({ answer: '{"access_token":"a"}' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('gave no token');
  });

  test('refuses when the login fails or the secret is missing', () => {
    expect(check({ authFails: true }).status).not.toBe(0);
    expect(check({ token: '' }).status).not.toBe(0);
  });
});
