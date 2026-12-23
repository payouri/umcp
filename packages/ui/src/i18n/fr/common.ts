export const common = {
  language: 'Langue',
  /** What a screen reader hears for a control that works. */
  pending: 'En cours',
  cancel: 'Annuler',
  /** The dialog that asks before a draft is lost. */
  leave: {
    title: 'Quitter sans enregistrer ?',
    confirm: 'Quitter la page',
    failed: 'Impossible de quitter la page.',
  },
  configNotReloaded:
    "L'écriture est faite, mais la Config ne s'est pas rechargée à temps.",
  /** The region of the toasts, for a screen reader. */
  notifications: 'Notifications',
  copy: 'Copier',
  copyFailed: 'Impossible de copier.',
  /** What a screen says when the Gateway answers 503 for the Secrets. */
  vaultClosed:
    'Le Coffre ne s’ouvre pas : la clé maître ne correspond pas à son fichier.',
};
