import type { ReactNode } from 'react';
import { plural } from '../plural.ts';

/** « 2 gardés tels quels », one whole sentence per case of both counts. */
const restored = (written: number, kept: number): string =>
  plural('fr', written, {
    zero: plural('fr', kept, {
      zero: 'Aucun Secret écrit, aucun gardé.',
      one: `Aucun Secret écrit, ${kept} gardé tel quel.`,
      other: `Aucun Secret écrit, ${kept} gardés tels quels.`,
    }),
    one: plural('fr', kept, {
      zero: `${written} Secret écrit, aucun gardé.`,
      one: `${written} Secret écrit, ${kept} gardé tel quel.`,
      other: `${written} Secret écrit, ${kept} gardés tels quels.`,
    }),
    other: plural('fr', kept, {
      zero: `${written} Secrets écrits, aucun gardé.`,
      one: `${written} Secrets écrits, ${kept} gardé tel quel.`,
      other: `${written} Secrets écrits, ${kept} gardés tels quels.`,
    }),
  });

export const backup = {
  title: 'Sauvegarde',
  intro:
    'Une valeur ne s’affiche jamais, ni à l’export ni à la restauration. La Config se sauvegarde comme n’importe quel fichier.',
  exportTitle: 'Exporter les Secrets',
  exportForm: 'Export des Secrets',
  exportHelp: (extension: ReactNode, command: ReactNode) => (
    <>
      Le fichier {extension} contient les noms et les valeurs de tous les
      Secrets, chiffrés par la phrase de passe. Il se relit avec {command}, sans
      le Gateway. Sans cette phrase, il ne s’ouvre plus.
    </>
  ),
  passphrase: 'Phrase de passe',
  passphraseMissing: 'Choisissez une phrase de passe.',
  confirmPassphrase: 'Confirmer la phrase de passe',
  mismatch: 'Les deux phrases de passe ne sont pas identiques.',
  exportButton: 'Exporter et télécharger',
  downloaded: (filename: string) => `${filename} est téléchargé.`,
  exportFailed: 'Impossible d’exporter les Secrets.',
  restoreTitle: 'Restaurer des Secrets',
  restoreHelp:
    'D’abord le fichier est lu et ses noms s’affichent, sans valeur. Rien n’est écrit tant que vous n’avez pas confirmé.',
  readForm: "Lecture d'une sauvegarde",
  file: 'Fichier .age',
  fileMissing: 'Choisissez un fichier .age.',
  filePassphrase: 'Phrase de passe du fichier',
  filePassphraseMissing: 'Saisissez la phrase de passe du fichier.',
  wrongPassphrase:
    'Le fichier ne s’ouvre pas : phrase de passe fausse, ou ce n’est pas une sauvegarde de umcp.',
  unreadableFile: 'Impossible de lire le fichier choisi.',
  readFile: 'Lire le fichier',
  readFailed: 'Impossible de lire la sauvegarde.',
  restoreFailed: 'Impossible de restaurer.',
  fileSecrets: 'Secrets du fichier',
  emptyFile: 'Ce fichier ne contient aucun Secret.',
  exists: 'Existe déjà',
  new: 'Nouveau',
  choiceFor: (name: string) => `Choix pour ${name}`,
  choices: { keep: 'Garder', overwrite: 'Écraser' },
  restore: 'Restaurer',
  restored,
};
