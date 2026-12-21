import { expect, test } from 'bun:test';
import { urlOf } from './fetch-input.ts';

test('urlOf reads the URL of every form fetch accepts', () => {
  expect(urlOf('/api/state')).toBe('/api/state');
  expect(urlOf(new URL('http://x/api/state'))).toBe('http://x/api/state');
  expect(urlOf(new Request('http://x/api/state'))).toBe('http://x/api/state');
});
