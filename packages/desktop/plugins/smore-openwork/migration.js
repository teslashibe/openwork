// Local Mac tool discovery and strictly non-destructive copy-only importer for Set-up Step 1
// (`DesktopBring.dc.html`, `DesktopBringing.dc.html`, `DesktopBrought.dc.html`), plus Step 4
// workspace folder preparation (`DesktopFolder.dc.html`).

const SOURCES = require("./config").PARSER + `
import glob, json, os, re, sqlite3, subprocess, sys
from pathlib import Path

scratch = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT")
home = os.path.realpath(scratch or os.path.expanduser("~"))
oc_cfg_dir = os.path.join(home, ".config", "opencode") if scratch else os.environ.get("OPENCODE_CONFIG_DIR") or os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.join(home,".config"), "opencode")

def names_only(sources):
    result = {}
    for source, label, p in (("cc", "claude", Path(home)/".claude.json"), ("cc", "claude-settings", Path(home)/".claude"/"settings.json"), ("oc", "opencode", Path(oc_cfg_dir)/"opencode.json"), ("oc", "opencode-jsonc", Path(oc_cfg_dir)/"opencode.jsonc")):
        if source not in sources: continue
        if p.resolve() != p.absolute() or not p.is_file(): continue
        try:
            d, _ = parse(p.read_text(encoding="utf8"))
            servers = d.get("mcpServers") or d.get("mcp",{}).get("servers",{})
            if isinstance(servers,dict):
                result[label] = sorted(k for k in servers if re.fullmatch("[a-zA-Z0-9_.-]{1,64}", k))
        except (ValueError, OSError, AttributeError):
            continue
    codex = Path(home)/".codex"/"config.toml"
    if "cx" in sources and codex.is_file() and codex.resolve()==codex.absolute():
        result["codex"] = sorted(set(re.findall(r"(?m)^\\s*\\[mcp_servers\\.([A-Za-z0-9_-]{1,64})\\]", codex.read_text(encoding="utf8"))))
    return result

def skill_files(folder):
    if os.path.realpath(folder) != os.path.abspath(folder): return []
    return [p for p in Path(folder).glob("*/SKILL.md") if not p.parent.name.startswith(".") and p.is_file() and not p.parent.is_symlink() and not p.is_symlink()]

def transcripts(folder):
    if os.path.realpath(folder) != os.path.abspath(folder): return []
    return sorted(os.path.join(root, name) for root, dirs, files in os.walk(folder, followlinks=False)
                  for name in files if name.endswith(".jsonl"))

def notes(folder, pattern):
    root = Path(folder)
    if root.resolve() != root or not root.is_dir(): return 0
    return sum(1 for p in root.glob(pattern) if not p.name.startswith(".") and p.resolve()==p and p.is_file())
`;

const PY_SCAN = SOURCES + `
names = names_only({"cc", "cx", "oc"})

def count_dirs(base):
    if not os.path.isdir(base):
        return 0
    return len(skill_files(base))

# 1. Claude Code (~/.claude)
cc_dir = os.path.join(home, ".claude")
cc_json = os.path.join(home, ".claude.json")
cc_ins = 1 if os.path.isfile(os.path.join(cc_dir, "CLAUDE.md")) else 0
cc_skills = count_dirs(os.path.join(cc_dir, "skills"))
cc_tools = len(names.get("claude",[])) + len(names.get("claude-settings",[]))
claude_email = ""
for p in (cc_json, os.path.join(cc_dir, "settings.json")):
    if os.path.isfile(p) and os.path.realpath(p)==os.path.abspath(p):
        try:
            d = json.load(open(p, "r", encoding="utf-8"))
            acct = d.get("oauthAccount") or {}
            if isinstance(acct, dict) and acct.get("emailAddress") and not claude_email:
                claude_email = str(acct["emailAddress"])
        except Exception:
            pass
cc_sess = len(glob.glob(os.path.join(cc_dir, "projects", "*", "*.jsonl")))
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

# 2. Codex (~/.codex)
cx_dir = os.path.join(home, ".codex")
cx_ins = sum(os.path.isfile(os.path.join(cx_dir,n)) for n in ("AGENTS.md","instructions.md"))
cx_skills = count_dirs(os.path.join(cx_dir, "skills"))
cx_tools = len(names.get("codex",[]))
cx_sess = len(transcripts(os.path.join(cx_dir, "sessions")))

# 3. OpenCode (~/.config/opencode & ~/.local/share/opencode)
oc_ins = int(os.path.isfile(os.path.join(oc_cfg_dir, "AGENTS.md")))
oc_skills = count_dirs(os.path.join(oc_cfg_dir, "skills"))
oc_tools = len(names.get("opencode",[])) + len(names.get("opencode-jsonc",[]))
oc_sess = 0
oc_db = os.path.join(home, ".local", "share", "opencode", "opencode.db")
if os.path.isfile(oc_db) and os.path.realpath(oc_db)==os.path.abspath(oc_db):
    try:
        con = sqlite3.connect("file:" + oc_db + "?mode=ro", uri=True)
        cur = con.cursor()
        cur.execute("SELECT COUNT(*) FROM session")
        row = cur.fetchone()
        if row:
            oc_sess = int(row[0])
        con.close()
    except Exception:
        pass

tools = []
cc_mem = notes(Path(cc_dir)/"projects", "*/memory/*.md")
cx_mem = notes(Path(cx_dir)/"memories", "*.md")
oc_mem = notes(Path(oc_cfg_dir)/"memories", "*.md")
if cc_ins or cc_skills or cc_tools or cc_sess or cc_mem:
    tools.append({"id": "cc", "init": "CC", "name": "Claude Code", "counts": {"ins": cc_ins, "skills": cc_skills, "tools": cc_tools, "sess": cc_sess}, "insWord": "Instructions"})
if cx_ins or cx_skills or cx_tools or cx_sess or cx_mem:
    tools.append({"id": "cx", "init": "CX", "name": "Codex", "counts": {"ins": cx_ins, "skills": cx_skills, "tools": cx_tools, "sess": cx_sess}, "insWord": "Instructions"})
if oc_ins or oc_skills or oc_tools or oc_sess or oc_mem:
    tools.append({"id": "oc", "init": "OC", "name": "OpenCode", "counts": {"ins": oc_ins, "skills": oc_skills, "tools": oc_tools, "sess": oc_sess}, "insWord": "Instructions"})

for tool in tools:
    tool["memories"] = {"cc":cc_mem,"cx":cx_mem,"oc":oc_mem}[tool["id"]]

print(json.dumps({
    "home": home,
    "tools": tools,
    "claudeAuth": {"found": has_claude_creds, "email": claude_email}
}))
`;

