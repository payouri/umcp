import { backup } from './backup.tsx';
import { common } from './common.ts';
import { entry } from './entry.tsx';
import { faults } from './faults.ts';
import { login } from './login.tsx';
import { nav } from './nav.ts';
import { problems } from './problems.ts';
import { profiles } from './profiles.tsx';
import { runtime } from './runtime.ts';
import { secrets } from './secrets.tsx';
import { servers } from './servers.tsx';
import { settings } from './settings.tsx';
import { states } from './states.ts';
import { tokens } from './tokens.tsx';

/**
 * The French catalogue, one file per area. It sets the shape of the others: a
 * text is a whole sentence, and a function when it holds a value or a count.
 */
export const fr = {
  backup,
  common,
  entry,
  faults,
  login,
  nav,
  problems,
  profiles,
  runtime,
  secrets,
  servers,
  settings,
  states,
  tokens,
};

export type Texts = typeof fr;
