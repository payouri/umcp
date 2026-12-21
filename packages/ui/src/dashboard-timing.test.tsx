import { afterEach, beforeEach, expect, test } from 'bun:test';
import { configure } from '@testing-library/dom';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { Router } from 'wouter';
import { createFakeClock, type FakeClock } from '../test/clock.ts';
import { startGateway, type TestGateway, TOKEN } from '../test/gateway.ts';
import { holdingFetch, spinners } from '../test/hold.ts';
import { fakePolls, realQueryTimers } from '../test/polls.ts';
import { App } from './app.tsx';

configure({ asyncUtilTimeout: 5000 });

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/ui/');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  realQueryTimers();
  history.replaceState(null, '', '/ui/');
  await gateway?.close();
  gateway = undefined;
});

const servers = {
  a: { command: 'ping-server' },
  b: { command: 'ping-server' },
};

const holding = (inner: typeof fetch, matches: (request: Request) => boolean) =>
  holdingFetch(inner, matches);

async function openDashboard(
  clock: FakeClock,
  hold: (request: Request) => boolean = () => false,
  failWith?: number,
) {
  gateway = await startGateway(servers);
  localStorage.setItem('umcp.token', TOKEN);
  const gate = holding(gateway.fetch, hold);
  const real = gate.fetch;
  const failing = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      failWith !== undefined && init?.method === 'POST'
        ? new Response('{}', { status: failWith })
        : real(input, init),
    { preconnect: () => {} },
  );
  render(
    <Router base="/ui">
      <App fetch={failing} clock={clock} />
    </Router>,
  );
  await waitFor(() =>
    expect(document.getElementById('server-a')).not.toBeNull(),
  );
  return { gateway, gate };
}

const row = (name: string) => {
  const element = document.getElementById(`server-${name}`);
  if (element === null) throw new Error(`no row for ${name}`);
  return within(element);
};
const restart = (name: string) =>
  row(name).getByRole('button', { name: `Relancer ${name}` });

test('the first load is busy from the start, shows a spinner after the delay and no placeholder text', async () => {
  const clock = createFakeClock();
  gateway = await startGateway(servers);
  localStorage.setItem('umcp.token', TOKEN);
  const gate = holding(gateway.fetch, (request) =>
    request.url.endsWith('/api/state'),
  );
  render(
    <Router base="/ui">
      <App fetch={gate.fetch} clock={clock} />
    </Router>,
  );
  const section = await screen.findByRole('region', { name: 'Serveurs' });
  expect(section.getAttribute('aria-busy')).toBe('true');
  expect(spinners().length).toBe(0);
  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBe(1);
  expect(document.body.textContent).not.toContain('Chargement');

  gate.release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(section.getAttribute('aria-busy')).toBe('true');
  expect(document.getElementById('server-a')).toBeNull();
  act(() => clock.advance(clock.minDuration));
  await waitFor(() => expect(section.getAttribute('aria-busy')).toBe('false'));
  expect(document.getElementById('server-a')).not.toBeNull();
});

test('an action on B leaves A blocked while its request runs', async () => {
  const clock = createFakeClock();
  const { gate } = await openDashboard(clock, (request) =>
    request.url.endsWith('/servers/a/restart'),
  );
  const started = () =>
    gateway?.requests.filter((r) => r.startsWith('POST')).length;

  fireEvent.click(restart('a'));
  await waitFor(() => expect(started()).toBe(1));
  expect(restart('a').getAttribute('aria-disabled')).toBe('true');
  expect(restart('b').hasAttribute('aria-disabled')).toBe(false);

  fireEvent.click(restart('b'));
  await waitFor(() => expect(started()).toBe(2));
  await waitFor(() =>
    expect(restart('b').hasAttribute('aria-disabled')).toBe(false),
  );
  expect(restart('a').getAttribute('aria-disabled')).toBe('true');
  expect(
    row('a')
      .getByRole('button', { name: 'Arrêter a' })
      .getAttribute('aria-disabled'),
  ).toBe('true');
  expect(
    row('a')
      .getByRole('switch', { name: 'Désactiver a' })
      .getAttribute('aria-disabled'),
  ).toBe('true');

  fireEvent.click(restart('a'));
  expect(started()).toBe(2);

  gate.release();
  await waitFor(() =>
    expect(restart('a').hasAttribute('aria-disabled')).toBe(false),
  );
});

