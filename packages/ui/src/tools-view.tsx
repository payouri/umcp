import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from 'react';

const KEY = 'umcp.tools-view';

export const TOOLS_VIEWS = ['list', 'matrix'] as const;
/** How the page of a Profile lays out the tools of a server. */
export type ToolsView = (typeof TOOLS_VIEWS)[number];

export const toToolsView = (value: unknown): ToolsView | undefined =>
  TOOLS_VIEWS.find((view) => view === value);

function savedToolsView(): ToolsView {
  try {
    return toToolsView(localStorage.getItem(KEY)) ?? 'list';
  } catch {
    return 'list';
  }
}

function saveToolsView(view: ToolsView): void {
  try {
    localStorage.setItem(KEY, view);
  } catch {
    // Kept in memory by the provider until the page is reloaded.
  }
}

interface ToolsViewChoice {
  view: ToolsView;
  choose: (view: ToolsView) => void;
}

const ToolsViewContext = createContext<ToolsViewChoice>({
  view: 'list',
  choose: () => {},
});

/** The view chosen for this browser, which the logout keeps like the language. */
export function ToolsViewProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState(savedToolsView);
  const choice = useMemo(
    () => ({
      view,
      choose: (next: ToolsView) => {
        saveToolsView(next);
        setView(next);
      },
    }),
    [view],
  );
  return <ToolsViewContext value={choice}>{children}</ToolsViewContext>;
}

export const useToolsView = () => useContext(ToolsViewContext);
