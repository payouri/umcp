import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { reloadOnNewBundle } from './live-reload.ts';

// happy-dom fetches the sheets of a parsed page, where a browser does not.
const { settings } = (
  window as unknown as {
    happyDOM: {
      settings: {
        handleDisabledFileLoadingAsSuccess: boolean;
        disableCSSFileLoading: boolean;
      };
    };
  }
).happyDOM;
const before = { ...settings };
beforeAll(() => {
  settings.disableCSSFileLoading = true;
  settings.handleDisabledFileLoadingAsSuccess = true;
});
afterAll(() => {
  settings.disableCSSFileLoading = before.disableCSSFileLoading;
  settings.handleDisabledFileLoadingAsSuccess =
    before.handleDisabledFileLoadingAsSuccess;
});

const page = (script: string, sheet: string) =>
  `<!doctype html><head><link rel="stylesheet" href="/${sheet}"><script type="module" src="/${script}"></script></head>`;

function check(served: () => Response | Promise<Response>) {
  const current = new DOMParser().parseFromString(
    page('a.js', 'a.css'),
    'text/html',
  );
  let reloads = 0;
  return reloadOnNewBundle({
    current,
    fetchPage: async () => served(),
    reload: () => {
      reloads += 1;
    },
  }).then(() => reloads);
}

describe('reloadOnNewBundle', () => {
  test('keeps the page while the Gateway serves the same bundle', async () => {
    expect(await check(() => new Response(page('a.js', 'a.css')))).toBe(0);
  });

  test('reloads for a new script or a new sheet', async () => {
    expect(await check(() => new Response(page('b.js', 'a.css')))).toBe(1);
    expect(await check(() => new Response(page('a.js', 'b.css')))).toBe(1);
  });

  test('waits while the Gateway restarts', async () => {
    expect(
      await check(() => Promise.reject(new TypeError('connection refused'))),
    ).toBe(0);
    expect(await check(() => new Response('', { status: 503 }))).toBe(0);
  });
});
