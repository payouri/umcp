import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { configure } from '@testing-library/dom';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { RunOptions, RunResult } from '@umcp/platform';
import { Router } from 'wouter';
import { createFakeClock, INSTANT_CLOCK } from '../test/clock.ts';
import { urlOf } from '../test/fetch-input.ts';
import {
  pingProgram,
  startGateway,
  type TestGateway,
  TOKEN,
} from '../test/gateway.ts';
import { holdingFetch, spinners } from '../test/hold.ts';
import { fakePolls, type Polls, realQueryTimers } from '../test/polls.ts';
import type { Clock } from './action.tsx';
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

/** `npm view` says `3.3.0`, and `npm install` leaves a package that declares one executable. */
async function npm(run: RunOptions): Promise<RunResult> {
  if (run.command === 'tar') return { code: 0, output: '' };
  if (run.args[0] === 'view') return { code: 0, output: '3.3.0\n' };
  const prefix = run.args[run.args.indexOf('--prefix') + 1] as string;
  const spec = run.args.at(-1) as string;
  const dir = join(
    prefix,
    'node_modules',
    spec.slice(0, spec.lastIndexOf('@')),
  );
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify({ bin: 'cli.js' }));
  return { code: 0, output: '' };
}

const holding = (inner: typeof fetch, matches: (request: Request) => boolean) =>
  holdingFetch(inner, matches, { when: 'request' });

/** What the test holds back, and can change as it goes. */
const holds = { matches: (_request: Request) => false };

async function openUpdates(
  clock: Clock,
  failing?: (request: Request) => boolean,
) {
  holds.matches = () => false;
  const started = await startGateway(
    {
      one: { command: 'npx', args: ['-y', 'one'] },
      two: { command: 'npx', args: ['-y', 'two'] },
    },
    { one: pingProgram, two: pingProgram },
    {
      config: { defaultVersions: { npm: { one: '3.2.2', two: '3.2.2' } } },
      platform: { run: npm },
    },
  );
  gateway = started;
  localStorage.setItem('umcp.token', TOKEN);
  const gate = holding(started.fetch, (request) => holds.matches(request));
  const wrapped = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      failing?.(new Request(new URL(urlOf(input), 'http://x'), init))
        ? new Response('{}', { status: 500 })
        : gate.fetch(input, init),
    { preconnect: () => {} },
  );
  render(
    <Router base="/ui">
      <App fetch={wrapped} clock={clock} />
    </Router>,
  );
  await screen.findByText('Aucune mise à jour proposée.');
  if (failing === isCheck) return { gate, started };
  fireEvent.click(checkButton());
  await screen.findByRole('button', { name: /^Mettre à jour two / });
  return { gate, started };
}

const checkButton = () =>
  screen.getByRole('button', { name: /Vérifier les mises à jour$/ });
const acceptButton = (name: string) =>
  screen.getByRole('button', { name: new RegExp(`^Mettre à jour ${name} `) });
/**
 * Fires the watcher's debounce: the Gateway reloads the Config the UI wrote.
 * `timers` is `pendingTimers` read before the write: the POST is counted when
 * it arrives, and until the write lands there is no debounce to fire.
 */
async function reload(started: TestGateway, timers: number) {
  await waitFor(() =>
    expect(started.platform.pendingTimers).toBeGreaterThan(timers),
  );
  await started.platform.advance(200);
  await started.gateway.settled();
}

/**
 * Whether the row of a package has left the page. A boolean: a failed
 * `toBeNull` on an element prints the whole DOM tree on each retry of `waitFor`.
 */
const gone = (name: string) =>
  document.querySelector(`button[aria-label^="Mettre à jour ${name} "]`) ===
  null;
/**
 * Polls until the row has left. One poll is not enough: the read that follows
 * an accept may still be in flight with the old Config, and a poll that falls
 * during a read joins it.
 */
const pollUntilGone = (polls: Polls, name: string) =>
  waitFor(() => {
    polls.next();
    expect(gone(name)).toBe(true);
  });
const posts = () =>
  gateway?.requests.filter((r) => r.startsWith('POST')).length ?? 0;
const isCheck = (request: Request) =>
  request.url.endsWith('/api/versions/check');
const isAccept = (request: Request) =>
  request.url.includes('/api/versions/npm/');

