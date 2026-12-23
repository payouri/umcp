import { useTexts } from '../../i18n/context.tsx';

/**
 * What a screen reader hears for a control that works. It sits next to the
 * control and out of the layout, so nothing around the control moves.
 */
function PendingStatus() {
  const t = useTexts();
  return <output className="sr-only">{t.common.pending}</output>;
}

export { PendingStatus };
