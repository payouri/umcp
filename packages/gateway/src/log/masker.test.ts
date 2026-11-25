import { describe, expect, test } from 'bun:test';
import { createMasker } from './masker.ts';

function masker(secrets: Record<string, string>) {
  const result = createMasker();
  result.learn(
    Object.entries(secrets).map(([name, value]) => ({ name, value })),
  );
  return result;
}

describe('masker', () => {
  test('replaces a value by its name, wherever it shows', () => {
    const { mask } = masker({ 'heroku/KEY': 'hrku-1234567890' });
    expect(mask('auth hrku-1234567890 and again hrku-1234567890')).toBe(
      'auth «secret:heroku/KEY» and again «secret:heroku/KEY»',
    );
  });

  test('leaves a text without a Secret as it is, and an empty Vault masks nothing', () => {
    expect(masker({ a: 'abcdefgh' }).mask('nothing here')).toBe('nothing here');
    expect(createMasker().mask('anything')).toBe('anything');
  });

  test('masks a value that holds quotes and newlines in its escaped JSON form too', () => {
    const { mask } = masker({ odd: 'pa"ss\nword' });
    const inJsonLine = JSON.stringify({ message: 'pa"ss\nword' });
    expect(mask(inJsonLine)).toBe('{"message":"«secret:odd»"}');
    expect(mask('raw pa"ss\nword')).toBe('raw «secret:odd»');
  });

  describe('a Secret that holds a JSON object', () => {
    const object = {
      user: 'alice',
      password: 'correct-horse',
      nested: { token: 'tok-987654' },
    };
    const { mask } = masker({ 'db/login': JSON.stringify(object, null, 2) });

    test('masks each value one by one', () => {
      expect(mask('user alice')).toBe('user «secret:db/login»');
      expect(mask('pw correct-horse')).toBe('pw «secret:db/login»');
      expect(mask('t tok-987654')).toBe('t «secret:db/login»');
    });

    test('masks its compact JSON form, and that form escaped inside a JSON string', () => {
      const compact = JSON.stringify(object);
      expect(mask(`env ${compact}`)).toBe('env «secret:db/login»');
      const escaped = JSON.stringify({ message: compact });
      expect(mask(escaped)).toBe('{"message":"«secret:db/login»"}');
      expect(mask(escaped)).not.toContain('alice');
    });
  });

  test('a value that contains another one is masked whole', () => {
    const { mask } = masker({
      short: 'abcdefgh',
      long: 'abcdefgh-and-more',
    });
    expect(mask('x abcdefgh-and-more y')).toBe('x «secret:long» y');
  });

  test('a replacement is not masked again by the other values', () => {
    const { mask } = masker({ one: 'secret-value', two: 'secret' });
    expect(mask('secret-value')).toBe('«secret:one»');
  });

  test('a value under 8 characters is masked all the same', () => {
    expect(masker({ pin: '1234' }).mask('pin 1234')).toBe('pin «secret:pin»');
  });

  test('an empty value masks nothing', () => {
    expect(masker({ blank: '' }).mask('text')).toBe('text');
  });

  test('a value that was replaced stays masked: the server that launched with it still prints it', () => {
    const result = masker({ key: 'old-value-123' });
    result.learn([{ name: 'key', value: 'new-value-456' }]);
    expect(result.mask('old-value-123 new-value-456')).toBe(
      '«secret:key» «secret:key»',
    );
  });

  test('maskDeep reaches strings in objects and arrays, and keys', () => {
    const { maskDeep } = masker({ k: 'abcdefgh' });
    expect(
      maskDeep<unknown>({
        a: 'x abcdefgh',
        list: ['abcdefgh', 3],
        abcdefgh: true,
        n: null,
      }),
    ).toEqual({
      a: 'x «secret:k»',
      list: ['«secret:k»', 3],
      '«secret:k»': true,
      n: null,
    });
  });

  test('characters that mean something in a pattern are taken literally', () => {
    expect(masker({ rx: 'a.b*c(d)[e]' }).mask('a.b*c(d)[e] axb')).toBe(
      '«secret:rx» axb',
    );
  });

  test('a value that another JSON encoder escaped is masked too', () => {
    const uri = 'mongodb://app:S3cr3tPw@h/db?retryWrites=true&w=majority';
    const { mask } = masker({ 'mongo/URI': uri });
    const goLine =
      '{"uri":"mongodb://app:S3cr3tPw@h/db?retryWrites=true\\u0026w=majority"}';
    const phpLine =
      '{"uri":"mongodb:\\/\\/app:S3cr3tPw@h\\/db?retryWrites=true&w=majority"}';
    expect(mask(goLine)).toBe('{"uri":"«secret:mongo/URI»"}');
    expect(mask(phpLine)).toBe('{"uri":"«secret:mongo/URI»"}');
    expect(
      masker({ k: 'pässwörd-1234' }).mask('"p\\u00e4ssw\\u00f6rd-1234"'),
    ).toBe('"«secret:k»"');
  });
});
