import { common } from './common.ts';
import { login } from './login.tsx';
import { settings } from './settings.ts';

/**
 * The French catalogue, one file per area. It sets the shape of the others: a
 * text is a whole sentence, and a function when it holds a value or a count.
 */
export const fr = { common, login, settings };

export type Texts = typeof fr;
