import { describe, expect, test } from 'bun:test';
import { plaintextHeaders, resolveHeaders } from './headers.ts';

const vault: Record<string, string> = {
  'otel/authorization': 'Bearer dummy-token',
  empty: '',
  broken: 'Bearer dummy\n',
};
const lookup = (name: string) => vault[name];

describe('resolveHeaders', () => {
  test('replaces a whole reference and keeps a plain value', () => {
    expect(
      resolveHeaders(
        {
          Authorization: '${secret:otel/authorization}',
          'X-Scope-OrgID': 'team',
        },
        lookup,
      ),
    ).toEqual({
      ok: true,
      headers: {
        Authorization: 'Bearer dummy-token',
        'X-Scope-OrgID': 'team',
      },
    });
  });

  test('gives no header at all for an absent, empty or unusable Secret', () => {
    expect(
      resolveHeaders(
        {
          a: '${secret:absent}',
          b: '${secret:empty}',
          c: '${secret:broken}',
          d: '${secret:absent}',
          e: 'plain',
        },
        lookup,
      ),
    ).toEqual({
      ok: false,
      missing: ['absent', 'empty'],
      unusable: ['broken'],
    });
  });
});

test('plaintextHeaders: the plain values under a name that looks like a secret', () => {
  expect(
    plaintextHeaders({
      Authorization: 'Bearer dummy-token',
      'x-api-key': 'dummy-key',
      Cookie: '${secret:cookie}',
      'X-Scope-OrgID': 'team',
    }).map(({ header }) => header),
  ).toEqual(['Authorization', 'x-api-key']);
});
