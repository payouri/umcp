import type { states as french } from '../fr/states.ts';

export const states: typeof french = {
  server: {
    sleeping: 'Asleep',
    starting: 'Starting',
    running: 'Running',
    stopping: 'Stopping',
    crashed: 'Crashed',
    failed: 'Failed',
    config_missing: 'Missing config',
    invalid: 'Invalid',
    disabled: 'Disabled',
  },
  level: {
    error: 'error',
    critical: 'critical',
    alert: 'alert',
    emergency: 'emergency',
  },
  justNow: 'just now',
  secondsAgo: (count) => `${count} s ago`,
  minutesAgo: (count) => `${count} min ago`,
  hoursAgo: (count) => `${count} h ago`,
  daysAgo: (count) => `${count} d ago`,
};
