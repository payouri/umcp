import { watch } from 'node:fs';
import type { Platform } from '@umcp/platform';
import type { Logger } from '../log/logger.ts';

/** Writes closer than this make one change (spec section 6.8). */
export const RELOAD_DEBOUNCE_MS = 200;

export interface ConfigWatcher {
  close(): void;
}

/**
 * Watches the directory of the Config, not the file: editors often save by
 * `rename`, which a watch on the file itself would lose. The writes of the UI
 * take the same path. Calls `onChange` once per burst, on the platform's clock.
 */
export function watchConfig(options: {
  dir: string;
  fileName: string;
  platform: Platform;
  log: Logger;
  onChange: () => void;
}): ConfigWatcher | undefined {
  const { dir, fileName, platform, log, onChange } = options;
  let pending: { cancel(): void } | undefined;
  let closed = false;
  try {
    const watcher = watch(dir, (_event, name) => {
      if (closed || (name !== null && name !== fileName)) return;
      pending?.cancel();
      pending = platform.setTimer(() => {
        pending = undefined;
        onChange();
      }, RELOAD_DEBOUNCE_MS);
    });
    watcher.on('error', (error) =>
      log.warn('config.watch_failed', { dir, message: error.message }),
    );
    return {
      close() {
        closed = true;
        pending?.cancel();
        pending = undefined;
        watcher.close();
      },
    };
  } catch (error) {
    log.warn('config.watch_failed', { dir, message: String(error) });
    return undefined;
  }
}
