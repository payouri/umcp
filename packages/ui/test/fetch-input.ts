/** The URL a fetch was called with, whether it got a string, a URL or a Request. */
export function urlOf(input: Parameters<typeof fetch>[0]): string {
  return input instanceof Request ? input.url : input.toString();
}
