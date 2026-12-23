import { reloadOnNewBundle } from './live-reload.ts';

// Only the dev build links this script, and only with live mode injected.
setInterval(() => {
  void reloadOnNewBundle({
    current: document,
    fetchPage: () => fetch('/ui/', { cache: 'no-store' }),
    reload: () => location.reload(),
  });
}, 1000);
