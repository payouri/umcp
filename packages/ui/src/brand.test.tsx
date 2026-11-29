import { afterEach, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { cleanup, render } from '@testing-library/react';
import { BrandIcon } from './brand.tsx';

afterEach(cleanup);

const IGNORED = new Set(['id', 'filter', 'class', 'xmlns', 'result']);

type Shape = { tag: string; attributes: Record<string, string> };

/** The drawn elements, with attribute names case- and dash-folded (JSX `strokeWidth` vs SVG `stroke-width`). */
function shapes(root: ParentNode): Shape[] {
  return [...root.querySelectorAll('rect, path, feGaussianBlur')].map(
    (element) => {
      const attributes: Record<string, string> = {};
      for (const attribute of element.attributes) {
        if (!IGNORED.has(attribute.name)) {
          attributes[attribute.name.replace(/-/g, '').toLowerCase()] =
            attribute.value;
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
  expect(shapes(inline)).toEqual(shapes(file));
});
