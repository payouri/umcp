import { render } from '@testing-library/react';
import { Router } from 'wouter';
import { App } from '../src/app.tsx';
import { INSTANT_CLOCK } from './clock.ts';
import { urlOf } from './fetch-input.ts';
import { startGateway, TOKEN } from './gateway.ts';

interface Options {
  /** Profiles, settings: what the Config holds besides `mcpServers`. */
  config?: Record<string, unknown>;
  /** Replaces the Gateway's answer to the requests it returns one for. */
  answer?: (
    request: Request,
  ) => Response | undefined | Promise<Response | undefined>;
  loggedIn?: boolean;
  /** The state of the history entry, which a reload keeps. */
  state?: unknown;
}

/** Starts a Gateway and opens the app at `path`, the way a tab does. */
export async function openApp(
  path: string,
  entries: Record<string, unknown>,
  {
    config,
    answer = () => undefined,
    loggedIn = true,
    state = null,
  }: Options = {},
) {
  const gateway = await startGateway(entries, undefined, { config });
  if (loggedIn) localStorage.setItem('umcp.token', TOKEN);
  history.replaceState(state, '', `/ui${path}`);
  const wrapped = async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ) => {
    const request = new Request(new URL(urlOf(input), 'http://x'), init);
    return (await answer(request)) ?? gateway.fetch(input, init);
  };
  render(
    <Router base="/ui">
      <App
        fetch={Object.assign(wrapped, { preconnect: () => {} })}
        clock={INSTANT_CLOCK}
      />
    </Router>,
  );
  return gateway;
}
