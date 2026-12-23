import type { servers as french } from '../fr/servers.tsx';
import { plural } from '../plural.ts';

export const servers: typeof french = {
  title: 'Servers',
  summary: (count, running) =>
    `${plural('en', count, { one: `${count} server`, other: `${count} servers` })}, ${running} running`,
  add: 'Add',
  empty: 'No servers in the Config.',
  emptyHint:
    'Add an MCP server: the Gateway launches it on the first call of a Session, then stops it when nobody uses it any more.',
  addOne: 'Add a server',
  ram: 'RAM',
  containerRam: 'Container RAM',
  containerRamHint:
    "Read from the container's cgroup (memory.current): it counts the page cache, so it is higher than the PSS of the other servers.",
  mib: (size) => `${size} MiB`,
  tools: 'Tools',
  calls: 'Running calls',
  crashes: 'Crashes',
  lastError: (when) => `last error ${when}`,
  restart: 'Restart',
  stop: 'Stop',
  enableNamed: (name) => `Enable ${name}`,
  disableNamed: (name) => `Disable ${name}`,
  restartNamed: (name) => `Restart ${name}`,
  stopNamed: (name) => `Stop ${name}`,
  restarted: (name) => `${name} restarted.`,
  dismiss: (name) => `Dismiss the error of ${name}`,
  actionFailed: {
    restart: (name) => `Could not restart ${name}.`,
    stop: (name) => `Could not stop ${name}.`,
    enable: (name) => `Could not enable ${name}.`,
    disable: (name) => `Could not disable ${name}.`,
  },
  reason: {
    failed: (crashes) =>
      `${crashes} crashes in a row: the Gateway no longer restarts it and calls fail at once. Restart brings it back.`,
    crashed: (crash, limit) =>
      `Stopped without being asked: the Gateway restarts it after a delay (crash ${crash} of ${limit}).`,
    invalid: 'The entry is invalid: fix it below.',
    disabled: 'Disabled: it provides no tool.',
    sleeping: 'Asleep: it starts on the next call.',
    running: 'Running.',
    starting: 'Starting.',
    stopping: 'Stopping.',
    missing: (count, names) => [
      count > 1 ? 'Secrets absent or empty: ' : 'Secret absent or empty: ',
      ...names,
      '. The server was never launched.',
    ],
    missingUnnamed: 'Secret absent or empty. The server was never launched.',
    discoveryFailed:
      'Discovery, which launches the server to read its tools, failed: no tool exposed.',
  },
  cause: (cause) => <>Cause: {cause}</>,
  lastCrashAt: (when, cause) => `Last crash ${when}: ${cause}.`,
  inARow: (count) =>
    plural('en', count, {
      one: `${count} crash in a row.`,
      other: `${count} crashes in a row.`,
    }),
  noStderr: 'The process wrote nothing to stderr.',
  stderrGone: 'No error output kept: the server has restarted since.',
  stderr: 'End of stderr',
  copy: 'Copy',
  copyStderr: 'Copy the end of stderr',
  stderrCopied: 'End of stderr copied.',
  copyFailed: 'Could not copy.',
  snapshot: 'Snapshot',
  snapshotHint:
    'The list of tools the Gateway keeps to answer Sessions without launching the server. Discovery launches the server to update it.',
  snapshotAge: (tools, when) =>
    `${plural('en', tools, { one: `${tools} tool`, other: `${tools} tools` })}, last Discovery ${when}`,
  recentErrors: 'Recent errors',
  errorsUnread: 'Could not read the runtime errors.',
  errorLine: (when, level) => `${when}, level ${level}`,
  callToken: (name) => <>Token {name}</>,
  unknownToken: 'unknown',
  history: 'What happened',
  lastCrash: 'Last crash',
  nothing: {
    crash: 'no crash',
    errors: 'no runtime error',
    calls: 'no running call',
    snapshot: 'not discovered yet',
  },
  nothingLine: (line) => `${line}.`,
  entry: 'Config entry',
  fold: 'Fold the entry',
  edit: 'Edit the entry',
  removeHint:
    'Remove the entry from the Config, and from the Profiles that list it.',
  remove: 'Remove',
  unknownServer: (name) => `No server is named ${name}.`,
  removal: {
    title: (name) => <>Remove {name} from the Config?</>,
    profilesUnread: 'Could not read the Profiles: removal refused.',
    noProfile: 'No Profile lists this server.',
    touched: (count, names) => (
      <>
        {count > 1 ? 'Profiles affected' : 'Profile affected'}: {names}. The
        server will be removed from {count > 1 ? 'them' : 'it'}.
      </>
    ),
    emptied: (count, names) =>
      count > 1 ? (
        <>The Profiles {names} will be empty.</>
      ) : (
        <>The Profile {names} will be empty.</>
      ),
    confirm: 'Confirm removal',
    stale: (name) =>
      `The entry ${name} has changed since the page read it. Try again.`,
    failed: (name) => `Could not remove ${name}.`,
  },
  updates: {
    title: 'Package updates',
    check: 'Check for updates',
    hint: 'The Default version of a package is the one launched by every entry that cites it without a version. Accepting it here changes it for all of them.',
    checkFailed: 'Could not check for updates.',
    dismissCheck: 'Dismiss the check error',
    none: 'No update offered.',
    followedBy: (entries) => `Followed by ${entries}`,
    followedByPublished: (entries, date) =>
      `Followed by ${entries}, published on ${date}`,
    update: (change) => `update ${change}`,
    updateNamed: (name, change) => `Update ${name} ${change}`,
    failed: (name) => `Could not update ${name}.`,
  },
};
