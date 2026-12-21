import type { State } from '@umcp/contracts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  cursorsFor,
  readSeen,
  type Seen,
  unseenCount,
  writeSeen,
} from './seen-store.ts';

export interface SeenErrors {
  /** The servers with errors the operator has not seen, and how many. */
  unseen: ReadonlyArray<{ name: string; count: number }>;
  /** Opening a server's page: everything up to `seq` is seen. */
  markSeen: (name: string, seq: number) => void;
}

/**
 * The « seen » cursors of the Runtime errors, kept in `localStorage` and put
 * back to zero when `boot_id` changes: the Gateway has restarted, and its
 * sequences with it (spec sections 11.1 and 11.6).
 */
export function useSeenErrors(state: State | undefined): SeenErrors {
  const bootId = state?.boot_id;
  const [seen, setSeen] = useState(readSeen);
  const cursors = cursorsFor(seen, bootId);

  // A new boot_id reads as no cursor at all (cursorsFor), and markSeen starts
  // from there: the store only needs to forget the old cursors.
  useEffect(() => {
    if (bootId !== undefined && seen?.bootId !== bootId) {
      writeSeen({ bootId, cursors: {} });
    }
  }, [bootId, seen]);

  const markSeen = useCallback(
    (name: string, seq: number) => {
      if (bootId === undefined) return;
      setSeen((previous) => {
        const current = cursorsFor(previous, bootId);
        if (previous?.bootId === bootId && current[name] === seq) {
          return previous;
        }
        const next: Seen = {
          bootId,
          cursors: { ...current, [name]: seq },
        };
        writeSeen(next);
        return next;
      });
    },
    [bootId],
  );

  const servers = state?.servers;
  const unseen = useMemo(
    () =>
      Object.entries(servers ?? {})
        .map(([name, server]) => ({
          name,
          count: unseenCount(cursors[name], server.last_error_seq),
        }))
        .filter(({ count }) => count > 0),
    [servers, cursors],
  );

  return { unseen, markSeen };
}
