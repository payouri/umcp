/** A Secret name: the Vault key, and what `${secret:<name>}` points at. */
export const SECRET_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$/;

/** The longest name SECRET_NAME_PATTERN takes. */
export const SECRET_NAME_MAX_LENGTH = 128;

/** One value of an entry's `env`: plain, or a flat object serialized at launch. */
export type EnvValue = string | Record<string, string>;

const REFERENCE_OPENER = '${secret:';
const REFERENCE = /^\$\{secret:([^}]*)\}$/;
const ENV_REFERENCE = /\$\{(?!secret:)[A-Za-z_][A-Za-z0-9_]*(?::-[^}]*)?\}/;

/**
 * The Secret a value names when the whole value is `${secret:<name>}`.
 * Anything else, a reference inside a longer text or a name out of the rule
 * included, is not a reference.
 */
export function secretRefName(value: string): string | undefined {
  const name = REFERENCE.exec(value)?.[1];
  return name !== undefined && SECRET_NAME_PATTERN.test(name)
    ? name
    : undefined;
}

/** Whether a text uses the reference syntax, well placed or not. */
export function usesSecretSyntax(text: string): boolean {
  return text.includes(REFERENCE_OPENER);
}

/** The strings an `env` value holds: itself, or each value of its object. */
export function envValueParts(value: EnvValue): string[] {
  return typeof value === 'string' ? [value] : Object.values(value);
}

/** The Secrets an entry's `env` references, each once, in order of appearance. */
export function secretRefs(env: Readonly<Record<string, EnvValue>>): string[] {
  const names = new Set<string>();
  for (const value of Object.values(env)) {
    for (const part of envValueParts(value)) {
      const name = secretRefName(part);
      if (name !== undefined) names.add(name);
    }
  }
  return [...names];
}

/**
 * What is wrong with the way an entry uses `${secret:…}` and `${VAR}` (spec
 * sections 8.6 and 10.2): a Secret reference only stands as a whole `env`
 * value, and `${VAR}` has no meaning in `env`. One reason per fault, empty when
 * the entry is fine.
 */
export function secretUseFaults(entry: {
  command: string;
  args?: readonly string[];
  env?: Readonly<Record<string, EnvValue>>;
}): string[] {
  const faults: string[] = [];
  if (usesSecretSyntax(entry.command)) {
    faults.push(
      'command: a secret reference is not allowed in command or args',
    );
  }
  for (const [index, arg] of (entry.args ?? []).entries()) {
    if (usesSecretSyntax(arg)) {
      faults.push(
        `args.${index}: a secret reference is not allowed in command or args`,
      );
    }
  }
  for (const [variable, value] of Object.entries(entry.env ?? {})) {
    const where =
      typeof value === 'string' ? [[variable, value]] : Object.entries(value);
    for (const [key, part] of where) {
      if (ENV_REFERENCE.test(part ?? '')) {
        faults.push(
          `env.${variable}${typeof value === 'string' ? '' : `.${key}`}: environment reference not supported, use \${secret:…}`,
        );
      } else if (
        usesSecretSyntax(part ?? '') &&
        secretRefName(part ?? '') === undefined
      ) {
        faults.push(
          typeof value === 'string'
            ? `env.${variable}: a secret reference must be the whole value and name a valid Secret`
            : `env.${variable}.${key}: a secret reference must be the whole value and name a valid Secret`,
        );
      }
    }
  }
  return faults;
}

/** What `node:http` takes in a header value: a tab, or a printable Latin-1 character. */
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;

export function isHeaderValue(value: string): boolean {
  return HEADER_VALUE.test(value);
}

/**
 * What is wrong with the value of a header of `settings.otel.headers` (spec
 * section 10.2): plain text, or a whole Secret reference as in `env`. The
 * reason never quotes the value.
 */
export function headerValueFault(value: string): string | undefined {
  if (ENV_REFERENCE.test(value)) {
    return 'environment reference not supported, use ${secret:…}';
  }
  if (usesSecretSyntax(value)) {
    return secretRefName(value) === undefined
      ? 'a secret reference must be the whole value and name a valid Secret'
      : undefined;
  }
  return isHeaderValue(value)
    ? undefined
    : 'must hold no line break and no character outside Latin-1';
}

/** Variable names that suggest a Secret (spec section 10.3), in any case. */
const SECRET_LIKE =
  /KEY|TOKEN|SECRET|PASSWORD|PASS|CREDENTIAL|URI|CONNECTION_STRING|DSN/i;

export function looksLikeSecretName(variable: string): boolean {
  return SECRET_LIKE.test(variable);
}

/** `Authorization` and `Cookie` carry a credential under a name the list above misses. */
export function looksLikeSecretHeader(header: string): boolean {
  return looksLikeSecretName(header) || /auth|cookie/i.test(header);
}
