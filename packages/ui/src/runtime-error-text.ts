import type { RuntimeError } from '@umcp/contracts';

/**
 * How a Runtime error reads: the known codes of a Module name the Module, any
 * other notification shows the text the server sent.
 */
export function describeRuntimeError({ alert, message }: RuntimeError): string {
  if (alert === undefined) return message;
  const { module, reason, tool } = alert;
  switch (reason) {
    case 'auth_rejected':
      return `Module ${module} : l'API a refusé la clé (401)`;
    case 'unreachable':
      return `Module ${module} : l'API est injoignable`;
    case 'upstream_error':
      return `Module ${module} : l'API a répondu par une erreur serveur (5xx)`;
    case 'contract_mismatch':
      return `Module ${module} : la réponse de l'API ne suit plus le contrat${tool === undefined ? '' : ` (tool ${tool})`}`;
  }
}
