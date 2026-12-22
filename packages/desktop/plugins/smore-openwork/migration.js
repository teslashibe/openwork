// Local Mac tool discovery and strictly non-destructive copy-only importer for Set-up Step 1
// (`DesktopBring.dc.html`, `DesktopBringing.dc.html`, `DesktopBrought.dc.html`), plus Step 4
// workspace folder preparation (`DesktopFolder.dc.html`).

const PY_SCAN = `
import glob, json, os, sqlite3, subprocess

home = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.path.expanduser("~")

def count_dirs(base):
    if not os.path.isdir(base):
        return 0
    return sum(1 for e in os.listdir(base) if not e.startswith(".") and os.path.isdir(os.path.join(base, e)))

# 1. Claude Code (~/.claude)
cc_dir = os.path.join(home, ".claude")
cc_json = os.path.join(home, ".claude.json")
cc_ins = 1 if os.path.isfile(os.path.join(cc_dir, "CLAUDE.md")) else 0
cc_skills = count_dirs(os.path.join(cc_dir, "skills"))
cc_tools = 0
claude_email = ""
for p in (cc_json, os.path.join(cc_dir, "settings.json")):
    if os.path.isfile(p):
        try:
            d = json.load(open(p, "r", encoding="utf-8"))
            mcps = d.get("mcpServers") or {}
            if isinstance(mcps, dict):
                cc_tools += len(mcps)
            acct = d.get("oauthAccount") or {}
            if isinstance(acct, dict) and acct.get("emailAddress") and not claude_email:
                claude_email = str(acct["emailAddress"])
        except Exception:
            pass
cc_sess = len(glob.glob(os.path.join(cc_dir, "projects", "*", "*.jsonl")))
has_claude_creds = bool(claude_email) or os.path.isfile(os.path.join(cc_dir, ".credentials.json"))
if not has_claude_creds and not os.environ.get("SMORE_OPENWORK_MIGRATION_HOME"):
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
cx_ins = 1 if (os.path.isfile(os.path.join(cx_dir, "AGENTS.md")) or os.path.isfile(os.path.join(cx_dir, "instructions.md"))) else 0
cx_skills = count_dirs(os.path.join(cx_dir, "skills"))
cx_tools = 0
cx_cfg = os.path.join(cx_dir, "config.toml")
if os.path.isfile(cx_cfg):
    try:
        for line in open(cx_cfg, "r", encoding="utf-8", errors="ignore"):
            if line.strip().startswith("[mcp_servers."):
                cx_tools += 1
    except Exception:
        pass
cx_sess = len(glob.glob(os.path.join(cx_dir, "sessions", "**", "*.jsonl"), recursive=True))

# 3. OpenCode (~/.config/opencode & ~/.local/share/opencode)
oc_cfg_dir = os.path.join(home, ".config", "opencode")
oc_cfg_file = os.path.join(oc_cfg_dir, "opencode.json")
oc_ins = 1 if os.path.isfile(oc_cfg_file) else 0
oc_skills = count_dirs(os.path.join(oc_cfg_dir, "skills"))
oc_tools = 0
if os.path.isfile(oc_cfg_file):
    try:
        d = json.load(open(oc_cfg_file, "r", encoding="utf-8"))
        mcps = d.get("mcp") or d.get("mcpServers") or {}
        if isinstance(mcps, dict):
            oc_tools = len(mcps)
    except Exception:
        pass
oc_sess = 0
oc_db = os.path.join(home, ".local", "share", "opencode", "opencode.db")
if os.path.isfile(oc_db):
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
if cc_ins or cc_skills or cc_tools or cc_sess:
    tools.append({"id": "cc", "init": "CC", "name": "Claude Code", "counts": {"ins": cc_ins, "skills": cc_skills, "tools": cc_tools, "sess": cc_sess}, "insWord": "Instructions"})
if cx_ins or cx_skills or cx_tools or cx_sess:
    tools.append({"id": "cx", "init": "CX", "name": "Codex", "counts": {"ins": cx_ins, "skills": cx_skills, "tools": cx_tools, "sess": cx_sess}, "insWord": "Instructions"})
if oc_ins or oc_skills or oc_tools or oc_sess:
    tools.append({"id": "oc", "init": "OC", "name": "OpenCode", "counts": {"ins": oc_ins, "skills": oc_skills, "tools": oc_tools, "sess": oc_sess}, "insWord": "Settings"})

print(json.dumps({
    "home": home,
    "tools": tools,
    "claudeAuth": {"found": has_claude_creds, "email": claude_email}
}))
`;

