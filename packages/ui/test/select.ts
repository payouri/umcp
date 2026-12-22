import { fireEvent, screen, waitFor, within } from '@testing-library/react';

/** Opens the list the way a pointer does, then picks the option by its name. */
export async function chooseOption(
  combobox: HTMLElement,
  name: string | RegExp,
) {
  fireEvent.pointerDown(combobox, {
    button: 0,
    ctrlKey: false,
    pointerType: 'mouse',
  });
  const list = await screen.findByRole('listbox');
  const option = within(list).getByRole('option', { name });
  fireEvent.click(option);
  await waitFor(() => {
    if (screen.queryByRole('listbox') !== null) throw new Error('still open');
  });
}
