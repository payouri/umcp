#!/usr/bin/env python3
"""Mesure les tokens qu'un Agent dépense sur des tâches réelles, par l'entrée MCP du Gateway
ou par ses shims CLI (docs/cli.md).

Lancer avec :  python3 -I tools/measure/tokens.py --tasks tools/measure/tokens-tasks.json \\
                   --json ~/bench-tokens.jsonl
               ajouter --variant cli pour les shims et leurs skills
Puis :         python3 -I tools/measure/tokens.py --summarize ~/bench-tokens.jsonl
Par entrée :   python3 -I tools/measure/tokens.py --by-entry --variant mcp --json ~/entrees.jsonl

Ce que fait le script, pour chaque tâche du fichier --tasks :
  1. Un run témoin : le même prompt et les mêmes outils intégrés, sans accès au Gateway
     (ni MCP, ni skills). Le script l'arrête à la première réponse de l'API, dont le
     contexte sert de zéro.
  2. --runs runs de la variante choisie, en `claude -p --output-format stream-json` :
       - `mcp` : la seule entrée umcp, avec ToolSearch. Dossier vide, sans les réglages ni
         les hooks de l'utilisateur (`--setting-sources ""`) ;
       - `cli` : aucun serveur MCP, les outils Bash et Skill, et les skills des entrées
         copiés de ~/.claude/skills dans le dossier du run (`--setting-sources project`).
         Les shims sont ceux du PATH.
  3. Le contexte d'un appel à l'API vaut input + cache_creation + cache_read. Ce qu'un appel
     ajoute au suivant, moins la sortie du modèle, vient des résultats des tools que le
     premier a appelés. Ce surplus est réparti entre ces résultats au prorata de leur taille
     en caractères, puis classé :
       - `schemas` : ce que l'Agent lit pour apprendre à appeler un tool. Résultats de
         ToolSearch en `mcp` ; corps d'un skill (`skill`), sorties de `--list` et
         `--search` (`list`), de `--help` et `--schema` (`help`) en `cli` ;
       - `results` : résultats des autres tools ;
       - `other` : surplus sans tool appelé (rare).
     La sortie du modèle vient des événements partiels du flux. Dans un relevé, `output` doit
     égaler `output_reported`, le total que Claude Code annonce en fin de run.
     `upfront` est le contexte du premier appel moins celui du témoin : ce que l'accès au
     Gateway coûte avant tout appel (définition de ToolSearch, noms des tools différés,
     instructions ; ou les lignes des skills dans la liste).
--by-entry ne lance aucune tâche : il lit le premier contexte avec et sans chaque entrée
(ses tools retirés de la liste en `mcp`, son seul skill ajouté en `cli`).
Les relevés s'ajoutent à --json, un objet JSON par run. --summarize relit ce fichier et
imprime les tableaux Markdown du rapport : médianes par tâche et par variante.
Code de sortie : 0 si tous les runs ont abouti, 1 sinon.

Garanties :
  - aucun contenu ne sort du script : ni réponse du modèle, ni résultat de tool, ni Jeton.
    Seuls des noms de tools, des nombres de tokens, des tailles et des coûts sont écrits ;
  - le Jeton n'est jamais lu : la config MCP passée à Claude Code contient `${UMCP_TOKEN}`,
    que Claude Code développe lui-même ;
  - chaque tâche nomme ses tools de lecture (`read`) et eux seuls sont autorisés, des deux
    côtés : `mcp__umcp__<nom>` en `mcp`, `Bash(<commande> <nom-en-kebab>:*)` en `cli`, plus
    `--list` et `--search`, qui n'exécutent aucun tool. C'est au fichier de tâches de ne
    nommer que des lectures. Les appels refusés sont comptés dans `denied` ;
  - seul --raw-dir, fait pour le débogage, garde le flux brut d'un run, contenu compris.
    Ces fichiers ne servent jamais au rapport.
"""

import argparse
import datetime as dt
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import tempfile

DEFAULT_GATEWAY = "http://127.0.0.1:7337/mcp"

