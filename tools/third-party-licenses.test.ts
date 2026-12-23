import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { thirdPartyLicenses } from './third-party-licenses.ts';

let root: string;

async function file(path: string, contents: string) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), contents);
}

function manifest(name: string, license: string) {
  return JSON.stringify({ name, version: '1.2.3', license, author: 'Ada' });
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'umcp-licenses-'));
  await file(
    'node_modules/apache/package.json',
    manifest('apache', 'Apache-2.0'),
  );
  await file('node_modules/apache/LICENSE', 'apache license text');
  await file('node_modules/apache/NOTICE', 'apache notice text');
  await file('node_modules/apache/dist/index.js', '');
  await file(
    'node_modules/@scope/bare/package.json',
    manifest('@scope/bare', 'MIT'),
  );
  await file(
    'node_modules/unstated/package.json',
    manifest('unstated', 'Apache-2.0'),
  );
});

afterAll(() => rm(root, { recursive: true, force: true }));

describe('thirdPartyLicenses', () => {
  test('gives the license and notice of each bundled package once', async () => {
    const text = await thirdPartyLicenses(root, [
      'node_modules/apache/dist/index.js',
      'node_modules/apache/package.json',
      'packages/cli/src/main.ts',
    ]);
    expect(text.split('apache 1.2.3 (Apache-2.0)')).toHaveLength(2);
    expect(text).toContain('apache license text');
    expect(text).toContain('apache notice text');
    expect(text).not.toContain('main.ts');
  });

  test('writes the MIT text for a package published without it', async () => {
    const text = await thirdPartyLicenses(root, [
      'node_modules/@scope/bare/index.js',
    ]);
    expect(text).toContain('@scope/bare 1.2.3 (MIT)');
    expect(text).toContain('Copyright (c) Ada');
    expect(text).toContain('Permission is hereby granted');
  });

  test('refuses a package whose license text it cannot give', async () => {
    await expect(
      thirdPartyLicenses(root, ['node_modules/unstated/index.js']),
    ).rejects.toThrow('unstated');
  });
});
