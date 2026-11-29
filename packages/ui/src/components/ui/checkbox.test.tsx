import { afterEach, expect, test } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import { ResourceScope } from '../../action.tsx';
import { Checkbox } from './checkbox.tsx';
import { Radio } from './radio.tsx';

afterEach(cleanup);

const idle = { blocked: false, pending: false };

test('a checkbox and a radio show the shared focus ring, not the browser outline', () => {
  render(
    <ResourceScope resource={idle}>
      <Checkbox aria-label="cb" checked={false} onChange={() => {}} />
      <Radio aria-label="rd" name="g" value="a" onChange={() => {}} />
    </ResourceScope>,
  );
  for (const control of [
    screen.getByRole('checkbox', { name: 'cb' }),
    screen.getByRole('radio', { name: 'rd' }),
  ]) {
    expect(control.className).toContain('focus-ring');
    expect(control.className).toContain('outline-none');
  }
});
