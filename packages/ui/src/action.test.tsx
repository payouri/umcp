import { afterEach, beforeEach, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { INSTANT_CLOCK } from '../test/clock.ts';
import { ActionsProvider, useResource } from './action.tsx';
import { loginResource } from './resource-keys.ts';

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(cleanup);

function Harness({
  name,
  task,
  failed = false,
}: {
  name: string;
  task: () => Promise<void>;
  failed?: boolean;
}) {
  const resource = useResource(loginResource);
  const [error, setError] = useState(failed ? `${name} failed` : undefined);
  return (
    <>
      <button
        type="button"
        onClick={() =>
          void resource.run(task, { onStart: () => setError(undefined) })
        }
      >
        {name}
      </button>
      {error !== undefined && <p role="alert">{error}</p>}
    </>
  );
}

test('a click ignored by run neither starts the task nor clears the error shown', () => {
  let ran = 0;
  render(
    <ActionsProvider clock={INSTANT_CLOCK}>
      <Harness name="first" task={() => new Promise<void>(() => {})} />
      <Harness
        name="second"
        failed
        task={() => {
          ran += 1;
          return Promise.resolve();
        }}
      />
    </ActionsProvider>,
  );
  fireEvent.click(screen.getByText('first'));
  fireEvent.click(screen.getByText('second'));
  expect(ran).toBe(0);
  expect(screen.getByRole('alert').textContent).toBe('second failed');
});

test('a click that starts the task clears the error shown', async () => {
  render(
    <ActionsProvider clock={INSTANT_CLOCK}>
      <Harness name="only" failed task={() => Promise.resolve()} />
    </ActionsProvider>,
  );
  fireEvent.click(screen.getByText('only'));
  expect(screen.queryByRole('alert')).toBeNull();
});