test('while the check runs no accept answers, and its button shows the spinner, not a label', async () => {
  const clock = createFakeClock();
  const { gate } = await openUpdates(clock);
  holds.matches = isCheck;
  const before = posts();

  fireEvent.click(checkButton());
  // The request is held before the Gateway sees it: the click is what counts.
  await waitFor(() =>
    expect(checkButton().getAttribute('aria-disabled')).toBe('true'),
  );
  expect(acceptButton('one').getAttribute('aria-disabled')).toBe('true');
  expect(acceptButton('two').getAttribute('aria-disabled')).toBe('true');
  expect(spinners().length).toBe(0);

  fireEvent.click(acceptButton('one'));

  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBe(1);
  expect(document.body.textContent).not.toContain('Vérification');
  expect(checkButton().textContent).toContain('Vérifier les mises à jour');

  expect(posts()).toBe(before);
  holds.matches = () => false;
  gate.release();
  await waitFor(() => {
    act(() => clock.advance(clock.minDuration));
    expect(acceptButton('one').hasAttribute('aria-disabled')).toBe(false);
  });
  expect(posts()).toBe(before + 1);
});

test('an accept blocks its own row only, and the second accept does not unblock the first', async () => {
  const polls = fakePolls();
  const { gate, started } = await openUpdates(INSTANT_CLOCK);
  holds.matches = isAccept;
  const before = posts();

  fireEvent.click(acceptButton('one'));
  await waitFor(() =>
    expect(acceptButton('one').getAttribute('aria-disabled')).toBe('true'),
  );
  expect(acceptButton('two').hasAttribute('aria-disabled')).toBe(false);
  expect(checkButton().hasAttribute('aria-disabled')).toBe(false);

  fireEvent.click(acceptButton('two'));
  await waitFor(() =>
    expect(acceptButton('two').getAttribute('aria-disabled')).toBe('true'),
  );

  let timers = started.platform.pendingTimers;
  gate.release('/two');
  await waitFor(() => expect(posts()).toBe(before + 1));
  await reload(started, timers);
  await pollUntilGone(polls, 'two');
  expect(acceptButton('one').getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(acceptButton('one'));
  expect(posts()).toBe(before + 1);

  holds.matches = () => false;
  timers = started.platform.pendingTimers;
  gate.release();
  await waitFor(() => expect(posts()).toBe(before + 2));
  await reload(started, timers);
  await pollUntilGone(polls, 'one');
  expect(posts()).toBe(before + 2);
});

test('an accepted row stays blocked until the reloaded Config stops offering it', async () => {
  const polls = fakePolls();
  const { started } = await openUpdates(INSTANT_CLOCK);
  const before = posts();
  const timers = started.platform.pendingTimers;

  fireEvent.click(acceptButton('one'));
  await waitFor(() => expect(posts()).toBe(before + 1));
  // The write has answered and the watcher waits to reload the Config.
  await waitFor(() =>
    expect(started.platform.pendingTimers).toBeGreaterThan(timers),
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(acceptButton('one').getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(acceptButton('one'));
  expect(posts()).toBe(before + 1);

  await reload(started, timers);
  await pollUntilGone(polls, 'one');
  expect(acceptButton('two').hasAttribute('aria-disabled')).toBe(false);
});

test('an accept the Config does not reload within 10 s shows an error on its row', async () => {
  const clock = createFakeClock();
  const { started } = await openUpdates(clock);
  const before = posts();
  const timers = started.platform.pendingTimers;

  fireEvent.click(acceptButton('one'));
  await waitFor(() => expect(posts()).toBe(before + 1));
  await waitFor(() =>
    expect(started.platform.pendingTimers).toBeGreaterThan(timers),
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  act(() => clock.advance(10_000));

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain("la Config ne s'est pas rechargée");
  expect(alert.closest('li')?.textContent).toContain('one');
}, 15_000);

test('a refused accept shows on its row, and nothing shows at the top of the page', async () => {
  await openUpdates(INSTANT_CLOCK, isAccept);

  fireEvent.click(acceptButton('one'));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Impossible de mettre à jour one.');
  expect(alert.closest('li')?.textContent).toContain('one');
  expect(screen.getAllByRole('alert').length).toBe(1);

  fireEvent.click(
    screen.getByRole('button', { name: "Fermer l'erreur de one" }),
  );
  expect(screen.queryAllByRole('alert').length).toBe(0);
});

test('a refused check shows at the head of the panel, until the next attempt', async () => {
  await openUpdates(INSTANT_CLOCK, isCheck);
  fireEvent.click(checkButton());

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain(
    'Impossible de vérifier les mises à jour.',
  );
  expect(alert.closest('section')?.id).toBe('');
  expect(alert.closest('section')?.getAttribute('aria-labelledby')).toBe(
    'updates-title',
  );
});
