import { afterEach, describe, expect, test } from 'bun:test';
import type {
  BackupInspection,
  BackupRestored,
  SecretInfo,
} from '@umcp/contracts';
import { Decrypter } from 'age-encryption';
import { type Harness, PORT, startHarness, TOKEN } from './helpers.ts';

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const call = (path: string, body?: unknown) =>
  harness?.gateway.fetch(
    new Request(`http://127.0.0.1:${PORT}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'content-type': 'application/json',
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
  ) as Promise<Response>;

const put = (name: string, value: string) =>
  harness?.gateway.fetch(
    new Request(
      `http://127.0.0.1:${PORT}/api/secrets/${encodeURIComponent(name)}`,
      {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ value }),
      },
    ),
  ) as Promise<Response>;

const PASSPHRASE = 'correct horse battery staple';
/** age's own cost, 2^18, takes most of a second per export or read. */
const LOW_COST = 4;
const FIRST = 'first-value-3141';
const SECOND = 'second-value-2718';

async function withTwoSecrets() {
  harness = await startHarness({}, undefined, { scryptWorkFactor: LOW_COST });
  await put('a/KEY', FIRST);
  await put('b/KEY', SECOND);
}

async function exported() {
  const response = await call('/api/backup/export', {
    passphrase: PASSPHRASE,
  });
  return {
    response,
    file: Buffer.from(await response.arrayBuffer()),
  };
}

/** The cost written in the file's scrypt stanza, as a power of two. */
const scryptCost = (file: Buffer) =>
  /^-> scrypt \S+ (\d+)$/m.exec(file.toString('latin1'))?.[1];

describe('POST /api/backup/export', () => {
  test('answers an age file named after the date, which opens with the passphrase alone', async () => {
    await withTwoSecrets();
    const { response, file } = await exported();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="umcp-secrets-\d{4}-\d{2}-\d{2}\.age"$/,
    );
    expect(file.subarray(0, 21).toString()).toBe('age-encryption.org/v1');
    expect(scryptCost(file)).toBe(String(LOW_COST));

    const decrypter = new Decrypter();
    decrypter.addPassphrase(PASSPHRASE);
    const content = JSON.parse(
      await decrypter.decrypt(new Uint8Array(file), 'text'),
    ) as { secrets: Array<{ name: string; value: string }> };
    expect(content.secrets).toEqual([
      { name: 'a/KEY', value: FIRST },
      { name: 'b/KEY', value: SECOND },
    ]);
  });

  test('keeps every value out of the file in clear and out of the journal', async () => {
    await withTwoSecrets();
    const { file } = await exported();
    expect(file.toString('latin1')).not.toContain(FIRST);
    expect(file.toString('latin1')).not.toContain(PASSPHRASE);
    expect(harness?.rawLines.join('\n')).not.toContain(FIRST);
    expect(harness?.rawLines.join('\n')).not.toContain(PASSPHRASE);
  });

  test("keeps age's own scrypt cost when the Gateway is given none", async () => {
    harness = await startHarness({});
    await put('a/KEY', FIRST);
    const { file } = await exported();
    expect(scryptCost(file)).toBe('18');
  });

  test('refuses an empty passphrase', async () => {
    await withTwoSecrets();
    const response = await call('/api/backup/export', { passphrase: '' });
    expect(response.status).toBe(422);
  });

  test('is a 401 without a Jeton', async () => {
    await withTwoSecrets();
    const response = await harness?.gateway.fetch(
      new Request(`http://127.0.0.1:${PORT}/api/backup/export`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ passphrase: PASSPHRASE }),
      }),
    );
    expect(response?.status).toBe(401);
  });
});

