#!/usr/bin/env python3
"""Mesure en lecture seule la RAM des serveurs MCP (PSS), avant et après le Gateway.

Lancer avec :  python3 -I tools/measure/measure.py [options]

Ce que fait le script, à chaque relevé :
  1. Il photographie /proc (ppid, comm, heure de démarrage, argv).
  2. Il retient comme Session chaque process dont le comm est `claude` et qui n'a
     aucun ancêtre `claude` (un `claude mcp …` lancé depuis l'outil Bash est donc ignoré).
  3. Pour chaque Session, chaque enfant direct est classé :
       - shell de l'outil Bash (argv contient `/.claude/shell-snapshots/`) : exclu ;
       - process plus jeune que --min-age (hooks, rg, etc.) : exclu ;
       - tout le reste : racine d'un sous-arbre MCP, wrappers `npm exec`/`sh -c` compris.
  4. Avec --unit, il ajoute la cgroup de l'unit systemd du Gateway : process
     principal (MainPID) d'un côté, sous-arbres de ses enfants (Serveurs agrégés) de l'autre,
     plus memory.current, memory.peak et memory.stat.
  5. Pour chaque process retenu, il lit /proc/<pid>/smaps_rollup et somme
     Rss, Pss, USS (= Private_Clean + Private_Dirty) et SwapPss.
Il répète le relevé --samples fois, à --interval secondes d'écart, et publie la médiane.
--json ajoute le run à un fichier JSON Lines ; --summarize relit ce fichier (sans toucher
à /proc) et imprime le tableau de synthèse, une ligne par palier.
--prewarm et --stop-all appellent les deux routes de mesure du Gateway (`POST /api/prewarm`,
`POST /api/stop-all`) avec curl, avec --gateway et --token-file. --prewarm se joue avant les
relevés. --stop-all se joue seul, sans relevé : il sert au retour au repos.
Code de sortie : 0 si tout est conforme, 2 s'il y a des avertissements (dispersion, nombre
de Sessions ou de serveurs inattendu, process illisibles).

Garanties :
  - lecture seule : /proc, /sys/fs/cgroup et `systemctl show` ; seul --json écrit un fichier.
    Les deux routes de mesure changent l'état du Gateway (lancer, arrêter), jamais sa Config ;
  - le script ne lit jamais /proc/<pid>/environ ;
  - les argv ne sortent jamais du script : seuls un nom de serveur nettoyé et une
    empreinte (8 hex de SHA-256) sont affichés ou écrits.
"""

import argparse
import datetime as dt
import hashlib
import json
import os
import platform
import re
import shlex
import statistics
import subprocess
import sys
import time

PROC = "/proc"
CGROOT = "/sys/fs/cgroup"
SNAPSHOT_MARKER = "/.claude/shell-snapshots/"
SHELLS = {"sh", "bash", "dash", "zsh", "fish", "ksh"}
SMAPS_KEYS = ("Rss", "Pss", "Pss_Anon", "Pss_File", "Pss_Shmem",
              "Private_Clean", "Private_Dirty", "SwapPss")
METRICS = ("rss", "pss", "uss", "swap_pss", "pss_anon", "pss_file", "pss_shmem", "wrapper_pss")
CG_STAT_KEYS = ("anon", "file", "kernel", "shmem", "sock")

# Lanceurs dont on saute le nom pour trouver le vrai serveur.
PKG_RUNNERS = {"npx", "pnpx", "bunx", "uvx", "pipx"}
PKG_MANAGERS = {"npm", "pnpm", "yarn", "uv", "bun"}
SUBCOMMANDS = {"exec", "dlx", "x", "run", "tool"}
INTERPRETERS = re.compile(r"^(node|nodejs|deno|tsx|ts-node|python(\d+(\.\d+)?)?|ruby|java)$")
CONTAINER = {"docker", "podman"}
CONTAINER_VALUE_FLAGS = {"-e", "--env", "-v", "--volume", "--name", "-p", "--publish",
                         "--network", "--mount", "-w", "--workdir", "-u", "--user",
                         "--env-file", "--label", "-l", "--entrypoint", "--platform"}
GENERIC = SHELLS | PKG_RUNNERS | PKG_MANAGERS | CONTAINER | {"env"}


