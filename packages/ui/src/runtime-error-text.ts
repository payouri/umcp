import type { RuntimeError } from '@umcp/contracts';
import type { Texts } from './i18n/fr/index.ts';

/**
 * How a Runtime error reads: the known codes of a Module name the Module, any
 * other notification shows the text the server sent.
 */
export function describeRuntimeError(
  t: Texts,
  { alert, message }: RuntimeError,
): string {
  if (alert === undefined) return message;
  const { module, reason, tool } = alert;
  if (reason === 'contract_mismatch' && tool !== undefined) {
    return t.runtime.alert.contract_mismatch_tool(module, tool);
  }
  return t.runtime.alert[reason](module);
}

type Rule = readonly [RegExp, (t: Texts, match: RegExpExecArray) => string];

/** The causes `launch/managed.ts`, `launch/preflight.ts` and the supervisor write. */
const CAUSES: readonly Rule[] = [
  [
    /^npm install of (.+) failed \(no exit code\)$/,
    (t, [, pkg = '']) => t.runtime.npmFailed(pkg),
  ],
  [
    /^npm install of (.+) failed \((.+)\)$/,
    (t, [, pkg = '', code = '']) => t.runtime.npmFailedWith(pkg, code),
  ],
  [
    /^uv tool install of (.+) failed \(no exit code\)$/,
    (t, [, pkg = '']) => t.runtime.uvFailed(pkg),
  ],
  [
    /^uv tool install of (.+) failed \((.+)\)$/,
    (t, [, pkg = '', code = '']) => t.runtime.uvFailedWith(pkg, code),
  ],
  [
    /^npm install of (.+) left no (.+)$/,
    (t, [, pkg = '', path = '']) => t.runtime.npmIncomplete(pkg, path),
  ],
  [
    /^download of (.+) failed: ([\s\S]*)$/,
    (t, [, what = '', cause = '']) => t.runtime.downloadFailed(what, cause),
  ],
  [
    /^extraction of (.+) failed \(no exit code\)$/,
    (t, [, what = '']) => t.runtime.extractionFailed(what),
  ],
  [
    /^extraction of (.+) failed \((.+)\)$/,
    (t, [, what = '', code = '']) => t.runtime.extractionFailedWith(what, code),
  ],
  [
    /^no (.+) build for (.+)$/,
    (t, [, what = '', platform = '']) => t.runtime.noBuild(what, platform),
  ],
  [
    /^cannot resolve the latest version of (.+)$/,
    (t, [, name = '']) => t.runtime.noLatest(name),
  ],
  [
    /^cannot resolve the digest of (\S+): ([\s\S]*)$/,
    (t, [, image = '', cause = '']) => t.runtime.noDigest(image, cause),
  ],
  [
    /^no executable named (.+) in (.+)$/,
    (t, [, bin = '', packages = '']) => t.runtime.noExecutable(bin, packages),
  ],
  [
    /^(.+) has several executables and none is named (.+): name the one to run after -p$/,
    (t, [, name = '', bin = '']) => t.runtime.severalExecutables(name, bin),
  ],
  [
    /^(.+) declares no executable$/,
    (t, [, name = '']) => t.runtime.declaresNoExecutable(name),
  ],
  [
    /^docker needs the Docker socket, which is not mounted: mount (\S+) of the host at (.+)$/,
    (t, [, host = '', socket = '']) => t.runtime.noDockerSocket(host, socket),
  ],
  [
    /^(\d+) crashes in a row, the last one because it stopped answering pings$/,
    (t, [, count = '']) => t.runtime.crashesNoPing(count),
  ],
  [
    /^(\d+) crashes in a row, the last one because it was ended by (\S+)$/,
    (t, [, count = '', signal = '']) => t.runtime.crashesSignal(count, signal),
  ],
  [
    /^(\d+) crashes in a row, the last one because it exited with code (\S+)$/,
    (t, [, count = '', code = '']) => t.runtime.crashesCode(count, code),
  ],
  [
    /^(\d+) crashes in a row, the last one because it failed to start: ([\s\S]*)$/,
    (t, [, count = '', cause = '']) =>
      t.runtime.crashesStart(count, describeCause(t, cause)),
  ],
];

/**
 * Why a server could not be launched or kept running. A cause nobody listed
 * comes from the server or the system: it is quoted, or nothing could be
 * diagnosed.
 */
export function describeCause(t: Texts, cause: string): string {
  for (const [pattern, text] of CAUSES) {
    const match = pattern.exec(cause);
    if (match !== null) return text(t, match);
  }
  return cause;
}