test('the Switch stays blocked on its old value until the state shows the new one', async () => {
  const clock = createFakeClock();
  const polls = fakePolls();
  const { gateway: started } = await openDashboard(clock);
  const toggle = () => row('a').getByRole('switch', { name: /a$/ });
  expect(toggle().getAttribute('aria-checked')).toBe('true');
  const timers = started.platform.pendingTimers;

  fireEvent.click(toggle());
  await waitFor(() =>
    expect(started.requests).toContain('PATCH /api/servers/a'),
  );
  await waitFor(() =>
    expect(started.platform.pendingTimers).toBeGreaterThan(timers),
  );
  // The state was read again after the PATCH, and the Config has not reloaded.
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(toggle().getAttribute('aria-checked')).toBe('true');
  expect(toggle().getAttribute('aria-disabled')).toBe('true');

  await started.platform.advance(200);
  await started.gateway.settled();
  polls.next();
  await waitFor(() =>
    expect(toggle().getAttribute('aria-checked')).toBe('false'),
  );
  expect(toggle().hasAttribute('aria-disabled')).toBe(false);
}, 15_000);

test('a refused action shows on its row only, until the next attempt or its closing', async () => {
  const clock = createFakeClock();
  await openDashboard(clock, () => false, 500);

  fireEvent.click(restart('a'));
  const alert = await within(
    document.getElementById('server-a') as HTMLElement,
  ).findByRole('alert');
  expect(alert.textContent).toContain('Impossible de relancer a.');
  expect(screen.getAllByRole('alert').length).toBe(1);
  expect(row('b').queryByRole('alert')).toBeNull();

  fireEvent.click(
    within(alert).getByRole('button', { name: "Fermer l'erreur de a" }),
  );
  expect(screen.queryAllByRole('alert').length).toBe(0);

  fireEvent.click(restart('a'));
  await within(document.getElementById('server-a') as HTMLElement).findByRole(
    'alert',
  );
  fireEvent.click(restart('b'));
  await within(document.getElementById('server-b') as HTMLElement).findByRole(
    'alert',
  );
  expect(screen.getAllByRole('alert').length).toBe(2);
});

test('toggling an invalid entry writes it without an error, and without a 10 s wait', async () => {
  const clock = createFakeClock();
  gateway = await startGateway({ 'My Server': { command: 'ping-server' } });
  localStorage.setItem('umcp.token', TOKEN);
  const answers: number[] = [];
  const started = gateway;
  const recording = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const response = await started.fetch(input, init);
      if (init?.method === 'PATCH') answers.push(response.status);
      return response;
    },
    { preconnect: () => {} },
  );
  render(
    <Router base="/ui">
      <App fetch={recording} clock={clock} />
    </Router>,
  );
  const li = await waitFor(() => {
    const found = document.getElementById('server-My Server');
    if (found === null) throw new Error('no row');
    return found;
  });
  const toggle = within(li).getByRole('switch', {
    name: 'Désactiver My Server',
  });

  fireEvent.click(toggle);
  await waitFor(() => expect(answers).toEqual([200]));
  await waitFor(() => expect(toggle.hasAttribute('aria-disabled')).toBe(false));
  expect(within(li).queryByRole('alert')).toBeNull();
}, 15_000);

test('Relancer confirms with a toast once the restart is done', async () => {
  const clock = createFakeClock();
  await openDashboard(clock);

  fireEvent.click(restart('a'));
  await waitFor(() =>
    expect(
      [...document.querySelectorAll('[data-sonner-toast]')].some((toast) =>
        toast.textContent?.includes('a relancé.'),
      ),
    ).toBe(true),
  );
});
