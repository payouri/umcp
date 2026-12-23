/**
 * Runs the `popstate` listeners the way Chrome does: in the order they were
 * added, `capture` or not, with room for React to render between two of them.
 * happy-dom runs the `capture` ones first, and all of them in one go. Returns
 * the way back.
 */
export function chromePopstate(): () => void {
  const listeners: EventListenerOrEventListenerObject[] = [];
  const addToWindow = window.addEventListener.bind(window);
  const removeFromWindow = window.removeEventListener.bind(window);
  const add: typeof window.addEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) => {
    if (type === 'popstate') listeners.push(listener);
    else addToWindow(type, listener, options);
  };
  const remove: typeof window.removeEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ) => {
    if (type !== 'popstate') {
      removeFromWindow(type, listener, options);
    } else if (listeners.includes(listener)) {
      listeners.splice(listeners.indexOf(listener), 1);
    }
  };
  const run = async (event: Event) => {
    for (const listener of listeners.slice()) {
      if (!listeners.includes(listener)) continue;
      if (typeof listener === 'function') listener.call(window, event);
      else listener.handleEvent(event);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const dispatch = (event: Event) => {
    void run(event);
  };
  addToWindow('popstate', dispatch);
  window.addEventListener = add;
  window.removeEventListener = remove;
  return () => {
    removeFromWindow('popstate', dispatch);
    window.addEventListener = addToWindow;
    window.removeEventListener = removeFromWindow;
  };
}
