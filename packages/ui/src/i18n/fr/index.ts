import { common } from './common.ts';
import { entry } from './entry.tsx';
import { faults } from './faults.ts';
import { login } from './login.tsx';
import { nav } from './nav.ts';
import { problems } from './problems.ts';
import { profiles } from './profiles.tsx';
import { runtime } from './runtime.ts';
import { servers } from './servers.tsx';
import { settings } from './settings.ts';
import { states } from './states.ts';

/**
 * The French catalogue, one file per area. It sets the shape of the others: a
 * text is a whole sentence, and a function when it holds a value or a count.
 */
export const fr = {
  common,
  entry,
  faults,
  login,
  nav,
  problems,
  profiles,
  runtime,
  servers,
  settings,
  states,
};

export type Texts = typeof fr;
