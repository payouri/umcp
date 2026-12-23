import { expect, test } from 'bun:test';
import { render } from '@testing-library/react';
import { ToolCountLine } from './tool-count-line.tsx';

test.each([
  [
    ['off'],
    'Sans Instantané, la liste des tools que le Gateway garde : off. Ses tools ne sont pas comptés.',
  ],
  [
    ['off', 'cold'],
    'Sans Instantané, la liste des tools que le Gateway garde : off, cold. Leurs tools ne sont pas comptés.',
  ],
])('the servers without Snapshot %j read as one sentence', (names, text) => {
  const { container } = render(
    <ToolCountLine count={{ visible: 0, total: 0, withoutSnapshot: names }} />,
  );
  expect(container.textContent).toEndWith(text);
});
