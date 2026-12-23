import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const oxlint = new URL('../node_modules/.bin/oxlint', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;

// oxlint ne lit pas stdin, donc la sonde passe par un fichier temporaire.
function lint(path: string, source: string): string {
  const file = join(root, path.replace(/x\.(test\.)?/, 'zz-lint-probe.$1'));
  writeFileSync(file, source);
  try {
    const result = spawnSync(
      process.execPath,
      [oxlint, '--format=unix', '--deny-warnings', file],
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
      expect(out).toContain('no-restricted-imports');
      expect(out).toContain(':1:');
      expect(out).toContain(':2:');
    });
  }

  test('messages do not mention createGateway', () => {
    expect(lint('packages/modules/src/x.ts', bunImports)).not.toContain(
      'createGateway',
    );
  });

  test('packages/platform may import bun', () => {
    expect(lint('packages/platform/src/x.ts', bunImports)).not.toContain(
      'no-restricted-imports',
    );
  });
});

describe('hono/client in the UI', () => {
  for (const path of ['packages/ui/src/x.ts', 'packages/ui/src/x.test.tsx']) {
    test(`${path} rejects hono/client`, () => {
      expect(lint(path, honoImport)).toContain('no-restricted-imports');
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

describe('no-raw-text', () => {
  const component = (body: string[]) =>
    ['declare const on: boolean;', ...body, ''].join('\n');
  const refusedLines = (out: string) =>
    [...out.matchAll(/:(\d+):\d+: Texte ecrit en dur/g)].map((match) =>
      Number(match[1]),
    );

  const refused = [
    'export const a = <p>Bonjour</p>;',
    "export const a = <p>{on ? 'Fermer' : null}</p>;",
    "export const a = <p>{on && 'close'}</p>;",
    'export const a = (n: number) => <p>{`${n} serveurs`}</p>;',
    "export const a = (n: number) => <p>{n + ' s'}</p>;",
    'export const a = <button type="button" aria-label="Close" />;',
    "export const a = <button type=\"button\" aria-label={on ? 'Close' : 'x'} />;",
    'export const a = <img src="x" alt="Logo" />;',
    'export const a = <input placeholder="Search" />;',
    'export const a = <i title="Uptime" />;',
    'export const a = (C: React.FC<{ confirmLabel: string }>) => <C confirmLabel="Remove" />;',
    "declare const toast: { error(text: string): void }; export const a = () => toast.error('Failed');",
    "export const a = () => { document.title = 'Servers'; };",
    "export const a = { label: 'Close' };",
    "export const a = ({ label = 'Close' }: { label?: string }) => label;",
    "export const a = 'The server has stopped';",
    "export const a = 'échec';",
    'export const a = (n: number) => `Encore ${n} serveurs`;',
    "export const a = () => (on ? 'Running' : 'Stopped');",
    "export const a = { running: 'Running' };",
    "export const a = ['Name'];",
    "declare const setError: (text: string) => void; export const a = () => setError('Failed');",
    "export const CLOSE = 'Close';",
    'export const a = <p>sign-in</p>;',
    'export const a = (C: React.FC<{ error: string }>) => <C error="name already taken" />;',
    'export const a = (C: React.FC<{ warning: string }>) => <C warning="too short" />;',
    'export const a = (xs: string[]) => <p>{xs.map((x) => `${x} is stopped`)}</p>;',
    "export const a = (x: string) => <p>{['no server', x].join(' ')}</p>;",
    "export const a = <p>{on ? ('close') : null}</p>;",
    'export const a = (C: React.FC<{ done: string }>) => <C done="copied" />;',
    'export const a = (C: React.FC<{ children: string }>) => <C children="close" />;',
    'export const a = <button type="button" aria-label="on/off" />;',
  ];
  test.each(refused)('refuses %s', (source) => {
    const out = lint('packages/ui/src/x.tsx', component([source]));
    expect(refusedLines(out)).toContain(2);
  });

  test('the message says where the sentence goes', () => {
    const out = lint('packages/ui/src/x.tsx', component([refused[0] ?? '']));
    expect(out).toContain('« Bonjour »');
    expect(out).toContain('packages/ui/src/i18n/fr');
    expect(out).toContain('useTexts');
  });

  test('accepts technical values', () => {
    const out = lint(
      'packages/ui/src/x.tsx',
      component([
        'export const a = <p><code>umcp install <b>--rm</b></code></p>;',
        "export const b = <p>{on ? ' · ' : ': '}1.</p>;",
        'export const c = <a href="/secrets" aria-label="umcp">umcp</a>;',
        'export const d = <input placeholder="heroku/HEROKU_API_KEY" />;',
        'export const e = <input placeholder="agent-ci" />;',
        'export const f = <p aria-labelledby="servers-title" className="flex gap-2" />;',
        "export const g = { label: 'servers' };",
        "export const w = { error: 'led text-error' };",
        "export const t = (xs: string[]) => <p className={['flex gap-2', ...xs].join(' ')} />;",
        'export const v = (xs: string[]) => <p>{xs.map((x) => <i key={x} className="flex gap-2" />)}</p>;',
        "export const h = () => { throw new Error('The provider is missing'); };",
        "export class I extends Error { constructor() { super('The wait ran out'); } }",
        "export const j = (cause: string) => cause === 'Connection refused by peer';",
        "export const k = (cause: string) => cause.startsWith('Invalid input given');",
        "export const l: Record<string, string> = { 'chaîne de caractères': 'text' };",
        "export const m = { family: 'Spline Sans' };",
        "export type N = 'Not a text';",
        'export const o = () => { document.title = `${document.title} · umcp`; };',
        'export const q = <input placeholder="TOKEN" />;',
        "export const r = <input placeholder={'${secret:a/B}'} />;",
        "export const s = (headers: Headers) => headers.get('Authorization');",
        'export const u = <feOffset in="SourceGraphic" />;',
        'export const p = <path d="M10.5 9.5v7a5.5 5.5 0 0 0 11 0v-7" />;',
      ]),
    );
    expect(refusedLines(out)).toEqual([]);
  });

  test.each([
    'packages/ui/src/i18n/fr/x.tsx',
    'packages/ui/src/x.test.tsx',
    'packages/gateway/src/x.ts',
  ])('%s may hold sentences', (path) => {
    const out = lint(path, "export const a = 'The server has stopped';\n");
    expect(refusedLines(out)).toEqual([]);
  });
});