# Une variante décrit comment l'Agent atteint le Gateway.
# `mcp` garde les outils intégrés en lecture seule : Claude Code enregistre un gros résultat
# de tool dans un fichier et n'en montre qu'un aperçu, que l'Agent relit avec Read ou Grep
# dans une vraie Session. Bash reste exclu, pour que le MCP soit le seul accès aux données.
READ_ONLY = ["Read", "Grep", "Glob"]
VARIANTS = {
    "mcp": {"mcp": True, "tools": ["ToolSearch", *READ_ONLY], "settings": ""},
    "cli": {"mcp": False, "tools": ["Bash", "Skill", *READ_ONLY], "settings": "project"},
}

# Entrée de la Config : (commande du shim, dossier du skill).
ENTRIES = {
    "grafana": ("grafana", "grafana"),
    "mongo": ("mongo", "mongo"),
    "coolify": ("coolify", "coolify"),
    "heroku": ("umcp-heroku", "heroku"),
    "react-render-profile": ("react-render-profile", "react-render-profile"),
}
SHIMS = {command for command, _ in ENTRIES.values()}
# docs/cli.md : les drapeaux globaux précèdent le nom du tool. Les valeurs de --head sont
# énumérées, parce qu'un joker laisserait passer un autre tool avant le nom autorisé.
GLOBAL_FLAGS = ["", "--json "] + [
    f"{json_flag}--head {n} " for n in (1, 2, 3, 5, 10, 15, 20, 25, 30, 40, 50, 100, 200)
    for json_flag in ("", "--json ")]
# Ces règles de refus ne retirent aucun outil du contexte. Elles évitent qu'un run lise le Jeton.
DENIED = ["Bash(env:*)", "Bash(printenv:*)"]

CATEGORIES = ("upfront", "schemas", "results", "other")
CLI_SCHEMAS = ("skill", "list", "help")
DISCOVERY = {}


def allowed_tools(variant, read):
    if VARIANTS[variant]["mcp"]:
        return [*(f"mcp__umcp__{name}" for name in read), "ToolSearch", *READ_ONLY]
    rules = []
    for command, _ in ENTRIES.values():
        entry = [name for name in read if command.removeprefix("umcp-") == name.split("_")[0]]
        if not entry:
            continue
        rules += [f"Bash({command} --list:*)", f"Bash({command} --search:*)"]
        rules += [f"Bash({command} {flags}{name.replace('_', '-')}:*)"
                  for name in entry for flags in GLOBAL_FLAGS]
    return [*rules, "Skill", *READ_ONLY]


def label(name, tool_input):
    """Nom d'un appel pour le relevé. Ne garde d'une commande que des noms de tools et de drapeaux."""
    if name == "Skill":
        return f"Skill {tool_input.get('skill', '?')}"
    if name != "Bash":
        return name
    labels = []
    for segment in re.split(r"[|;&\n]+", tool_input.get("command", "")):
        words = segment.split()
        if not words or words[0] not in SHIMS:
            continue
        entry = words[0].removeprefix("umcp-")
        tool = next((w for w in words[1:] if re.fullmatch(entry + r"-[a-z0-9-]+", w)), None)
        if "--list" in words or "--search" in words:
            labels.append(f"{words[0]} --list")
        elif "--help" in words or "--schema" in words:
            labels.append(f"{words[0]} {tool or ''} --help".replace("  ", " "))
        else:
            labels.append(f"{words[0]} {tool or '?'}")
    return " + ".join(labels) or "Bash"


def category(name):
    """Poste d'un appel : `skill`, `list`, `help`, `schemas` (ToolSearch) ou `results`."""
    if name == "ToolSearch":
        return "schemas"
    if name.startswith("Skill "):
        return "skill"
    parts = name.split(" + ")
    if all(p.endswith(" --help") for p in parts):
        return "help"
    if all(p.endswith((" --help", " --list")) for p in parts):
        return "list"
    return "results"


def discovery_lines(*argv):
    """Les lignes d'une sortie `--list`, `--help` ou `--schema`. Aucune n'exécute de tool."""
    if argv not in DISCOVERY:
        out = subprocess.run(argv, capture_output=True, text=True, check=False, env=child_env())
        DISCOVERY[argv] = {line.strip() for line in out.stdout.splitlines() if len(line.strip()) >= 12}
    return DISCOVERY[argv]


