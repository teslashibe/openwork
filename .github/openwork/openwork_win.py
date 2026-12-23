"""File operations for the isolated Windows Python runtime."""
import csv
import msvcrt
import os
from pathlib import Path
import re
import subprocess


def lock(path):
    if not path.is_absolute() or path.resolve() != path or path.is_symlink() or path.is_junction():
        raise ValueError("Unsupported lock location")
    fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_BINARY)
    msvcrt.locking(fd, msvcrt.LK_LOCK, 1)
    return fd


def protect(path):
    # Apply the ACL to the new file before writing any personal information.
    system = Path(os.environ["SystemRoot"]) / "System32"
    info = subprocess.check_output([system / "whoami.exe", "/user", "/fo", "csv", "/nh"],
                                   creationflags=subprocess.CREATE_NO_WINDOW)
    sid = next(csv.reader([info.decode("ascii", "replace")]))[-1]
    if not re.fullmatch(r"S-1-(?:\d+-)+\d+", sid):
        raise ValueError("Cannot determine Windows user")
    def apply(*args):
        subprocess.run([system / "icacls.exe", path, *args], check=True,
                       stdout=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)

    grant = "(OI)(CI)F" if Path(path).is_dir() else "F"
    apply("/inheritance:r", "/grant:r", f"*{sid}:{grant}")
    # Python 3.13 can also create explicit entries for SYSTEM, Administrators
    # and OWNER RIGHTS. Only the signed-in user's grant should remain.
    apply("/remove:g", "*S-1-5-18", "*S-1-5-32-544", "*S-1-3-4")