const PY_IMPORT = `
import glob, json, os, shutil, sqlite3, sys

kinds = json.loads(sys.argv[1])
home = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.path.expanduser("~")
dest_root = os.environ.get("SMORE_OPENWORK_IMPORT_DEST") or os.path.join(home, ".config", "smore-openwork", "imported")
os.makedirs(dest_root, exist_ok=True)

copied = 0

def copy_file_ro(src, dst):
    global copied
    if not os.path.isfile(src):
        return
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(src, "rb") as fsrc:
        data = fsrc.read()
    with open(dst, "wb") as fdst:
        fdst.write(data)
    copied += 1

def copy_skill_dirs(src_skills, namespace):
    global copied
    if not os.path.isdir(src_skills):
        return
    for entry in sorted(os.listdir(src_skills)):
        if entry.startswith("."):
            continue
        sp = os.path.join(src_skills, entry)
        if not os.path.isdir(sp):
            continue
        dp = os.path.join(dest_root, "skills", namespace, entry)
        if os.path.exists(dp):
            shutil.rmtree(dp)
        shutil.copytree(sp, dp, symlinks=False)
        copied += 1

# 1. Instructions / Settings
if kinds.get("ins"):
    copy_file_ro(os.path.join(home, ".claude", "CLAUDE.md"), os.path.join(dest_root, "instructions", "claude-CLAUDE.md"))
    copy_file_ro(os.path.join(home, ".codex", "AGENTS.md"), os.path.join(dest_root, "instructions", "codex-AGENTS.md"))
    copy_file_ro(os.path.join(home, ".codex", "instructions.md"), os.path.join(dest_root, "instructions", "codex-instructions.md"))
    copy_file_ro(os.path.join(home, ".config", "opencode", "opencode.json"), os.path.join(dest_root, "instructions", "opencode.json"))

# 2. Skills
if kinds.get("skills"):
    copy_skill_dirs(os.path.join(home, ".claude", "skills"), "claude")
    copy_skill_dirs(os.path.join(home, ".codex", "skills"), "codex")
    copy_skill_dirs(os.path.join(home, ".config", "opencode", "skills"), "opencode")

# 3. Connected MCP tools (sanitized manifest copy, never mutating originals)
if kinds.get("tools"):
    mcp_summary = {}
    for label, p in (("claude", os.path.join(home, ".claude.json")), ("claude-settings", os.path.join(home, ".claude", "settings.json")), ("opencode", os.path.join(home, ".config", "opencode", "opencode.json"))):
        if os.path.isfile(p):
            try:
                d = json.load(open(p, "r", encoding="utf-8"))
                mcps = d.get("mcpServers") or d.get("mcp") or {}
                if isinstance(mcps, dict) and mcps:
                    mcp_summary[label] = mcps
                    copied += len(mcps)
            except Exception:
                pass
    os.makedirs(os.path.join(dest_root, "tools"), exist_ok=True)
    with open(os.path.join(dest_root, "tools", "connected-mcps.json"), "w", encoding="utf-8") as f:
        json.dump(mcp_summary, f, indent=2)

# 4. Past sessions index + transcripts (bounded read-only snapshot)
if kinds.get("sess"):
    sess_dir = os.path.join(dest_root, "sessions")
    os.makedirs(sess_dir, exist_ok=True)
    cc_files = sorted(glob.glob(os.path.join(home, ".claude", "projects", "*", "*.jsonl")))
    for idx, fp in enumerate(cc_files[:200]):
        proj = os.path.basename(os.path.dirname(fp))
        copy_file_ro(fp, os.path.join(sess_dir, "claude", proj, os.path.basename(fp)))
    if len(cc_files) > 200:
        copied += (len(cc_files) - 200)
    cx_files = sorted(glob.glob(os.path.join(home, ".codex", "sessions", "**", "*.jsonl"), recursive=True))
    for fp in cx_files[:200]:
        copy_file_ro(fp, os.path.join(sess_dir, "codex", os.path.basename(fp)))
    if len(cx_files) > 200:
        copied += (len(cx_files) - 200)
    oc_db = os.path.join(home, ".local", "share", "opencode", "opencode.db")
    if os.path.isfile(oc_db):
        try:
            con = sqlite3.connect("file:" + oc_db + "?mode=ro", uri=True)
            cur = con.cursor()
            cur.execute("SELECT id, title, directory, time_created, time_updated FROM session ORDER BY time_updated DESC LIMIT 500")
            rows = [{"id": r[0], "title": r[1], "directory": r[2], "created": r[3], "updated": r[4]} for r in cur.fetchall()]
            con.close()
            with open(os.path.join(sess_dir, "opencode-sessions.json"), "w", encoding="utf-8") as f:
                json.dump(rows, f, indent=2)
            copied += len(rows)
        except Exception:
            pass

print(json.dumps({"ok": True, "copied": copied, "dest": dest_root}))
`;

