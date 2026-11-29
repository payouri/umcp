import { afterEach, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { cleanup, render } from '@testing-library/react';
import { BrandIcon } from './brand.tsx';

afterEach(cleanup);

const IGNORED = new Set(['id', 'filter', 'class', 'xmlns', 'result']);

type Shape = { tag: string; attributes: Record<string, string> };

/** Reads a custom property from styles.css: the DOM of the tests loads no sheet. */
type Tokens = (name: string) => string | undefined;

/**
 * The drawn elements, with attribute names case- and dash-folded (JSX `strokeWidth` vs SVG
 * `stroke-width`). A `fill-(--x)` or `stroke-(--x)` class counts as that attribute, set to the token.
 */
function shapes(root: ParentNode, tokens: Tokens): Shape[] {
  return [...root.querySelectorAll('rect, path, feGaussianBlur')].map(
    (element) => {
      const attributes: Record<string, string> = {};
      for (const attribute of element.attributes) {
        if (!IGNORED.has(attribute.name)) {
          attributes[attribute.name.replace(/-/g, '').toLowerCase()] =
            attribute.value;
        }
      }
      for (const name of element.classList) {
        const paint = /^(fill|stroke)-\((--[\w-]+)\)$/.exec(name);
        if (paint?.[1] !== undefined && paint[2] !== undefined) {
          attributes[paint[1]] = tokens(paint[2]) ?? `missing ${paint[2]}`;
        }
      }
      return { tag: element.tagName.toLowerCase(), attributes };
    },
  );
}

test('BrandIcon draws the same artwork as icon.svg, so the favicon and the header cannot drift', async () => {
  const source = await readFile(
    new URL('../icon.svg', import.meta.url),
    'utf8',
  );
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const tokens: Tokens = (name) =>
    new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1]?.trim();
  const holder = document.createElement('div');
  holder.innerHTML = source;
  const file = holder.querySelector('svg');
  if (file === null) throw new Error('icon.svg has no svg');
  const { container } = render(<BrandIcon />);
  const inline = container.querySelector('svg');
  if (inline === null) throw new Error('BrandIcon renders no svg');

  expect(inline.getAttribute('viewBox')).toBe(
    file.getAttribute('viewBox') ?? '',
  );
  expect(shapes(inline, tokens)).toEqual(shapes(file, tokens));
});
