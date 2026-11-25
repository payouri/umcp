import {
  type EnvValue,
  looksLikeSecretName,
  SECRET_NAME_PATTERN,
  secretRefName,
} from '@umcp/contracts';

/** The value of a Secret, or undefined when the Vault has none by that name. */
export type SecretLookup = (name: string) => string | undefined;

export type ResolvedEnv =
  | {
      ok: true;
      /** The environment to launch with: every reference replaced, objects as JSON. */
      env: Record<string, string>;
    }
  | {
      ok: false;
      /** The Secrets that are absent or empty, each once. */
      missing: string[];
    };

/** The Secrets of an `env` that the lookup cannot give, or gives empty. */
export function missingSecrets(
  env: Readonly<Record<string, EnvValue>>,
  lookup: SecretLookup,
): string[] {
  const missing = new Set<string>();
  for (const value of Object.values(env)) {
    const parts = typeof value === 'string' ? [value] : Object.values(value);
    for (const part of parts) {
      const name = secretRefName(part);
      if (name !== undefined && !lookup(name)) missing.add(name);
    }
  }
  return [...missing];
}

/**
 * Turns the `env` of an entry into what the process gets (spec sections 8.5
 * and 10.2): each whole `${secret:<name>}` becomes the Secret's value, then an
 * object is serialized to JSON. A Secret that is absent or empty fails the
 * whole resolution, so nothing is launched with a hole in its env.
 */
export function resolveEnv(
  env: Readonly<Record<string, EnvValue>>,
  lookup: SecretLookup,
): ResolvedEnv {
  const missing = missingSecrets(env, lookup);
  if (missing.length > 0) return { ok: false, missing };
  const one = (text: string): string => {
    const name = secretRefName(text);
    return name === undefined ? text : (lookup(name) ?? '');
  };
  const resolved: Record<string, string> = {};
  for (const [variable, value] of Object.entries(env)) {
    resolved[variable] =
      typeof value === 'string'
        ? one(value)
        : JSON.stringify(
            Object.fromEntries(
              Object.entries(value).map(([key, part]) => [key, one(part)]),
            ),
          );
  }
  return { ok: true, env: resolved };
}

/** A plaintext value that the Vault should hold instead. */
export interface PlaintextValue {
  variable: string;
  /** Set for a value inside an object variable. */
  key?: string;
  /** The name `import-plaintext` gives the Secret. */
  secret: string;
}

/** `<entry>/<VAR>`, or `<entry>/<VAR>/<key>`, with out-of-rule characters made `-`. */
function secretNameFor(entry: string, variable: string, key?: string): string {
  const raw = [entry, variable, key]
    .filter((part) => part !== undefined)
    .join('/');
  return raw.replace(/[^A-Za-z0-9_./-]/g, '-').slice(0, 128);
}

/**
 * The plaintext values of an entry's `env` whose variable name looks like a
 * secret (spec section 10.3). A reference and an empty value are not plaintext.
 */
export function plaintextSecrets(
  entry: string,
  env: Readonly<Record<string, EnvValue>>,
): PlaintextValue[] {
  const found: PlaintextValue[] = [];
  for (const [variable, value] of Object.entries(env)) {
    if (!looksLikeSecretName(variable)) continue;
    const parts: Array<[string | undefined, string]> =
      typeof value === 'string' ? [[undefined, value]] : Object.entries(value);
    for (const [key, part] of parts) {
      if (part === '' || secretRefName(part) !== undefined) continue;
      const secret = secretNameFor(entry, variable, key);
      if (!SECRET_NAME_PATTERN.test(secret)) continue;
      found.push({ variable, ...(key !== undefined && { key }), secret });
    }
  }
  return found;
}

export function plaintextValues(
  entry: string,
  env: Readonly<Record<string, EnvValue>>,
): Array<{ name: string; value: string }> {
  return plaintextSecrets(entry, env).flatMap((found) => {
    const written = env[found.variable];
    const value =
      typeof written === 'string' ? written : written?.[found.key ?? ''];
    return value === undefined ? [] : [{ name: found.secret, value }];
  });
}
