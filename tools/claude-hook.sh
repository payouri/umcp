#!/bin/sh
# Starts tools/claude-hook.ts with the Bun of ~/.bun/bin, from the project
# root so that Bun never reads a bunfig.toml from the session's directory.
# Claude Code only reports exit 2 to the model, so a Bun that cannot start
# (missing, too old) exits 2 here as well.
cd "$(dirname "$0")/.." || exit 2
PATH="$HOME/.bun/bin:$PATH"
export PATH
bun tools/claude-hook.ts "$@"
status=$?
if [ "$status" -ne 0 ] && [ "$status" -ne 2 ]; then
  echo "claude-hook: bun exited $status before the hook could answer (expected Bun 1.5.0 in ~/.bun/bin)" >&2
  exit 2
fi
exit "$status"
