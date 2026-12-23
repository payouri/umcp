const CHUNK = 0x8000;

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  }
  return btoa(binary);
}

const FILENAME = /filename="([^"]+)"/;

/** The name the Gateway gave the export, or a plain one when it gave none. */
export function exportFilename(contentDisposition: string | null): string {
  return FILENAME.exec(contentDisposition ?? '')?.[1] ?? 'umcp-secrets.age';
}

/** Hands a file to the browser's download. */
export function saveFile(file: Blob, filename: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

type Count = 'none' | 'one' | 'many';

const countOf = (count: number): Count =>
  count === 0 ? 'none' : count === 1 ? 'one' : 'many';

/** One whole sentence per case, so that each one translates on its own. */
const SUMMARIES: Record<
  Count,
  Record<Count, (written: number, kept: number) => string>
> = {
  none: {
    none: () => 'Aucun Secret écrit, aucun gardé.',
    one: () => 'Aucun Secret écrit, 1 gardé tel quel.',
    many: (_, kept) => `Aucun Secret écrit, ${kept} gardés tels quels.`,
  },
  one: {
    none: () => '1 Secret écrit, aucun gardé.',
    one: () => '1 Secret écrit, 1 gardé tel quel.',
    many: (_, kept) => `1 Secret écrit, ${kept} gardés tels quels.`,
  },
  many: {
    none: (written) => `${written} Secrets écrits, aucun gardé.`,
    one: (written) => `${written} Secrets écrits, 1 gardé tel quel.`,
    many: (written, kept) =>
      `${written} Secrets écrits, ${kept} gardés tels quels.`,
  },
};

/** What a restore did with the Secrets of the file. */
export const restoreSummary = (written: number, kept: number): string =>
  SUMMARIES[countOf(written)][countOf(kept)](written, kept);
