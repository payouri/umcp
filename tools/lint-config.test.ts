import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const biome = new URL('../node_modules/.bin/biome', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;

// Biome ignore le linter en mode stdin, donc la sonde passe par un fichier temporaire.
function lint(path: string, source: string): string {
  const file = join(root, path.replace(/x\.(test\.)?/, 'zz-lint-probe.$1'));
  writeFileSync(file, source);
  try {
    const result = spawnSync(
      biome,
      ['lint', '--error-on-warnings', '--max-diagnostics=50', file],
      { cwd: root, encoding: 'utf8' },
    );
    return `${result.stdout}${result.stderr}`;
  } finally {
    rmSync(file, { force: true });
  }
}

const bunImports =
  "import { serve } from 'bun';\nimport { Database } from 'bun:sqlite';\nexport const a = [serve, Database];\n";
const honoImport = "import { hc } from 'hono/client';\nexport const a = hc;\n";

describe('Bun confinement', () => {
  for (const path of [
    'packages/gateway/src/x.ts',
    'packages/ui/src/x.ts',
    'packages/ui/src/x.test.tsx',
  ]) {
    test(`${path} rejects bun and bun:*`, () => {
      const out = lint(path, bunImports);
      expect(out).toContain('noRestrictedImports');
      expect(out).toContain('1:');
      expect(out).toContain('2:');
    });
  }

  test('messages do not mention createGateway', () => {
    expect(lint('packages/modules/src/x.ts', bunImports)).not.toContain(
      'createGateway',
    );
  });

  test('packages/platform may import bun', () => {
    expect(lint('packages/platform/src/x.ts', bunImports)).not.toContain(
      'noRestrictedImports',
    );
  });
});

describe('hono/client in the UI', () => {
  for (const path of ['packages/ui/src/x.ts', 'packages/ui/src/x.test.tsx']) {
    test(`${path} rejects hono/client`, () => {
      expect(lint(path, honoImport)).toContain('noRestrictedImports');
    });
  }
});

describe('no-mock-module', () => {
  const forms = [
    "import { mock } from 'bun:test';\nmock.module('x', () => ({}));\n",
    "import { mock as m } from 'bun:test';\nm.module('x', () => ({}));\n",
    "import * as bt from 'bun:test';\nbt.mock.module('x', () => ({}));\n",
    "import { mock } from 'bun:test';\nconst m = mock;\nm.module('x', () => ({}));\n",
  ];
  forms.forEach((source, index) => {
    test(`form ${index + 1} is rejected`, () => {
      expect(lint('packages/gateway/src/x.test.ts', source)).toContain(
        'mock.module est interdit',
      );
    });
  });
});
