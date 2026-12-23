import { describe, expect, test } from 'bun:test';
import { DEFAULT_DEV_PORT, needsRebuild, parseDevPort } from './dev.ts';

describe('parseDevPort', () => {
  test('defaults to a port that leaves 7337 to an installed Gateway', () => {
    expect(parseDevPort([])).toBe(DEFAULT_DEV_PORT);
    expect(DEFAULT_DEV_PORT).not.toBe(7337);
  });

  test('takes --port', () => {
    expect(parseDevPort(['--port', '7400'])).toBe(7400);
  });

  test('refuses a port out of range or an unknown option', () => {
    expect(() => parseDevPort(['--port', '0'])).toThrow();
    expect(() => parseDevPort(['--port', 'abc'])).toThrow();
    expect(() => parseDevPort(['--verbose'])).toThrow();
  });
});

describe('needsRebuild', () => {
  test('a source of the binary calls for a rebuild', () => {
    expect(needsRebuild('gateway/src/gateway.ts')).toBe(true);
    expect(needsRebuild('ui/src/app.tsx')).toBe(true);
    expect(needsRebuild('ui/src/index.css')).toBe(true);
    expect(needsRebuild('ui/src/index.html')).toBe(true);
  });

  test('the page and the sheet of the UI call for one too', () => {
    expect(needsRebuild('ui/index.html')).toBe(true);
    expect(needsRebuild('ui/styles.css')).toBe(true);
  });

  test('tests, dependencies and manifests do not', () => {
    expect(needsRebuild('gateway/src/gateway.test.ts')).toBe(false);
    expect(needsRebuild('ui/src/app.test.tsx')).toBe(false);
    expect(needsRebuild('gateway/test/integration/hot-reload.test.ts')).toBe(
      false,
    );
    expect(needsRebuild('ui/node_modules/react/src/index.ts')).toBe(false);
    expect(needsRebuild('gateway/package.json')).toBe(false);
  });
});
