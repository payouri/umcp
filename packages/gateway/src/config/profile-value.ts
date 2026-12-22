import { type Profile, ProfileSchema } from '@umcp/contracts';

type ProfileObject = Exclude<Profile, string[]>;

/**
 * A valid Profile, whichever form the file wrote it in: the entries it exposes,
 * the exposed names it hides and, by entry, the only ones it exposes (its
 * Selection, keyed by member), each without duplicates, and its own
 * `instructions` when it has some.
 */
export type ProfileValue = Required<
  Pick<ProfileObject, 'servers' | 'hide' | 'only'>
> &
  Pick<ProfileObject, 'instructions'>;

/**
 * Reads a Profile as the file holds it, through the contracts schema. The one
 * reader of both the running Config and the admin API, so that they agree on
 * what a Profile is. A hand-written duplicate is dropped (spec section 6.6),
 * and so is a Selection on a server the Profile no longer holds: removing a
 * server from a Profile removes its Selection.
 * Undefined when the value is in neither form.
 */
export function toProfileValue(value: unknown): ProfileValue | undefined {
  const parsed = ProfileSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const {
    servers,
    hide = [],
    only = {},
    instructions,
  } = Array.isArray(parsed.data) ? { servers: parsed.data } : parsed.data;
  return {
    servers: [...new Set(servers)],
    hide: [...new Set(hide)],
    only: Object.fromEntries(
      Object.entries(only)
        .filter(([server]) => servers.includes(server))
        .map(([server, tools]) => [server, [...new Set(tools)]]),
    ),
    ...(instructions !== undefined && { instructions }),
  };
}
