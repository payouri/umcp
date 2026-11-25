import type { RunOptions, RunResult } from '../platform.ts';

const OUTPUT_CAP_BYTES = 64 * 1024;

const tail = (text: string) =>
  text.length > OUTPUT_CAP_BYTES ? text.slice(-OUTPUT_CAP_BYTES) : text;

/** Runs a command to its end and keeps the end of what it said. */
export async function run(options: RunOptions): Promise<RunResult> {
  let child: Bun.Subprocess<'ignore', 'pipe', 'pipe'>;
  try {
    child = Bun.spawn([options.command, ...options.args], {
      cwd: options.cwd,
      env: { ...options.env },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
  } catch (error) {
    return {
      code: null,
      output: error instanceof Error ? error.message : String(error),
    };
  }
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return {
    code: child.signalCode === null ? code : null,
    output: tail(out + err),
  };
}
