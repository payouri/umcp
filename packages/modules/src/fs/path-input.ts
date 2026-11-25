import { z } from 'zod';

const isDotSegment = (segment: string): boolean => {
  const decoded = segment.replace(/%2e/gi, '.');
  return decoded === '.' || decoded === '..';
};

// new URL() resolves `.` and `..` (also as %2E) after encoding, so the
// request would leave /fs/<drive>/... for any path of the API host.
export const driveIdInput = z
  .string()
  .min(1)
  .refine((id) => !isDotSegment(id), 'driveId must not be "." or ".."');

export const directoryPathInput = z
  .string()
  .refine(
    (path) => !path.split(/[/\\]/).some(isDotSegment),
    'path must not contain "." or ".." segments',
  );
