const KEY = 'umcp.token';

/**
 * The Jeton lives in `localStorage` and nowhere else: never a cookie, which
 * on 127.0.0.1 is shared across ports (spec section 11.5). Storage can be
 * blocked, and the page then works until it is reloaded.
 */
export function readToken(): string | undefined {
  try {
    return localStorage.getItem(KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function saveToken(token: string): void {
  try {
    localStorage.setItem(KEY, token);
  } catch {
    // Kept in memory by the caller for this page only.
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
}
