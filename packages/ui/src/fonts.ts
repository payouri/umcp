import oflSans from '../fonts/OFL-spline-sans.txt' with { type: 'file' };
import oflSansMono from '../fonts/OFL-spline-sans-mono.txt' with {
  type: 'file',
};
import sansLatin from '../fonts/spline-sans-latin.woff2';
import sansLatinExt from '../fonts/spline-sans-latin-ext.woff2';
import monoLatin from '../fonts/spline-sans-mono-latin.woff2';
import monoLatinExt from '../fonts/spline-sans-mono-latin-ext.woff2';

const LATIN =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
const LATIN_EXT =
  'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';

// `license` is the OFL text of each family. The OFL asks for it to travel with
// the fonts: importing it makes Bun emit the file and the Gateway serve it.
export const FONT_FACES = [
  {
    family: 'Spline Sans',
    url: sansLatinExt,
    license: oflSans,
    unicodeRange: LATIN_EXT,
  },
  {
    family: 'Spline Sans',
    url: sansLatin,
    license: oflSans,
    unicodeRange: LATIN,
  },
  {
    family: 'Spline Sans Mono',
    url: monoLatinExt,
    license: oflSansMono,
    unicodeRange: LATIN_EXT,
  },
  {
    family: 'Spline Sans Mono',
    url: monoLatin,
    license: oflSansMono,
    unicodeRange: LATIN,
  },
];

/**
 * Declares Spline Sans and Spline Sans Mono, variable on `wght`, to the page.
 *
 * They are not `@font-face` rules in `styles.css`: Bun inlines a font under
 * 128 KiB into the sheet as a `data:` URI, and the CSP (`default-src 'self'`)
 * refuses it. Imported here, Bun emits each file and the Gateway serves it
 * from the binary like the rest of the UI. Each face loads when text uses its
 * range, as a rule from a sheet would.
 */
export function loadFonts(fonts: FontFaceSet | undefined = document.fonts) {
  if (fonts === undefined || typeof FontFace === 'undefined') return;
  for (const { family, url, unicodeRange } of FONT_FACES) {
    fonts.add(
      new FontFace(family, `url("${url}") format("woff2")`, {
        weight: '300 700',
        display: 'swap',
        unicodeRange,
      }),
    );
  }
}
