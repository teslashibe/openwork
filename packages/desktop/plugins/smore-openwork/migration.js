// Local tool discovery and strictly non-destructive copy-only importer for Set-up Step 1
// (`DesktopBring.dc.html`, `DesktopBringing.dc.html`, `DesktopBrought.dc.html`), plus Step 4
// workspace folder preparation (`DesktopFolder.dc.html`).
//
// The scan lists what each tool keeps, part by part and item by item, so any item can be left
// behind. The copy takes the keys of what was left (a tool, a part or one item) and copies the
// rest into a new folder. It never copies a config file: connected tools come over by name only.

const SOURCES = require("./config").PARSER + require("./config").BUNDLED + `
import glob, hashlib, json, os, re, sqlite3, subprocess, sys
from pathlib import Path
from urllib.parse import unquote, urlparse

scratch = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT")
home = os.path.realpath(scratch or os.path.expanduser("~"))
oc_cfg_dir = os.path.join(home, ".config", "opencode") if scratch else os.environ.get("OPENCODE_CONFIG_DIR") or os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.join(home,".config"), "opencode")
cc_dir = os.path.join(home, ".claude")
cx_dir = os.path.join(home, ".codex")
cu_dir = os.path.join(home, ".cursor")
oc_db = os.path.join(home, ".local", "share", "opencode", "opencode.db")
# Cursor keeps its chats with its editor settings, in the folder each system gives an app
if sys.platform == "darwin":
    cu_user = os.path.join(home, "Library", "Application Support", "Cursor", "User")
elif os.name == "nt":
    cu_user = os.path.join((not scratch and os.environ.get("APPDATA")) or os.path.join(home, "AppData", "Roaming"), "Cursor", "User")
else:
    cu_user = os.path.join((not scratch and os.environ.get("XDG_CONFIG_HOME")) or os.path.join(home, ".config"), "Cursor", "User")

# The tool each list of connected-tool names belongs to
MCP_OWNER = {"claude": "cc", "claude-settings": "cc", "codex": "cx", "opencode": "oc", "opencode-jsonc": "oc", "cursor": "cu"}

# A path with no link anywhere in it
def plain(p):
    return os.path.realpath(p) == os.path.abspath(p)

def names_only(sources):
    result = {}
    for source, label, p in (("cc", "claude", Path(home)/".claude.json"), ("cc", "claude-settings", Path(cc_dir)/"settings.json"), ("oc", "opencode", Path(oc_cfg_dir)/"opencode.json"), ("oc", "opencode-jsonc", Path(oc_cfg_dir)/"opencode.jsonc"), ("cu", "cursor", Path(cu_dir)/"mcp.json")):
        if source not in sources: continue
        if p.resolve() != p.absolute() or not p.is_file(): continue
        try:
            d, _ = parse(p.read_text(encoding="utf8"))
            servers = d.get("mcpServers") or d.get("mcp",{}).get("servers",{})
            if isinstance(servers,dict):
                result[label] = sorted(k for k in servers if re.fullmatch("[a-zA-Z0-9_.-]{1,64}", k))
        except (ValueError, OSError, AttributeError):
            continue
    codex = Path(cx_dir)/"config.toml"
    if "cx" in sources and codex.is_file() and codex.resolve()==codex.absolute():
        result["codex"] = sorted(set(re.findall(r"(?m)^\\s*\\[mcp_servers\\.([A-Za-z0-9_-]{1,64})\\]", codex.read_text(encoding="utf8"))))
    return result

def camp_skills():
    # Camp puts its own skills in OpenCode's folder on first start: they are not OpenCode's to bring over
    bundled = find_bundled(home)
    root = os.path.join(bundled, "skills")
    return set(os.listdir(root)) if bundled and os.path.isdir(root) else set()

def skill_files(folder):
    if not plain(folder): return []
    own = camp_skills() if os.path.realpath(folder) == os.path.realpath(os.path.join(oc_cfg_dir, "skills")) else set()
    return [p for p in Path(folder).glob("*/SKILL.md") if not p.parent.name.startswith(".") and p.parent.name not in own and p.is_file() and not p.parent.is_symlink() and not p.is_symlink()]

def transcripts(folder):
    if not plain(folder): return []
    return sorted(os.path.join(root, name) for root, dirs, files in os.walk(folder, followlinks=False)
                  for name in files if name.endswith(".jsonl"))

def notes(folder, pattern):
    root = Path(folder)
    if root.resolve() != root or not root.is_dir(): return 0
    return sum(1 for p in root.glob(pattern) if not p.name.startswith(".") and p.resolve()==p and p.is_file())

# A short, stable id for a folder path, so a path never has to travel as a key
def short(text):
    return hashlib.sha1(str(text).encode("utf8", "replace")).hexdigest()[:12]

def leaf(path):
    return os.path.basename(str(path).rstrip("/\\\\"))

# The folder a transcript was made in: Claude Code writes it on each line, Codex in its first line's payload
def first_cwd(path):
    try:
        with open(path, "r", encoding="utf8", errors="replace") as f:
            for _ in range(8):
                line = f.readline(262144)
                if not line: break
                try:
                    d = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(d, dict): continue
                payload = d.get("payload") if isinstance(d.get("payload"), dict) else {}
                cwd = d.get("cwd") or payload.get("cwd")
                if isinstance(cwd, str) and cwd: return cwd
    except OSError:
        pass
    return ""

# Claude Code keeps one folder of transcripts per project
def cc_projects():
    base = os.path.join(cc_dir, "projects")
    if not plain(base) or not os.path.isdir(base): return []
    out = []
    for d in sorted(os.listdir(base)):
        folder = os.path.join(base, d)
        if d.startswith(".") or os.path.islink(folder) or not os.path.isdir(folder): continue
        files = sorted(glob.glob(os.path.join(glob.escape(folder), "*.jsonl")))
        if files: out.append((d, files))
    return out

# Codex files its transcripts by date, so they are grouped here by the folder each one was made in
def cx_projects():
    groups = {}
    for fp in transcripts(os.path.join(cx_dir, "sessions")):
        groups.setdefault(first_cwd(fp), []).append(fp)
    return sorted(groups.items(), key=lambda kv: (-len(kv[1]), kv[0]))

def cu_rules():
    out = []
    p = Path(home)/".cursorrules"
    if p.is_file() and p.resolve() == p.absolute(): out.append(p)
    folder = Path(cu_dir)/"rules"
    if folder.is_dir() and folder.resolve() == folder.absolute():
        out += sorted(q for q in folder.iterdir() if q.suffix in (".md", ".mdc") and q.is_file() and not q.is_symlink())
    return out

def cu_workspace_name(folder):
    try:
        d = json.loads((Path(folder)/"workspace.json").read_text(encoding="utf8"))
        name = leaf(unquote(urlparse(str(d.get("folder") or d.get("workspace") or "")).path))
        return name[:-15] if name.endswith(".code-workspace") else name
    except (OSError, ValueError, AttributeError):
        return ""

# Cursor's chats, by workspace. Older builds keep a list in each workspace's own store, newer ones
# keep one table of chat headers for every workspace, and a machine can hold both.
def cu_chats():
    root = os.path.join(cu_user, "workspaceStorage")
    found = {}
    if plain(root) and os.path.isdir(root):
        for ws in sorted(os.listdir(root)):
            db = os.path.join(root, ws, "state.vscdb")
            if not os.path.isfile(db) or not plain(db): continue
            try:
                con = sqlite3.connect("file:" + db + "?mode=ro", uri=True)
                row = con.execute("SELECT value FROM ItemTable WHERE key='composer.composerData'").fetchone()
                con.close()
                data = json.loads(row[0]) if row else {}
            except Exception:
                continue
            chats = data.get("allComposers") if isinstance(data, dict) else None
            for c in chats if isinstance(chats, list) else []:
                if isinstance(c, dict) and c.get("composerId") and not c.get("isDraft"):
                    found.setdefault(ws, {})[str(c["composerId"])] = {"name": str(c.get("name") or "")[:200], "created": c.get("createdAt")}
    shared = os.path.join(cu_user, "globalStorage", "state.vscdb")
    if os.path.isfile(shared) and plain(shared):
        try:
            con = sqlite3.connect("file:" + shared + "?mode=ro", uri=True)
            for cid, ws, created in con.execute("SELECT composerId, workspaceId, createdAt FROM composerHeaders WHERE isSubagent = 0"):
                if cid and ws: found.setdefault(str(ws), {}).setdefault(str(cid), {"name": "", "created": created})
            con.close()
        except Exception:
            pass
    out = [(ws, cu_workspace_name(os.path.join(root, ws)) or "Other", chats) for ws, chats in found.items() if chats]
    return sorted(out, key=lambda x: (-len(x[2]), x[1].lower(), x[0]))
`;

