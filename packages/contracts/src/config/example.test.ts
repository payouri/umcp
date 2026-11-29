import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ParseError, parse } from 'jsonc-parser';
import {
  ConfigSchema,
  SERVER_NAME_PATTERN,
  ServerEntrySchema,
} from './schema.ts';

// Spec section 6.10: the example Config passes the schema.
const examplePath = join(import.meta.dir, '../../../../examples/config.jsonc');

function readExample(): unknown {
  const errors: ParseError[] = [];
  const raw: unknown = parse(readFileSync(examplePath, 'utf8'), errors, {
    allowTrailingComma: true,
  });
  expect(errors).toEqual([]);
  return raw;
}

test('the example Config passes the schema, entry by entry', () => {
  const config = ConfigSchema.parse(readExample());
  const entries = Object.entries(config.mcpServers ?? {});
  expect(entries.map(([name]) => name)).toEqual([
    'mongo',
    'mongo-write',
    'heroku',
    'coolify',
    'grafana',
    'fetch',
    'fs',
  ]);
  for (const [name, entry] of entries) {
    expect(name).toMatch(SERVER_NAME_PATTERN);
    const result = ServerEntrySchema.safeParse(entry);
    expect(result.error?.issues ?? []).toEqual([]);
  }
});

test('the example Config is valid as a whole, with no key dropped', () => {
  const raw = readExample();
  const result = ConfigSchema.safeParse(raw);
  expect(result.error?.issues ?? []).toEqual([]);
  expect(Object.keys(result.data ?? {}).sort()).toEqual(
    Object.keys(raw as object).sort(),
  );
});
