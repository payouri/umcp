import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { NpmLicenseManifestSchema } from '../packages/contracts/src/npm.ts';

const LICENSE_FILE = /^(licen[cs]e|notice|copying)/i;

// For the packages published without their license file. Only licenses whose
// text is the same for everyone, the copyright line aside.
const STANDARD_TEXTS: Record<string, (author: string) => string> = {
  MIT: (author) => `MIT License

Copyright (c) ${author}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`,
  Unlicense: () =>
    'This is free and unencumbered software released into the public domain.\nSee <https://unlicense.org/>.\n',
};

/** `node_modules/<name>` or `node_modules/@<scope>/<name>`, the deepest one. */
const PACKAGE_DIR = /^.*node_modules\/(?:@[^/]+\/)?[^/]+/;

async function section(dir: string): Promise<[string, string]> {
  const manifest = NpmLicenseManifestSchema.safeParse(
    JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')),
  );
  if (!manifest.success) {
    throw new Error(
      `${dir}: package.json without a readable name, version or license: ${manifest.error.message}`,
    );
  }
  const { name, version, author } = manifest.data;
  const license =
    typeof manifest.data.license === 'string'
      ? manifest.data.license
      : manifest.data.license.type;
  const files = (await readdir(dir))
    .filter((file) => LICENSE_FILE.test(file))
    .toSorted();
  const texts = await Promise.all(
    files.map((file) => readFile(join(dir, file), 'utf8')),
  );
  // A NOTICE alone is not the license.
  if (files.every((file) => /^notice/i.test(file))) {
    const standard = STANDARD_TEXTS[license];
    if (standard === undefined) {
      throw new Error(
        `${name} ${version}: no license file and no standard text for ${license}, add one to tools/third-party-licenses.ts`,
      );
    }
    texts.push(
      standard(
        (typeof author === 'string' ? author : author?.name) ??
          `the authors of ${name}`,
      ),
    );
  }
  const title = `${name} ${version} (${license})`;
  return [
    title,
    `${'='.repeat(78)}\n${title}\n${'='.repeat(78)}\n\n${texts.map((text) => text.trim()).join('\n\n')}\n`,
  ];
}

/** The files a build put in its bundle, from the metafile it returned. */
export function bundleInputs(
  metafile: { inputs: object } | undefined,
): string[] {
  if (metafile === undefined) {
    throw new Error(
      'the build returned no metafile, so the licenses of what it bundled are unknown: keep `metafile: true`',
    );
  }
  return Object.keys(metafile.inputs);
}

/**
 * The license and notice texts of the packages behind `inputs`, the files a
 * bundle was made of, as paths relative to `base`. A file outside
 * `node_modules` is this repo's own and is left out.
 */
export async function thirdPartyLicenses(
  base: string,
  inputs: readonly string[],
): Promise<string> {
  const dirs = new Set(
    inputs.flatMap(
      (input) => PACKAGE_DIR.exec(resolve(base, input))?.[0] ?? [],
    ),
  );
  const sections = new Map(await Promise.all([...dirs].map(section)));
  return [...sections.keys()]
    .toSorted()
    .map((title) => sections.get(title))
    .join('\n');
}
