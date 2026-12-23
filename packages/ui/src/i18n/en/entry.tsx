import type { entry as french } from '../fr/entry.tsx';
import { plural } from '../plural.ts';

export const entry: typeof french = {
  addTitle: 'Add servers',
  block: 'mcpServers block',
  placeholder: '{ "mcpServers": { "name": { "command": "npx", "args": [] } } }',
  read: (count) =>
    plural('en', count, {
      one: `${count} entry read`,
      other: `${count} entries read`,
    }),
  readList: (read, names) => (
    <>
      {read}: {names}
    </>
  ),
  pasteAnother: 'Paste another block',
  fillForm: 'Fill in a form',
  card: (name) => `Entry ${name}`,
  unnamed: 'unnamed',
  remove: 'Remove',
  imported: (name) => `Imported: ${name}`,
  duplicate: (name) => (
    <>
      Another entry of the list already has the name “{name}”. Rename this one
      to import it.
    </>
  ),
  exists: (name) => <>An entry “{name}” already exists</>,
  replace: 'Replace the existing entry',
  rename: 'Rename the pasted entry',
  suggestName: 'Suggest a name',
  choose: 'Choose to replace or to rename.',
  toImport: (count) =>
    plural('en', count, {
      one: `${count} entry to import`,
      other: `${count} entries to import`,
    }),
  import: 'Import',
  readFailed: 'Could not read the entry to replace.',
  changedSinceChoice:
    'The entry has changed in the file since you chose: choose “replace” again to read it again.',
  refused: 'The Gateway refused the entry.',
  conflict: 'An entry already has this name, or the Config file is in error.',
  writeFailed: 'The Gateway could not write the entry.',

  unsaved: 'The changes to the entry are not saved: they will be lost.',
  saved: 'Entry saved.',
  changedSinceRead:
    'The entry has changed in the file since you read it: it is reloaded, your changes are lost.',
  moveFailed: 'The Gateway could not move the values to the Vault.',
  isInvalid: 'This entry is invalid:',
  warnings: 'Warnings:',
  save: 'Save',
  unreadable: (name) => `Could not read the entry ${name}.`,

  name: 'Name',
  heading: 'Entry',
  showForm: 'Show the form',
  showJson: 'Show the raw JSON',
  json: 'JSON of the entry, without env',
  command: 'Command',
  args: 'Arguments',
  argsHint: 'One argument per line.',
  advanced: 'Advanced settings',
  option: {
    startupTimeout: 'Startup timeout',
    callTimeout: 'Call timeout',
    idleTimeout: 'Idle timeout',
    memoryMax: 'Maximum memory',
  },
  globalDefault: (value) => `Default: ${value} (global setting)`,
  noLimit: 'No limit by default.',
  byDefault: (value) => `Default: ${value}`,
  enabled: 'Enabled',
  disabledHint:
    'When off, the Gateway does not launch this server and exposes none of its tools.',
  variables: 'Environment variables',
  noVariable: 'No environment variables.',
  variableName: 'Variable name',
  variablePlaceholder: 'NAME',
  valueOf: (label) => `Value of ${label}`,
  toFill: 'To fill in',
  value: 'Value',
  reveal: (label) => `Reveal the value of ${label}`,
  hide: (label) => `Hide the value of ${label}`,
  stored: (reference) => (
    <>Encrypted in the Vault ({reference}). Leave empty to keep it.</>
  ),
  secret: 'Secret',
  secretState: { ok: 'OK', orphan: 'OK', empty: 'Empty', absent: 'Absent' },
  likelySecret: 'Likely plain-text secret',
  move: 'Move to the Vault',
  deleteLine: (label) => `Delete ${label}`,
  addVariable: 'Add a variable',
};