# --------------------------------------------------------------------------- Gateway
def call_gateway(args, route):
    """POST sur une route de mesure du Gateway avec curl, et renvoie le JSON de la réponse.

    Le jeton passe par stdin (`--config -`) : il ne figure dans aucun argv.
    """
    with open(args.token_file) as f:
        token = f.read().strip()
    if not token or any(c in token for c in '"\\\r\n'):
        raise SystemExit(f"{args.token_file} : jeton vide ou avec des caractères interdits")
    config = f'header = "Authorization: Bearer {token}"\n'
    url = args.gateway.rstrip("/") + route
    done = subprocess.run(
        ["curl", "--silent", "--show-error", "--fail-with-body", "--request", "POST",
         "--max-time", str(args.call_timeout), "--config", "-", url],
        input=config, capture_output=True, text=True)
    if done.returncode != 0:
        raise SystemExit(f"POST {route} a échoué : {(done.stderr or done.stdout).strip()}")
    return json.loads(done.stdout)


# --------------------------------------------------------------------------- /proc

def clock_ticks():
    try:
        return os.sysconf("SC_CLK_TCK")
    except (ValueError, OSError):
        return 100


def uptime_s():
    with open(f"{PROC}/uptime") as f:
        return float(f.read().split()[0])


def read_proc(pid):
    """(ppid, comm, starttime_ticks, argv) ou None si le process a disparu."""
    try:
        with open(f"{PROC}/{pid}/stat") as f:
            raw = f.read()
        comm = raw[raw.index("(") + 1:raw.rindex(")")]
        rest = raw[raw.rindex(")") + 2:].split()
        ppid, start = int(rest[1]), int(rest[19])
        with open(f"{PROC}/{pid}/cmdline", "rb") as f:
            argv = [a.decode("utf-8", "replace") for a in f.read().split(b"\0") if a]
        return ppid, comm, start, argv
    except (OSError, ValueError, IndexError):
        return None


def snapshot():
    procs = {}
    for name in os.listdir(PROC):
        if name.isdigit():
            info = read_proc(int(name))
            if info:
                procs[int(name)] = info
    children = {}
    for pid, (ppid, *_rest) in procs.items():
        children.setdefault(ppid, []).append(pid)
    return procs, children


def subtree(root, children):
    out, stack = [], [root]
    while stack:
        pid = stack.pop()
        out.append(pid)
        stack.extend(children.get(pid, ()))
    return out


def read_rollup(pid, start):
    """Champs de smaps_rollup en Kio ; None si illisible ou si le PID a été réutilisé."""
    vals = dict.fromkeys(SMAPS_KEYS, 0)
    try:
        with open(f"{PROC}/{pid}/smaps_rollup") as f:
            for line in f:
                key, _, rest = line.partition(":")
                if key in vals:
                    vals[key] = int(rest.split()[0])
    except (OSError, ValueError, IndexError):
        return None
    again = read_proc(pid)
    if not again or again[2] != start:
        return None
    return {
        "rss": vals["Rss"], "pss": vals["Pss"],
        "uss": vals["Private_Clean"] + vals["Private_Dirty"],
        "swap_pss": vals["SwapPss"], "pss_anon": vals["Pss_Anon"],
        "pss_file": vals["Pss_File"], "pss_shmem": vals["Pss_Shmem"], "wrapper_pss": 0,
    }


# --------------------------------------------------------------------------- étiquettes

def clean(token):
    """Nom affichable : basename, sans version ni extension, sans rien qui ressemble à un secret."""
    if not token or "=" in token or re.search(r"[A-Za-z0-9+/_\-]{32,}", token.split("/")[-1]):
        return None
    tok = token.rstrip("/").rsplit("/", 1)[-1] if not token.startswith("@") else token
    if tok.startswith("@") and tok.count("@") > 1:      # @scope/pkg@1.2.3
        tok = "@" + tok[1:].split("@", 1)[0]
    elif not tok.startswith("@"):
        tok = tok.split("@", 1)[0]                       # pkg@latest, pkg@<3
    tok = re.sub(r"\.(m?js|cjs|ts|py)$", "", tok)
    tok = re.sub(r"[^A-Za-z0-9._@/+\-]", "", tok)[:48]
    return tok or None


def first_operand(tokens, skip=()):
    for t in tokens:
        if t.startswith("-") or t in skip:
            continue
        return t
    return None


