// The script and the sheet of the bundle: live mode adds its own script from
// another origin, which a rebuild leaves alone.
const ASSETS =
  'script[type="module"][src^="/"], link[rel="stylesheet"][href^="/"]';

function assets(page: Document): string {
  return Array.from(
    page.querySelectorAll(ASSETS),
    (asset) => asset.getAttribute('src') ?? asset.getAttribute('href'),
  ).join(' ');
}

export async function reloadOnNewBundle({
  current,
  fetchPage,
  reload,
}: {
  current: Document;
  fetchPage: () => Promise<Response>;
  reload: () => void;
}): Promise<void> {
  let html: string;
  try {
    const response = await fetchPage();
    if (!response.ok) return;
    html = await response.text();
  } catch {
    // `bun run dev` stops the Gateway while it builds.
    return;
  }
  const served = new DOMParser().parseFromString(html, 'text/html');
  if (assets(served) !== assets(current)) reload();
}
