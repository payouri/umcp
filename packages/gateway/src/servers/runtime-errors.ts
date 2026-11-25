import {
  type ModuleAlert,
  ModuleAlertSchema,
  type RuntimeError,
  RuntimeErrorLevelSchema,
} from '@umcp/contracts';

/** How many Runtime errors a server keeps (spec section 11.1). */
export const MAX_RUNTIME_ERRORS = 50;

/** What a `notifications/message` carries, before it gets a sequence and a date. */
export interface RuntimeErrorInput {
  level: string;
  logger?: string;
  data: unknown;
}

/** The Runtime errors of one server: in memory, numbered, the oldest dropped first. */
export interface RuntimeErrorLog {
  /** Keeps the notification when its level is `error` or worse; returns it, or undefined when it is not one. */
  record(input: RuntimeErrorInput): RuntimeError | undefined;
  /** Those with a sequence above `after`, oldest first. */
  since(after?: number): RuntimeError[];
  /** The sequence of the last one: 0 while there is none. */
  readonly lastSeq: number;
  readonly last: RuntimeError | undefined;
}

export function createRuntimeErrorLog(options: {
  now(): number;
  mask(text: string): string;
}): RuntimeErrorLog {
  const kept: RuntimeError[] = [];
  let lastSeq = 0;
  return {
    record({ level, logger, data }) {
      const parsedLevel = RuntimeErrorLevelSchema.safeParse(level);
      if (!parsedLevel.success) return undefined;
      const parsedAlert = ModuleAlertSchema.safeParse(data).data;
      const alert: ModuleAlert | undefined =
        parsedAlert === undefined
          ? undefined
          : {
              ...parsedAlert,
              module: options.mask(parsedAlert.module),
              ...(parsedAlert.tool !== undefined && {
                tool: options.mask(parsedAlert.tool),
              }),
            };
      const text = typeof data === 'string' ? data : JSON.stringify(data);
      lastSeq += 1;
      const error: RuntimeError = {
        seq: lastSeq,
        at: new Date(options.now()).toISOString(),
        level: parsedLevel.data,
        ...(logger !== undefined && { logger: options.mask(logger) }),
        message: options.mask(text ?? ''),
        ...(alert !== undefined && { alert }),
      };
      kept.push(error);
      if (kept.length > MAX_RUNTIME_ERRORS) kept.shift();
      return error;
    },
    since: (after = 0) => kept.filter(({ seq }) => seq > after),
    get lastSeq() {
      return lastSeq;
    },
    get last() {
      return kept.at(-1);
    },
  };
}