const PY_IMPORT = SOURCES + `
import shutil, tempfile

os.umask(0o077)
kinds = json.loads(sys.argv[1])
sources = json.loads(sys.argv[2])
if not isinstance(sources, list) or not sources or not set(sources) <= {"cc", "cx", "oc"}:
    raise ValueError("Select a source")
if not any(kinds.get(k) is True for k in ("ins", "skills", "tools", "sess")):
    raise ValueError("Select a category")
base = os.environ.get("SMORE_OPENWORK_IMPORT_DEST") or os.path.join(home, ".config", "smore-openwork", "imported")
if os.path.realpath(base) != os.path.abspath(base): raise ValueError("Unexpected archive path")
os.makedirs(base, exist_ok=True)
dest_root = tempfile.mkdtemp(prefix="archive-", dir=base)
if os.name == "nt":
    import openwork_win
    openwork_win.protect(dest_root)

copied = 0
skipped = 0
failed = 0

def copy_file_ro(src, dst):
    global copied, skipped, failed
    if not os.path.isfile(src):
        return
    if os.path.realpath(src) != os.path.abspath(src):
        skipped += 1
        return
    try:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(src, "rb") as fsrc, open(dst, "xb") as fdst:
            shutil.copyfileobj(fsrc, fdst)
        copied += 1
    except OSError:
        failed += 1

def copy_skill_dirs(src_skills, namespace):
    for source in skill_files(src_skills):
        copy_file_ro(source, Path(dest_root)/"skills"/namespace/source.parent.name/"SKILL.md")

# 1. Instructions / Settings
if kinds.get("ins") is True and "cc" in sources:
    copy_file_ro(os.path.join(home, ".claude", "CLAUDE.md"), os.path.join(dest_root, "instructions", "claude-CLAUDE.md"))
if kinds.get("ins") is True and "cx" in sources:
    copy_file_ro(os.path.join(home, ".codex", "AGENTS.md"), os.path.join(dest_root, "instructions", "codex-AGENTS.md"))
    copy_file_ro(os.path.join(home, ".codex", "instructions.md"), os.path.join(dest_root, "instructions", "codex-instructions.md"))
if kinds.get("ins") is True and "oc" in sources:
    copy_file_ro(os.path.join(oc_cfg_dir, "AGENTS.md"), os.path.join(dest_root, "instructions", "opencode-AGENTS.md"))

# 2. Skills
if kinds.get("skills") is True:
    if "cc" in sources: copy_skill_dirs(os.path.join(home, ".claude", "skills"), "claude")
    if "cx" in sources: copy_skill_dirs(os.path.join(home, ".codex", "skills"), "codex")
    if "oc" in sources: copy_skill_dirs(os.path.join(oc_cfg_dir, "skills"), "opencode")

# 3. Connected MCP tools (sanitized manifest copy, never mutating originals)
if kinds.get("tools") is True:
    mcp_summary = names_only(sources)
    os.makedirs(os.path.join(dest_root, "tools"), exist_ok=True)
    with open(os.path.join(dest_root, "tools", "connected-mcps.json"), "w", encoding="utf-8") as f:
        json.dump(mcp_summary, f, indent=2)
    copied += sum(map(len, mcp_summary.values()))

# 4. Past sessions index + transcripts (bounded read-only snapshot)
if kinds.get("sess") is True:
    sess_dir = os.path.join(dest_root, "sessions")
    os.makedirs(sess_dir, exist_ok=True)
    cc_files = sorted(glob.glob(os.path.join(home, ".claude", "projects", "*", "*.jsonl"))) if "cc" in sources else []
    for idx, fp in enumerate(cc_files[:200]):
        proj = os.path.basename(os.path.dirname(fp))
        copy_file_ro(fp, os.path.join(sess_dir, "claude", proj, os.path.basename(fp)))
    if len(cc_files) > 200:
        skipped += (len(cc_files) - 200)
    cx_files = transcripts(os.path.join(home, ".codex", "sessions")) if "cx" in sources else []
    for fp in cx_files[:200]:
        copy_file_ro(fp, os.path.join(sess_dir, "codex", os.path.relpath(fp, os.path.join(home,".codex","sessions"))))
    if len(cx_files) > 200:
        skipped += (len(cx_files) - 200)
    oc_db = os.path.join(home, ".local", "share", "opencode", "opencode.db")
    if "oc" in sources and os.path.isfile(oc_db) and os.path.realpath(oc_db)==os.path.abspath(oc_db):
        try:
            con = sqlite3.connect("file:" + oc_db + "?mode=ro", uri=True)
            cur = con.cursor()
            skipped += max(0,cur.execute("SELECT COUNT(*) FROM session").fetchone()[0] - 500)
            cur.execute("SELECT id, title, directory, time_created, time_updated FROM session ORDER BY time_updated DESC LIMIT 500")
            rows = [{"id": r[0], "title": r[1], "directory": r[2], "created": r[3], "updated": r[4]} for r in cur.fetchall()]
            con.close()
            with open(os.path.join(sess_dir, "opencode-sessions.json"), "w", encoding="utf-8") as f:
                json.dump(rows, f, indent=2)
            copied += len(rows)
        except Exception:
            failed += 1

print(json.dumps({"ok": failed==0, "copied": copied, "skipped": skipped, "failed": failed, "dest": dest_root}))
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
    target = os.path.join(docs, "OpenWork")
    os.makedirs(target, exist_ok=True)
    print(json.dumps({"ok": True, "path": target}))
`;

