import { rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { configDir, dataDir, stateDir } from '@umcp/gateway';
import { createBunPlatform, type Platform } from '@umcp/platform';
import { parseCommandArgs, UsageError } from '../usage.ts';
import { installPaths } from './install/paths.ts';
import { serviceManager } from './install/service-manager.ts';

export interface UninstallOptions {
  purge: boolean;
}

export function parseUninstallArgs(args: string[]): UninstallOptions {
  const { values, positionals } = parseCommandArgs(
    { options: { purge: { type: 'boolean' } } },
    args,
  );
  if (positionals.length > 0) {
    throw new UsageError(
      `uninstall takes no argument, got "${positionals[0]}"`,
    );
  }
  return { purge: values.purge ?? false };
}

export interface UninstallDeps {
  platform?: Platform;
  env?: Readonly<Record<string, string | undefined>>;
  home?: string;
  /** Asks before `--purge` erases anything. Defaults to a prompt on the terminal. */
  confirm?: (question: string) => Promise<boolean>;
  /** Defaults to stdout. */
  print?: (text: string) => void;
}

async function askOnTerminal(question: string): Promise<boolean> {
  const terminal = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    const answer = await terminal.question(`${question} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    terminal.close();
  }
}

/** Removes the service and the binary, and with `--purge` everything else. Returns the exit code. */
export async function uninstall(
  args: string[],
  deps: UninstallDeps = {},
): Promise<number> {
  const options = parseUninstallArgs(args);
  const env = deps.env ?? process.env;
  const home = deps.home ?? homedir();
  const platform = deps.platform ?? createBunPlatform({ env });
  const confirm = deps.confirm ?? askOnTerminal;
  const print = deps.print ?? ((text) => void process.stdout.write(text));
  const paths = installPaths(home);
  const service = serviceManager(platform, paths);
  const erased = [
    configDir(env, home),
    dataDir(env, home),
    stateDir(env, home),
    paths.sealedKey,
  ];

  if (options.purge) {
    const question = `Erase the Config, the Coffre, the master key and the state (${erased.join(', ')})?`;
    if (!(await confirm(question))) {
      print('Nothing was removed\n');
      return 1;
    }
  }

  const removed = await service.remove();
  await rm(paths.binary, { force: true });
  print(`Removed the ${removed} and ${paths.binary}\n`);

  if (options.purge) {
    for (const path of erased) await rm(path, { recursive: true, force: true });
    await service.purgeMasterKey();
    print('Erased the Config, the Coffre, the master key and the state\n');
  } else {
    print('Kept the Config, the Coffre, the master key and the state\n');
  }
  return 0;
}
