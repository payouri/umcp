/** Attributs ARIA d'un champ en erreur. Le seul endroit où vit la convention. */
export type FieldState = {
  'aria-invalid'?: true;
  'aria-describedby'?: string;
};

export function errorProps(errorId: string, invalid: boolean): FieldState {
  return invalid ? { 'aria-invalid': true, 'aria-describedby': errorId } : {};
}
