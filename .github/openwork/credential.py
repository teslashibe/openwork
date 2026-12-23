"""Exercise the installed gateway command with one ephemeral, synthetic value."""
import ctypes
from ctypes import wintypes as w
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import uuid


class Credential(ctypes.Structure):
    _fields_ = [
        ("Flags", w.DWORD), ("Type", w.DWORD), ("TargetName", w.LPWSTR),
        ("Comment", w.LPWSTR), ("LastWritten", w.FILETIME), ("CredentialBlobSize", w.DWORD),
        ("CredentialBlob", ctypes.c_void_p), ("Persist", w.DWORD), ("AttributeCount", w.DWORD),
        ("Attributes", ctypes.c_void_p), ("TargetAlias", w.LPWSTR), ("UserName", w.LPWSTR),
    ]


if os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or not os.environ.get("RUNE_DIRS_ROOT"):
    sys.exit("Requires the disposable hosted profile")
app = Path(sys.executable).parent.parent / "opencode-desktop.exe"
account = "device-" + str(uuid.uuid4())
key = "gateway." + account
target = "opencode.plugin.smore-openwork/" + key
fixture = b"local-review-only-" + secrets.token_hex(24).encode()
data = ctypes.create_string_buffer(fixture)
api = ctypes.WinDLL("advapi32", use_last_error=True)
api.CredWriteW.argtypes = [ctypes.POINTER(Credential), w.DWORD]
api.CredDeleteW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD]
# CRED_TYPE_GENERIC, CRED_PERSIST_SESSION. No credential enumeration or account login.
sample = Credential(Type=1, TargetName=target, UserName=key, Persist=1,
                    CredentialBlobSize=len(fixture), CredentialBlob=ctypes.addressof(data))


def capture(isolated=False):
    env = os.environ.copy()
    if not isolated:
        del env["RUNE_DIRS_ROOT"]
    result = subprocess.run([app, "--openwork-model-identity", account], env=env,
                            stdin=subprocess.DEVNULL, capture_output=True, timeout=20)
    return dict(exit=result.returncode, match=result.stdout.strip() == fixture,
                empty=not result.stdout, clean=fixture not in result.stderr)


if not api.CredWriteW(ctypes.byref(sample), 0):
    raise ctypes.WinError(ctypes.get_last_error())
try:
    record = dict(available=capture(), isolated=capture(isolated=True))
finally:
    if not api.CredDeleteW(target, 1, 0):
        raise ctypes.WinError(ctypes.get_last_error())
record["removed"] = capture()
print(json.dumps(record))
