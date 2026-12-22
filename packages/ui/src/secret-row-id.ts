/**
 * The id of a Secret's row on `/secrets`, where a Secret Problem leads. It
 * lives apart from the page, which imports the banner through the Shell.
 */
export const secretRowId = (name: string) => `secret-${name}`;
