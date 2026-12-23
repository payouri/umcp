/** What `navigator.languages` answers: the simulated browser is in `en-US`. */
export function browserLanguages(...languages: string[]): void {
  Object.defineProperty(navigator, 'languages', {
    configurable: true,
    get: () => languages,
  });
}
