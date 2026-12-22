#!/usr/bin/env python3
"""Mesure les tokens qu'un Agent dépense sur des tâches réelles, par l'entrée MCP du Gateway.

Lancer avec :  python3 -I tools/measure/tokens.py --tasks tools/measure/tokens-tasks.json \\
                   --json ~/bench-tokens.jsonl
Puis :         python3 -I tools/measure/tokens.py --summarize ~/bench-tokens.jsonl

Ce que fait le script, pour chaque tâche du fichier --tasks :
  1. Un run témoin : le même prompt et les mêmes outils intégrés, sans MCP. Le script
     l'arrête à la première réponse de l'API, dont le contexte sert de zéro.
  2. --runs runs de la variante choisie (aujourd'hui `mcp` : la seule entrée umcp, avec
     ToolSearch et les tools `mcp__umcp__*`). Chaque run part d'un dossier vide, sans les
     réglages ni les hooks de l'utilisateur (`--setting-sources ""`), en
     `claude -p --output-format stream-json`.
  3. Le contexte d'un appel à l'API vaut input + cache_creation + cache_read. Ce qu'un appel
     ajoute au suivant, moins la sortie du modèle, vient des résultats des tools que le
     premier a appelés. Ce surplus est réparti entre ces résultats au prorata de leur taille
     en caractères, puis classé :
       - `schemas` : résultats de ToolSearch, c'est-à-dire les schémas chargés en cours de
         Session ;
       - `results` : résultats des autres tools ;
       - `other` : surplus sans tool appelé (rare).
     `upfront` est le contexte du premier appel moins celui du témoin : ce que l'accès au
     Gateway coûte avant tout appel (définition de ToolSearch, noms des tools différés,
     instructions).
Les relevés s'ajoutent à --json, un objet JSON par run. --summarize relit ce fichier et
imprime les tableaux Markdown du rapport : médianes par tâche et par variante.
Code de sortie : 0 si tous les runs ont abouti, 1 sinon.

Garanties :
  - aucun contenu ne sort du script : ni réponse du modèle, ni résultat de tool, ni Jeton.
    Seuls des noms de tools, des nombres de tokens, des tailles et des coûts sont écrits ;
  - le Jeton n'est jamais lu : la config MCP passée à Claude Code contient `${UMCP_TOKEN}`,
    que Claude Code développe lui-même ;
  - la variante `mcp` n'autorise que ToolSearch, Read, Grep et Glob parmi les outils
    intégrés. Les tâches doivent rester en lecture seule, et c'est au fichier de tâches
    de le garantir ;
  - seul --raw-dir, fait pour le débogage, garde le flux brut d'un run, contenu compris.
    Ces fichiers ne servent jamais au rapport.
"""

import argparse
import datetime as dt
import json
import os
import shutil
import statistics
import subprocess
import sys
import tempfile

DEFAULT_GATEWAY = "http://127.0.0.1:7337/mcp"

# Une variante décrit comment l'Agent atteint le Gateway. La variante `cli` viendra après.
# `mcp` garde les outils intégrés en lecture seule : Claude Code enregistre un gros résultat
# de tool dans un fichier et n'en montre qu'un aperçu, que l'Agent relit avec Read ou Grep
# dans une vraie Session. Bash reste exclu, pour que le MCP soit le seul accès aux données.
READ_ONLY = ["Read", "Grep", "Glob"]
VARIANTS = {
    "mcp": {"mcp": True, "tools": ["ToolSearch", *READ_ONLY],
            "allowed": ["mcp__umcp__*", "ToolSearch", *READ_ONLY]},
}

CATEGORIES = ("upfront", "schemas", "results", "other")


def claude_version():
    out = subprocess.run(["claude", "--version"], capture_output=True, text=True, check=False)
    return out.stdout.split(" ")[0].strip() or "inconnue"


def write_mcp_config(directory, gateway):
    path = os.path.join(directory, "mcp.json")
    config = {"mcpServers": {"umcp": {
        "type": "http",
        "url": gateway,
        "headers": {"Authorization": "Bearer ${UMCP_TOKEN}"},
    }}}
    with open(path, "w", encoding="utf-8") as f:
        json.dump(config, f)
    return path


def claude_command(prompt, args, mcp_config, control):
    cmd = ["claude", "-p", prompt, "--output-format", "stream-json", "--verbose",
           "--no-session-persistence", "--setting-sources", "", "--strict-mcp-config"]
    if args.model:
        cmd += ["--model", args.model]
    spec = VARIANTS[args.variant]
    if spec["mcp"] and not control:
        cmd += ["--mcp-config", mcp_config]
    return cmd + ["--tools", *spec["tools"], "--allowedTools", *spec["allowed"]]


