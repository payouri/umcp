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

/** Les ids des textes sous un champ, d'après le sien. */
export function messageIds(fieldId: string) {
  return { errorId: `${fieldId}-error`, helpId: `${fieldId}-help` };
}

/** `errorProps` pour un champ suivi d'un `FieldMessage`. */
export function messageProps(
  fieldId: string,
  error: string | undefined,
): FieldState {
  const { errorId, helpId } = messageIds(fieldId);
  return errorProps(errorId, error !== undefined, helpId);
}
