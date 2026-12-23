import { describe, expect, test } from 'bun:test';
import {
  looksLikeSecretName,
  SECRET_NAME_MAX_LENGTH,
  SECRET_NAME_PATTERN,
  secretRefName,
  secretRefs,
  secretUseFaults,
} from './secrets.ts';

test('SECRET_NAME_PATTERN stops at SECRET_NAME_MAX_LENGTH', () => {
  const longest = 'a'.repeat(SECRET_NAME_MAX_LENGTH);
  expect(SECRET_NAME_PATTERN.test(longest)).toBe(true);
  expect(SECRET_NAME_PATTERN.test(`${longest}a`)).toBe(false);
});

describe('secretRefName', () => {
  test('names the Secret of a whole reference', () => {
    expect(secretRefName(`\${secret:heroku/HEROKU_API_KEY}`)).toBe(
      'heroku/HEROKU_API_KEY',
    );
  });

  test.each([
    'plain',
    `pre-\${secret:a}`,
    `\${secret:a}-post`,
    `\${secret:}`,
    `\${secret:bad name}`,
    `\${secret:/leading-slash}`,
    `\${VAR}`,
  ])('%s is not a reference', (value) => {
    expect(secretRefName(value)).toBeUndefined();
  });
});

describe('secretRefs', () => {
  test('lists each Secret once, from flat values and object values alike', () => {
    expect(
      secretRefs({
        A: `\${secret:a}`,
        B: 'plain',
        C: { x: `\${secret:c}`, y: 'plain', z: `\${secret:a}` },
      }),
    ).toEqual(['a', 'c']);
  });
});

describe('secretUseFaults', () => {
  test('a whole reference in env is fine, flat or in an object', () => {
    expect(
      secretUseFaults({
        command: 'npx',
        env: { A: `\${secret:a}`, B: { k: `\${secret:b}` } },
      }),
    ).toEqual([]);
  });

  test('a reference in command or args is a fault', () => {
    expect(
      secretUseFaults({
        command: `\${secret:a}`,
        args: ['ok', `--k=\${secret:b}`],
      }),
    ).toEqual([
      'command: a secret reference is not allowed in command or args',
      'args.1: a secret reference is not allowed in command or args',
    ]);
  });

  test('a reference in the middle of an env value is a fault, and so is a bad name', () => {
    const faults = secretUseFaults({
      command: 'x',
      env: { A: `pre-\${secret:a}`, B: { k: `\${secret:bad name}` } },
    });
    expect(faults).toHaveLength(2);
    expect(faults[0]).toContain('env.A');
    expect(faults[1]).toContain('env.B.k');
  });
});

describe(`\${VAR} in env`, () => {
  test.each([`\${HOME}`, `\${A:-fallback}`, `pre-\${A}-post`])(
    '%s is a fault, flat or in an object',
    (value) => {
      const faults = secretUseFaults({
        command: 'x',
        env: { A: value, B: { k: value } },
      });
      expect(faults).toEqual([
        `env.A: environment reference not supported, use \${secret:…}`,
        `env.B.k: environment reference not supported, use \${secret:…}`,
      ]);
    },
  );

  test('a dollar without braces, and a Secret reference, are not', () => {
    expect(
      secretUseFaults({
        command: 'x',
        env: { A: '$HOME', B: `\${secret:b}`, C: `\${` },
      }),
    ).toEqual([]);
  });
});

test.each([
  ['HEROKU_API_KEY', true],
  ['github_token', true],
  ['DB_PASSWORD', true],
  ['MDB_MCP_CONNECTION_STRINGS', true],
  ['SENTRY_DSN', true],
  ['MONGO_URI', true],
  ['LANG', false],
  ['LOG_LEVEL', false],
])('%s looks like a secret: %s', (name, expected) => {
  expect(looksLikeSecretName(name)).toBe(expected);
});
