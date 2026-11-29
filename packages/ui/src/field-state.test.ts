import { expect, test } from 'bun:test';
import { errorProps } from './field-state.ts';

test('un champ en erreur est invalide et décrit par son message', () => {
  expect(errorProps('x-error', true)).toEqual({
    'aria-invalid': true,
    'aria-describedby': 'x-error',
  });
});

test('un champ valide ne porte aucun attribut', () => {
  expect(errorProps('x-error', false)).toEqual({});
});

test("un champ valide reste décrit par son aide, qui cède la place à l'erreur", () => {
  expect(errorProps('x-error', false, 'x-help')).toEqual({
    'aria-describedby': 'x-help',
  });
  expect(errorProps('x-error', true, 'x-help')).toEqual({
    'aria-invalid': true,
    'aria-describedby': 'x-error',
  });
});
