import type { ReactNode } from 'react';

export const tokens = {
  title: 'Jetons',
  intro:
    "Un Jeton par Agent. Sa valeur s'affiche une seule fois, à sa création.",
  newForm: 'Nouveau Jeton',
  name: 'Nom du Jeton',
  nameMissing: 'Donnez un nom au Jeton.',
  nameTaken: 'Un Jeton porte déjà ce nom.',
  create: 'Créer un Jeton',
  createFailed: 'Impossible de créer le Jeton.',
  createdNotice: (name: string) =>
    `Jeton ${name} créé. Copiez-le maintenant : il ne sera plus affiché.`,
  setVariable: (variable: ReactNode, key: ReactNode, file: ReactNode) => (
    <>
      Mettez cette valeur dans {variable}, dans l'environnement de l'Agent : la
      clé {key} de {file} pour Claude Code.
    </>
  ),
  runCommand: (variable: ReactNode, file: ReactNode) => (
    <>
      Lancez cette commande. Elle lit le Jeton dans {variable} et ne l'écrit pas
      dans {file}.
    </>
  ),
  copyOf: (name: string) => `Copier le Jeton ${name}`,
  valueCopied: (name: string) => `Valeur du Jeton ${name} copiée.`,
  copyCommand: 'Copier la commande',
  commandCopied: 'Commande copiée.',
  profileHelp: (doc: ReactNode) => <>Pour viser un Profil, voir {doc}.</>,
  dismiss: "J'ai copié le Jeton",
  inUse: 'Utilisé par cette UI',
  created: 'Créé',
  lastUsed: 'Dernière utilisation',
  neverUsed: 'pas encore utilisé depuis le démarrage',
  revoke: 'Révoquer',
  revokeOf: (name: string) => `Révoquer ${name}`,
  revokeTitle: (name: string) => `Révoquer le Jeton ${name} ?`,
  lastUse: (when: string) => `Dernière utilisation : ${when}.`,
  revokeWarning:
    "Les Sessions qui l'utilisent perdront l'accès. La révocation est définitive.",
  revokeOwnWarning:
    "C'est le Jeton que cette UI utilise. Une fois révoqué, le Gateway la refusera et vous reviendrez à la page de connexion.",
  revokeFailed: (name: string) => `Impossible de révoquer ${name}.`,
  readFailed: 'Impossible de lire les Jetons.',
};
