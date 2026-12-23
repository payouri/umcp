import { fr, type Texts } from '../src/i18n/fr/index.ts';

/** A pure function of the UI with the French catalogue already given. */
export const bindFrench =
  <A extends unknown[], R>(run: (t: Texts, ...args: A) => R) =>
  (...args: A): R =>
    run(fr, ...args);
