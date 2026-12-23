import type { ReactNode } from 'react';
import { plural } from '../plural.ts';

/** The headers of the Collector a Secret fills, inside a sentence. */
const headersOf = (count: number, names: ReactNode) => (
  <>
    {plural('fr', count, { one: 'l’en-tête', other: 'les en-têtes' })} {names}{' '}
    du Collecteur
  </>
);

export const secrets = {
  title: 'Secrets',
  intro:
    "Le Coffre est le stockage chiffré où le Gateway garde les Secrets. Une valeur s'écrit et ne se relit jamais, pas même en aperçu.",
  newForm: 'Nouveau Secret',
  name: 'Nom du Secret',
  value: 'Valeur',
  nameMissing: 'Donnez un nom au Secret.',
  nameTaken: 'Ce Secret existe déjà : enregistrer remplacera sa valeur.',
  showValue: 'Afficher la valeur saisie',
  hideValue: 'Masquer la valeur saisie',
  valueHelp: (length: number) =>
    `${length} caractères au moins pour un masquage fiable dans les journaux.`,
  shortValue: 'Valeur courte : masquée dans les journaux, sans garantie.',
  save: 'Enregistrer',
  saved: (name: string) => `Secret ${name} enregistré.`,
  writeFailed: (name: string) => `Impossible d'écrire ${name}.`,
  dismissWriteFailure: (name: string) =>
    `Fermer l'erreur d'écriture de ${name}`,
  replaceForm: (name: string) => `Remplacement de ${name}`,
  newValueOf: (name: string) => `Nouvelle valeur de ${name}`,
  replace: 'Remplacer la valeur',
  replaceOf: (name: string) => `Remplacer la valeur de ${name}`,
  delete: 'Supprimer',
  deleteOf: (name: string) => `Supprimer ${name}`,
  states: { ok: 'OK', empty: 'Vide', orphan: 'Inutilisé' },
  created: 'Créé',
  updated: 'Modifié',
  entries: 'Entrées',
  unused: "Aucune entrée ne l'utilise encore.",
  sentInHeaders: (count: number, names: ReactNode) => (
    <>Envoyé avec les logs et les traces dans {headersOf(count, names)}.</>
  ),
  readFailed: 'Impossible de lire les Secrets.',
  none: 'Aucun Secret dans le Coffre.',
  deleteTitle: (name: string) => `Supprimer ${name} ?`,
  unreferenced: 'Aucune entrée ne référence ce Secret.',
  breaksEntries:
    'Ces entrées passeront en Config manquante : leur serveur ne se lancera plus.',
  stopsExport: (count: number, names: ReactNode) => (
    <>
      L’export des logs et des traces s’arrêtera : ce Secret remplit{' '}
      {headersOf(count, names)}.
    </>
  ),
  deleteFailed: (name: string) => `Impossible de supprimer ${name}.`,
  /** The offer to delete a Secret whose last entry is gone. */
  offer: (name: ReactNode) => (
    <>Plus aucune entrée n'utilise le Secret {name}. Le supprimer ?</>
  ),
  keep: 'Le garder',
  deleteSecretOf: (name: string) => `Supprimer le Secret ${name}`,
  lost: 'Aucune entrée ne référence ce Secret. La valeur sera perdue : elle ne se relit pas.',
};
