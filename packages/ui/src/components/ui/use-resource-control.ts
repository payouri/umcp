import { useResourceScope } from '../../action.tsx';

/**
 * What every control inside a `ResourceScope` shares: the attributes that say
 * the resource is blocked or pending, and `guard`, which wraps an event
 * handler so it does nothing while the resource is blocked. `onBlocked` runs
 * in its place, for a control that must also cancel the native event. With
 * neither, `guard` returns `undefined`, so a control without a handler stays
 * without one.
 */
export function useResourceControl() {
  const { blocked, pending } = useResourceScope();
  return {
    blocked,
    pending,
    attrs: {
      'aria-disabled': blocked ? true : undefined,
      'data-pending': pending ? '' : undefined,
    },
    guard: <Args extends unknown[]>(
      handler: ((...args: Args) => void) | undefined,
      onBlocked?: (...args: Args) => void,
    ) =>
      handler === undefined && onBlocked === undefined
        ? undefined
        : (...args: Args) => {
            if (blocked) onBlocked?.(...args);
            else handler?.(...args);
          },
  };
}
