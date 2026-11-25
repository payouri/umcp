export const LOG_TEXT_MAX_BYTES = 4096;

const MARK = '…[truncated]';

export function truncateBytes(
  text: string,
  limit: number = LOG_TEXT_MAX_BYTES,
): string {
  if (Buffer.byteLength(text) <= limit) return text;
  const room = limit - Buffer.byteLength(MARK);
  const head = Buffer.from(text).subarray(0, room).toString('utf8');
  // A cut inside a character leaves a replacement character at the end.
  return `${head.replace(/�$/, '')}${MARK}`;
}
