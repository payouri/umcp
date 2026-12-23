import type { settings as french } from '../fr/settings.tsx';
import { plural } from '../plural.ts';

export const settings: typeof french = {
  thisBrowser: 'This browser',
  toolsView: 'Tools of a profile',
  toolsViews: { list: 'List', matrix: 'Matrix' },
  toolsViewHelp: {
    list: 'One line per tool, with its description.',
    matrix:
      'One row per object and one column per nature, read from the names of the tools. On a narrow screen, the page of a profile keeps the list.',
  },
  title: 'Settings',
  intro: "The Gateway's settings. One button saves them all.",
  form: 'Global settings',
  labels: {
    openapi: 'OpenAPI document',
    idleTimeout: 'Idle timeout',
    gatewayMemoryMax: 'Maximum memory of the Gateway',
    logLevel: 'Log level',
  },
  openapiHelp: (setting) => (
    <>
      The Gateway serves the document of its admin API when the {setting}{' '}
      setting is on. Reading it takes a token.
    </>
  ),
  copyUrl: 'Copy the document URL',
  urlCopied: 'OpenAPI document URL copied.',
  idleHelp: (duration, never) => (
    <>
      A duration such as {duration}, or {never} to keep servers running. An
      entry that sets its own keeps it.
    </>
  ),
  gatewayMemoryHelp: (size, larger, least) => (
    <>
      A number followed by M or G, such as {size} or {larger}, {least} at least.
      npm and uv installs count towards this ceiling. If it is exceeded, the
      Gateway is stopped, then restarted.
    </>
  ),
  save: 'Save',
  unchanged: 'No setting has changed.',
  saved: 'Settings saved.',
  notSaved: (names) => {
    const list = names.join(', ');
    return plural('en', names.length, {
      one: `The “${list}” setting was not saved.`,
      other: `The “${list}” settings were not saved.`,
    });
  },
  openapiReadFailed: 'Could not read the state of the OpenAPI document.',
  readFailed: 'Could not read the settings.',
};
