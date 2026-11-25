import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const directive = /(?:oxlint|eslint)-disable(?:-next-line|-line)?\b(.*)/;
const reason = /--\s*\S{10,}/;

// Une suppression oxlint ou eslint doit finir par `-- <raison>` d'au moins 10 caracteres.
export function findBareDirectives(source: string): number[] {
  const lines: number[] = [];
  source.split('\n').forEach((line, index) => {
    const match = directive.exec(line);
    if (match && !reason.test(match[1] ?? '')) lines.push(index + 1);
  });
  return lines;
}

function main(): void {
  const files = execFileSync('git', ['ls-files', '*.ts', '*.tsx'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter((file) => file && !file.endsWith('check-lint-directives.test.ts'));
  const errors = files.flatMap((file) =>
    findBareDirectives(readFileSync(file, 'utf8')).map(
      (line) => `${file}:${line} suppression sans raison (-- <raison>)`,
    ),
  );
  if (errors.length > 0) {
    process.stderr.write(`${errors.join('\n')}\n`);
    process.exit(1);
  }
}

if (import.meta.main) main();