def split_discovery(name, content):
    """Parts `list` et `help` d'un appel qui mêle découverte et données dans un seul résultat.

    Une ligne du résultat compte pour la découverte si la même commande, relancée ici, l'imprime.
    Le contenu reste en mémoire : seules les deux parts sont rendues.
    """
    parts = name.split(" + ")
    if category(name) != "results" or not any(p.endswith((" --help", " --list")) for p in parts):
        return None
    lists, helps = set(), set()
    for words in (p.split() for p in parts):
        if words[-1] == "--list":
            lists |= discovery_lines(words[0], "--list")
        elif words[-1] == "--help" and len(words) == 3:
            helps |= discovery_lines(*words) | discovery_lines(words[0], words[1], "--schema")
    if isinstance(content, list):
        content = "\n".join(b.get("text", "") for b in content if isinstance(b, dict))
    sizes = {"list": 0, "help": 0, "results": 0}
    for line in str(content).splitlines():
        stripped = line.strip()
        found = "help" if stripped in helps else "list" if stripped in lists else "results"
        sizes[found] += len(line) + 1
    total = sum(sizes.values()) or 1
    return {k: v / total for k, v in sizes.items()}


def child_env():
    """L'environnement d'un run, sans ce qu'une Session Claude Code parente y a posé."""
    return {k: v for k, v in os.environ.items()
            if not k.startswith(("CLAUDE", "MCP_"))}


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


def make_workdir(skills):
    """Un dossier vide, avec les seuls skills demandés."""
    workdir = tempfile.mkdtemp(prefix="umcp-bench-")
    for skill in skills:
        shutil.copytree(os.path.expanduser(f"~/.claude/skills/{skill}"),
                        os.path.join(workdir, ".claude", "skills", skill))
    return workdir


def claude_command(prompt, args, mcp_config, read, disallowed=()):
    """`mcp_config` à None : aucun serveur MCP."""
    spec = VARIANTS[args.variant]
    cmd = ["claude", "-p", prompt, "--output-format", "stream-json", "--verbose",
           "--include-partial-messages",
           "--no-session-persistence", "--setting-sources", spec["settings"],
           "--strict-mcp-config", "--permission-mode", "default"]
    if args.model:
        cmd += ["--model", args.model]
    if mcp_config:
        cmd += ["--mcp-config", mcp_config]
    return cmd + ["--tools", *spec["tools"], "--allowedTools", *allowed_tools(args.variant, read),
                  "--disallowedTools", *DENIED, *disallowed]


