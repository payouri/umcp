import { describe, expect, test } from 'bun:test';
import { createLogger } from '../log/logger.ts';
import type { SecretsAdmin } from '../secrets/admin.ts';
import type { Vault, VaultEntry } from '../vault/vault.ts';
import { BackupUnreadableError, createBackupAdmin } from './backup.ts';

const LOW_COST = 4;

function fakeVault(values: Record<string, string>) {
  const store = new Map(Object.entries(values));
  const at = new Date(0);
  const vault: Vault = {
    list: (): VaultEntry[] =>
      [...store].map(([name, value]) => ({
        name,
        value,
        createdAt: at,
        updatedAt: at,
      })),
    get: (name) => store.get(name),
    set: () => Promise.reject(new Error('unused')),
    delete: () => Promise.reject(new Error('unused')),
    tokens: () => [],
    addToken: () => Promise.reject(new Error('unused')),
    deleteToken: () => Promise.reject(new Error('unused')),
  };
  return { store, vault };
}

const unused = () => Promise.reject(new Error('unused'));
const unusedSecrets: SecretsAdmin = {
  list: () => [],
  put: unused,
  delete: unused,
  importPlaintext: unused,
};

function backupOver(values: Record<string, string>) {
  const { store, vault } = fakeVault(values);
  const lines: string[] = [];
  const put: SecretsAdmin['put'] = (name, value) => {
    store.set(name, value);
    const at = new Date(0).toISOString();
    return Promise.resolve({
      name,
      created_at: at,
      updated_at: at,
      entries: [],
      otel_headers: [],
      state: 'ok',
    });
  };
  const admin = createBackupAdmin({
    vault: () => vault,
    vaultError: () => undefined,
    secrets: { ...unusedSecrets, put },
    log: createLogger({ write: (line) => lines.push(line) }),
    now: () => new Date('2026-11-25T23:59:59Z'),
    scryptWorkFactor: LOW_COST,
  });
  return { admin, store, lines };
}

describe('the backup', () => {
  test('is named after the day of the export', async () => {
    const { admin } = backupOver({});
    expect((await admin.export('pw')).filename).toBe(
      'umcp-secrets-2026-11-25.age',
    );
  });

  test('round-trips every value into an empty Vault', async () => {
    const { admin } = backupOver({ 'a/KEY': 'one', 'b/KEY': '' });
    const { file } = await admin.export('pw');
    const target = backupOver({});
    const result = await target.admin.restore(file, 'pw', {});
    expect(result).toEqual({ written: ['a/KEY', 'b/KEY'], kept: [] });
    expect([...target.store]).toEqual([
      ['a/KEY', 'one'],
      ['b/KEY', ''],
    ]);
  });

  test('keeps a conflict by default and overwrites only when told to', async () => {
    const { admin } = backupOver({
      'a/KEY': 'from-file',
      'b/KEY': 'from-file',
    });
    const { file } = await admin.export('pw');
    const target = backupOver({ 'a/KEY': 'local', 'b/KEY': 'local' });
    const result = await target.admin.restore(file, 'pw', {
      'b/KEY': 'overwrite',
    });
    expect(result).toEqual({ written: ['b/KEY'], kept: ['a/KEY'] });
    expect(target.store.get('a/KEY')).toBe('local');
    expect(target.store.get('b/KEY')).toBe('from-file');
  });

  test('never logs a value or the passphrase', async () => {
    const { admin, lines } = backupOver({ 'a/KEY': 'sensitive-value' });
    const { file } = await admin.export('hunter2-passphrase');
    await admin.restore(file, 'hunter2-passphrase', {});
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('')).not.toContain('sensitive-value');
    expect(lines.join('')).not.toContain('hunter2-passphrase');
  });

  test('refuses a file that is age but not a backup', async () => {
    const { Encrypter } = await import('age-encryption');
    const encrypter = new Encrypter();
    encrypter.setScryptWorkFactor(LOW_COST);
    encrypter.setPassphrase('pw');
    const file = await encrypter.encrypt('{"hello":1}');
    const { admin } = backupOver({});
    const failure = await admin.inspect(file, 'pw').then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(BackupUnreadableError);
  });
});