const PY_SCAN = SOURCES + `
names = names_only({"cc", "cx", "oc", "cu"})

def item(i, name, n=1):
    return {"id": str(i), "name": str(name)[:120], "n": int(n)}

def files_in(folder, wanted):
    return [item(n, n) for n in wanted if os.path.isfile(os.path.join(folder, n))]

# A skill's own name is in the first lines of its SKILL.md; its folder name stands in when it has none
def skill_name(p):
    try:
        with open(p, "r", encoding="utf8", errors="replace") as f:
            for _ in range(30):
                line = f.readline(4096)
                if not line: break
                m = re.match(r"name:\\s*(.+?)\\s*$", line)
                if m and m.group(1).strip(chr(34) + chr(39)): return m.group(1).strip(chr(34) + chr(39))
    except OSError:
        pass
    return p.parent.name

def skills_in(folder):
    return [item(p.parent.name, skill_name(p)) for p in sorted(skill_files(folder), key=lambda p: p.parent.name.lower())]

def mcp(*labels):
    return [item(label + ":" + n, n) for label in labels for n in names.get(label, [])]

claude_email = ""
for p in (os.path.join(home, ".claude.json"), os.path.join(cc_dir, "settings.json")):
    if os.path.isfile(p) and plain(p):
        try:
            d = json.load(open(p, "r", encoding="utf-8"))
            acct = d.get("oauthAccount") or {}
            if isinstance(acct, dict) and acct.get("emailAddress") and not claude_email:
                claude_email = str(acct["emailAddress"])
        except Exception:
            pass
has_claude_creds = bool(claude_email) or os.path.isfile(os.path.join(cc_dir, ".credentials.json"))
if sys.platform == "darwin" and not has_claude_creds and not scratch:
    try:
        r = subprocess.run(
            ["/usr/bin/security", "find-generic-password", "-s", "Claude Code-credentials"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        has_claude_creds = r.returncode == 0
    except Exception:
        pass

oc_sessions = []
if os.path.isfile(oc_db) and plain(oc_db):
    try:
        con = sqlite3.connect("file:" + oc_db + "?mode=ro", uri=True)
        oc_sessions = [item(short(r[0] or ""), leaf(r[0] or "") or "Other", r[1])
                       for r in con.execute("SELECT directory, COUNT(*) FROM session GROUP BY directory ORDER BY 2 DESC")]
        con.close()
    except Exception:
        pass

# Each tool, then each part of what it keeps, then each item in that part
found = [
    ("cc", "Claude Code", "claude", False, notes(Path(cc_dir)/"projects", "*/memory/*.md"), [
        ("ins", "Instructions", files_in(cc_dir, ["CLAUDE.md"])),
        ("skills", "Skills", skills_in(os.path.join(cc_dir, "skills"))),
        ("tools", "Connected tools", mcp("claude", "claude-settings")),
        ("sess", "Past sessions", [item(d, leaf(first_cwd(files[0])) or d, len(files)) for d, files in cc_projects()]),
    ]),
    ("cx", "ChatGPT/Codex", "openai", False, notes(Path(cx_dir)/"memories", "*.md"), [
        ("ins", "Instructions", files_in(cx_dir, ["AGENTS.md", "instructions.md"])),
        ("skills", "Skills", skills_in(os.path.join(cx_dir, "skills"))),
        ("tools", "Connected tools", mcp("codex")),
        ("sess", "Past sessions", [item(short(cwd), leaf(cwd) or "Other", len(files)) for cwd, files in cx_projects()]),
    ]),
    ("oc", "OpenCode", "opencode", False, notes(Path(oc_cfg_dir)/"memories", "*.md"), [
        ("ins", "Instructions", files_in(oc_cfg_dir, ["AGENTS.md"])),
        ("skills", "Skills", skills_in(os.path.join(oc_cfg_dir, "skills"))),
        ("tools", "Connected tools", mcp("opencode", "opencode-jsonc")),
        ("sess", "Past sessions", oc_sessions),
    ]),
    ("cu", "Cursor", "cursor", True, 0, [
        ("ins", "Rules", [item(p.name, p.name) for p in cu_rules()]),
        ("tools", "Connected tools", mcp("cursor")),
        ("sess", "Past chats", [item(ws, name, len(chats)) for ws, name, chats in cu_chats()]),
    ]),
]

tools = []
for tid, name, mark, chat, mem, parts in found:
    groups = [{"k": k, "label": label, "items": items} for k, label, items in parts if items]
    if groups or mem:
        tools.append({"id": tid, "name": name, "mark": mark, "chat": chat, "memories": mem, "groups": groups})

print(json.dumps({
    "home": home,
    "tools": tools,
    "claudeAuth": {"found": has_claude_creds, "email": claude_email}
}))
`;

