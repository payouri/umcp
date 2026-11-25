import { expect, test } from 'bun:test';
import { profilesTouched } from './remove-server.tsx';

const profiles = [
  { name: 'dev', servers: ['echo', 'fs'] },
  { name: 'solo', servers: ['echo'] },
  { name: 'other', servers: ['fs'] },
];

test('the Profiles that list the server are touched, and those with only it become empty', () => {
  expect(profilesTouched(profiles, 'echo')).toEqual({
    touched: ['dev', 'solo'],
    emptied: ['solo'],
  });
  expect(profilesTouched(profiles, 'ghost')).toEqual({
    touched: [],
    emptied: [],
  });
});
