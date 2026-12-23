import type { tokens as french } from '../fr/tokens.tsx';

export const tokens: typeof french = {
  title: 'Tokens',
  intro: 'One token per agent. Its value is shown only once, when created.',
  newForm: 'New token',
  name: 'Token name',
  nameMissing: 'Give the token a name.',
  nameTaken: 'A token already has this name.',
  create: 'Create token',
  createFailed: 'Could not create the token.',
  createdNotice: (name) =>
    `Token ${name} created. Copy it now: it will not be shown again.`,
  setVariable: (variable, key, file) => (
    <>
      Put this value in {variable}, in the agent's environment: the {key} key of{' '}
      {file} for Claude Code.
    </>
  ),
  runCommand: (variable, file) => (
    <>
      Run this command. It reads the token from {variable} and does not write it
      to {file}.
    </>
  ),
  copyOf: (name) => `Copy the token ${name}`,
  valueCopied: (name) => `Value of token ${name} copied.`,
  copyCommand: 'Copy the command',
  commandCopied: 'Command copied.',
  profileHelp: (doc) => <>To target a Profile, see {doc}.</>,
  dismiss: 'I copied the token',
  inUse: 'Used by this UI',
  created: 'Created',
  lastUsed: 'Last used',
  neverUsed: 'not used since startup',
  revoke: 'Revoke',
  revokeOf: (name) => `Revoke ${name}`,
  revokeTitle: (name) => `Revoke the token ${name}?`,
  lastUse: (when) => `Last used: ${when}.`,
  revokeWarning:
    'Sessions that use it will lose access. Revocation is permanent.',
  revokeOwnWarning:
    'This is the token this UI uses. Once it is revoked, the Gateway will refuse the UI and you will be back on the sign-in page.',
  revokeFailed: (name) => `Could not revoke ${name}.`,
  readFailed: 'Could not read the tokens.',
};
