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
