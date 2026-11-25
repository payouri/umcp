import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  type DefaultProfile,
  type Health,
  type InFlightCall,
  type Problem,
  type RuntimeErrors,
  restartServerRoute,
  type ServerState,
  type StateServer,
  serverErrorsRoute,
  stateRoute,
  stopServerRoute,
  type Update,
} from '@umcp/contracts';
import type { GuardEnv } from './guard.ts';

export interface ServerControl {
  /** Undefined when no launchable server has this name. */
  restart(name: string): ServerState | undefined;
  stop(name: string): Promise<ServerState | undefined>;
}

/** What the Gateway knows of a server beyond `/health`, for `/api/state` and its errors. */
export interface ServerInsight {
  lastErrorSeq(name: string): number;
  lastErrorAt(name: string): string | undefined;
  /** Undefined when no entry has this name. */
  errors(name: string, since: number | undefined): RuntimeErrors | undefined;
  calls(name: string): InFlightCall[];
  snapshot(name: string): StateServer['snapshot'];
}

/** The state the UI polls and the actions on one server (spec section 11.2). */
export function mountStateRoutes(
  app: OpenAPIHono<GuardEnv>,
  options: {
    bootId: string;
    problems(): Problem[];
    state(): Promise<Pick<Health, 'config' | 'memory' | 'servers'>>;
    control: ServerControl;
    versions: { updates(): Update[] };
    insight: ServerInsight;
    /** The default Profile of the Config in service, when it sets one. */
    defaultProfile(): DefaultProfile | undefined;
  },
): void {
  app.openapi(stateRoute, async (c) => {
    const { config, servers } = await options.state();
    const defaultProfile = options.defaultProfile();
    return c.json(
      {
        boot_id: options.bootId,
        config,
        ...(defaultProfile !== undefined && {
          default_profile: defaultProfile,
        }),
        problems: options.problems(),
        updates: options.versions.updates(),
        servers: Object.fromEntries(
          Object.entries(servers).map(([name, server]) => {
            const { insight } = options;
            const lastErrorAt = insight.lastErrorAt(name);
            const snapshot = insight.snapshot(name);
            return [
              name,
              {
                ...server,
                last_error_seq: insight.lastErrorSeq(name),
                ...(lastErrorAt !== undefined && {
                  last_error_at: lastErrorAt,
                }),
                ...(snapshot !== undefined && { snapshot }),
                calls: insight.calls(name),
              },
            ];
          }),
        ),
      },
      200,
    );
  });

  app.openapi(serverErrorsRoute, (c) => {
    const { name } = c.req.valid('param');
    const found = options.insight.errors(name, c.req.valid('query').since);
    return found === undefined
      ? c.json({ error: `No server named ${name}` }, 404)
      : c.json(found, 200);
  });

  app.openapi(restartServerRoute, (c) => {
    const { name } = c.req.valid('param');
    const state = options.control.restart(name);
    return state === undefined
      ? c.json({ error: `No server named ${name}` }, 404)
      : c.json({ state }, 200);
  });

  app.openapi(stopServerRoute, async (c) => {
    const { name } = c.req.valid('param');
    const state = await options.control.stop(name);
    return state === undefined
      ? c.json({ error: `No server named ${name}` }, 404)
      : c.json({ state }, 200);
  });
}
