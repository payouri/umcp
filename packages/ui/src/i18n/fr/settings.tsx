import type { ReactNode } from 'react';
import { plural } from '../plural.ts';

export const settings = {
  thisBrowser: 'Ce navigateur',
  title: 'Réglages',
  intro: 'Les réglages du Gateway. Un seul bouton les enregistre.',
  form: 'Réglages globaux',
  labels: {
    openapi: 'Document OpenAPI',
    idleTimeout: "Délai d'inactivité",
    gatewayMemoryMax: 'Mémoire maximale du Gateway',
    logLevel: 'Niveau de journal',
  },
  openapiHelp: (setting: ReactNode) => (
    <>
      Le Gateway sert le document de son API d'admin quand le réglage {setting}{' '}
      est actif. Il se lit avec un Jeton.
    </>
  ),
  copyUrl: "Copier l'URL du document",
  urlCopied: 'URL du document OpenAPI copiée.',
  idleHelp: (duration: ReactNode, never: ReactNode) => (
    <>
      Une durée comme {duration} ou {never} pour garder les serveurs lancés. Une
      entrée qui fixe le sien le garde.
    </>
  ),
  gatewayMemoryHelp: (size: ReactNode, larger: ReactNode, least: string) => (
    <>
      Un nombre suivi de M ou G, comme {size} ou {larger}, {least} au moins. Les
      installations npm et uv comptent dans ce plafond. S'il est dépassé, le
      Gateway est arrêté puis relancé.
    </>
  ),
  save: 'Enregistrer',
  unchanged: 'Aucun réglage n’a changé.',
  saved: 'Réglages enregistrés.',
  notSaved: (names: readonly string[]) => {
    const list = names.join(', ');
    return plural('fr', names.length, {
      one: `Le réglage « ${list} » n'a pas été enregistré.`,
      other: `Les réglages « ${list} » n'ont pas été enregistrés.`,
    });
  },
  openapiReadFailed: 'Impossible de lire l’état du document OpenAPI.',
  readFailed: 'Impossible de lire les réglages.',
};
