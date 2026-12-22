import {
  INSTRUCTIONS_LIMIT,
  type ProfileBodySchema,
  ownsTool,
  selectingServerOf,
  type StateServer,
  type StoredProfile,
} from '@umcp/contracts';
import type { z } from 'zod';
import { inSelection, isExposed, memberTools } from './profiles-model.ts';

/** What a Profile holds in the Config: the fields a write replaces. */
export type ProfileValue = StoredProfile;

/**
 * A draft on one Profile. `base` is the Profile as it was read when the first
 * change came in, with its ETag: the poll may bring a newer Profile, but the
 * save still carries the ETag the draft started from, so a Config edited in
 * the meantime is refused (412) and never overwritten.
 */
export interface ProfileDraft {
  base: { etag: string; value: ProfileValue };
  value: ProfileValue;
}

/** The body of the `PUT`: the whole Profile, `instructions` left out when there are none. */
export type ProfilePutBody = z.input<typeof ProfileBodySchema>;

/** A draft that starts from the Profile as it is saved. */
export function startDraft(etag: string, value: ProfileValue): ProfileDraft {
  return { base: { etag, value }, value };
}

/** The draft with one more change applied; the base stays. */
export function editDraft(
  draft: ProfileDraft,
  change: Partial<ProfileValue>,
): ProfileDraft {
  return { ...draft, value: { ...draft.value, ...change } };
}

/** How many entries differ between two lists, whatever their order. */
function listChanges(saved: readonly string[], draft: readonly string[]) {
  const before = new Set(saved);
  const after = new Set(draft);
  return (
    [...after].filter((entry) => !before.has(entry)).length +
    [...before].filter((entry) => !after.has(entry)).length
  );
}

/**
 * The number the bar shows: one per server added or removed, one per tool
 * hidden or shown again, one per tool a Selection gained or lost, and one for
 * the instructions. A switch put back where it was saved counts for nothing.
 * A server put in the other mode counts once, plus one per tool of its
 * Snapshot (in `servers`) whose visibility differs from the saved Profile: its
 * lists are rewritten, but switching alone leaves the same tools visible. An
 * empty Selection put in or out is such a switch too.
 */
export function changeCount(
  base: ProfileValue,
  value: ProfileValue,
  servers: Record<string, StateServer>,
): number {
  let count = listChanges(base.servers, value.servers);
  const switched: string[] = [];
  for (const server of new Set([
    ...Object.keys(base.only),
    ...Object.keys(value.only),
  ])) {
    if (inSelection(base, server) === inSelection(value, server)) {
      count += listChanges(base.only[server] ?? [], value.only[server] ?? []);
      continue;
    }
    switched.push(server);
    const entries = memberTools([server], servers)[0]?.tools ?? [];
    count += 1;
    count += entries.filter(
      ({ exposed }) =>
        isExposed(base, server, exposed) !== isExposed(value, server, exposed),
    ).length;
  }
  // The hide lines of a switched server are counted through its tools.
  const unswitched = (hide: readonly string[]) =>
    hide.filter((name) => !switched.some((server) => ownsTool(server, name)));
  count += listChanges(unswitched(base.hide), unswitched(value.hide));
  if ((base.instructions ?? '') !== (value.instructions ?? '')) count += 1;
  return count;
}

/** The draft's changes: zero when it is back on the saved Profile. */
export function draftChanges(
  draft: ProfileDraft | undefined,
  servers: Record<string, StateServer> | undefined,
): number {
  return draft === undefined
    ? 0
    : changeCount(draft.base.value, draft.value, servers ?? {});
}

/**
 * Whether the save is blocked: instructions over the limit. The Gateway still
 * takes a text over the limit when it is the one the Profile already holds, so
 * a hand-written one never blocks a change of switch.
 */
export function overLimit(draft: ProfileDraft): boolean {
  const { instructions } = draft.value;
  return (
    instructions !== undefined &&
    instructions.length > INSTRUCTIONS_LIMIT &&
    instructions !== draft.base.value.instructions
  );
}

/**
 * The `PUT` of a draft: the whole Profile, and the ETag it started from. The
 * draft keeps the Selection of an unchecked server, so checking it back
 * restores it; only the write drops it, since a Selection names a member. A
 * hide line of a server in Selection is ignored, and the Gateway refuses a new
 * one: the write keeps only those the saved Profile already held that way
 * (spec section 7.1), which the page lists so they can be taken out.
 */
export function putRequest(draft: ProfileDraft): {
  etag: string;
  body: ProfilePutBody;
} {
  const { servers, hide, only, instructions } = draft.value;
  const saved = draft.base.value;
  const selected = Object.fromEntries(
    Object.entries(only).filter(([server]) => servers.includes(server)),
  );
  return {
    etag: draft.base.etag,
    body: {
      servers,
      hide: hide.filter((tool) => {
        const server = selectingServerOf(draft.value, tool);
        return (
          server === undefined ||
          (saved.hide.includes(tool) &&
            selectingServerOf(saved, tool) === server)
        );
      }),
      only: selected,
      ...(instructions !== undefined &&
        instructions !== '' && { instructions }),
    },
  };
}
