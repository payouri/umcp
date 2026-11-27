import { afterEach, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ResourceScope } from '../../action.tsx';
import { Checkbox } from './checkbox.tsx';
import { Select } from './select.tsx';
import { Switch } from './switch.tsx';

afterEach(cleanup);

const idle = { blocked: false, pending: false };
const blocked = { blocked: true, pending: false };
const pending = { blocked: true, pending: true };

function Controls({
  scope,
  onChange,
  working,
}: {
  scope: typeof idle;
  onChange: () => void;
  working: boolean;
}) {
  return (
    <ResourceScope resource={scope}>
      <Switch aria-label="sw" working={working} onCheckedChange={onChange} />
      <Checkbox
        aria-label="cb"
        working={working}
        checked={false}
        onChange={onChange}
      />
      <Select aria-label="sel" working={working} value="a" onChange={onChange}>
        <option value="a">a</option>
        <option value="b">b</option>
      </Select>
    </ResourceScope>
  );
}

const controls = () => [
  screen.getByRole('switch', { name: 'sw' }),
  screen.getByRole('checkbox', { name: 'cb' }),
  screen.getByRole('combobox', { name: 'sel' }),
];

test('idle controls change and show nothing', () => {
  const onChange = mock(() => {});
  render(<Controls scope={idle} onChange={onChange} working />);
  fireEvent.click(controls()[0] as HTMLElement);
  fireEvent.click(controls()[1] as HTMLElement);
  fireEvent.change(controls()[2] as HTMLElement, { target: { value: 'b' } });
  expect(onChange).toHaveBeenCalledTimes(3);
  expect(screen.queryByRole('status')).toBeNull();
});

test('blocked controls ignore changes and look unchanged', () => {
  const onChange = mock(() => {});
  render(<Controls scope={blocked} onChange={onChange} working />);
  for (const control of controls()) {
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.hasAttribute('data-pending')).toBe(false);
  }
  fireEvent.click(controls()[0] as HTMLElement);
  fireEvent.click(controls()[1] as HTMLElement);
  fireEvent.change(controls()[2] as HTMLElement, { target: { value: 'b' } });
  expect(onChange).not.toHaveBeenCalled();
  expect(fireEvent.mouseDown(controls()[2] as HTMLElement)).toBe(false);
  expect(
    fireEvent.keyDown(controls()[2] as HTMLElement, { key: 'ArrowDown' }),
  ).toBe(false);
  expect(fireEvent.keyDown(controls()[2] as HTMLElement, { key: 'Tab' })).toBe(
    true,
  );
});

test('pending: the working control says "En cours", the others only dim', () => {
  const { rerender } = render(
    <Controls scope={pending} onChange={() => {}} working />,
  );
  for (const control of controls()) {
    expect(control.hasAttribute('data-pending')).toBe(true);
  }
  expect(screen.getAllByRole('status')).toHaveLength(3);
  for (const control of controls().slice(0, 2)) {
    expect(control.hasAttribute('data-working')).toBe(true);
  }
  expect(controls()[0]?.className).toContain(
    'data-working:animate-[pending-pulse',
  );
  expect(controls()[1]?.className).toContain(
    'data-working:animate-[pending-pulse',
  );
  expect(document.querySelector('[data-slot=select-bar]')).not.toBeNull();

  rerender(<Controls scope={pending} onChange={() => {}} working={false} />);
  expect(screen.queryByRole('status')).toBeNull();
  expect(document.querySelector('[data-slot=select-bar]')).toBeNull();
  for (const control of controls()) {
    expect(control.hasAttribute('data-working')).toBe(false);
    expect(control.className).toContain('data-pending:');
    expect(control.className).toContain('opacity-50');
  }
});

test('the list keeps one wrapper whether or not the bar shows', () => {
  const { container, rerender } = render(
    <Controls scope={idle} onChange={() => {}} working />,
  );
  const wrapper = () => controls()[2]?.parentElement;
  const before = wrapper()?.className;
  rerender(<Controls scope={pending} onChange={() => {}} working />);
  expect(wrapper()?.className).toBe(before);
  expect(container.querySelectorAll('select')).toHaveLength(1);
});
