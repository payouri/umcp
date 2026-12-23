import type { login as french } from '../fr/login.tsx';

export const login: typeof french = {
  title: 'Sign in',
  token: 'Token',
  intro: 'Paste a Gateway token to manage your servers.',
  submit: 'Sign in',
  empty: 'Paste a token.',
  rejected: 'The Gateway rejected this token.',
  unreachable: 'The Gateway is not responding.',
  revoked: 'The Gateway rejected the token. Paste another one.',
  sourcesTitle: 'Where do I find a token?',
  afterInstall: (install, variable, key, file) => (
    <>
      After {install}: the value of {variable}, stored by default under the{' '}
      {key} key of {file}.
    </>
  ),
  inContainer: (createToken, restart) => (
    <>
      In a container: {createToken} creates one and shows it once. If the
      Gateway is already running, then run {restart}.
    </>
  ),
};
