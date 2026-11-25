import { createHash, timingSafeEqual } from 'node:crypto';
import type { TokenCreated, TokenInfo } from '@umcp/contracts';
import type { Vault } from '../vault/vault.ts';

/** The Vault did not open at start: no Jeton can be checked or made. */
export class TokensUnavailableError extends Error {}

export class TokenExistsError extends Error {}

const VALUE_BYTES = 32;

/** The hex SHA-256 the Vault keeps in place of a Jeton's value. */
export const fingerprint = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

/** 256 random bits, base64url, behind a prefix that tells a Jeton in a leaked file. */
export function newTokenValue(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(VALUE_BYTES));
  return `umcp_${Buffer.from(bytes).toString('base64url')}`;
}

export interface Tokens {
  /** False until `start` has tried to open the Vault: no Jeton can be checked before. */
  ready(): boolean;
  /** The name of the Jeton that holds this value, and the use is noted. Undefined when none does. */
  authenticate(value: string): string | undefined;
  list(): TokenInfo[];
  /** The value comes back here and nowhere else. */
  create(name: string): Promise<TokenCreated>;
  /** Whether the Jeton existed. Its next request is a 401. */
  revoke(name: string): Promise<boolean>;
}

export interface TokensDeps {
  /** Undefined when the Vault did not open. */
  vault(): Vault | undefined;
  /** Why it did not open. */
  vaultError(): string | undefined;
  now?: () => Date;
}

export function createTokens(deps: TokensDeps): Tokens {
  const now = deps.now ?? (() => new Date());
  // Never saved: a restart forgets the last uses.
  const lastUsed = new Map<string, Date>();
  const need = (): Vault => {
    const vault = deps.vault();
    if (vault === undefined) {
      throw new TokensUnavailableError(
        deps.vaultError() ?? 'the Vault is not open yet',
      );
    }
    return vault;
  };

  return {
    ready: () => deps.vault() !== undefined || deps.vaultError() !== undefined,

    authenticate(value) {
      const received = Buffer.from(fingerprint(value));
      let found: string | undefined;
      // Every fingerprint is compared, so the time does not tell which one matched.
      for (const token of deps.vault()?.tokens() ?? []) {
        const expected = Buffer.from(token.hash);
        if (
          expected.length === received.length &&
          timingSafeEqual(expected, received)
        ) {
          found = token.name;
        }
      }
      if (found !== undefined) lastUsed.set(found, now());
      return found;
    },

    list: () =>
      need()
        .tokens()
        .map((token) => ({
          name: token.name,
          created_at: token.createdAt.toISOString(),
          last_used_at: lastUsed.get(token.name)?.toISOString() ?? null,
        })),

    async create(name) {
      const value = newTokenValue();
      const entry = await need().addToken(name, fingerprint(value));
      if (entry === undefined) {
        throw new TokenExistsError(`A Jeton is already named ${name}`);
      }
      return { name, value, created_at: entry.createdAt.toISOString() };
    },

    async revoke(name) {
      const existed = await need().deleteToken(name);
      lastUsed.delete(name);
      return existed;
    },
  };
}