def control_context(prompt, args, mcp_config):
    """Lance le run témoin et l'arrête à la première réponse de l'API. Rend son contexte."""
    workdir = tempfile.mkdtemp(prefix="umcp-bench-")
    proc = subprocess.Popen(claude_command(prompt, args, mcp_config, control=True), cwd=workdir,
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, text=True)
    try:
        for line in proc.stdout:
            _, calls, _, _ = parse([line])
            if calls and calls[0]["usage"]:
                return context(calls[0]["usage"])
        return None
    finally:
        proc.kill()
        proc.wait()
        shutil.rmtree(workdir, ignore_errors=True)


def run_claude(prompt, args, mcp_config, raw_name):
    """Lance un run dans un dossier vide et rend (code de sortie, lignes stream-json)."""
    cmd = claude_command(prompt, args, mcp_config, control=False)
    workdir = tempfile.mkdtemp(prefix="umcp-bench-")
    try:
        proc = subprocess.run(cmd, cwd=workdir, stdin=subprocess.DEVNULL, capture_output=True,
                              text=True, timeout=args.timeout, check=False)
    except subprocess.TimeoutExpired:
        return None, []
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    if args.raw_dir and raw_name:
        os.makedirs(args.raw_dir, exist_ok=True)
        with open(os.path.join(args.raw_dir, raw_name + ".jsonl"), "w", encoding="utf-8") as f:
            f.write(proc.stdout)
    return proc.returncode, proc.stdout.splitlines()


def parse(lines):
    """Regroupe le flux par appel à l'API. Rend (init, appels, tailles des résultats, result)."""
    init, final = None, None
    calls, by_id, sizes = [], {}, {}
    for line in lines:
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        if msg.get("parent_tool_use_id"):
            continue  # message d'un sous-agent : hors du contexte mesuré
        kind = msg.get("type")
        if kind == "system" and msg.get("subtype") == "init":
            init = msg
        elif kind == "assistant":
            body = msg.get("message", {})
            call = by_id.get(body.get("id"))
            if call is None:
                call = by_id[body.get("id")] = {"usage": {}, "tool_uses": []}
                calls.append(call)
            call["usage"] = body.get("usage") or call["usage"]
            for block in body.get("content", []):
                if block.get("type") == "tool_use":
                    call["tool_uses"].append((block.get("id"), block.get("name")))
        elif kind == "user":
            content = msg.get("message", {}).get("content")
            for block in content if isinstance(content, list) else []:
                if block.get("type") == "tool_result":
                    sizes[block.get("tool_use_id")] = len(
                        json.dumps(block.get("content"), ensure_ascii=False))
        elif kind == "result":
            final = msg
    return init, calls, sizes, final


def context(usage):
    return (usage.get("input_tokens", 0) + usage.get("cache_creation_input_tokens", 0)
            + usage.get("cache_read_input_tokens", 0))


def attribute(calls, sizes):
    """Répartit la croissance du contexte entre les résultats de tools."""
    totals = {"schemas": 0.0, "results": 0.0, "other": 0.0}
    per_tool = {}
    for prev, cur in zip(calls, calls[1:]):
        added = context(cur["usage"]) - context(prev["usage"]) - prev["usage"].get("output_tokens", 0)
        uses = [(name, sizes.get(use_id, 0)) for use_id, name in prev["tool_uses"]]
        weight = sum(size for _, size in uses)
        if weight == 0:
            totals["other"] += added
            continue
        for name, size in uses:
            share = added * size / weight
            totals["schemas" if name == "ToolSearch" else "results"] += share
            tool = per_tool.setdefault(name, {"calls": 0, "tokens": 0.0})
            tool["calls"] += 1
            tool["tokens"] += share
    return totals, per_tool


def record(task, variant, index, version, control_ctx, rc, lines):
    init, calls, sizes, final = parse(lines)
    ok = rc == 0 and final is not None and not final.get("is_error") and bool(calls)
    rec = {"ts": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
           "task": task, "variant": variant, "run": index, "claude": version, "ok": ok,
           "model": (init or {}).get("model")}
    if not calls:
        return rec
    contexts = [context(c["usage"]) for c in calls]
    outputs = [c["usage"].get("output_tokens", 0) for c in calls]
    totals, per_tool = attribute(calls, sizes)
    rec.update({
        "calls": len(calls),
        "tools_listed": len((init or {}).get("tools", [])),
        "first_context": contexts[0],
        "control_context": control_ctx,
        "upfront": contexts[0] - control_ctx,
        **{k: round(v) for k, v in totals.items()},
        "output": sum(outputs),
        "final_context": contexts[-1] + outputs[-1],
        "cumulative_input": sum(contexts),
        "cost_usd": (final or {}).get("total_cost_usd"),
        "duration_ms": (final or {}).get("duration_ms"),
        "tools": {k: {"calls": v["calls"], "tokens": round(v["tokens"])}
                  for k, v in sorted(per_tool.items())},
    })
    return rec


