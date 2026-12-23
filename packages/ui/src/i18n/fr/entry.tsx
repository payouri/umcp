import type { ReactNode } from 'react';
import { plural } from '../plural.ts';

/** The Add page and the entry editor, shared with the page of a server. */
export const entry = {
  addTitle: 'Ajouter des serveurs',
  block: 'Bloc mcpServers',
  placeholder: '{ "mcpServers": { "nom": { "command": "npx", "args": [] } } }',
  read: (count: number) =>
    plural('fr', count, {
      one: `${count} entrée lue`,
      other: `${count} entrées lues`,
    }),
  readList: (read: string, names: ReactNode): ReactNode => (
    <>
      {read} : {names}
    </>
  ),
  pasteAnother: 'Coller un autre bloc',
  fillForm: 'Remplir un formulaire',
  card: (name: string) => `Entrée ${name}`,
  unnamed: 'sans nom',
  remove: 'Retirer',
  imported: (name: string) => `Importée : ${name}`,
  duplicate: (name: ReactNode): ReactNode => (
    <>
      Une autre entrée de la liste porte déjà le nom « {name} ». Renommez
      celle-ci pour l'importer.
    </>
  ),
  exists: (name: ReactNode): ReactNode => (
    <>Une entrée « {name} » existe déjà</>
  ),
  replace: "Remplacer l'entrée existante",
  rename: "Renommer l'entrée collée",
  suggestName: 'Proposer un nom',
  choose: 'Choisissez de remplacer ou de renommer.',
  toImport: (count: number) =>
    plural('fr', count, {
      one: `${count} entrée à importer`,
      other: `${count} entrées à importer`,
    }),
  import: 'Importer',
  readFailed: "Impossible de lire l'entrée à remplacer.",
  changedSinceChoice:
    "L'entrée a changé dans le fichier depuis votre choix : rechoisissez « remplacer » pour la relire.",
  refused: "Le Gateway a refusé l'entrée.",
  conflict:
    'Une entrée porte déjà ce nom, ou le fichier de Config est en erreur.',
  writeFailed: "Le Gateway n'a pas pu écrire l'entrée.",

  unsaved:
    'Les modifications de l’entrée ne sont pas enregistrées : elles seront perdues.',
  saved: 'Entrée enregistrée.',
  changedSinceRead:
    "L'entrée a changé dans le fichier depuis votre lecture : elle est rechargée, vos modifications sont perdues.",
  moveFailed: "Le Gateway n'a pas pu déplacer les valeurs dans le Coffre.",
  isInvalid: 'Cette entrée est invalide :',
  warnings: 'Avertissements :',
  save: 'Enregistrer',
  unreadable: (name: string) => `Impossible de lire l'entrée ${name}.`,

  name: 'Nom',
  heading: 'Entrée',
  showForm: 'Afficher le formulaire',
  showJson: 'Afficher le JSON brut',
  json: "JSON de l'entrée, sans env",
  command: 'Commande',
  args: 'Arguments',
  argsHint: 'Un argument par ligne.',
  advanced: 'Réglages avancés',
  option: {
    startupTimeout: 'Délai de démarrage',
    callTimeout: "Délai d'appel",
    idleTimeout: "Délai d'inactivité",
    memoryMax: 'Mémoire maximale',
  },
  globalDefault: (value: string) => `Par défaut : ${value} (réglage global)`,
  noLimit: 'Sans limite par défaut.',
  byDefault: (value: string) => `Par défaut : ${value}`,
  enabled: 'Activée',
  disabledHint:
    "Éteint, le Gateway ne lance pas ce serveur et n'expose aucun de ses tools.",
  variables: "Variables d'environnement",
  noVariable: "Aucune variable d'environnement.",
  variableName: 'Nom de la variable',
  variablePlaceholder: 'NOM',
  valueOf: (label: string) => `Valeur de ${label}`,
  toFill: 'À remplir',
  value: 'Valeur',
  reveal: (label: string) => `Révéler la valeur de ${label}`,
  hide: (label: string) => `Masquer la valeur de ${label}`,
  stored: (reference: ReactNode): ReactNode => (
    <>Chiffrée dans le Coffre ({reference}). Laisser vide pour la garder.</>
  ),
  secret: 'Secret',
  secretState: { ok: 'OK', orphan: 'OK', empty: 'Vide', absent: 'Absent' },
  likelySecret: 'Secret probable en clair',
  move: 'Déplacer dans le Coffre',
  deleteLine: (label: string) => `Supprimer ${label}`,
  addVariable: 'Ajouter une variable',
};