def name_from_argv(argv, depth=0):
    """Nom du serveur déduit d'un argv, sans jamais renvoyer d'argument brut."""
    if not argv or depth > 4:
        return None
    if len(argv) == 1 and " " in argv[0]:              # titre de process (npm exec …)
        argv = argv[0].split()
    base = argv[0].rsplit("/", 1)[-1]
    rest = argv[1:]
    if base in SHELLS and "-c" in rest:
        idx = rest.index("-c")
        if idx + 1 < len(rest):
            try:
                inner = shlex.split(rest[idx + 1])
            except ValueError:
                inner = rest[idx + 1].split()
            return name_from_argv(inner, depth + 1)
        return None
    if base == "env":
        rest = [t for t in rest if "=" not in t and not t.startswith("-")]
        return name_from_argv(rest, depth + 1)
    if base in PKG_RUNNERS or base in PKG_MANAGERS:
        tok = first_operand(rest, skip=SUBCOMMANDS)
        return clean(tok) if tok else None
    if base in CONTAINER:
        it = iter(rest)
        seen_run = False
        for t in it:
            if t == "run":
                seen_run = True
            elif seen_run and t in CONTAINER_VALUE_FLAGS:
                next(it, None)
            elif seen_run and not t.startswith("-"):
                name = clean(t.split(":", 1)[0])
                return f"{base}:{name}" if name else None
        return None
    if INTERPRETERS.match(base):
        if "-m" in rest:
            idx = rest.index("-m")
            return clean(rest[idx + 1]) if idx + 1 < len(rest) else None
        tok = first_operand(rest, skip={"run"})
        return clean(tok) if tok else None
    return clean(argv[0])


def label_subtree(root, pids, procs):
    """Premier nom non générique trouvé en descendant le sous-arbre (racine d'abord)."""
    ordered = sorted(pids, key=lambda p: (p != root, procs[p][2]))
    fallback = None
    for pid in ordered:
        name = name_from_argv(procs[pid][3])
        if name and name not in GENERIC:
            return name
        fallback = fallback or name
    return fallback or clean(procs[root][1]) or "inconnu"


def fingerprint(root, pids, procs):
    """Empreinte stable de la configuration du sous-arbre : racine + premier enfant."""
    first_child = sorted((p for p in pids if procs[p][0] == root), key=lambda p: procs[p][2])
    parts = procs[root][3] + ["\0"] + (procs[first_child[0]][3] if first_child else [])
    return hashlib.sha256("\0".join(parts).encode()).hexdigest()[:8]


# --------------------------------------------------------------------------- périmètres

def find_sessions(procs, comm_re):
    sessions = []
    for pid, (ppid, comm, _start, _argv) in procs.items():
        if not comm_re.match(comm):
            continue
        anc, nested = ppid, False
        while anc > 1 and anc in procs:
            if comm_re.match(procs[anc][1]):
                nested = True
                break
            anc = procs[anc][0]
        if not nested:
            sessions.append(pid)
    return sorted(sessions, key=lambda p: procs[p][2])


def session_cwd(pid):
    try:
        return os.path.realpath(os.readlink(f"{PROC}/{pid}/cwd"))
    except OSError:
        return None


def classify_children(session, procs, children, now_ticks, min_age_ticks):
    mcp, excluded = [], {"outil Bash": 0, "transitoire": 0}
    for child in children.get(session, ()):
        _ppid, comm, start, argv = procs[child]
        if any(SNAPSHOT_MARKER in a for a in argv):
            excluded["outil Bash"] += 1
        elif now_ticks - start < min_age_ticks:
            excluded["transitoire"] += 1
        else:
            mcp.append(child)
    return mcp, excluded


def systemctl_show(unit, prop, user):
    cmd = ["systemctl", "--user" if user else "--system", "show", "-p", prop, "--value", unit]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=10, check=True)
        return out.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def read_int(path):
    try:
        with open(path) as f:
            return int(f.read().split()[0])
    except (OSError, ValueError, IndexError):
        return None


