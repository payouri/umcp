import { beforeEach, expect, test } from 'bun:test';
import { browserLanguages } from '../../test/language.ts';
import {
  initialLanguage,
  preferredLanguage,
  saveLanguage,
} from './language.ts';

beforeEach(() => {
  localStorage.clear();
  browserLanguages('fr-FR');
});

test.each([
  [['fr-CA', 'en'], 'fr'],
  [['FR'], 'fr'],
  [['en-GB', 'fr'], 'en'],
  [['de-DE', 'fr-FR'], 'fr'],
  [['de-DE', 'ja'], 'en'],
  [[], 'en'],
] as const)('the browser languages %j read as %s', (tags, language) => {
  expect(preferredLanguage(tags)).toBe(language);
});

test('without a choice the browser decides, and nothing is written', () => {
  expect(initialLanguage()).toBe('fr');
  expect(localStorage.length).toBe(0);
});

test('a saved choice wins over the browser', () => {
  saveLanguage('en');
  expect(initialLanguage()).toBe('en');
});

test('a saved value the UI does not know is ignored', () => {
  localStorage.setItem('umcp.language', 'de');
  expect(initialLanguage()).toBe('fr');
});
