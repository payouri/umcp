import type { ReactNode } from 'react';

export const login = {
  title: 'Connexion',
  token: 'Jeton',
  intro: 'Collez un Jeton du Gateway pour administrer les serveurs.',
  submit: 'Se connecter',
  empty: 'Collez un Jeton.',
  rejected: 'Jeton refusé par le Gateway.',
  unreachable: 'Le Gateway ne répond pas.',
  /** A Jeton the Gateway refused after it had been accepted. */
  revoked: 'Le Gateway a refusé le Jeton. Collez-en un autre.',
  sourcesTitle: 'Où trouver un Jeton ?',
  afterInstall: (
    install: ReactNode,
    variable: ReactNode,
    key: ReactNode,
    file: ReactNode,
  ) => (
    <>
      Après {install} : la valeur de {variable}, rangée par défaut dans la clé{' '}
      {key} de {file}.
    </>
  ),
  inContainer: (createToken: ReactNode, restart: ReactNode) => (
    <>
      Dans un conteneur : {createToken} en crée un et l'affiche une fois. Si le
      Gateway tourne déjà, lancez ensuite {restart}.
    </>
  ),
};
