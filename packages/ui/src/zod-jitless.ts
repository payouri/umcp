import { z } from 'zod';

// The page's CSP has no 'unsafe-eval', and zod's probe for it (new Function)
// logs a violation on every load. Jitless makes zod skip the probe. This is
// a module of its own so that it runs before any schema is built: the
// contracts build theirs when they are imported, and the probe runs then.
z.config({ jitless: true });
