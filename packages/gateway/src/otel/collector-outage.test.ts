import { describe, expect, test } from 'bun:test';
import { createOutageTracker } from './collector-outage.ts';

const target = { endpoint: 'http://127.0.0.1:4318' };
const { endpoint } = target;

function setup() {
  const told: unknown[] = [];
  const outages = createOutageTracker({
    onUnreachable: ({ cause }) => told.push(['unreachable', cause]),
    onReachable: ({ lost }) => told.push(['reachable', lost]),
  });
  return {
    told,
    current: outages.current,
    lines: outages.of('lines'),
    spans: outages.of('spans'),
  };
}

describe('the outage of a collector', () => {
  test('is one for both signals, over when neither fails', () => {
    const { told, current, lines, spans } = setup();
    lines.failed(target, 'connection refused');
    spans.failed(target, 'timeout');
    expect(current()).toEqual({ endpoint, cause: 'timeout' });
    spans.passed(target);
    expect(current()).toEqual({ endpoint, cause: 'connection refused' });
    expect(told).toEqual([['unreachable', 'connection refused']]);
    lines.passed(target);
    expect(current()).toBeUndefined();
    expect(told.slice(1)).toEqual([['reachable', { lines: 0, spans: 0 }]]);
  });

  test('is raised by the spans while the lines pass', () => {
    const { told, current, lines, spans } = setup();
    spans.failed(target, 'HTTP 404');
    lines.passed(target);
    expect(current()).toEqual({ endpoint, cause: 'HTTP 404' });
    expect(told).toEqual([['unreachable', 'HTTP 404']]);
  });

  test('counts the losses of each signal until both are back, then from zero', () => {
    const { told, lines, spans } = setup();
    lines.failed(target, 'timeout');
    lines.lost(3);
    spans.failed(target, 'timeout');
    spans.lost(2);
    // The lines are back first: what they lost is still to be told.
    lines.passed(target);
    spans.passed(target);
    spans.failed(target, 'timeout');
    spans.passed(target);
    expect(told).toEqual([
      ['unreachable', 'timeout'],
      ['reachable', { lines: 3, spans: 2 }],
      ['unreachable', 'timeout'],
      ['reachable', { lines: 0, spans: 0 }],
    ]);
  });

  test('is over without a word once both signals are off', () => {
    const { told, current, lines, spans } = setup();
    lines.failed(target, 'timeout');
    spans.failed(target, 'timeout');
    spans.lost(1);
    lines.off();
    spans.off();
    expect(current()).toBeUndefined();
    expect(told).toHaveLength(1);
    lines.failed(target, 'timeout');
    lines.passed(target);
    expect(told.at(-1)).toEqual(['reachable', { lines: 0, spans: 0 }]);
  });

  test('of a replaced collector is over as soon as the new one takes a send', () => {
    const next = { endpoint: 'http://other:4318' };
    const { told, current, lines, spans } = setup();
    // Refused spans leave nothing to send again: only a call would tell more.
    spans.failed(target, 'HTTP 404');
    spans.lost(1);
    expect(current()?.endpoint).toBe(endpoint);
    lines.passed(next);
    expect(current()).toBeUndefined();
    expect(told.at(-1)).toEqual(['reachable', { lines: 0, spans: 1 }]);
  });
});
