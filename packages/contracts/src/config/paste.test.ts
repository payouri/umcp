import { describe, expect, test } from 'bun:test';
import {
  convertVariables,
  entryOptions,
  parsePaste,
  planEntry,
  splitEntry,
  suggestName,
} from './paste.ts';

const paste = (value: unknown) => {
  const result = parsePaste(JSON.stringify(value));
  if (!result.ok) throw new Error(result.error);
  return result.entries;
};

describe('parsePaste', () => {
  test('reads a mcpServers block, a bare map and a lone entry', () => {
    const entry = { command: 'npx', args: ['-y', 'x'] };
    expect(paste({ mcpServers: { one: entry } }).map((e) => e.name)).toEqual([
      'one',
    ]);
    expect(paste({ one: entry, two: entry }).map((e) => e.name)).toEqual([
      'one',
      'two',
    ]);
    expect(paste(entry).map((e) => e.name)).toEqual(['']);
  });

  test('keeps env out of the draft, as rows ticked by name', () => {
    const [entry] = paste({
      mcpServers: {
        heroku: {
          command: 'npx',
          env: { HEROKU_API_KEY: 'abc', LOG_LEVEL: 'debug' },
        },
      },
    });
    expect(entry?.draft).toEqual({ command: 'npx' });
    expect(entry?.env.map((r) => [r.variable, r.secret, r.value])).toEqual([
      ['HEROKU_API_KEY', true, 'abc'],
      ['LOG_LEVEL', false, 'debug'],
    ]);
  });

  test('a default replaces its variable, an empty default drops the row, a bare variable asks to be filled', () => {
    const [entry] = paste({
      a: {
        command: 'x',
        env: {
          WITH: `\${A:-fallback}`,
          EMPTY: `\${B:-}`,
          BARE: `\${C}`,
        },
      },
    });
    expect(entry?.env.map((r) => [r.variable, r.value, r.fill])).toEqual([
      ['WITH', 'fallback', false],
      ['BARE', '', true],
    ]);
  });

  test('warns about a variable in args, one warning per argument', () => {
    const [entry] = paste({
      a: { command: 'sh', args: ['-c', `echo \${HOME}`, 'plain'] },
    });
    expect(entry?.warnings).toHaveLength(1);
    expect(entry?.warnings[0]).toContain('args.1');
  });

  test('corrects a name out of the rule and says so', () => {
    const [entry] = paste({ 'My Server_1': { command: 'x' } });
    expect(entry?.name).toBe('my-server-1');
    expect(entry?.warnings[0]).toContain('My Server_1');
  });

  test('keeps existing references and object values as rows', () => {
    const [entry] = paste({
      m: {
        command: 'x',
        env: { CONN: { a: `\${secret:m/a}`, b: 'plain' } },
      },
    });
    expect(
      entry?.env.map((r) => [r.variable, r.key, r.reference, r.value]),
    ).toEqual([
      ['CONN', 'a', 'm/a', ''],
      ['CONN', 'b', undefined, 'plain'],
    ]);
  });

  test.each([
    ['not json', '{'],
    ['an array', '[]'],
    ['nothing in it', '{"mcpServers":{}}'],
    ['an entry that is not an object', '{"a":1}'],
    ['a remote server', '{"mcpServers":{"x":{"type":"sse","url":"http://h"}}}'],
    ['a command that is not text', '{"a":{"command":1}}'],
    ['an env that is not an object', '{"a":{"command":"x","env":[]}}'],
    ['an env value of another type', '{"a":{"command":"x","env":{"K":1}}}'],
  ])('refuses %s', (_, text) => {
    expect(parsePaste(text).ok).toBe(false);
  });
});

describe('suggestName', () => {
  test.each([
    ['Heroku_MCP', 'heroku-mcp'],
    ['-x-', 'x'],
    ['a'.repeat(40), 'a'.repeat(32)],
    ['___', ''],
  ])('%s -> %s', (given, wanted) => {
    expect(suggestName(given)).toBe(wanted);
  });
});

test('convertVariables replaces each occurrence', () => {
  expect(convertVariables(`\${A:-x}-\${B:-y}`)).toEqual({
    value: 'x-y',
    fill: false,
  });
});

describe('planEntry', () => {
  const rows = (env: Record<string, string>) =>
    splitEntry({ command: 'x', env }, { pasted: true });

  test('sends a ticked value to the Vault and writes a reference', () => {
    const split = rows({ API_KEY: 'abc', MODE: 'fast' });
    if ('error' in split) throw new Error(split.error);
    const plan = planEntry('heroku', split.draft, split.env);
    expect(plan.faults).toEqual([]);
    expect(plan.secrets).toEqual([{ name: 'heroku/API_KEY', value: 'abc' }]);
    expect(plan.entry.env).toEqual({
      API_KEY: `\${secret:heroku/API_KEY}`,
      MODE: 'fast',
    });
    expect(JSON.stringify(plan.entry)).not.toContain('abc');
  });

  test('groups object rows and keeps a reference nobody retyped', () => {
    const split = splitEntry(
      {
        command: 'x',
        env: { C: { a: `\${secret:m/a}`, b: 'plain' } },
      },
      { pasted: false },
    );
    if ('error' in split) throw new Error(split.error);
    const plan = planEntry('m', split.draft, split.env);
    expect(plan.faults).toEqual([]);
    expect(plan.secrets).toEqual([]);
    expect(plan.entry.env).toEqual({
      C: { a: `\${secret:m/a}`, b: 'plain' },
    });
  });

  test('refuses a row left to fill, an empty Vault value and a bad name', () => {
    const split = rows({ A: `\${A}`, API_KEY: '' });
    if ('error' in split) throw new Error(split.error);
    const plan = planEntry('Bad Name', split.draft, split.env);
    expect(plan.faults.map((f) => f.path).sort()).toEqual([
      'env.A',
      'env.API_KEY',
      'name',
    ]);
  });

  test('reports the schema issues by path, and nothing about env when it is fine', () => {
    const plan = planEntry('a', { command: 'x', callTimeout: '5 minutes' }, []);
    expect(plan.faults.map((f) => f.path)).toEqual(['callTimeout']);
  });

  test('a secret reference in args is a fault', () => {
    const plan = planEntry('a', { command: 'x', args: [`\${secret:a/b}`] }, []);
    expect(plan.faults.map((f) => f.path)).toEqual(['args.0']);
  });
});

test('splitEntry refuses an env that is not an object', () => {
  expect(
    'error' in splitEntry({ command: 'x', env: 'oops' }, { pasted: false }),
  ).toBe(true);
});

test('entryOptions reads the defaults from the schema', () => {
  const options = Object.fromEntries(
    entryOptions().map((o) => [o.key, o.default]),
  );
  expect(options).toEqual({
    startupTimeout: '60s',
    callTimeout: '5m',
    idleTimeout: '10m',
    memoryMax: undefined,
  });
});
