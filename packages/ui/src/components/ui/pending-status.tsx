/**
 * What a screen reader hears for a control that works. It sits next to the
 * control and out of the layout, so nothing around the control moves.
 */
function PendingStatus() {
  return (
    <span role="status" className="sr-only">
      En cours
    </span>
  );
}

export { PendingStatus };
