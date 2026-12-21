import { fireEvent, screen } from '@testing-library/react';

/** The button that folds and unfolds the entry on a server's page. */
export const entryToggle = () =>
  screen.getByRole('button', { name: /^(Modifier|Replier) l’entrée$/ });

/** The entry is folded on the detail page: unfolds it unless the state opened it. */
export async function openEntry() {
  const toggle = await screen.findByRole('button', {
    name: /^(Modifier|Replier) l’entrée$/,
  });
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
}
