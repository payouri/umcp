import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { assertNoLiveMode, devIndex } from './live-mode.ts';

const strict = readFileSync(
  new URL('../packages/ui/index.html', import.meta.url),
  'utf8',
);

// What impeccable 0.1.27 writes into the page.
const liveCsp = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' http://localhost:8400 'wasm-unsafe-eval'; connect-src 'self' http://localhost:8400; img-src 'self' blob:" data-impeccable-csp-original="ZGVmYXVsdC1zcmMgJ3NlbGYn" />`;
const liveScript = `<!-- impeccable-live-start -->
<script src="http://localhost:8400/live.js?token=abc"></script>
<!-- impeccable-live-end -->`;
const strictCsp = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'" />`;
const injected = strict
  .replace(strictCsp, liveCsp)
  .replace('</body>', `${liveScript}\n</body>`);

function csp(html: string): string | undefined {
  return /http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(
    html,
  )?.[1];
}

describe('devIndex', () => {
  test('leaves the page as it is without live mode', () => {
    expect(devIndex(strict)).toBe(strict);
    expect(csp(devIndex(strict))).toBe("default-src 'self'");
  });

  test('lets live mode style and capture the page', () => {
    expect(csp(devIndex(injected))).toBe(
      "default-src 'self'; script-src 'self' http://localhost:8400 'wasm-unsafe-eval'; connect-src 'self' http://localhost:8400; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'",
    );
  });

  test('adds the script that reloads the page after a rebuild', () => {
    expect(devIndex(injected)).toContain(
      '<script type="module" src="./src/live-reload-entry.ts"></script>',
    );
  });

  test('refuses a page that loads live mode with no CSP to open', () => {
    expect(() => devIndex(liveScript)).toThrow('Content-Security-Policy');
  });
});

describe('assertNoLiveMode', () => {
  test('lets the committed page through', () => {
    expect(() => assertNoLiveMode(strict)).not.toThrow();
  });

  test.each([
    ['the script and the CSP', injected],
    ['the script alone', strict.replace('</body>', `${liveScript}</body>`)],
    ['the CSP alone', strict.replace(strictCsp, liveCsp)],
  ])('refuses %s and says how to stop live mode', (_, html) => {
    expect(() => assertNoLiveMode(html)).toThrow('impeccable live-server stop');
  });
});
