/**
 * The pending look shared by every control inside a `ResourceScope`. Each
 * control sets `data-pending` while the action shows as pending, and
 * `data-working` on the one whose action runs: that one pulses instead of
 * dimming.
 */
export const PENDING_DIM = 'data-pending:not-data-working:opacity-50';

export const PENDING_PULSE =
  'data-working:animate-[pending-pulse_1.2s_ease-in-out_infinite] data-working:motion-reduce:animate-none data-working:motion-reduce:opacity-30';
