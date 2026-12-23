import { GlobalRegistrator } from '@happy-dom/global-registrator';

// The Gateway runs in this process, and age-encryption pipes Bun's own
// streams: happy-dom's replacements are not accepted by `pipeThrough`.
const streams = {
  ReadableStream,
  WritableStream,
  TransformStream,
  ByteLengthQueuingStrategy,
  CountQueuingStrategy,
};

GlobalRegistrator.register({ url: 'http://127.0.0.1:7337/ui/' });

Object.assign(globalThis, streams);

// TanStack Query decides once, as it loads, whether it runs on a server: with
// no `window` yet it never arms a poll. It loads after happy-dom.
const { installQueryTimers } = await import('./polls.ts');
installQueryTimers();

// Radix's Select leans on three DOM methods happy-dom does not implement.
for (const [name, polyfill] of [
  ['hasPointerCapture', () => false],
  ['setPointerCapture', () => {}],
  ['releasePointerCapture', () => {}],
  ['scrollIntoView', () => {}],
] as const) {
  if (!(name in Element.prototype)) {
    Object.defineProperty(Element.prototype, name, { value: polyfill });
  }
}

// The tests read the French texts. Those about the language choose their own.
const { browserLanguages } = await import('./language.ts');
browserLanguages('fr-FR');
