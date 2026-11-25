import { expect, test } from 'bun:test';
import { z } from 'zod';

test('the entry turns zod jitless before anything parses', async () => {
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  await import('./main.tsx');
  expect(z.core.globalConfig.jitless).toBe(true);
  root.remove();
});
