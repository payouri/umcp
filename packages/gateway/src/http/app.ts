import { OpenAPIHono } from '@hono/zod-openapi';
import {
  type DefaultProfile,
  type Health,
  healthRoute,
  openapiRoute,
  type Prewarm,
  type Problem,
  prewarmRoute,
  type ServerState,
  type StopAll,
  stopAllRoute,
  type Update,
} from '@umcp/contracts';
import type { BackupAdmin } from '../backup/backup.ts';
import type { EntriesAdmin } from '../config/entries.ts';
import type { ProfilesAdmin } from '../config/profiles.ts';
import type { Logger } from '../log/logger.ts';
import type { SecretsAdmin } from '../secrets/admin.ts';
import type { Tokens } from '../tokens/tokens.ts';
import { mountBackupRoutes } from './backup-routes.ts';
import { type GuardEnv, guard } from './guard.ts';
import { mountProfileRoutes } from './profile-routes.ts';
import { mountSecretRoutes } from './secret-routes.ts';
import { mountServerRoutes } from './server-routes.ts';
import {
  mountStateRoutes,
  type ServerControl,
  type ServerInsight,
} from './state-routes.ts';
import { mountTokenRoutes } from './token-routes.ts';
import { mountVersionRoutes, type VersionsControl } from './version-routes.ts';

const FAULTS: ReadonlySet<ServerState> = new Set([
  'failed',
  'config_missing',
  'invalid',
]);

export interface AppOptions {
  port: number;
  tokens: Tokens;
  log: Logger;
  version: string;
  /** Milliseconds since the Gateway started listening. */
  uptimeMs(): number;
  /** False until the Gateway has launched its servers and `/mcp` answers. */
  ready(): boolean;
  /** How the servers are isolated: `cgroup` or `process-group`. */
  isolation: Health['isolation'];
  /** The Config, the memory and the servers, as `/health` reports them. */
  state(): Promise<Pick<Health, 'config' | 'memory' | 'servers'>>;
  /**
   * The `/mcp` handler for the Profile the path names (none on `/mcp`), or
   * undefined while the Gateway is still starting. `token` is the name of the
   * Jeton that made the request.
   */
  mcp(
    request: Request,
    profile: string | undefined,
    token: string,
  ): Promise<Response> | undefined;
  /** Préchauffer and Arrêter tout, for the RAM measurement (spec section 9.9). */
  measure: {
    prewarm(): Promise<Prewarm>;
    stopAll(): Promise<StopAll>;
  };
  /** Drawn at random when the Gateway starts, for `/api/state`. */
  bootId: string;
  /** The Problems of the current state. */
  problems(): Problem[];
  /** What `/api/state` and the errors route add to `/health`. */
  insight: ServerInsight;
  /** The restart and the stop of one server, behind the `/api/servers` routes. */
  control: ServerControl;
  /** The Vault, behind the `/api/secrets` routes. */
  secrets: SecretsAdmin;
  /** The export and the restoration of the Secrets, behind the `/api/backup` routes. */
  backup: BackupAdmin;
  /** The Config file, behind the `/api/servers` routes. */
  entries: EntriesAdmin;
  /** The Profiles, the default Profile and the settings, behind their routes. */
  profiles: ProfilesAdmin;
  /** The Versions par défaut and their updates, behind the `/api/versions` routes. */
  versions: VersionsControl & { updates(): Update[] };
  /** `settings.openapi` of the Config in service: read at each request. */
  openapi(): boolean;
  /** The default Profile of the Config in service, read at each request. */
  defaultProfile(): DefaultProfile | undefined;
}

export function createApp(options: AppOptions): OpenAPIHono<GuardEnv> {
  // An invalid name or body is a 422, as the spec says of every write (section 11.2).
  const app = new OpenAPIHono<GuardEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const errors = result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        }));
        const error = errors.map((e) => `${e.path}: ${e.message}`).join('; ');
        return c.json({ error, errors }, 422);
      }
      return undefined;
    },
  });

  app.use('*', guard(options));

  app.get('/', (c) => c.redirect('/ui/'));

  const mcp = (request: Request, token: string, profile?: string) =>
    options.mcp(request, profile, token) ??
    Promise.resolve(Response.json({ error: 'Starting' }, { status: 503 }));
  app.all('/mcp', (c) => mcp(c.req.raw, c.get('token')));
  app.all('/mcp/', (c) => mcp(c.req.raw, c.get('token')));
  app.all('/mcp/:profile', (c) =>
    mcp(c.req.raw, c.get('token'), c.req.param('profile')),
  );

  // `degraded` while `/mcp` still answers 503, on a Config in error, and on a
  // server that is `failed`, `config_missing` or `invalid` (spec section 9.8).
  // A server that sleeps or is backing off after a crash does not degrade.
  app.openapi(healthRoute, async (c) => {
    const { config, memory, servers } = await options.state();
    const healthy =
      options.ready() &&
      config.state === 'ok' &&
      Object.values(servers).every((server) => !FAULTS.has(server.state));
    return c.json(
      {
        status: healthy ? ('ok' as const) : ('degraded' as const),
        version: options.version,
        uptime_s: Math.floor(options.uptimeMs() / 1000),
        isolation: options.isolation,
        config,
        memory,
        servers,
      },
      200,
    );
  });
  app.openapi(prewarmRoute, async (c) =>
    c.json(await options.measure.prewarm(), 200),
  );
  app.openapi(stopAllRoute, async (c) =>
    c.json(await options.measure.stopAll(), 200),
  );
  mountSecretRoutes(app, options.secrets);
  mountBackupRoutes(app, options.backup);
  mountTokenRoutes(app, options.tokens, options.log);
  mountServerRoutes(app, options.entries);
  mountProfileRoutes(app, options.profiles);
  mountVersionRoutes(app, options.versions);
  mountStateRoutes(app, options);

  // The document covers every route registered above, `/health` and `/api/*`:
  // `/mcp` is a plain handler and is not in it (spec section 11.2).
  app.openAPIRegistry.registerComponent('securitySchemes', 'bearer', {
    type: 'http',
    scheme: 'bearer',
  });
  app.openapi(openapiRoute, (c) =>
    options.openapi()
      ? c.json(
          app.getOpenAPI31Document({
            openapi: '3.1.0',
            info: { title: 'universal-mcp', version: options.version },
          }),
          200,
        )
      : c.json({ error: 'The OpenAPI document is off: settings.openapi' }, 404),
  );
  return app;
}
