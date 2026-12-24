import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { bundleInputs, thirdPartyLicenses } from './third-party-licenses.ts';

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
  await file(
    'node_modules/legacy/package.json',
    JSON.stringify({
      name: 'legacy',
      version: '1.2.3',
      license: { type: 'MIT' },
    }),
  );
  await file('node_modules/legacy/LICENSE', 'legacy license text');
  await file(
    'node_modules/unversioned/package.json',
    JSON.stringify({ name: 'unversioned', license: 'MIT' }),
  );
  await file(
    'node_modules/unlicensed/package.json',
    JSON.stringify({ name: 'unlicensed', version: '1.2.3' }),
  );
  await file('node_modules/unlicensed/LICENSE', 'some text');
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

  test('reads the license given in the legacy object form', async () => {
    const text = await thirdPartyLicenses(root, [
      'node_modules/legacy/index.js',
    ]);
    expect(text).toContain('legacy 1.2.3 (MIT)');
  });

  test('refuses a manifest without a version or a license', async () => {
    for (const name of ['unversioned', 'unlicensed']) {
      await expect(
        thirdPartyLicenses(root, [`node_modules/${name}/index.js`]),
      ).rejects.toThrow(name);
    }
  });
});

describe('bundleInputs', () => {
  test('lists the files the bundle was made of', () => {
    expect(bundleInputs({ inputs: { 'a.ts': {}, 'b.ts': {} } })).toEqual([
      'a.ts',
      'b.ts',
    ]);
  });

  test('refuses a build that returned no metafile', () => {
    expect(() => bundleInputs(undefined)).toThrow('metafile');
  });
});
