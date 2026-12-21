// Plugin oxlint de la regle umcp/no-mock-module, branche dans .oxlintrc.json.
// oxlint charge un plugin par son export par defaut.

const message =
  'mock.module est interdit : bun test lance tous les fichiers dans un seul process, donc un faux pose ainsi fuit dans les autres fichiers. Utiliser le faux de packages/platform/src/fake. Une exception ajoutee dans la config ne passera pas la revue.';

type Node = { type: string };
type CallExpression = Node & {
  callee: Node & { property?: Node & { name?: string } };
};
type Context = {
  report: (diagnostic: { node: Node; message: string }) => void;
};

// Tout appel `<objet>.module(...)` est refuse, quel que soit le nom de
// l'objet : un alias de `mock` ou un import en espace de noms y echappe sinon.
const noMockModule = {
  meta: { type: 'problem' },
  create: (context: Context) => ({
    CallExpression(node: CallExpression) {
      const { callee } = node;
      if (
        callee.type === 'MemberExpression' &&
        callee.property?.type === 'Identifier' &&
        callee.property.name === 'module'
      ) {
        context.report({ node, message });
      }
    },
  }),
};

export default {
  meta: { name: 'umcp' },
  rules: { 'no-mock-module': noMockModule },
};
