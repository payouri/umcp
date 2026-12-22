import { afterEach, expect, mock, test } from 'bun:test';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { chooseOption } from '../../../test/select.ts';
import { ResourceScope } from '../../action.tsx';
import { Checkbox } from './checkbox.tsx';
import { Select, SelectItem } from './select.tsx';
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
      <Select
        aria-label="sel"
        working={working}
        value="a"
        onValueChange={onChange}
      >
        <SelectItem value="a">a</SelectItem>
        <SelectItem value="b">b</SelectItem>
      </Select>
    </ResourceScope>
  );
}

const controls = () => [
  screen.getByRole('switch', { name: 'sw' }),
  screen.getByRole('checkbox', { name: 'cb' }),
  screen.getByRole('combobox', { name: 'sel' }),
];

test('idle controls change and show nothing', async () => {
  const onChange = mock(() => {});
  render(<Controls scope={idle} onChange={onChange} working />);
  fireEvent.click(controls()[0] as HTMLElement);
  fireEvent.click(controls()[1] as HTMLElement);
  await chooseOption(controls()[2] as HTMLElement, 'b');
  expect(onChange).toHaveBeenCalledTimes(3);
  expect(screen.queryByRole('status')).toBeNull();
});

test('blocked controls ignore changes and look unchanged', async () => {
  const onChange = mock(() => {});
  render(<Controls scope={blocked} onChange={onChange} working />);
  for (const control of controls()) {
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.hasAttribute('data-pending')).toBe(false);
  }
  fireEvent.click(controls()[0] as HTMLElement);
  fireEvent.click(controls()[1] as HTMLElement);
  fireEvent.pointerDown(controls()[2] as HTMLElement, {
    button: 0,
    ctrlKey: false,
    pointerType: 'mouse',
  });
  for (const key of ['ArrowDown', 'Enter', ' ']) {
    expect(fireEvent.keyDown(controls()[2] as HTMLElement, { key })).toBe(
      false,
    );
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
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
  expect(container.querySelectorAll('select')).toHaveLength(0);
  expect(screen.getAllByRole('combobox')).toHaveLength(1);
});

test('the list opens on the keyboard and closes on Escape, and a disabled option is not chosen', async () => {
  const onChange = mock(() => {});
  render(
    <Select aria-label="k" value="a" onValueChange={onChange}>
      <SelectItem value="a">a</SelectItem>
      <SelectItem value="b" disabled>
        b
      </SelectItem>
    </Select>,
  );
  const trigger = screen.getByRole('combobox', { name: 'k' });
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const list = await screen.findByRole('listbox');
  expect(within(list).getAllByRole('option')).toHaveLength(2);
  fireEvent.click(within(list).getByRole('option', { name: 'b' }));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.keyDown(list, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
});

test('with no value the trigger shows the placeholder', () => {
  render(
    <Select aria-label="p" placeholder="Aucun">
      <SelectItem value="a">a</SelectItem>
    </Select>,
  );
  expect(screen.getByRole('combobox', { name: 'p' }).textContent).toContain(
    'Aucun',
  );
});

test('a list open when the resource blocks stays shut once it unblocks', async () => {
  const onChange = mock(() => {});
  const { rerender } = render(
    <Controls scope={idle} onChange={onChange} working={false} />,
  );
  fireEvent.pointerDown(controls()[2] as HTMLElement, {
    button: 0,
    ctrlKey: false,
    pointerType: 'mouse',
  });
  await screen.findByRole('listbox');
  rerender(<Controls scope={blocked} onChange={onChange} working={false} />);
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  rerender(<Controls scope={idle} onChange={onChange} working={false} />);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByRole('listbox')).toBeNull();
});
