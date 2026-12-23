import { type Exposure, isExposed, type ToolEntry } from './profiles-model.ts';

/** The filter over a server's tools: all of them, or by the state the draft gives. */
export type ToolFilter = 'all' | 'visible' | 'hidden' | 'changed';

/** What a search and a filter keep of a server's tools. */
export interface ToolView {
  query: string;
  filter: ToolFilter;
}

/** The view that keeps every tool. */
export const NO_SEARCH: ToolView = { query: '', filter: 'all' };

/**
 * The tools the view keeps. The search ignores case and looks at the exposed
 * name, the original name and the description. « Modifiés » keeps the tools
 * whose state in the draft differs from the saved Profile (`saved`).
 */
export function filterTools(
  server: string,
  tools: readonly ToolEntry[],
  view: ToolView,
  exposure: Exposure,
  saved: Exposure,
): ToolEntry[] {
  const needle = view.query.trim().toLowerCase();
  return tools.filter(({ tool, exposed, description }) => {
    if (
      needle !== '' &&
      ![exposed, tool, description ?? ''].some((text) =>
        text.toLowerCase().includes(needle),
      )
    ) {
      return false;
    }
    const shown = isExposed(exposure, server, exposed);
    if (view.filter === 'visible') return shown;
    if (view.filter === 'hidden') return !shown;
    if (view.filter === 'changed') {
      return shown !== isExposed(saved, server, exposed);
    }
    return true;
  });
}
