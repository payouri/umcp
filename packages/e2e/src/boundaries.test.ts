import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Spec section 3.3: e2e depends on contracts only. It must not read the test
// tree or the sources of another package, so a UMCP_BIN run needs nothing else.
test('e2e sources and fixtures do not reach into another package', () => {
  const root = join(import.meta.dir, '..');
  const offenders: string[] = [];
  for (const dir of ['src', 'test', 'fixtures']) {
    for (const name of readdirSync(join(root, dir))) {
      if (name === 'boundaries.test.ts') continue;
      const text = readFileSync(join(root, dir, name), 'utf8');
      if (/\.\.\/\.\.\/(gateway|cli|platform|modules|ui)\//.test(text)) {
        offenders.push(`${dir}/${name}`);
      }
    }
  }
  expect(offenders).toEqual([]);
});
