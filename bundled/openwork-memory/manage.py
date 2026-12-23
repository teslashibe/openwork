"""Local memory review for OpenWork. Requests and responses travel over stdio."""
import hashlib
import json
import os
import re
import secrets
import shutil
import stat
import sys
import tempfile
from pathlib import Path

os.umask(0o077)
scratch = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT")
home = Path(scratch or Path.home()).resolve()
config = home / ".config/opencode" if scratch else Path(os.environ.get("OPENCODE_CONFIG_DIR") or
         Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config") / "opencode")
store = config / ".openwork-memory.json"
plugin = config / "plugins/smore-openwork-memory"
resources = Path(__file__).resolve().parent
files = ("index.ts", "profile-select.ts", "redact.ts", "mcp.py", "LICENSE", "NOTICE")


def check(condition, message="Reload Memories and try again"):
    if not condition:
        raise ValueError(message)


def read(path, limit, private=False):
    check(path.is_absolute() and path.resolve() == path)
    flags = os.O_BINARY if os.name == "nt" else os.O_NONBLOCK | os.O_NOFOLLOW
    with os.fdopen(os.open(path, os.O_RDONLY | flags), "rb") as f:
        meta = os.fstat(f.fileno())
        check(stat.S_ISREG(meta.st_mode) and meta.st_size <= limit)
        if os.name == "nt":
            check(path.is_relative_to(home) and not path.is_symlink() and meta.st_nlink == 1)
        else:
            check(meta.st_uid == os.getuid())
            check(not private or meta.st_mode & 0o077 == 0, "Check the permissions on the private memory file")
        raw = f.read(limit + 1)
        check(len(raw) <= limit)
        return raw


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def install():
    # Stage outside the watched plugins directory. Never overwrite a user's plugin.
    check(plugin.parent.resolve() == plugin.parent and plugin.resolve() == plugin)
    plugin.parent.mkdir(exist_ok=True)
    if not plugin.exists():
        stage = Path(tempfile.mkdtemp(dir=config))
        try:
            for name in files:
                shutil.copyfile(resources / name, stage / name)
            stage.rename(plugin)
        finally:
            if stage.exists():
                shutil.rmtree(stage)
    # rc.9 installed the Unix-only readers. Do not replace them or accept custom edits.
    previous = {
        "index.ts": "878e7d28f8a136fef557dfba1b9011ce276b81975e033999b8e1b7b4bf94ce02",
        "mcp.py": "8307489dc37716d7cde34e356374d7571a68f37a1dc1f9e9125de14667ef259e",
    } if os.name != "nt" else {}
    message = "The memory plugin differs from this app. Check your OpenCode plugins folder"
    check({p.name for p in plugin.iterdir()} == set(files), message)
    for name in files:
        installed = read(plugin / name, 131072)
        check(installed == (resources / name).read_bytes() or digest(installed) == previous.get(name), message)


def candidates(sources):
    check(isinstance(sources, list) and sources and set(sources) <= {"cc", "cx", "oc"}, "Choose a source")
    roots = {"cc": home / ".claude/projects", "cx": home / ".codex/memories", "oc": config / "memories"}
    for key in dict.fromkeys(sources):
        root = roots[key]
        if root.resolve() != root or not root.is_dir():
            continue
        dirs = sorted(root.glob("*/memory")) if key == "cc" else [root]
        for directory in dirs:
            if directory.resolve() != directory or not directory.is_dir():
                continue
            for path in sorted(directory.glob("*.md")):
                if path.name.startswith(".") or path.is_symlink() or not path.is_file():
                    continue
                label = str(path.relative_to(root))
                token = digest((key + ":" + label).encode())
                yield {"key": token, "source": key, "name": label}, path


def preview(req):
    for item, path in candidates(req["sources"]):
        if item["key"] != req["key"]:
            continue
        raw = read(path, 65536)
        text = raw.decode("utf-8-sig").replace("\r\n", "\n")
        text = re.sub(r"\A---\n.*?\n---(?:\n|$)", "", text, count=1, flags=re.S).strip()
        check(text and "\0" not in text, "This file has no readable note")
        return dict(item, digest=digest(raw), text=text)
    raise ValueError("The source moved or changed. Review the list again")


def save(data, req):
    old = next((n for n in data["notes"] if n["id"] == req.get("id")), None)
    check(old or "id" not in req)
    text = req["text"].strip()
    check(0 < len(text) <= 1200, "Choose up to 1,200 characters for this memory")
    check(not re.search(r"(?i)<private\b|-----BEGIN [^-]*PRIVATE KEY|(?:sk-|gh[pousr]_|smd_|xox[baprs]-)[\w-]{18,}|(?:password|token|api[_-]?key|secret)\s*[:=]\s*\S+|[\x00-\x08\x0b-\x1f]", text),
          "Remove private text, credentials or control characters first")
    folder = req["folder"]
    if folder is not None:
        check(isinstance(folder, str) and Path(folder).is_absolute() and Path(folder).is_dir(),
              "Choose an existing project folder")
        folder = str(Path(folder).resolve())
        check(Path(folder) != home and Path(folder).parent != Path(folder), "Choose a specific project folder")
    check(type(req["enabled"]) is bool and type(req["share"]) is bool)
    origin = old.get("origin") if old else None
    if "source" in req:
        check(not old)
        selected = preview(req["source"])
        check(selected["digest"] == req["source"]["digest"], "The source changed. Open it again before adding it")
        origin = selected["key"]
    for note in data["notes"]:
        if note is old or note["folder"] != folder:
            continue
        check(not origin or origin != note["origin"], "Already imported here. Edit the saved memory to change it")
        check(note["text"] != text, "This memory is already saved here")
    record = dict(id=old["id"] if old else secrets.token_hex(16), text=text, origin=origin,
                  folder=folder, type="preference" if folder is None else "fact",
                  enabled=req["enabled"], share=req["share"])
    data["notes"] = [record] + [n for n in data["notes"] if n is not old]


def run(req):
    action = req["action"]
    check(config.is_absolute() and config.resolve() == config, "Check your OpenCode configuration folder")
    if os.name == "nt":
        check(config.is_relative_to(home), "Keep your OpenCode configuration in your user profile")
    if action == "browse":
        page = max(0, int(req["page"]))
        items = []
        for item, _ in candidates(req["sources"]):
            items.append(item)
            if len(items) > (page + 1) * 8:
                break
        return dict(items=items[page * 8:][:8], more=len(items) > (page + 1) * 8)
    if action == "preview":
        return preview(req)
    if action != "list":
        config.mkdir(parents=True, exist_ok=True)
        if os.name == "nt":
            import openwork_win
            lock = openwork_win.lock(config / ".openwork-memory.lock")
        else:
            import fcntl
            lock = os.open(config / ".openwork-memory.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
            fcntl.flock(lock, fcntl.LOCK_EX)
    raw = read(store, 524288, True) if os.path.lexists(store) else b""
    data = json.loads(raw) if raw else dict(version=1, paused=False, notes=[])
    check(data["version"] == 1 and type(data["paused"]) is bool and isinstance(data["notes"], list))
    if action != "list":
        check(req["version"] == digest(raw), "Memories changed in another window. Reload before saving")
        if action == "save":
            save(data, req)
        elif action == "pause":
            data["paused"] = not data["paused"]
        elif action in ("forget", "toggle"):
            target = next((n for n in data["notes"] if n["id"] == req["id"]), None)
            check(target)
            if action == "forget":
                data["notes"].remove(target)
            else:
                target["enabled"] = not target["enabled"]
        else:
            raise ValueError("Unknown memory action")
        counts = {}
        for note in data["notes"]:
            if note["enabled"]:
                folder = note["folder"]
                counts[folder] = counts.get(folder, 0) + 1
                check(counts[folder] <= (5 if folder is None else 8),
                      "Pause another memory first. Recall supports 5 personal notes and 8 per folder")
        raw = json.dumps(data, ensure_ascii=False).encode()
        check(len(data["notes"]) <= 100 and len(raw) <= 524288, "Memory storage is full. Remove an older note first")
        if action == "save" or (action == "pause" and not data["paused"]) or (action == "toggle" and target["enabled"]):
            install()
        fd, tmp = tempfile.mkstemp(dir=config, prefix=".memory-")
        try:
            with os.fdopen(fd, "wb") as out:
                if os.name == "nt":
                    openwork_win.protect(tmp)
                out.write(raw)
                out.flush()
                os.fsync(out.fileno())
            os.replace(tmp, store)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
    return dict(notes=data["notes"], paused=data["paused"], version=digest(raw), mcp=str(plugin / "mcp.py"))


try:
    result = run(json.load(sys.stdin))
    print(json.dumps(dict(ok=True, **result), ensure_ascii=False))
except (OSError, KeyError, TypeError, RuntimeError, ValueError) as exc:
    print(json.dumps({"ok": False, "error": str(exc) if type(exc) is ValueError else "Check the file size, access and format"}))
