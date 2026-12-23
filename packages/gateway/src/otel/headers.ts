import {
  isHeaderValue,
  looksLikeSecretHeader,
  secretRefName,
} from '@umcp/contracts';
import type { SecretLookup } from '../secrets/env.ts';

type Headers = Readonly<Record<string, string>>;

export type ResolvedHeaders =
  | { ok: true; headers: Record<string, string> }
  | {
      ok: false;
      /** The Secrets that are absent or empty, each once. */
      missing: string[];
      /** The Secrets whose value cannot be a header, each once. */
      unusable: string[];
    };

/**
 * The headers of `settings.otel.headers` as the collector gets them (spec
 * section 10.2). One Secret that cannot be sent fails them all: a send without
 * one of its headers would only be refused.
 */
export function resolveHeaders(
  written: Headers | undefined,
  lookup: SecretLookup,
): ResolvedHeaders {
  const headers: Record<string, string> = {};
  const missing = new Set<string>();
  const unusable = new Set<string>();
  for (const [header, text] of Object.entries(written ?? {})) {
    const name = secretRefName(text);
    if (name === undefined) {
      headers[header] = text;
      continue;
    }
    const value = lookup(name);
    if (!value) missing.add(name);
    else if (!isHeaderValue(value)) unusable.add(name);
    else headers[header] = value;
  }
  return missing.size > 0 || unusable.size > 0
    ? { ok: false, missing: [...missing], unusable: [...unusable] }
    : { ok: true, headers };
}

/**
 * The plaintext values of the headers whose name looks like a secret (spec
 * section 10.3), under the names the masker shows in their place.
 */
export function plaintextHeaders(
  written: Headers | undefined,
): Array<{ header: string; name: string; value: string }> {
  return Object.entries(written ?? {})
    .filter(
      ([header, value]) =>
        value !== '' &&
        secretRefName(value) === undefined &&
        looksLikeSecretHeader(header),
    )
    .map(([header, value]) => ({ header, name: `otel/${header}`, value }));
}
