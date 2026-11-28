import { install } from './commands/install.ts';
import { modules } from './commands/modules.ts';
import { serve } from './commands/serve.ts';
import { token } from './commands/token.ts';
import { uninstall } from './commands/uninstall.ts';
import { HELP } from './help.ts';
import { CommandError, UsageError } from './usage.ts';

const commands: Record<string, (args: string[]) => Promise<number>> = {
  serve,
  modules,
  install,
  uninstall,
  token,
};

/** Routes argv (without the runtime and script) to a subcommand, returns the exit code. */
export async function run(argv: string[]): Promise<number> {
  const [name, ...args] = argv;
  if (
    name === undefined ||
    name === 'help' ||
    name === '--help' ||
    name === '-h'
  ) {
    process.stdout.write(HELP);
    return 0;
  }
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (command === undefined) {
    process.stderr.write(`umcp: unknown command "${name}"\n\n${HELP}`);
    return 2;
  }
  try {
    return await command(args);
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`umcp ${name}: ${error.message}\n\n${HELP}`);
      return 2;
    }
    if (error instanceof CommandError) {
      process.stderr.write(`umcp ${name}: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2));
}