def cgroup_info(cg_dir):
    pids = set()
    for dirpath, _dirs, files in os.walk(cg_dir):
        if "cgroup.procs" in files:
            try:
                with open(os.path.join(dirpath, "cgroup.procs")) as f:
                    pids.update(int(x) for x in f.read().split())
            except OSError:
                pass
    stat = {}
    try:
        with open(os.path.join(cg_dir, "memory.stat")) as f:
            for line in f:
                key, val = line.split()
                if key in CG_STAT_KEYS:
                    stat[key] = int(val) // 1024
    except (OSError, ValueError):
        pass
    cur = read_int(os.path.join(cg_dir, "memory.current"))
    peak = read_int(os.path.join(cg_dir, "memory.peak"))
    return pids, {
        "memory_current": cur // 1024 if cur is not None else None,
        "memory_peak": peak // 1024 if peak is not None else None,
        **{f"stat_{k}": v for k, v in stat.items()},
    }


# --------------------------------------------------------------------------- relevé

def empty_metrics():
    return dict.fromkeys(METRICS, 0)


def add_group(rows, key, pids, procs, root=None):
    """Somme un groupe de process. La racine d'un sous-arbre qui a des descendants
    est un wrapper (npm exec, sh -c, npx) : son PSS est aussi reporté dans wrapper_pss."""
    m, n, unreadable = empty_metrics(), 0, 0
    for pid in pids:
        r = read_rollup(pid, procs[pid][2])
        if r is None:
            if read_proc(pid):          # toujours vivant mais illisible (droits ptrace)
                unreadable += 1
            continue
        n += 1
        if pid == root and len(pids) > 1:
            r["wrapper_pss"] = r["pss"]
        for k in METRICS:
            m[k] += r[k]
    rows[key] = {"process": n, "illisibles": unreadable, **m}


def take_sample(args, comm_re):
    procs, children = snapshot()
    now = int(uptime_s() * clock_ticks())
    min_age = int(args.min_age * clock_ticks())
    rows, sessions_meta, ignored = {}, [], []
    project = os.path.realpath(args.project) if args.project else None

    gw_pids, gw_cg = set(), None
    if args.unit or args.cgroup:
        cg_path = args.cgroup or systemctl_show(args.unit, "ControlGroup", not args.system)
        if cg_path:
            gw_pids, gw_cg = cgroup_info(CGROOT + cg_path)
            gw_cg["path"] = cg_path

    for sess in find_sessions(procs, comm_re):
        cwd = session_cwd(sess)
        mcp_roots, excluded = classify_children(sess, procs, children, now, min_age)
        if project and cwd != project:
            ignored.append({"pid": sess, "mcp_roots": len(mcp_roots)})
            continue
        sid = f"S{len(sessions_meta) + 1}"
        servers = []
        for root in mcp_roots:
            pids = [p for p in subtree(root, children) if p not in gw_pids]
            name = label_subtree(root, pids, procs)
            fp = fingerprint(root, pids, procs)
            key = ("session", sid, name, fp, root)
            add_group(rows, key, pids, procs, root)
            servers.append(name)
        sessions_meta.append({"id": sid, "pid": sess, "projet": os.path.basename(cwd or "?"),
                              "serveurs": sorted(servers), "exclus": excluded})

    gw_meta = None
    if gw_cg is not None:
        main = args.main_pid
        if not main and args.unit:
            main = int(systemctl_show(args.unit, "MainPID", not args.system) or 0)
        if main not in gw_pids or main not in procs:
            main = None
        in_cg = {p for p in gw_pids if p in procs}
        accounted = set()
        if main:
            add_group(rows, ("gateway", "GW", "gateway (process principal)", "-", main), [main], procs)
            accounted.add(main)
            for child in sorted(children.get(main, ()), key=lambda p: procs[p][2]):
                if child not in in_cg:
                    continue
                pids = [p for p in subtree(child, children) if p in in_cg]
                name = label_subtree(child, pids, procs)
                fp = fingerprint(child, pids, procs)
                add_group(rows, ("gateway", "GW", name, fp, child), pids, procs, child)
                accounted.update(pids)
        others = sorted(in_cg - accounted)
        if others:
            add_group(rows, ("gateway", "GW", "autres process de la cgroup", "-", 0), others, procs)
        gw_meta = {"unit": args.unit, "main_pid": main, "process": len(in_cg), **gw_cg}

    return {"t": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
            "rows": rows, "sessions": sessions_meta, "ignored": ignored, "gateway": gw_meta}


# --------------------------------------------------------------------------- agrégation

