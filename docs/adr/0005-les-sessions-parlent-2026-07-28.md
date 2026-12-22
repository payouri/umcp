# Les Sessions parlent `2026-07-28` au minimum

Le Gateway ne sert aux Sessions que la révision `2026-07-28` du protocole. Un `initialize` en `2025-11-25` reçoit HTTP 400 et l'erreur `-32022`, avec `data.supported: ["2026-07-28"]`, et une ligne `warn` part au journal. Le Gateway passe pour cela `legacy: 'reject'` à `createMcpHandler`.

La règle ne vaut que du côté des Sessions. Le Gateway continue de parler `2025-11-25` à un Serveur agrégé qui ne connaît que cette révision (`docs/spec.md`, section 5.2).

## Pourquoi

`createMcpHandler` sert une Session `2025-11-25` sans état, avec un `Server` neuf à chaque POST. Or une telle Session envoie son `notifications/cancelled` dans un POST à part : l'annulation arrive sur une instance qui ne connaît pas l'appel, et elle se perd. L'appel court jusqu'à sa réponse ou jusqu'au `callTimeout`, ce que le spec interdit (section 5.5).

Le sans-état casse aussi le reste de ce que le spec promet à ces Sessions :

- aucun `list_changed`, puisque le GET répond 405 (section 5.4) ;
- aucun `Mcp-Session-Id`, donc rien à purger sur inactivité (section 5.2) ;
- le relais d'elicitation prévu en V1.2 (section 5.6) demanderait lui aussi un état.

Pour tenir ces promesses, il aurait fallu écrire notre propre transport par session à côté de `createMcpHandler`, avec la purge, le `DELETE` et le flux GET. Refuser `2025-11-25` règle les quatre écarts d'un coup, et Claude Code, le client visé, négocie `2026-07-28` depuis 2.1.274.

## Options écartées

| Option | Motif |
|---|---|
| Garder le service sans état de `2025-11-25` | Les annulations se perdent, et les Sessions n'entendent jamais `list_changed`. |
| Un transport à état pour `2025-11-25`, écrit à côté du SDK | Du code à nous pour la purge, le `DELETE` et le flux GET, au seul profit de clients qui ne sont pas la cible. |

## Conséquences

- Cursor, VS Code avec Copilot, et Codex dans sa configuration par défaut ne peuvent plus se brancher. Codex passe en activant sa feature `mcp_2026_07_28`. MCP Inspector et `mcp-remote` passent dans leur mode `auto`.
- Une annulation venue d'une Session vaut maintenant pour toutes les Sessions.
- `2026-07-28` n'a plus de `logging/setLevel` : une Session donne son niveau dans le `_meta` de chaque requête. La règle « un `logging/setLevel` d'une Session n'est jamais transmis » n'a donc plus d'objet, et le spec la retire.
- Les tests ouvrent leurs Sessions en `versionNegotiation: { mode: { pin: '2026-07-28' } }`, sans `auto` : un repli discret sur `initialize` ne peut plus masquer un écart.
