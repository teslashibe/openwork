// All Camp config updates share the same lock and atomic replace. Patch only
// the affected JSON values so comments and formatting elsewhere survive.
const SETUP = `
import copy, json, os, re, sys, tempfile, stat
from pathlib import Path

os.umask(0o077)
env = os.environ
scratch = env.get("SMORE_OPENWORK_MIGRATION_HOME") or env.get("RUNE_DIRS_ROOT")
home = scratch or str(Path.home())
folder = Path(home)/".config"/"opencode" if scratch else Path(env.get("OPENCODE_CONFIG_DIR") or Path(env.get("XDG_CONFIG_HOME") or Path(home)/".config")/"opencode")
folder.mkdir(parents=True, exist_ok=True)
cfg_dir = str(folder)
if os.name == "nt":
    import openwork_win
    lock = openwork_win.lock(folder/".openwork.lock")
else:
    import fcntl
    lock = os.open(folder/".openwork.lock", os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW, 0o600)
    fcntl.flock(lock, fcntl.LOCK_EX)
paths = [folder/n for n in ("opencode.jsonc","opencode.json") if os.path.lexists(folder/n)]
if len(paths)>1:
    raise ValueError("Multiple global configurations")
path = paths[0] if paths else folder/"opencode.json"
if paths and (path.is_symlink() or not stat.S_ISREG(path.stat().st_mode)):
    raise ValueError("Unsupported config file")
before = path.read_bytes().decode("utf8") if paths else "{}"
`;

// Where the installed app keeps the agents, commands and skills it puts in OpenCode's folder on
// first start; "" in a build that isn't installed.
const BUNDLED = `
def find_bundled(home):
    exe_dir = os.path.dirname(os.path.abspath(sys.executable))
    for cand in (
        os.path.join(os.path.dirname(exe_dir), "openwork-bundled") if os.name == "nt" else "",
        os.environ.get("SMORE_OPENWORK_BUNDLED_DIR") or "",
        "/Applications/S'more Camp.app/Contents/Resources/openwork-bundled",
        os.path.join(home, "Applications", "S'more Camp.app", "Contents", "Resources", "openwork-bundled"),
        "/Applications/S'more OpenWork.app/Contents/Resources/openwork-bundled",
        os.path.join(home, "Applications", "S'more OpenWork.app", "Contents", "Resources", "openwork-bundled"),
    ):
        if cand and os.path.isdir(cand):
            return cand
    return ""
`;

const PARSER = `
def distinct(pairs):
    if len(dict(pairs)) != len(pairs): raise ValueError("Duplicate config key")
    return dict(pairs)

def parse(source):
    # Preserve offsets. Mask only comments outside quoted strings and trailing commas.
    tokens = r'"(?:[^"\\\\]|\\\\.)*"|//[^\\r\\n]*|/\\*[\\s\\S]*?\\*/'
    text = re.sub(tokens, lambda m: m[0] if m[0][0]=='"' else ' '*len(m[0]), source)
    text = re.sub(r'"(?:[^"\\\\]|\\\\.)*"|,(?=\\s*[}\\]])', lambda m: ' ' if m[0]==',' else m[0], text)
    return json.loads(text, object_pairs_hook=distinct), text
`;

const PREPARE = SETUP + PARSER + `
original, masked = parse(before)
if type(original) is not dict: raise ValueError("Expected object")
data = copy.deepcopy(original)
payload = json.loads(sys.stdin.read())

def update(old, new, start, end):
    if old == new: return before[start:end]
    if not isinstance(old, dict) or not isinstance(new, dict):
        return json.dumps(new, ensure_ascii=False, allow_nan=False)
    # Read member spans with the standard JSON decoder. Remove the separator
    # alongside a deleted member, never a neighbour's leading comment.
    dec = json.JSONDecoder()
    def skip(i):
        while masked[i].isspace(): i += 1
        return i
    cursor = start+1
    parts = ['{']
    emitted = False
    for key in old:
        k = skip(cursor)
        if masked[k]==',': k = skip(k+1)
        _, pos = dec.raw_decode(masked, k)
        pos = skip(skip(pos)+1)
        _, last = dec.raw_decode(masked, pos)
        prefix = before[cursor:k]
        if key in new:
            if not emitted and masked[skip(cursor)]==',':
                idx = skip(cursor)-cursor
                prefix = prefix[:idx]+prefix[idx+1:]
            parts.extend([prefix, before[k:pos], update(old[key], new[key], pos, last)])
            emitted = True
        cursor = last
    for key in new:
        if key in old: continue
        parts.append((', ' if emitted else '')+json.dumps(key)+': '+json.dumps(new[key], ensure_ascii=False, allow_nan=False))
        emitted = True
    tail = before[cursor:end]
    if not emitted:
        tail = re.sub(r'//[^\\r\\n]*|/\\*[\\s\\S]*?\\*/|,', lambda m: '' if m[0]==',' else m[0], tail)
    return ''.join(parts)+tail
`;

const COMMIT = `
if data != original:
    start = masked.index('{')
    end = masked.rindex('}')+1
    after = before[:start]+update(original, data, start, end)+before[end:]
    if parse(after)[0] != data: raise ValueError("Config edit mismatch")
    if not paths: after = json.dumps(data, indent=2, ensure_ascii=False)+"\\n"
    fd, tmp = tempfile.mkstemp(dir=folder, prefix=".openwork-")
    try:
        with os.fdopen(fd, "w", encoding="utf8", newline="") as f:
            if os.name == "nt": openwork_win.protect(tmp)
            f.write(after)
            f.flush()
            os.fsync(f.fileno())
        if paths != [folder/n for n in ("opencode.jsonc","opencode.json") if os.path.lexists(folder/n)] or (paths and (path.is_symlink() or path.read_bytes().decode("utf8")!=before)):
            raise ValueError("Config changed")
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)
print(json.dumps({"ok":True, "changed": data != original}))
`;

async function write(Process, edit, payload) {
    const failure = { ok: false, error: "Couldn’t update OpenCode settings. Check the global config file and its permissions." };
    if (!Process || !Process.RunAsync) return failure;
    try {
        const out = await Process.RunAsync({
            program: "openwork-python",
            args: ["-I", "-c", PREPARE + edit + COMMIT],
            stdin: JSON.stringify(payload),
            timeout: 30,
        });
        if (!out || !out.ok || !out.stdout) return failure;
        const result = JSON.parse(out.stdout);
        return result.ok === true ? result : failure;
    } catch (_err) {
        return failure;
    }
}

module.exports = { write, PARSER, BUNDLED };