describe('POST /api/backup/inspect', () => {
  test('names the Secrets and flags the ones the Vault holds, with no value', async () => {
    await withTwoSecrets();
    const { file } = await exported();
    await put('b/KEY', 'changed-since');
    await put('c/KEY', 'not-in-the-file');

    const response = await call('/api/backup/inspect', {
      file: file.toString('base64'),
      passphrase: PASSPHRASE,
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text) as BackupInspection).toEqual({
      secrets: [
        { name: 'a/KEY', conflict: true },
        { name: 'b/KEY', conflict: true },
      ],
    });
    expect(text).not.toContain(FIRST);
    expect(text).not.toContain(SECOND);
  });

  test('is a 422 on a wrong passphrase and on a file that is not age', async () => {
    await withTwoSecrets();
    const { file } = await exported();
    const wrong = await call('/api/backup/inspect', {
      file: file.toString('base64'),
      passphrase: 'not the one',
    });
    expect(wrong.status).toBe(422);
    const notAge = await call('/api/backup/inspect', {
      file: Buffer.from('plain text').toString('base64'),
      passphrase: PASSPHRASE,
    });
    expect(notAge.status).toBe(422);
  });

  test('writes nothing', async () => {
    await withTwoSecrets();
    const { file } = await exported();
    await put('a/KEY', 'changed-since');
    await call('/api/backup/inspect', {
      file: file.toString('base64'),
      passphrase: PASSPHRASE,
    });
    const listed = (await (await call('/api/secrets'))?.json()) as {
      secrets: SecretInfo[];
    };
    expect(listed.secrets.map((secret) => secret.name)).toEqual([
      'a/KEY',
      'b/KEY',
    ]);
  });
});

describe('POST /api/backup/restore', () => {
  test('writes the missing Secrets, overwrites on request and keeps the others', async () => {
    await withTwoSecrets();
    const { file } = await exported();
    await put('a/KEY', 'changed-a');
    await put('b/KEY', 'changed-b');
    await harness?.gateway.fetch(
      new Request(
        `http://127.0.0.1:${PORT}/api/secrets/${encodeURIComponent('c/KEY')}`,
        {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${TOKEN}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ value: 'kept-c' }),
        },
      ),
    );
    await harness?.gateway.fetch(
      new Request(
        `http://127.0.0.1:${PORT}/api/secrets/${encodeURIComponent('b/KEY')}`,
        {
          method: 'DELETE',
          headers: { authorization: `Bearer ${TOKEN}` },
        },
      ),
    );

    const response = await call('/api/backup/restore', {
      file: file.toString('base64'),
      passphrase: PASSPHRASE,
      choices: { 'a/KEY': 'keep' },
    });
    expect(response.status).toBe(200);
    expect((await response.json()) as BackupRestored).toEqual({
      written: ['b/KEY'],
      kept: ['a/KEY'],
    });
    const second = await call('/api/backup/restore', {
      file: file.toString('base64'),
      passphrase: PASSPHRASE,
      choices: { 'a/KEY': 'overwrite', 'b/KEY': 'overwrite' },
    });
    expect((await second.json()) as BackupRestored).toEqual({
      written: ['a/KEY', 'b/KEY'],
      kept: [],
    });
  });

  test('restores into a Vault that holds nothing yet', async () => {
    await withTwoSecrets();
    const { file } = await exported();
    await harness?.close();
    harness = await startHarness({}, undefined, { scryptWorkFactor: LOW_COST });
    const response = await call('/api/backup/restore', {
      file: file.toString('base64'),
      passphrase: PASSPHRASE,
    });
    expect((await response.json()) as BackupRestored).toEqual({
      written: ['a/KEY', 'b/KEY'],
      kept: [],
    });
    const listed = (await (await call('/api/secrets'))?.json()) as {
      secrets: SecretInfo[];
    };
    expect(listed.secrets.map((secret) => secret.name)).toEqual([
      'a/KEY',
      'b/KEY',
    ]);
  });

  test('is a 422 on a wrong passphrase and writes nothing', async () => {
    await withTwoSecrets();
    const { file } = await exported();
    await put('a/KEY', 'changed-a');
    const response = await call('/api/backup/restore', {
      file: file.toString('base64'),
      passphrase: 'not the one',
      choices: { 'a/KEY': 'overwrite' },
    });
    expect(response.status).toBe(422);
    const listed = (await (await call('/api/secrets'))?.json()) as {
      secrets: SecretInfo[];
    };
    expect(listed.secrets.find((s) => s.name === 'a/KEY')).toBeDefined();
  });
});
