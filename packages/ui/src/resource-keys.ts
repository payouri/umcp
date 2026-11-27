/**
 * The keys of the resources that several components share. Two actions block
 * each other only when their keys are equal, so each key is built here and
 * nowhere else.
 */
export const secretResource = (name: string) => `secret:${name}`;
export const tokenResource = (name: string) => `token:${name}`;
export const serverResource = (name: string) => `server:${name}`;
