import type { backup as french } from '../fr/backup.tsx';
import { plural } from '../plural.ts';

const restored = (written: number, kept: number): string =>
  plural('en', written, {
    zero: plural('en', kept, {
      zero: 'No secrets written, none kept.',
      one: `No secrets written, ${kept} kept as it was.`,
      other: `No secrets written, ${kept} kept as they were.`,
    }),
    one: plural('en', kept, {
      zero: `${written} secret written, none kept.`,
      one: `${written} secret written, ${kept} kept as it was.`,
      other: `${written} secret written, ${kept} kept as they were.`,
    }),
    other: plural('en', kept, {
      zero: `${written} secrets written, none kept.`,
      one: `${written} secrets written, ${kept} kept as it was.`,
      other: `${written} secrets written, ${kept} kept as they were.`,
    }),
  });

export const backup: typeof french = {
  title: 'Backup',
  intro:
    'A value is never shown, on export or on restore. The Config is backed up like any other file.',
  exportTitle: 'Export secrets',
  exportForm: 'Secrets export',
  exportHelp: (extension, command) => (
    <>
      The {extension} file holds the names and values of every secret, encrypted
      with the passphrase. It can be read with {command}, without the Gateway.
      Without the passphrase, it cannot be opened again.
    </>
  ),
  passphrase: 'Passphrase',
  passphraseMissing: 'Choose a passphrase.',
  confirmPassphrase: 'Confirm passphrase',
  mismatch: 'The two passphrases do not match.',
  exportButton: 'Export and download',
  downloaded: (filename) => `${filename} downloaded.`,
  exportFailed: 'Could not export the secrets.',
  restoreTitle: 'Restore secrets',
  restoreHelp:
    'The file is read first and its names are listed, without values. Nothing is written until you confirm.',
  readForm: 'Reading a backup',
  file: '.age file',
  fileMissing: 'Choose an .age file.',
  filePassphrase: 'File passphrase',
  filePassphraseMissing: "Enter the file's passphrase.",
  wrongPassphrase:
    'The file does not open: wrong passphrase, or it is not a umcp backup.',
  unreadableFile: 'Could not read the chosen file.',
  readFile: 'Read file',
  readFailed: 'Could not read the backup.',
  restoreFailed: 'Could not restore.',
  fileSecrets: 'Secrets in the file',
  emptyFile: 'This file contains no secrets.',
  exists: 'Already exists',
  new: 'New',
  choiceFor: (name) => `Choice for ${name}`,
  choices: { keep: 'Keep', overwrite: 'Overwrite' },
  restore: 'Restore',
  restored,
};