def mib(kib):
    return f"{kib / 1024:,.1f}".replace(",", " ")


def med(values):
    return statistics.median(values) if values else 0


def totals(sample, scope=None):
    t = {"process": 0, "illisibles": 0, **empty_metrics()}
    for key, row in sample["rows"].items():
        if scope and key[0] != scope:
            continue
        for k in t:
            t[k] += row[k]
    return t


def render(samples, args):
    n = len(samples)
    last = samples[-1]
    out = []
    p = out.append
    p(f"## Mesure RAM MCP : {args.label or 'sans étiquette'}")
    p("")
    p(f"- Relevés : {n} × {args.interval:g} s, de {samples[0]['t']} à {last['t']}")
    p(f"- Noyau : {platform.release()} ; métrique principale : PSS (`/proc/<pid>/smaps_rollup`) ; "
      f"unités : Mio (1 Mio = 1 048 576 octets)")
    p(f"- Sessions retenues (dernier relevé) : {len(last['sessions'])}"
      + (f" ; filtre projet : `{os.path.basename(os.path.realpath(args.project))}`" if args.project else "")
      + (f" ; Sessions ignorées par le filtre : {len(last['ignored'])}"
         f" ({sum(i['mcp_roots'] for i in last['ignored'])} sous-arbres MCP)" if args.project else ""))
    for s in last["sessions"]:
        ex = ", ".join(f"{k} : {v}" for k, v in s["exclus"].items() if v) or "aucun"
        p(f"  - {s['id']} (pid {s['pid']}, projet `{s['projet']}`) : "
          f"{len(s['serveurs'])} sous-arbres MCP ; enfants exclus : {ex}")
    if last["gateway"]:
        g = last["gateway"]
        p(f"- Gateway : unit `{g['unit'] or '-'}`, cgroup `{g['path']}`, MainPID {g['main_pid']}, "
          f"{g['process']} process")
    p("")

    # Tableau 1 : détail par Session et par serveur (médiane par ligne).
    keys = sorted({k for s in samples for k in s["rows"]}, key=lambda k: (k[0] != "gateway", k[1], k[2], k[4]))
    p("### Détail par sous-arbre (médiane des relevés)")
    p("")
    p("| Périmètre | Serveur | Empreinte | Relevés | Process | Illisibles | RSS | PSS | dont wrapper | USS | SwapPss |")
    p("|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|")
    for k in keys:
        vals = [s["rows"][k] for s in samples if k in s["rows"]]
        row = {m: med([v[m] for v in vals]) for m in ("process", "illisibles") + METRICS}
        p(f"| {k[1]} | {k[2]} | `{k[3]}` | {len(vals)}/{n} | {row['process']:g} | {row['illisibles']:g} | "
          f"{mib(row['rss'])} | {mib(row['pss'])} | {mib(row['wrapper_pss'])} | {mib(row['uss'])} | "
          f"{mib(row['swap_pss'])} |")
    p("")

    # Tableau 2 : par serveur, toutes Sessions confondues (médiane des sommes).
    names = sorted({(k[0], k[2]) for k in keys})
    p("### Par serveur, toutes instances confondues (médiane des sommes)")
    p("")
    p("| Périmètre | Serveur | Instances | Process | PSS total | PSS par instance |")
    p("|---|---|--:|--:|--:|--:|")
    for scope, name in names:
        per = []
        for s in samples:
            rows = [r for k, r in s["rows"].items() if k[0] == scope and k[2] == name]
            per.append((len(rows), sum(r["process"] for r in rows), sum(r["pss"] for r in rows)))
        inst = med([x[0] for x in per])
        pss = med([x[2] for x in per])
        p(f"| {'Gateway' if scope == 'gateway' else 'Sessions'} | {name} | {inst:g} | "
          f"{med([x[1] for x in per]):g} | {mib(pss)} | {mib(pss / inst) if inst else '-'} |")
    p("")

    # Tableau 3 : totaux.
    p("### Totaux (médiane des totaux par relevé)")
    p("")
    p("| Périmètre | Process | Illisibles | RSS | PSS | PSS min–max | dont wrappers | USS | Pss_Anon | Pss_File | Pss_Shmem | SwapPss |")
    p("|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|")
    scopes = [("session", "Serveurs stdio des Sessions")]
    if any(s["gateway"] for s in samples):
        scopes.append(("gateway", "cgroup du Gateway"))
    scopes.append((None, "**Total MCP**"))
    for scope, title in scopes:
        tt = [totals(s, scope) for s in samples]
        pss = [t["pss"] for t in tt]
        def mm(k):
            return mib(med([t[k] for t in tt]))
        p(f"| {title} | {med([t['process'] for t in tt]):g} | {med([t['illisibles'] for t in tt]):g} | "
          f"{mm('rss')} | **{mib(med(pss))}** | {mib(min(pss))}–{mib(max(pss))} | {mm('wrapper_pss')} | "
          f"{mm('uss')} | {mm('pss_anon')} | {mm('pss_file')} | {mm('pss_shmem')} | {mm('swap_pss')} |")
    tot = [totals(s)["pss"] for s in samples]
    spread = (max(tot) - min(tot)) / med(tot) * 100 if med(tot) else 0
    p("")
    p(f"Dispersion du PSS total : {spread:.1f} % de la médiane (critère de stabilité : ≤ {args.max_spread:g} %).")
    gws = [s["gateway"] for s in samples if s["gateway"]]
    if gws:
        p("")
        p("### cgroup du Gateway (médiane ; contrôle croisé, non comparable au PSS)")
        p("")
        p("| memory.current | memory.peak (depuis le démarrage de l'unit) | anon | file | kernel | shmem | sock |")
        p("|--:|--:|--:|--:|--:|--:|--:|")
        def gm(k):
            vals = [g.get(k) for g in gws if g.get(k) is not None]
            return mib(med(vals)) if vals else "n/d"
        p(f"| {gm('memory_current')} | {gm('memory_peak')} | {gm('stat_anon')} | {gm('stat_file')} | "
          f"{gm('stat_kernel')} | {gm('stat_shmem')} | {gm('stat_sock')} |")
    return "\n".join(out), spread


