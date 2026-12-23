import type { z } from 'zod';
import { callTrace } from '../trace.ts';

/** The four codes that every Module shares and that raise an alert (spec 12.3). */
export type CommonReason =
  | 'unreachable'
  | 'auth_rejected'
  | 'upstream_error'
  | 'contract_mismatch';

/** What a Module tells its Gateway: `tool` is only set for `contract_mismatch`. */
export interface Alert {
  module: string;
  reason: CommonReason;
  tool?: string;
}

/** A failed call, ready to become an `isError` result. `reason` is the code the Session sees. */
export class ToolFailure extends Error {
  constructor(
    readonly reason: string,
    message: string,
  ) {
    super(message);
  }
}

export interface HttpClientConfig {
  module: string;
  /** No trailing slash needed. */
  baseUrl: string;
  /** Header name and its value, read by the Module from its own variable. */
  auth: { header: string; value: string };
  /** The business code carried by the body of a 4xx, when it has one. */
  extractCode: (body: unknown) => string | undefined;
  /** Called once per alert, before the failure is thrown. */
  alert: (alert: Alert, message: string) => Promise<void>;
  /** 15 s by default. */
  timeoutMs?: number;
}

export interface HttpCall<T> {
  /** The tool on whose behalf the call runs, named in a `contract_mismatch`. */
  tool: string;
  method: 'GET' | 'POST';
  /** Starts with `/`, already encoded. */
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  /** Tolerant: declares the fields the Module reads and nothing more. */
  schema: z.ZodType<T>;
}

export interface HttpClient {
  request<T>(call: HttpCall<T>): Promise<T>;
}

export const DEFAULT_TIMEOUT_MS = 15_000;

/** The one helper that calls an API and classes the outcome. It never retries. */
export function createHttpClient(config: HttpClientConfig): HttpClient {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const base = config.baseUrl.replace(/\/+$/, '');

  async function fail(
    reason: CommonReason,
    message: string,
    tool?: string,
  ): Promise<never> {
    const alert: Alert =
      tool === undefined
        ? { module: config.module, reason }
        : { module: config.module, reason, tool };
    await config.alert(alert, message);
    throw new ToolFailure(reason, message);
  }

  return {
    async request<T>(call: HttpCall<T>): Promise<T> {
      const url = new URL(`${base}${call.path}`);
      for (const [key, value] of Object.entries(call.query ?? {})) {
        url.searchParams.set(key, value);
      }
      const headers: Record<string, string> = {
        ...callTrace(),
        accept: 'application/json',
        [config.auth.header]: config.auth.value,
      };
      if (call.body !== undefined) headers['content-type'] = 'application/json';

      let response: Response;
      let text: string;
      try {
        response = await fetch(url, {
          method: call.method,
          headers,
          body: call.body === undefined ? undefined : JSON.stringify(call.body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        text = await response.text();
      } catch (error) {
        // Never echo error.message: a URL or a header could end up in it.
        const cause =
          error instanceof Error && error.name === 'TimeoutError'
            ? `no answer within ${timeoutMs} ms`
            : 'network error';
        return fail(
          'unreachable',
          `${config.module} API unreachable: ${cause}`,
        );
      }

      const { status } = response;
      if (status === 401) {
        return fail('auth_rejected', `${config.module} API rejected the key`);
      }
      if (status >= 500) {
        return fail(
          'upstream_error',
          `${config.module} API failed with HTTP ${status}`,
        );
      }
      const body = parseJson(text);
      if (status >= 400) {
        const code = config.extractCode(body) ?? `http_${status}`;
        throw new ToolFailure(code, businessMessage(code, body));
      }
      if (status < 200 || status >= 300) {
        return fail(
          'contract_mismatch',
          `${call.tool}: unexpected HTTP ${status}`,
          call.tool,
        );
      }

      const parsed = call.schema.safeParse(body);
      if (!parsed.success) {
        const path = parsed.error.issues[0]?.path.join('.') ?? '';
        return fail(
          'contract_mismatch',
          `${call.tool}: the response does not match the expected schema at ${path === '' ? '(root)' : path}`,
          call.tool,
        );
      }
      return parsed.data;
    },
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function businessMessage(code: string, body: unknown): string {
  if (typeof body === 'object' && body !== null && 'message' in body) {
    const { message } = body;
    if (typeof message === 'string' && message !== '') {
      return `${code}: ${message}`;
    }
  }
  return code;
}
