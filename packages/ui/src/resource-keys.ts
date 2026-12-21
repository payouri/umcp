/**
 * Every resource key and every `working` label of the screen. Two actions
 * block each other only when their keys are equal, so each key is built here
 * and nowhere else. A key carries the labels its resource accepts: `run({ label })`
 * and `working(label)` take that type, so a label no action sets does not compile.
 */
declare const accepts: unique symbol;

/**
 * Contravariant in the label: a key that accepts more labels stands where one
 * that accepts fewer is asked, which lets a dialog take any key that accepts
 * `'confirm'`.
 */
export type ResourceKey<L extends string = never> = string & {
  readonly [accepts]: (label: L) => void;
};

const key = <L extends string = never>(value: string) =>
  // The brand has no runtime shape: this is the only place a string becomes a key.
  value as ResourceKey<L>;

/** The label of the confirm button of a `ConfirmDialog`. */
export type ConfirmLabel = 'confirm';

export type SecretLabel = 'create' | 'replace' | 'delete' | ConfirmLabel;
export type TokenLabel = 'revoke' | ConfirmLabel;
export type SettingsLabel = 'openapi' | 'idle-timeout' | 'log-level';
export type BackupRestoreLabel = 'read' | 'restore';
export type ServerLabel =
  | 'enable'
  | 'disable'
  | 'restart'
  | 'stop'
  | 'remove'
  | 'save'
  | `move:${number}`;
export type ProfileLabel =
  | 'create'
  | 'instructions'
  | 'instructions-reset'
  | 'default-profile'
  | 'default-enabled'
  | `delete:${string}`
  | `hide:${string}:${string}`
  | `members:${string}:${string}`;

export const secretResource = (name: string) =>
  key<SecretLabel>(`secret:${name}`);
export const tokenResource = (name: string) => key<TokenLabel>(`token:${name}`);
export const serverResource = (name: string) =>
  key<ServerLabel>(`server:${name}`);
export const updateResource = (id: string) => key<'accept'>(`update:${id}`);

export const loginResource = key('login');
export const tokenCreateResource = key('tokens:new');
export const settingsResource = key<SettingsLabel>('settings');
export const profilesResource = key<ProfileLabel>('profiles');
export const backupExportResource = key('backup:export');
export const backupRestoreResource = key<BackupRestoreLabel>('backup:restore');
export const updatesCheckResource = key('updates:check');
export const addReadResource = key<'read'>('add:read');
export const addImportResource = key<'import'>('add:import');
export const leaveResource = key<ConfirmLabel>('leave');

/** The move to the Coffre writes every plain value, but only the button clicked shows it. */
export const moveLabel = (lineId: number): `move:${number}` => `move:${lineId}`;
export const deleteProfileLabel = (name: string): `delete:${string}` =>
  `delete:${name}`;
export const hideToolLabel = (
  name: string,
  exposed: string,
): `hide:${string}:${string}` => `hide:${name}:${exposed}`;
export const memberLabel = (
  name: string,
  server: string,
): `members:${string}:${string}` => `members:${name}:${server}`;
