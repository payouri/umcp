/**
 * What a screen reader hears for a control that works. It sits next to the
 * control and out of the layout, so nothing around the control moves.
 */
function PendingStatus() {
  return <output className="sr-only">En cours</output>;
}

export { PendingStatus };
