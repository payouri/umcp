import { afterEach, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ResourceScope } from '../../action.tsx';
import { Input } from './input.tsx';

afterEach(cleanup);

const idle = { blocked: false, pending: false };
const blocked = { blocked: true, pending: false };

function FileField({
  scope,
  onChange,
}: {
  scope: typeof idle;
  onChange: () => void;
}) {
  return (
    <ResourceScope resource={scope}>
      <Input aria-label="fichier" type="file" onChange={onChange} />
    </ResourceScope>
  );
}

test('a blocked file input cancels its click, so the picker does not open', () => {
  render(<FileField scope={blocked} onChange={() => {}} />);
  const input = screen.getByLabelText('fichier');
  expect(fireEvent.click(input)).toBe(false);
});

test('an idle file input leaves its click alone', () => {
  render(<FileField scope={idle} onChange={() => {}} />);
  const input = screen.getByLabelText('fichier');
  expect(fireEvent.click(input)).toBe(true);
});

test('a blocked file input ignores a file picked anyway', () => {
  const onChange = mock(() => {});
  render(<FileField scope={blocked} onChange={onChange} />);
  const file = new File(['x'], 'b.age');
  fireEvent.change(screen.getByLabelText('fichier'), {
    target: { files: [file] },
  });
  expect(onChange).not.toHaveBeenCalled();
});
