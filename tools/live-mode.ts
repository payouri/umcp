// `impeccable live` edits packages/ui/index.html: it opens the CSP and loads a
// script from its own server. The dev build serves that page, the release build
// refuses it.

const TRACES = [
  'impeccable-live-start',
  'data-impeccable-csp-original',
  '/live.js?token=',
];

const CSP = /(http-equiv="Content-Security-Policy"\s+content=")([^"]*)(")/;

// Live mode does not reload a .tsx by itself: it waits for the variant to show
// up in the page.
const RELOAD =
  '<script type="module" src="./src/live-reload-entry.ts"></script>';

function hasLiveMode(html: string): boolean {
  return TRACES.some((trace) => html.includes(trace));
}

export function assertNoLiveMode(html: string): void {
  if (hasLiveMode(html)) {
    throw new Error(
      'packages/ui/index.html holds impeccable live mode: run `impeccable live-server stop`, then build again',
    );
  }
}

function allow(policy: string, directive: string, source: string): string {
  const directives = policy.split(';').map((part) => part.trim());
  const at = directives.findIndex((part) => part.startsWith(`${directive} `));
  if (at === -1) directives.push(`${directive} 'self' ${source}`);
  else directives[at] += ` ${source}`;
  return directives.join('; ');
}

/** The page the dev build serves: unchanged unless live mode is injected. */
export function devIndex(html: string): string {
  if (!hasLiveMode(html)) return html;
  if (!CSP.test(html)) {
    throw new Error(
      'packages/ui/index.html holds live mode but no Content-Security-Policy to open',
    );
  }
  return html
    .replace(CSP, (_, before: string, policy: string, after: string) => {
      // Its overlay and its variants add <style> tags, its captures are
      // data: images.
      const styled = allow(policy, 'style-src', "'unsafe-inline'");
      return `${before}${allow(styled, 'img-src', 'data:')}${after}`;
    })
    .replace('</head>', `${RELOAD}\n</head>`);
}
