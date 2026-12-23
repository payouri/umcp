import type { runtime as french } from '../fr/runtime.ts';

export const runtime: typeof french = {
  alert: {
    auth_rejected: (module) =>
      `Module ${module}: the API rejected the key (401)`,
    unreachable: (module) => `Module ${module}: the API is unreachable`,
    upstream_error: (module) =>
      `Module ${module}: the API answered with a server error (5xx)`,
    contract_mismatch: (module) =>
      `Module ${module}: the API response no longer follows the contract`,
    contract_mismatch_tool: (module, tool) =>
      `Module ${module}: the API response no longer follows the contract (tool ${tool})`,
  },
  npmFailed: (pkg) => `npm install of ${pkg} failed (no exit code).`,
  npmFailedWith: (pkg, code) => `npm install of ${pkg} failed (code ${code}).`,
  uvFailed: (pkg) => `uv install of ${pkg} failed (no exit code).`,
  uvFailedWith: (pkg, code) => `uv install of ${pkg} failed (code ${code}).`,
  npmIncomplete: (pkg, path) =>
    `npm install of ${pkg} is incomplete: ${path} is missing.`,
  downloadFailed: (what, cause) => `Download of ${what} failed: ${cause}`,
  extractionFailed: (what) => `Extraction of ${what} failed (no exit code).`,
  extractionFailedWith: (what, code) =>
    `Extraction of ${what} failed (code ${code}).`,
  noBuild: (what, platform) => `${what} has no build for ${platform}.`,
  noLatest: (name) => `The latest version of ${name} cannot be found.`,
  noDigest: (image, cause) =>
    `The docker digest of ${image} cannot be found: ${cause}`,
  noExecutable: (bin, packages) => `No executable named ${bin} in ${packages}.`,
  severalExecutables: (name, bin) =>
    `${name} has several executables and none is named ${bin}: name the one to run after -p.`,
  declaresNoExecutable: (name) => `${name} declares no executable.`,
  noDockerSocket: (host, socket) =>
    `Docker needs its socket, which is not mounted: mount ${host} of the host at ${socket}.`,
  crashesNoPing: (count) =>
    `${count} crashes in a row, the last one because the server stopped answering pings.`,
  crashesSignal: (count, signal) =>
    `${count} crashes in a row, the last one on signal ${signal}.`,
  crashesCode: (count, code) =>
    `${count} crashes in a row, the last one with exit code ${code}.`,
  crashesStart: (count, cause) =>
    `${count} crashes in a row, the last one at startup. ${cause}`,
  crashCause: {
    exit: 'the process stopped',
    hang: 'the server stopped answering pings',
    start: 'startup failed',
  },
  afterProbe: {
    silence: (probe, start, cause) => [
      'did not answer ',
      probe,
      ', then failed on ',
      start,
      `: ${cause}`,
    ],
    exit: (probe, start, cause) => [
      'exited on ',
      probe,
      ', then failed on ',
      start,
      `: ${cause}`,
    ],
  },
  signal: (signal) => `signal ${signal}`,
  exitCode: (code) => `exit code ${code}`,
  failedRow: (count) => `${count} crashes in a row`,
  failedRowLast: (count, cause) =>
    `${count} crashes in a row, the last one: ${cause}`,
  crashedRow: (cause, when) => `${cause}, ${when}`,
};
