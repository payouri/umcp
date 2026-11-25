import { describe, expect, test } from 'bun:test';
import {
  ConfigFileError,
  EntryChangedError,
  EntryExistsError,
  EntryNotFoundError,
  InvalidEntryError,
  PreconditionRequiredError,
} from '../config/entries.ts';
import { attempt, refusal } from './refusal.ts';

describe('refusal', () => {
  test.each([
    [new EntryNotFoundError('x'), 404],
    [new EntryChangedError('x'), 412],
    [new PreconditionRequiredError('x'), 428],
    [new EntryExistsError('x'), 409],
    [new ConfigFileError('x'), 409],
  ] as const)('maps %p to %p', async (error, status) => {
    const answer = refusal(error) ?? new Response(null, { status: 500 });
    expect(answer.status).toBe(status);
    expect(await answer.json()).toEqual({ error: error.message });
  });

  test('maps an invalid entry to 422 with its errors', async () => {
    const errors = [{ path: 'a', message: 'bad' }] as never;
    const answer =
      refusal(new InvalidEntryError(errors)) ??
      new Response(null, { status: 500 });
    expect(answer.status).toBe(422);
    expect(((await answer.json()) as { errors: unknown }).errors).toEqual(
      errors,
    );
  });

  test('leaves unknown errors alone', () => {
    expect(refusal(new Error('boom'))).toBeUndefined();
  });

  test('attempt answers a refusal and rethrows anything else', async () => {
    const refused = (await attempt(() =>
      Promise.reject(new EntryNotFoundError('x')),
    )) as unknown as Response;
    expect(refused.status).toBe(404);
    const thrown = await attempt(() => Promise.reject(new Error('boom'))).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(thrown).toBeInstanceOf(Error);
  });
});
