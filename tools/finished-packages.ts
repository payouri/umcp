/**
 * Catalog packages that are done rather than abandoned: no new release is
 * expected, and that is fine. check-unmaintained.ts skips the "no release"
 * signal for them, but still reports a deprecation or an archived repository.
 * Each entry says why it is trusted, so a reviewer can tell when it stops
 * being true.
 */
export const finishedPackages: Readonly<Record<string, string>> = {
  clsx: 'about 30 lines that join class names; its API has nothing left to add',
  'class-variance-authority':
    'stable 0.7 API; shadcn components generate code against it',
};
