import { afterEach, expect, test } from 'bun:test';
import { FONT_FACES, loadFonts } from './fonts.ts';

const realFontFace = globalThis.FontFace;
afterEach(() => {
  globalThis.FontFace = realFontFace;
});

test('loadFonts declares the four faces of both families, each from its own file', () => {
  const added: { family: string; source: string }[] = [];
  globalThis.FontFace = class {
    constructor(family: string, source: string) {
      added.push({ family, source });
    }
  } as unknown as typeof FontFace;
  loadFonts({ add: () => undefined } as unknown as FontFaceSet);

  expect(added.map((face) => face.family)).toEqual([
    'Spline Sans',
    'Spline Sans',
    'Spline Sans Mono',
    'Spline Sans Mono',
  ]);
  expect(new Set(FONT_FACES.map((face) => face.url)).size).toBe(4);
  for (const face of added) expect(face.source).toContain('.woff2');
});

test('loadFonts does nothing where the browser has no FontFace', () => {
  // @ts-expect-error: simulating an engine without the API
  globalThis.FontFace = undefined;
  expect(() =>
    loadFonts({ add: () => undefined } as unknown as FontFaceSet),
  ).not.toThrow();
});
