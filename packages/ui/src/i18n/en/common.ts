import type { common as french } from '../fr/common.ts';

export const common: typeof french = {
  language: 'Language',
  pending: 'In progress',
  cancel: 'Cancel',
  leave: {
    title: 'Leave without saving?',
    confirm: 'Leave the page',
    failed: 'Could not leave the page.',
  },
  configNotReloaded:
    'The write is done, but the Config did not reload in time.',
  notifications: 'Notifications',
  copy: 'Copy',
  copyFailed: 'Could not copy.',
  vaultClosed:
    'The vault does not open: the master key does not match its file.',
};