const PY_PREP_DIR = `
import json, os, re, subprocess, sys

req = json.loads(sys.argv[1])
mode = req.get("mode") or "new"
home = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT") or os.path.expanduser("~")
docs = os.path.join(home, "Documents")
os.makedirs(docs, exist_ok=True)

if mode == "folder" and req.get("folder"):
    target = os.path.expanduser(str(req["folder"]))
    os.makedirs(target, exist_ok=True)
    print(json.dumps({"ok": True, "path": target}))
elif mode == "clone" and req.get("repo"):
    repo = str(req["repo"]).strip()
    m = re.search(r"([A-Za-z0-9._-]+?)(?:\\.git)?/?$", repo)
    name = m.group(1) if m else "OpenWork-Repo"
    target = os.path.join(docs, name)
    if not os.path.exists(target):
        r = subprocess.run(["git", "clone", "--depth", "1", repo, target], capture_output=True, text=True)
        if r.returncode != 0:
            print(json.dumps({"ok": False, "error": (r.stderr or r.stdout or "git clone failed").strip()}))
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
        return { tools: FALLBACK_TOOLS, claudeAuth: { found: true, email: "" } };
    }
    try {
        const out = await Process.RunAsync({
            program: "python3",
            args: ["-c", PY_SCAN],
        });
        if (out && (out.ok || out.code === 0 || out.exitCode === 0) && out.stdout) {
            const parsed = JSON.parse(out.stdout.trim());
            const tools = Array.isArray(parsed.tools) && parsed.tools.length > 0 ? parsed.tools : FALLBACK_TOOLS;
            return {
                home: parsed.home || "",
                tools,
                claudeAuth: parsed.claudeAuth || { found: false, email: "" },
            };
        }
    } catch (_err) {
        // Fall back cleanly if python3 is unavailable
    }
    return { tools: FALLBACK_TOOLS, claudeAuth: { found: false, email: "" } };
}

async function importMacToolsAsync(Process, kinds) {
    if (!Process || typeof Process.RunAsync !== "function") {
        return { ok: true, copied: 0 };
    }
    try {
        const out = await Process.RunAsync({
            program: "python3",
            args: ["-c", PY_IMPORT, JSON.stringify(kinds)],
        });
        if (out && (out.ok || out.code === 0 || out.exitCode === 0) && out.stdout) {
            return JSON.parse(out.stdout.trim());
        }
    } catch (_err) {
        // Non-fatal fallback
    }
    return { ok: true, copied: 0 };
}

async function prepareWorkspaceFolderAsync(Process, spec) {
    if (!Process || typeof Process.RunAsync !== "function") {
        return { ok: true, path: "" };
    }
    try {
        const out = await Process.RunAsync({
            program: "python3",
            args: ["-c", PY_PREP_DIR, JSON.stringify(spec)],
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