const PY_IMPORT = SOURCES + `
import shutil, tempfile

os.umask(0o077)
leave = json.loads(sys.argv[1])
if not isinstance(leave, list) or not all(isinstance(k, str) for k in leave):
    raise ValueError("Unexpected selection")
leave = set(leave)

# Everything found comes over unless its tool, its part or the item itself was left behind
def picked(tool, kind, item_id=None):
    if tool in leave or tool + "/" + kind in leave:
        return False
    return item_id is None or tool + "/" + kind + "/" + str(item_id) not in leave

base = os.environ.get("SMORE_OPENWORK_IMPORT_DEST") or os.path.join(home, ".config", "smore-openwork", "imported")
if not plain(base): raise ValueError("Unexpected archive path")
os.makedirs(base, exist_ok=True)
dest_root = tempfile.mkdtemp(prefix="archive-", dir=base)
if os.name == "nt":
    import openwork_win
    openwork_win.protect(dest_root)

copied = 0
skipped = 0
failed = 0
by_kind = {"ins": 0, "skills": 0, "tools": 0, "sess": 0}
by_tool = {"cc": 0, "cx": 0, "oc": 0, "cu": 0}
# Transcripts copied per tool, and rows in a list of sessions or chats
MAX_TRANSCRIPTS = 200
MAX_ROWS = 500

def count(tool, kind, n=1):
    global copied
    copied += n
    by_kind[kind] += n
    by_tool[tool] += n
    # One line per step, so the window can show the copy as it runs
    print(json.dumps({"at": by_kind}), flush=True)

def copy_file_ro(src, dst, tool, kind):
    global skipped, failed
    if not os.path.isfile(src):
        return
    if not plain(src):
        skipped += 1
        return
    try:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(src, "rb") as fsrc, open(dst, "xb") as fdst:
            shutil.copyfileobj(fsrc, fdst)
        count(tool, kind)
    except OSError:
        failed += 1

def write_rows(name, rows, tool):
    global skipped, failed
    skipped += max(0, len(rows) - MAX_ROWS)
    rows = rows[:MAX_ROWS]
    if not rows: return
    try:
        os.makedirs(os.path.join(dest_root, "sessions"), exist_ok=True)
        with open(os.path.join(dest_root, "sessions", name), "x", encoding="utf-8") as f:
            json.dump(rows, f, indent=2)
        count(tool, "sess", len(rows))
    except OSError:
        failed += 1

# 1. Instructions and rules
for tool, folder, prefix, wanted in (("cc", cc_dir, "claude", ["CLAUDE.md"]), ("cx", cx_dir, "codex", ["AGENTS.md", "instructions.md"]), ("oc", oc_cfg_dir, "opencode", ["AGENTS.md"])):
    for n in wanted:
        if picked(tool, "ins", n):
            copy_file_ro(os.path.join(folder, n), os.path.join(dest_root, "instructions", prefix + "-" + n), tool, "ins")
if picked("cu", "ins"):
    for p in cu_rules():
        if picked("cu", "ins", p.name):
            copy_file_ro(str(p), os.path.join(dest_root, "instructions", "cursor-" + p.name.lstrip(".")), "cu", "ins")

# 2. Skills
for tool, folder, namespace in (("cc", os.path.join(cc_dir, "skills"), "claude"), ("cx", os.path.join(cx_dir, "skills"), "codex"), ("oc", os.path.join(oc_cfg_dir, "skills"), "opencode")):
    if not picked(tool, "skills"): continue
    for source in skill_files(folder):
        if picked(tool, "skills", source.parent.name):
            copy_file_ro(str(source), os.path.join(dest_root, "skills", namespace, source.parent.name, "SKILL.md"), tool, "skills")

# 3. Connected tools, by name only: no address, command, key or setting is read into the copy
summary = {}
for label, found_names in names_only({"cc", "cx", "oc", "cu"}).items():
    keep = [n for n in found_names if picked(MCP_OWNER[label], "tools", label + ":" + n)]
    if keep: summary[label] = keep
if summary:
    try:
        os.makedirs(os.path.join(dest_root, "tools"), exist_ok=True)
        with open(os.path.join(dest_root, "tools", "connected-mcps.json"), "x", encoding="utf-8") as f:
            json.dump(summary, f, indent=2)
        for label, keep in summary.items():
            count(MCP_OWNER[label], "tools", len(keep))
    except OSError:
        failed += 1

# 4. Past sessions and chats (a bounded snapshot: transcripts for Claude Code and Codex, a list for OpenCode and Cursor)
sess_dir = os.path.join(dest_root, "sessions")
if picked("cc", "sess"):
    taken = 0
    for d, files in cc_projects():
        if not picked("cc", "sess", d): continue
        for fp in files:
            if taken >= MAX_TRANSCRIPTS:
                skipped += 1
                continue
            taken += 1
            copy_file_ro(fp, os.path.join(sess_dir, "claude", d, os.path.basename(fp)), "cc", "sess")
if picked("cx", "sess"):
    taken = 0
    cx_root = os.path.join(cx_dir, "sessions")
    for cwd, files in cx_projects():
        if not picked("cx", "sess", short(cwd)): continue
        for fp in files:
            if taken >= MAX_TRANSCRIPTS:
                skipped += 1
                continue
            taken += 1
            copy_file_ro(fp, os.path.join(sess_dir, "codex", os.path.relpath(fp, cx_root)), "cx", "sess")
if picked("oc", "sess") and os.path.isfile(oc_db) and plain(oc_db):
    try:
        con = sqlite3.connect("file:" + oc_db + "?mode=ro", uri=True)
        rows = [{"id": r[0], "title": r[1], "directory": r[2], "created": r[3], "updated": r[4]}
                for r in con.execute("SELECT id, title, directory, time_created, time_updated FROM session ORDER BY time_updated DESC")
                if picked("oc", "sess", short(r[2] or ""))]
        con.close()
        write_rows("opencode-sessions.json", rows, "oc")
    except Exception:
        failed += 1
if picked("cu", "sess"):
    write_rows("cursor-chats.json", [{"workspace": name, "id": cid, "name": chat["name"], "created": chat["created"]}
                                     for ws, name, chats in cu_chats() if picked("cu", "sess", ws)
                                     for cid, chat in chats.items()], "cu")

if not copied and not failed:
    try:
        os.rmdir(dest_root)
        dest_root = ""
    except OSError:
        pass

print(json.dumps({"ok": failed==0, "copied": copied, "skipped": skipped, "failed": failed, "dest": dest_root, "kinds": by_kind, "tools": by_tool}))
`;

