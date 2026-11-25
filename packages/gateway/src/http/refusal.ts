import {
  ConfigFileError,
  EntryChangedError,
  EntryExistsError,
  EntryNotFoundError,
  InvalidEntryError,
  PreconditionRequiredError,
} from '../config/entries.ts';

/** An operation's refusals, as the statuses of the contract. Anything else is a 500. */
export function refusal(error: unknown): Response | undefined {
  const message = error instanceof Error ? error.message : String(error);
  const answer = (status: number) =>
    Response.json({ error: message }, { status });
  if (error instanceof InvalidEntryError) {
    return Response.json(
      { error: message, errors: error.errors },
      { status: 422 },
    );
  }
  if (error instanceof EntryNotFoundError) return answer(404);
  if (error instanceof EntryChangedError) return answer(412);
  if (error instanceof PreconditionRequiredError) return answer(428);
  if (error instanceof EntryExistsError || error instanceof ConfigFileError) {
    return answer(409);
  }
  return undefined;
}

/**
 * Runs a handler body and answers its refusals. Each route declares its own
 * subset of statuses, so the typed handler return cannot follow the shared
 * refusals and is cast here.
 */
export async function attempt(work: () => Promise<Response>): Promise<never> {
  try {
    return (await work()) as never;
  } catch (error) {
    const refused = refusal(error);
    if (refused === undefined) throw error;
    return refused as never;
  }
}
