/** Attributs ARIA d'un champ en erreur. Le seul endroit où vit la convention. */
export type FieldState = {
  'aria-invalid'?: true;
  'aria-describedby'?: string;
};

/** `helpId` décrit le champ tant qu'il est valide : une aide, un compteur. */
export function errorProps(
  errorId: string,
  invalid: boolean,
  helpId?: string,
): FieldState {
  if (invalid) return { 'aria-invalid': true, 'aria-describedby': errorId };
  return helpId === undefined ? {} : { 'aria-describedby': helpId };
}