const PY_PREP_DIR = `
import json, os, re, subprocess, sys

req = json.loads(sys.argv[1])
mode = req.get("mode") or "new"
home = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT") or os.path.expanduser("~")
docs = os.path.join(home, "Documents")
os.makedirs(docs, exist_ok=True)

if mode == "folder":
    if not req.get("folder") or not os.path.isdir(req["folder"]):
        print(json.dumps({"ok":False, "error":"Choose an existing folder"}))
        sys.exit(0)
    target = os.path.expanduser(str(req["folder"]))
    print(json.dumps({"ok": True, "path": target}))
elif mode == "clone":
    repo = str(req.get("repo") or "").strip()
    m = re.fullmatch(r"(?:(?:https://github\\.com/|git@github\\.com:))?([A-Za-z0-9-]+)/([A-Za-z0-9._-]+?)(?:\\.git)?/?", repo)
    if not m or m[2] in (".",".."):
        print(json.dumps({"ok":False, "error":"Enter a GitHub URL or owner/repository"}))
        sys.exit(0)
    name = m[2]
    if not repo.startswith(("https://","git@")): repo = "https://github.com/"+repo
    target = os.path.join(docs, name)
    if os.path.lexists(target):
        print(json.dumps({"ok": False, "error":"That name already exists in Documents. Choose the existing folder or rename it first."}))
        sys.exit(0)
    r = subprocess.run(["git", "clone", "--depth", "1", "--", repo, target], capture_output=True, text=True,env=dict(os.environ,GIT_TERMINAL_PROMPT="0"))
    if r.returncode != 0:
        print(json.dumps({"ok": False, "error": "Couldn’t clone the repository. Check the address and GitHub access."}))
        sys.exit(0)
    print(json.dumps({"ok": True, "path": target}))
else:
    target = os.path.join(docs, "Camp")
    os.makedirs(target, exist_ok=True)
    print(json.dumps({"ok": True, "path": target}))
`;