def measure(args):
    if "UMCP_TOKEN" not in os.environ:
        sys.exit("tokens.py : UMCP_TOKEN absent de l'environnement (posé par `umcp install`).")
    with open(args.tasks, encoding="utf-8") as f:
        tasks = json.load(f)
    if args.only:
        tasks = [t for t in tasks if t["id"] in args.only]
    version = claude_version()
    confdir = tempfile.mkdtemp(prefix="umcp-bench-conf-")
    mcp_config = write_mcp_config(confdir, args.gateway)
    failures = 0
    try:
        for task in tasks:
            control_ctx = control_context(task["prompt"], args, mcp_config)
            if control_ctx is None:
                print(f"{task['id']} : le run témoin n'a rien rendu, tâche sautée", file=sys.stderr)
                failures += 1
                continue
            for index in range(1, args.runs + 1):
                rc, lines = run_claude(task["prompt"], args, mcp_config,
                                       f"{task['id']}-{args.variant}-{index}")
                rec = record(task["id"], args.variant, index, version, control_ctx, rc, lines)
                failures += not rec["ok"]
                if args.json:
                    with open(args.json, "a", encoding="utf-8") as f:
                        f.write(json.dumps(rec) + "\n")
                print(f"{task['id']} {args.variant} {index}/{args.runs} : "
                      f"{'ok' if rec['ok'] else 'ÉCHEC'}, {rec.get('calls', 0)} appels, "
                      f"contexte final {rec.get('final_context', 0)}, "
                      f"{rec.get('cost_usd') or 0:.3f} $", file=sys.stderr)
    finally:
        shutil.rmtree(confdir, ignore_errors=True)
    return 1 if failures else 0


def med(values):
    values = [v for v in values if v is not None]
    return statistics.median(values) if values else None


def fmt(value, money=False):
    if value is None:
        return "-"
    if money:
        return f"{value:.3f} $"
    return f"{round(value):,}".replace(",", "\u202f")


def summarize(path):
    with open(path, encoding="utf-8") as f:
        runs = [json.loads(line) for line in f if line.strip()]
    groups = {}
    for run in runs:
        groups.setdefault((run["task"], run["variant"]), []).append(run)
    print("| Tâche | Variante | Runs ok | Appels | Au départ | Schémas | Résultats | "
          "Contexte final | Input cumulé | Coût |")
    print("|---|---|---|---|---|---|---|---|---|---|")
    for (task, variant), group in groups.items():
        good = [r for r in group if r["ok"]]
        cell = lambda key, **kw: fmt(med([r.get(key) for r in good]), **kw)  # noqa: E731
        print(f"| {task} | {variant} | {len(good)}/{len(group)} | {cell('calls')} | "
              f"{cell('upfront')} | {cell('schemas')} | {cell('results')} | "
              f"{cell('final_context')} | {cell('cumulative_input')} | "
              f"{cell('cost_usd', money=True)} |")
    print()
    print("| Tâche | Variante | Tool | Appels (médiane) | Tokens (médiane) |")
    print("|---|---|---|---|---|")
    for (task, variant), group in groups.items():
        good = [r for r in group if r["ok"]]
        names = sorted({name for r in good for name in r.get("tools", {})})
        rows = []
        for name in names:
            calls = med([r["tools"].get(name, {}).get("calls", 0) for r in good])
            tokens = med([r["tools"].get(name, {}).get("tokens", 0) for r in good])
            rows.append((tokens or 0, name, calls))
        for tokens, name, calls in sorted(rows, reverse=True):
            print(f"| {task} | {variant} | `{name}` | {fmt(calls)} | {fmt(tokens)} |")
    models = sorted({r.get("model") or "?" for r in runs})
    versions = sorted({r.get("claude") or "?" for r in runs})
    print(f"\nModèle : {', '.join(models)}. Claude Code : {', '.join(versions)}.")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--tasks", help="fichier JSON : liste de {id, prompt}")
    parser.add_argument("--variant", choices=sorted(VARIANTS), default="mcp")
    parser.add_argument("--runs", type=int, default=3, help="runs par tâche (défaut 3)")
    parser.add_argument("--only", action="append", help="ne lancer que cette tâche (répétable)")
    parser.add_argument("--model", help="modèle de Claude Code (défaut : celui de Claude Code)")
    parser.add_argument("--gateway", default=DEFAULT_GATEWAY, help="URL MCP du Gateway")
    parser.add_argument("--timeout", type=int, default=600, help="secondes par run")
    parser.add_argument("--json", help="ajoute un objet JSON par run à ce fichier")
    parser.add_argument("--summarize", metavar="FICHIER", help="imprime les tableaux du rapport")
    parser.add_argument("--raw-dir", help="débogage : garde le flux brut de chaque run, contenu compris")
    args = parser.parse_args()
    if args.summarize:
        return summarize(args.summarize)
    if not args.tasks:
        parser.error("--tasks est requis, sauf avec --summarize")
    return measure(args)


if __name__ == "__main__":
    sys.exit(main())