def first_context(prompt, args, mcp_config, skills=(), disallowed=()):
    """Lance un run et l'arrête à la première réponse de l'API. Rend (contexte, init)."""
    workdir = make_workdir(skills)
    cmd = claude_command(prompt, args, mcp_config, [], disallowed)
    proc = subprocess.Popen(cmd, cwd=workdir, env=child_env(), stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    try:
        init = None
        for line in proc.stdout:
            found, calls, _, _ = parse([line])
            init = found or init
            if calls and calls[0]["usage"]:
                return context(calls[0]["usage"]), init
        return None, init
    finally:
        proc.kill()
        proc.wait()
        shutil.rmtree(workdir, ignore_errors=True)


def run_claude(task, args, mcp_config, raw_name):
    """Lance un run dans un dossier vide et rend (code de sortie, lignes stream-json)."""
    spec = VARIANTS[args.variant]
    cmd = claude_command(task["prompt"], args, mcp_config if spec["mcp"] else None, task["read"])
    workdir = make_workdir([] if spec["mcp"] else [skill for _, skill in ENTRIES.values()])
    try:
        proc = subprocess.run(cmd, cwd=workdir, env=child_env(), stdin=subprocess.DEVNULL,
                              capture_output=True, text=True, timeout=args.timeout, check=False)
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
    """Regroupe le flux par appel à l'API. Rend (init, appels, résultats, result).

    Un résultat est {size, split} : sa taille en caractères et, pour un appel qui mêle
    découverte et données, la part de chaque poste.
    """
    init, final = None, None
    calls, by_id, sizes, names = [], {}, {}, {}

    def call_of(body):
        if body.get("id") not in by_id:
            by_id[body.get("id")] = {"usage": {}, "output": 0, "tool_uses": []}
            calls.append(by_id[body.get("id")])
        return by_id[body.get("id")]

    streamed = None
    skill_use = None  # Skill dont le corps suit, dans un message à part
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
        elif kind == "stream_event":
            # Les messages `assistant` portent l'usage du début de la réponse, où la sortie n'est
            # pas encore comptée. Seul message_delta donne son total.
            event = msg.get("event", {})
            if event.get("type") == "message_start":
                streamed = call_of(event.get("message", {}))
            elif event.get("type") == "message_delta" and streamed:
                streamed["output"] = event.get("usage", {}).get("output_tokens", 0)
        elif kind == "assistant":
            body = msg.get("message", {})
            call = call_of(body)
            call["usage"] = body.get("usage") or call["usage"]
            for block in body.get("content", []):
                if block.get("type") == "tool_use":
                    names[block.get("id")] = label(block.get("name"), block.get("input") or {})
                    call["tool_uses"].append((block.get("id"), names[block.get("id")]))
                    if block.get("name") == "Skill":
                        skill_use = block.get("id")
        elif kind == "user":
            content = msg.get("message", {}).get("content")
            for block in content if isinstance(content, list) else []:
                if block.get("type") == "tool_result":
                    use_id = block.get("tool_use_id")
                    result = sizes.setdefault(use_id, {"size": 0})
                    result["size"] += len(json.dumps(block.get("content"), ensure_ascii=False))
                    result["split"] = split_discovery(names.get(use_id, ""), block.get("content"))
                elif block.get("type") == "text" and skill_use:
                    sizes.setdefault(skill_use, {"size": 0})["size"] += len(block.get("text", ""))
                    skill_use = None
        elif kind == "result":
            final = msg
    return init, calls, sizes, final


def context(usage):
    return (usage.get("input_tokens", 0) + usage.get("cache_creation_input_tokens", 0)
            + usage.get("cache_read_input_tokens", 0))


def attribute(calls, sizes):
    """Répartit la croissance du contexte entre les résultats de tools."""
    totals = dict.fromkeys(("schemas", "results", "other", *CLI_SCHEMAS), 0.0)
    per_tool = {}
    for prev, cur in zip(calls, calls[1:]):
        added = context(cur["usage"]) - context(prev["usage"]) - prev["output"]
        uses = [(name, sizes.get(use_id, {"size": 0})) for use_id, name in prev["tool_uses"]]
        weight = sum(result["size"] for _, result in uses)
        if weight == 0:
            totals["other"] += added
            continue
        for name, result in uses:
            share = added * result["size"] / weight
            for post, part in (result.get("split") or {category(name): 1}).items():
                totals[post] += share * part
                if post in CLI_SCHEMAS:
                    totals["schemas"] += share * part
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
    outputs = [c["output"] for c in calls]
    totals, per_tool = attribute(calls, sizes)
    rec.update({
        "calls": len(calls),
        "tools_listed": len((init or {}).get("tools", [])),
        "first_context": contexts[0],
        "control_context": control_ctx,
        "upfront": contexts[0] - control_ctx,
        **{k: round(v) for k, v in totals.items()},
        "output": sum(outputs),
        "output_reported": (final or {}).get("usage", {}).get("output_tokens"),
        "final_context": contexts[-1] + outputs[-1],
        "cumulative_input": sum(contexts),
        "cost_usd": (final or {}).get("total_cost_usd"),
        "duration_ms": (final or {}).get("duration_ms"),
        "tools": {k: {"calls": v["calls"], "tokens": round(v["tokens"])}
                  for k, v in sorted(per_tool.items())},
        "denied": [label(d.get("tool_name"), d.get("tool_input") or {})
                   for d in (final or {}).get("permission_denials", [])],
    })
    return rec


def measure_entries(args):
    """Ce que chaque entrée ajoute au premier contexte, avant tout appel."""
    version = claude_version()
    confdir = tempfile.mkdtemp(prefix="umcp-bench-conf-")
    mcp = VARIANTS[args.variant]["mcp"]
    mcp_config = write_mcp_config(confdir, args.gateway) if mcp else None
    prompt = "Reply with the single word: ok."
    every = [skill for _, skill in ENTRIES.values()]
    try:
        control, _ = first_context(prompt, args, None)
        full, init = first_context(prompt, args, mcp_config, () if mcp else every)
        probes = {}
        for entry, (_, skill) in ENTRIES.items():
            if mcp:
                without, seen = first_context(prompt, args, mcp_config,
                                              disallowed=[f"mcp__umcp__{entry}_*"])
                prefix = f"mcp__umcp__{entry}_"
                count = lambda i: sum(t.startswith(prefix) for t in (i or {}).get("tools", []))
                delta = None if full is None or without is None else full - without
                probes[entry] = (delta, count(init) - count(seen))
            else:
                alone, _ = first_context(prompt, args, None, [skill])
                delta = None if alone is None or control is None else alone - control
                probes[entry] = (delta, None)
    finally:
        shutil.rmtree(confdir, ignore_errors=True)
    total = None if full is None or control is None else full - control
    probes["total"] = (total, None)
    for entry, (delta, removed) in probes.items():
        rec = {"ts": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
               "entry": entry, "variant": args.variant, "claude": version,
               "model": (init or {}).get("model"), "upfront": delta}
        if removed is not None:
            rec["tools_removed"] = removed
        if args.json:
            with open(args.json, "a", encoding="utf-8") as f:
                f.write(json.dumps(rec) + "\n")
        print(json.dumps(rec), file=sys.stderr)
    # Aucun tool retiré : le Gateway n'a pas répondu, ou le motif ne désigne plus rien.
    return 1 if any(delta is None or removed == 0 for delta, removed in probes.values()) else 0


def measure(args):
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
            control_ctx, _ = first_context(task["prompt"], args, None)
            if control_ctx is None:
                print(f"{task['id']} : le run témoin n'a rien rendu, tâche sautée", file=sys.stderr)
                failures += 1
                continue
            for index in range(1, args.runs + 1):
                rc, lines = run_claude(task, args, mcp_config,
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
    print("\nNet du témoin de la variante (contextes comparables d'une variante à l'autre) :\n")
    print("| Tâche | Variante | Au départ + schémas + résultats | Contexte final net | "
          "Input cumulé net |")
    print("|---|---|---|---|---|")
    for (task, variant), group in groups.items():
        good = [r for r in group if r["ok"]]
        read = med([r["upfront"] + r["schemas"] + r["results"] for r in good])
        final = med([r["final_context"] - r["control_context"] for r in good])
        cumulative = med([r["cumulative_input"] - r["calls"] * r["control_context"] for r in good])
        print(f"| {task} | {variant} | {fmt(read)} | {fmt(final)} | {fmt(cumulative)} |")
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
    cli = [key for key in groups if key[1] == "cli"]
    if cli:
        print("\n| Tâche | Skills dans la liste | Corps des skills | `--list` | `--help` | "
              "Appels refusés |")
        print("|---|---|---|---|---|---|")
        for key in cli:
            good = [r for r in groups[key] if r["ok"]]
            cells = [fmt(med([r.get(k) for r in good])) for k in ("upfront", *CLI_SCHEMAS)]
            denied = fmt(med([len(r.get("denied", [])) for r in good]))
            print(f"| {key[0]} | " + " | ".join(cells) + f" | {denied} |")
    models = sorted({r.get("model") or "?" for r in runs})
    versions = sorted({r.get("claude") or "?" for r in runs})
    print(f"\nModèle : {', '.join(models)}. Claude Code : {', '.join(versions)}.")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--tasks", help="fichier JSON : liste de {id, prompt, read}")
    parser.add_argument("--by-entry", action="store_true",
                        help="mesure le premier contexte entrée par entrée, sans tâche")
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
    if "UMCP_TOKEN" not in os.environ:
        sys.exit("tokens.py : UMCP_TOKEN absent de l'environnement (posé par `umcp install`).")
    if args.by_entry:
        return measure_entries(args)
    if not args.tasks:
        parser.error("--tasks est requis, sauf avec --summarize ou --by-entry")
    return measure(args)


if __name__ == "__main__":
    sys.exit(main())