// What the design's boards show (`Desktop.dc.html` `TOOLS`), for screens rendered without a scan.
const one = (names) => names.map((name) => ({ id: name, name, n: 1 }));
const many = (rows) => rows.map(([name, n]) => ({ id: name, name, n }));
const FALLBACK_TOOLS = [
    { id: "cc", name: "Claude Code", mark: "claude", chat: false, memories: 0, groups: [
        { k: "ins", label: "Instructions", items: one(["CLAUDE.md"]) },
        { k: "skills", label: "Skills", items: one(["Booking page copy", "Expense sort", "Invoice follow-up", "Meeting notes", "Menu update", "Newsletter draft", "Photo captions", "Price list update", "Review replies", "Site check", "Supplier emails", "Weekly report"]) },
        { k: "tools", label: "Connected tools", items: one(["GitHub", "Google Drive", "Notion", "Slack"]) },
        { k: "sess", label: "Past sessions", items: many([["Larkfield site", 52], ["Booking app", 21], ["Documents", 13]]) },
    ] },
    { id: "cx", name: "ChatGPT/Codex", mark: "openai", chat: false, memories: 0, groups: [
        { k: "ins", label: "Instructions", items: one(["AGENTS.md"]) },
        { k: "skills", label: "Skills", items: one(["Changelog notes", "Pull request summary", "Test write-up"]) },
        { k: "sess", label: "Past sessions", items: many([["Larkfield site", 29], ["Booking app", 12]]) },
    ] },
    { id: "oc", name: "OpenCode", mark: "opencode", chat: false, memories: 0, groups: [
        { k: "ins", label: "Instructions", items: one(["AGENTS.md"]) },
        { k: "sess", label: "Past sessions", items: many([["Larkfield site", 17]]) },
    ] },
    { id: "cu", name: "Cursor", mark: "cursor", chat: true, memories: 0, groups: [
        { k: "ins", label: "Rules", items: one([".cursorrules"]) },
        { k: "tools", label: "Connected tools", items: one(["GitHub", "Linear"]) },
        { k: "sess", label: "Past chats", items: many([["Larkfield site", 24], ["Booking app", 9]]) },
    ] },
];

