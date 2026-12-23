const KEY = 'umcp.seen';

/**
 * Which Runtime errors the operator has seen: the sequence of the last one
 * seen per server, valid for one run of the Gateway (spec section 11.1).
 */
export interface Seen {
  bootId: string;
  cursors: Readonly<Record<string, number>>;
}

const isCursors = (value: unknown): value is Record<string, number> =>
  typeof value === 'object' &&
  value !== null &&
  Object.values(value).every((item) => typeof item === 'number');

/** What `localStorage` holds, or nothing when it is empty, damaged or blocked. */
export function readSeen(): Seen | undefined {
  try {
    const text = localStorage.getItem(KEY);
    if (text === null) return undefined;
    const raw: unknown = JSON.parse(text);
    if (
      typeof raw !== 'object' ||
      raw === null ||
      !('bootId' in raw) ||
      !('cursors' in raw)
    ) {
      return undefined;
    }
    const { bootId, cursors } = raw;
    return typeof bootId === 'string' && isCursors(cursors)
      ? { bootId, cursors }
      : undefined;
  } catch {
    return undefined;
  }
}

export function writeSeen(seen: Seen): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(seen));
  } catch {
    // Kept in memory for this page only.
  }
}

export function clearSeen(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
}

const NO_CURSOR: Readonly<Record<string, number>> = {};

/** The cursors that apply to this run of the Gateway: another `boot_id` starts them over. */
export function cursorsFor(
  seen: Seen | undefined,
  bootId: string | undefined,
): Readonly<Record<string, number>> {
  return seen !== undefined && seen.bootId === bootId
    ? seen.cursors
    : NO_CURSOR;
}

/**
 * How many errors of a server are unseen. A server whose sequence went back
 * below the cursor was replaced by a new one: all of its errors are new.
 */
export function unseenCount(cursor: number | undefined, lastSeq: number) {
  const seen = cursor ?? 0;
  return seen > lastSeq ? lastSeq : lastSeq - seen;
}
