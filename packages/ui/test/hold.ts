import { urlOf } from './fetch-input.ts';

type Fetch = typeof globalThis.fetch;
type Inner = (
  input: Parameters<Fetch>[0],
  init?: RequestInit,
) => Promise<Response>;

export interface HoldOptions {
  /**
   * `response`: the Gateway sees the request and its answer is held (default).
   * `request`: the request is held before the Gateway sees it.
   */
  when?: 'request' | 'response';
  /** Once released, requests that match later pass straight through. */
  latch?: boolean;
}

/** A fetch that holds the matching requests, on the side `when` says, until released. */
export function holdingFetch(
  inner: Inner,
  matches: (request: Request) => boolean,
  { when = 'response', latch = false }: HoldOptions = {},
) {
  const held: Array<{ url: string; resolve: () => void }> = [];
  let open = false;
  const wrapped = async (input: Parameters<Fetch>[0], init?: RequestInit) => {
    const request = new Request(new URL(urlOf(input), 'http://x'), init);
    // The hold is registered before the request goes out, so a release that
    // follows the request being recorded still reaches it.
    const gate =
      !open && matches(request)
        ? new Promise<void>((resolve) =>
            held.push({ url: request.url, resolve }),
          )
        : undefined;
    if (when === 'request') await gate;
    const response = await inner(input, init);
    if (when === 'response') await gate;
    return response;
  };
  return {
    fetch: Object.assign(wrapped, { preconnect: () => {} }) as Fetch,
    /** Lets the held requests through, those whose URL ends with `suffix` only when given. */
    release: (suffix = '') => {
      if (latch) open = true;
      for (const entry of held.filter(({ url }) => url.endsWith(suffix))) {
        held.splice(held.indexOf(entry), 1);
        entry.resolve();
      }
    },
  };
}

/**
 * The "En cours" indicators inside `container`. The icon hides itself from
 * screen readers, which hear the hidden text next to it.
 */
export const spinners = (container: ParentNode = document) => [
  ...container.querySelectorAll('[data-slot="spinner"]'),
];