const FALLBACK_TOOLS = [
    { id: "cc", init: "CC", name: "Claude Code", counts: { ins: 1, skills: 12, tools: 4, sess: 86 }, insWord: "Instructions" },
    { id: "cx", init: "CX", name: "Codex", counts: { ins: 1, skills: 3, tools: 0, sess: 41 }, insWord: "Instructions" },
    { id: "oc", init: "OC", name: "OpenCode", counts: { ins: 1, skills: 0, tools: 0, sess: 17 }, insWord: "Settings" },
];

function formatToolLine(tool, kindsFilter) {
    const c = tool.counts || {};
    const parts = [];
    const allow = (k) => !kindsFilter || Boolean(kindsFilter[k]);
    if (c.ins > 0 && allow("ins")) {
        parts.push(tool.insWord || "Instructions");
    }
    if (c.skills > 0 && allow("skills")) {
        parts.push(`${c.skills} ${c.skills === 1 ? "skill" : "skills"}`);
    }
    if (c.tools > 0 && allow("tools")) {
        parts.push(`${c.tools} connected ${c.tools === 1 ? "tool" : "tools"}`);
    }
    if (c.sess > 0 && allow("sess")) {
        parts.push(`${c.sess} ${c.sess === 1 ? "session" : "sessions"}`);
    }
    if (!kindsFilter && tool.memories) {
        parts.push(`${tool.memories} memory ${tool.memories === 1 ? "file" : "files"}`);
    }
    return parts.join(", ");
}

function countSelectedItems(tools, kinds) {
    let total = 0;
    for (const t of tools || []) {
        const c = t.counts || {};
        if (kinds.ins) total += c.ins || 0;
        if (kinds.skills) total += c.skills || 0;
        if (kinds.tools) total += c.tools || 0;
        if (kinds.sess) total += c.sess || 0;
    }
    return total;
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

async function importMacToolsAsync(Process, kinds, sources) {
    if (!Array.isArray(sources) || !sources.length || !Process || typeof Process.RunAsync !== "function") {
        return { ok: false, copied: 0, failed: 1 };
    }
    try {
        const out = await Process.RunAsync({
            program: "openwork-python",
            args: ["-I", "-c", PY_IMPORT, JSON.stringify(kinds), JSON.stringify(sources)],
            timeout: 120,
        });
        if (out && (out.ok || out.code === 0 || out.exitCode === 0) && out.stdout) {
            return JSON.parse(out.stdout.trim());
        }
    } catch (_err) {
        // Non-fatal fallback
    }
    return { ok: false, copied: 0, failed: 1 };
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
    formatToolLine,
    countSelectedItems,
    scanMacToolsAsync,
    importMacToolsAsync,
    prepareWorkspaceFolderAsync,
};
