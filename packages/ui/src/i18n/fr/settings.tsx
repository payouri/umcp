import type { ReactNode } from 'react';
import type { ToolsView } from '../../tools-view.tsx';
import { plural } from '../plural.ts';

const toolsViews: Record<ToolsView, string> = {
  list: 'Liste',
  matrix: 'Matrice',
};

const toolsViewHelp: Record<ToolsView, string> = {
  list: 'Une ligne par tool, avec sa description.',
  matrix:
    "Une ligne par objet et une colonne par nature, lues dans le nom des tools. Sur un écran étroit, la page d'un Profil garde la liste.",
};

export const settings = {
  thisBrowser: 'Ce navigateur',
  toolsView: "Tools d'un Profil",
  toolsViews,
  toolsViewHelp,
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