const TOOL_IDS = ["cc", "cx", "oc", "cu"];
// The kinds in the order they copy, with the name the progress and summary screens give each
const KINDS = [["ins", "Instructions"], ["skills", "Skills"], ["tools", "Connected tools"], ["sess", "Past sessions"]];
const UNIT = { skills: "skill", tools: "connected tool", sess: "session" };

function plural(n, word) {
    return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function itemKey(tool, group, item) {
    return `${tool.id}/${group.k}/${item.id}`;
}

// Everything found starts ticked: `off` holds the keys of the items left behind. An item's `n` is how
// many things it stands for, so the numbers add up to the total on the progress line.
function groupPick(tool, group, off) {
    return group.items.reduce((sum, item) => ({
        n: sum.n + (off[itemKey(tool, group, item)] ? 0 : item.n),
        of: sum.of + item.n,
    }), { n: 0, of: 0 });
}

function toolPick(tool, off) {
    return tool.groups.reduce((sum, group) => {
        const pick = groupPick(tool, group, off);
        return { n: sum.n + pick.n, of: sum.of + pick.of };
    }, { n: 0, of: 0 });
}

function totalPicked(tools, off) {
    return (tools || []).reduce((sum, tool) => sum + toolPick(tool, off).n, 0);
}

function kindTotals(tools, off) {
    const totals = { ins: 0, skills: 0, tools: 0, sess: 0 };
    for (const tool of tools || []) {
        for (const group of tool.groups) totals[group.k] += groupPick(tool, group, off).n;
    }
    return totals;
}

// "Instructions, 12 skills, 4 connected tools, 86 sessions": the parts of a tool with something ticked.
function toolLine(tool, off) {
    return tool.groups
        .map((group) => [group, groupPick(tool, group, off).n])
        .filter(([, n]) => n)
        .map(([group, n]) => (UNIT[group.k] ? plural(n, group.k === "sess" && tool.chat ? "chat" : UNIT[group.k]) : group.label))
        .join(", ") || "Nothing picked";
}

// The shortest list of keys that says what stays behind: a whole tool, a whole part, or single items.
// A tool or part the scan didn't find is listed too, so the copy takes only what was on screen.
function leftBehind(tools, off) {
    const out = TOOL_IDS.filter((id) => !(tools || []).some((tool) => tool.id === id));
    for (const tool of tools || []) {
        const parts = KINDS.map(([k]) => k).filter((k) => !tool.groups.some((group) => group.k === k)).map((k) => `${tool.id}/${k}`);
        let whole = true;
        for (const group of tool.groups) {
            const keys = group.items.map((item) => itemKey(tool, group, item)).filter((key) => off[key]);
            if (keys.length === group.items.length) {
                parts.push(`${tool.id}/${group.k}`);
            } else {
                whole = false;
                parts.push(...keys);
            }
        }
        out.push(...(whole ? [tool.id] : parts));
    }
    return out;
}

async function scanMacToolsAsync(Process) {
    if (!Process || typeof Process.RunAsync !== "function") {
        return { tools: [], error: true, claudeAuth: { found: false, email: "" } };
    }
    try {
        const out = await Process.RunAsync({
            program: "openwork-python",
            args: ["-I", "-c", PY_SCAN],
        });
        if (out && (out.ok || out.code === 0 || out.exitCode === 0) && out.stdout) {
            const parsed = JSON.parse(out.stdout.trim());
            const tools = Array.isArray(parsed.tools) ? parsed.tools : [];
            return {
                home: parsed.home || "",
                tools,
                claudeAuth: parsed.claudeAuth || { found: false, email: "" },
            };
        }
    } catch (_err) {
        // Fall back cleanly if python3 is unavailable
    }
    return { tools: [], error: true, claudeAuth: { found: false, email: "" } };
}

async function importMacToolsAsync(Process, leave) {
    if (!Array.isArray(leave) || !Process || typeof Process.RunAsync !== "function") {
        return { ok: false, copied: 0, failed: 1 };
    }
    try {
        const out = await Process.RunAsync({
            program: "openwork-python",
            args: ["-I", "-c", PY_IMPORT, JSON.stringify(leave)],
            timeout: 120,
        });
        if (out && (out.ok || out.code === 0 || out.exitCode === 0) && out.stdout) {
            // The copy prints a line as each item lands and its result last.
            return JSON.parse(out.stdout.trim().split("\n").pop());
        }
    } catch (_err) {
        // Non-fatal fallback
    }
    return { ok: false, copied: 0, failed: 1 };
}

// Runs the copy and reports as it goes: `{ phase: "progress", at }` with the count by kind after
// each item lands, then one `{ phase: "done", result }`. Returns a function that stops it.
function importMacTools(Process, leave, onEvent) {
    const failed = { ok: false, copied: 0, skipped: 0, failed: 1, dest: "", kinds: {}, tools: {} };
    if (!Array.isArray(leave) || !Process || typeof Process.Spawn !== "function") {
        onEvent({ phase: "done", result: failed });
        return () => {};
    }
    const child = Process.Spawn({
        program: "openwork-python",
        args: ["-I", "-u", "-c", PY_IMPORT, JSON.stringify(leave)],
        timeout: 120,
    });
    let phase = "running";
    // Process.Output delivers pipe chunks. A JSON line may span several callbacks.
    let buffer = "";
    child.Output.Connect((stream, text) => {
        if (stream !== "stdout" || phase !== "running") return;
        buffer += text;
        while (phase === "running" && buffer.includes("\n")) {
            const end = buffer.indexOf("\n");
            const line = buffer.slice(0, end).trim();
            buffer = buffer.slice(end + 1);
            if (!line) continue;
            const message = JSON.parse(line);
            if (message.at) {
                onEvent({ phase: "progress", at: message.at });
            } else {
                phase = "done";
                onEvent({ phase: "done", result: message });
            }
        }
    });
    // The last output can arrive just after the exit, so the exit waits a turn before it counts as a failure.
    child.Exited.Connect(() => task.defer(() => {
        if (phase !== "running") return;
        phase = "done";
        onEvent({ phase: "done", result: failed });
    }));
    return () => {
        phase = "cancelled";
        if (child.Running()) child.Kill();
    };
}

async function prepareWorkspaceFolderAsync(Process, spec) {
    if (!Process || typeof Process.RunAsync !== "function") {
        return { ok: false, error: "Folder access is unavailable" };
    }
    try {
        const out = await Process.RunAsync({
            program: "openwork-python",
            args: ["-I", "-c", PY_PREP_DIR, JSON.stringify(spec)],
            timeout: 180,
        });
        if (out && (out.ok || out.code === 0 || out.exitCode === 0) && out.stdout) {
            return JSON.parse(out.stdout.trim());
        }
    } catch (err) {
        return { ok: false, error: String(err) };
    }
    return { ok: false, error: "Could not prepare workspace folder" };
}

module.exports = {
    PY_SCAN,
    PY_IMPORT,
    FALLBACK_TOOLS,
    KINDS,
    plural,
    itemKey,
    groupPick,
    toolPick,
    totalPicked,
    kindTotals,
    toolLine,
    leftBehind,
    scanMacToolsAsync,
    importMacToolsAsync,
    importMacTools,
    prepareWorkspaceFolderAsync,
};