def check_expectations(samples, args):
    warns = []
    for s in samples:
        if args.expect_sessions is not None and len(s["sessions"]) != args.expect_sessions:
            warns.append(f"{s['t']} : {len(s['sessions'])} Sessions au lieu de {args.expect_sessions}")
        if args.expect_servers is not None:
            for sess in s["sessions"]:
                if len(sess["serveurs"]) != args.expect_servers:
                    warns.append(f"{s['t']} : {sess['id']} a {len(sess['serveurs'])} sous-arbres MCP "
                                 f"au lieu de {args.expect_servers}")
    unreadable = max((totals(s)["illisibles"] for s in samples), default=0)
    if unreadable:
        warns.append(f"{unreadable} process vivants mais illisibles (contrôle ptrace : capabilities ou "
                     "non-dumpable) : leur mémoire manque au total")
    sets = {tuple(sess["serveurs"]) for s in samples for sess in s["sessions"]}
    if len(sets) > 1:
        warns.append("les Sessions n'exposent pas toutes le même ensemble de serveurs")
    return warns


def summarize(path):
    """Tableau de synthèse, une ligne par run, à partir du fichier JSON Lines (sans relire /proc)."""
    out = ["| Run | Sessions | Process | RSS | PSS (médiane) | PSS min–max | dont wrappers | USS | "
           "dont Gateway | PSS par Session | Avertissements |",
           "|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|"]
    with open(path) as f:
        for line in f:
            if not line.strip():
                continue
            rec = json.loads(line)
            per = []
            for s in rec["samples"]:
                t = dict.fromkeys(("process", "rss", "pss", "uss", "wrapper_pss", "gw_pss"), 0)
                for r in s["rows"]:
                    for k in ("process", "rss", "pss", "uss", "wrapper_pss"):
                        t[k] += r.get(k, 0)
                    if r["scope"] == "gateway":
                        t["gw_pss"] += r["pss"]
                per.append(t)
            n_sess = len(rec["samples"][-1]["sessions"])
            pss = [t["pss"] for t in per]
            sess_pss = med([t["pss"] - t["gw_pss"] for t in per])
            out.append(
                f"| {rec.get('label') or '-'} | {n_sess} | {med([t['process'] for t in per]):g} | "
                f"{mib(med([t['rss'] for t in per]))} | **{mib(med(pss))}** | {mib(min(pss))}–{mib(max(pss))} | "
                f"{mib(med([t['wrapper_pss'] for t in per]))} | {mib(med([t['uss'] for t in per]))} | "
                f"{mib(med([t['gw_pss'] for t in per]))} | {mib(sess_pss / n_sess) if n_sess else '-'} | "
                f"{len(rec.get('warnings', []))} |")
    return "\n".join(out)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--label", help="étiquette du run, par ex. avant-N3 ou apres-N5")
    ap.add_argument("--samples", type=int, default=5, help="nombre de relevés (défaut : 5)")
    ap.add_argument("--interval", type=float, default=30, help="secondes entre relevés (défaut : 30)")
    ap.add_argument("--min-age", type=float, default=60,
                    help="âge minimal en s d'un enfant de claude pour compter comme MCP (défaut : 60)")
    ap.add_argument("--project", help="ne retenir que les Sessions dont le cwd est ce dossier")
    ap.add_argument("--session-comm", default=r"^claude$", help="regex du comm d'une Session")
    ap.add_argument("--unit", help="unit systemd du Gateway (mesure après)")
    ap.add_argument("--system", action="store_true", help="unit du manager système (défaut : --user)")
    ap.add_argument("--cgroup", help="chemin de cgroup du Gateway, à la place de --unit")
    ap.add_argument("--main-pid", type=int, help="PID du process principal du Gateway, si MainPID ne convient pas")
    ap.add_argument("--expect-sessions", type=int, help="nombre de Sessions attendu (code 2 sinon)")
    ap.add_argument("--expect-servers", type=int, help="nombre de sous-arbres MCP attendu par Session")
    ap.add_argument("--max-spread", type=float, default=5.0, help="dispersion max tolérée en %% (défaut : 5)")
    ap.add_argument("--json", help="ajoute le run complet (tous les relevés) à ce fichier JSON Lines")
    ap.add_argument("--gateway", default="http://127.0.0.1:7337",
                    help="adresse du Gateway pour --prewarm et --stop-all (défaut : http://127.0.0.1:7337)")
    ap.add_argument("--token-file", help="fichier qui contient le jeton du Gateway (--prewarm, --stop-all)")
    ap.add_argument("--call-timeout", type=int, default=300,
                    help="secondes d'attente d'une route de mesure (défaut : 300)")
    ap.add_argument("--prewarm", action="store_true",
                    help="appelle POST /api/prewarm avant les relevés : tous les serveurs tournent, sans délai d'inactivité")
    ap.add_argument("--stop-all", action="store_true",
                    help="appelle POST /api/stop-all et s'arrête, sans relevé : retour au repos")
    ap.add_argument("--summarize", metavar="FICHIER.jsonl",
                    help="n'effectue aucun relevé : imprime le tableau de synthèse des runs de ce fichier")
    args = ap.parse_args()

    if args.summarize:
        print(summarize(args.summarize))
        return 0

    if (args.prewarm or args.stop_all) and not args.token_file:
        ap.error("--prewarm et --stop-all demandent --token-file")
    if args.stop_all:
        print(json.dumps(call_gateway(args, "/api/stop-all"), ensure_ascii=False))
        return 0
    if args.prewarm:
        print(json.dumps(call_gateway(args, "/api/prewarm"), ensure_ascii=False))

    comm_re = re.compile(args.session_comm)
    samples = []
    for i in range(args.samples):
        if i:
            time.sleep(args.interval)
        samples.append(take_sample(args, comm_re))

    text, spread = render(samples, args)
    warns = check_expectations(samples, args)
    if spread > args.max_spread:
        warns.append(f"dispersion {spread:.1f} % > {args.max_spread:g} % : état pas encore stable")
    if warns:
        text += "\n\n### Avertissements\n\n" + "\n".join(f"- {w}" for w in warns)
    print(text)

    if args.json:
        record = {"label": args.label, "kernel": platform.release(), "interval_s": args.interval,
                  "samples": [{**s, "rows": [dict(zip(("scope", "perimetre", "serveur", "empreinte", "racine"), k),
                                                  **v) for k, v in s["rows"].items()]} for s in samples],
                  "warnings": warns, "unite": "KiB"}
        with open(args.json, "a") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")
    return 2 if warns else 0


if __name__ == "__main__":
    sys.exit(main())
