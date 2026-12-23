import type { ReactNode } from 'react';
import type { secrets as french } from '../fr/secrets.tsx';
import { plural } from '../plural.ts';

const headersOf = (count: number, names: ReactNode) => (
  <>
    the {names} {plural('en', count, { one: 'header', other: 'headers' })} of
    the Collector
  </>
);

export const secrets: typeof french = {
  title: 'Secrets',
  intro:
    'The vault is the encrypted storage where the Gateway keeps secrets. A value can be written and is never read back, not even as a preview.',
  newForm: 'New secret',
  name: 'Secret name',
  value: 'Value',
  nameMissing: 'Give the secret a name.',
  nameTaken: 'This secret already exists: saving will replace its value.',
  showValue: 'Show the typed value',
  hideValue: 'Hide the typed value',
  valueHelp: (length) =>
    `At least ${length} characters for reliable masking in the logs.`,
  shortValue: 'Short value: masked in the logs, with no guarantee.',
  save: 'Save',
  saved: (name) => `Secret ${name} saved.`,
  writeFailed: (name) => `Could not write ${name}.`,
  dismissWriteFailure: (name) => `Dismiss the write error for ${name}`,
  replaceForm: (name) => `Replacement of ${name}`,
  newValueOf: (name) => `New value of ${name}`,
  replace: 'Replace value',
  replaceOf: (name) => `Replace the value of ${name}`,
  delete: 'Delete',
  deleteOf: (name) => `Delete ${name}`,
  states: { ok: 'OK', empty: 'Empty', orphan: 'Unused' },
  created: 'Created',
  updated: 'Updated',
  entries: 'Entries',
  unused: 'No entry uses it yet.',
  sentInHeaders: (count, names) => (
    <>Sent with the logs and traces in {headersOf(count, names)}.</>
  ),
  readFailed: 'Could not read the secrets.',
  none: 'No secrets in the vault.',
  deleteTitle: (name) => `Delete ${name}?`,
  unreferenced: 'No entry references this secret.',
  breaksEntries:
    'These entries will switch to Missing config: their servers will no longer start.',
  stopsExport: (count, names) => (
    <>
      The export of logs and traces will stop: this secret fills{' '}
      {headersOf(count, names)}.
    </>
  ),
  deleteFailed: (name) => `Could not delete ${name}.`,
  offer: (name) => <>No entry uses the secret {name} any more. Delete it?</>,
  keep: 'Keep it',
  deleteSecretOf: (name) => `Delete the secret ${name}`,
  lost: 'No entry references this secret. The value will be lost: it cannot be read back.',
};
