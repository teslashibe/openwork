#!/usr/bin/env bash
# Run from packages/desktop on the Linux builder, after linux.sh. Starts the packed app with no
# screen and a throwaway home, and keeps pictures of what it draws for release review.
set -euo pipefail
review=${RUNNER_TEMP:?}/review
home=$RUNNER_TEMP/review-home
skills=$(realpath ../../bundled/skills)
mkdir "$review" "$home"
(cd "$RUNNER_TEMP" && "$RUNNER_TEMP"/publish/Smore-Camp-*.AppImage --appimage-extract > /dev/null)
app() {
  env HOME="$home" RUNE_DIRS_ROOT="$home" SMORE_OPENWORK_MIGRATION_HOME="$home" \
    OPENCODE_CONFIG_DIR="$home/.config/opencode" XDG_CONFIG_HOME="$home/.config" XDG_DATA_HOME="$home/.local/share" \
    XDG_CACHE_HOME="$home/.cache" XDG_STATE_HOME="$home/.local/state" \
    xvfb-run --auto-servernum timeout 300 "$RUNNER_TEMP/squashfs-root/AppRun" --scheme light --size 1440x900 \
    --openwork-auth-origin http://127.0.0.1:59999 "$@"
}
# Set-up screens drawn from fixed sample data, with no server behind them.
for screen in welcome bring models camp-team camp-jobs camp-ready settings-about; do
  app --no-local-server --scene demo --openwork-screen "$screen" --at 5 --snap "$review/$screen.png" --tree "$review/$screen.json" \
    > "$review/$screen.log" 2>&1 || true
  [[ -s $review/$screen.png ]] || { echo "No picture of $screen" >&2; tail -n 40 "$review/$screen.log" >&2; exit 1; }
done
# A real first start, read through the app's inspect socket. It passes once the welcome screen is
# up and Camp's skills are in OpenCode's folder, which takes the CLI and the bundled files that
# are inside the package.
socket=$RUNNER_TEMP/review-inspect.sock
# The app writes a picture only under the folder it was started in.
(cd "$review" && app --inspect-socket "$socket" > first-start.log 2>&1) &
python3 -I - "$socket" "$review/first-start.png" "$skills" "$home/.config/opencode/skills" <<'EOF' || { echo "The first start did not finish" >&2; tail -n 40 "$review/first-start.log" >&2; exit 1; }
import json, os, socket, sys, time

def call(method, params):
    link = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    link.settimeout(30)
    link.connect(sys.argv[1])
    link.sendall((json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}) + "\n").encode())
    data = b""
    while not data.endswith(b"\n"):
        chunk = link.recv(1 << 20)
        if not chunk: break
        data += chunk
    link.close()
    return json.loads(data)

def ready():
    try:
        tree = json.dumps(call("tree", {}), ensure_ascii=False)
    except (OSError, ValueError):
        return False
    return "Welcome to S’more Camp" in tree and all(os.path.isdir(os.path.join(sys.argv[4], name)) for name in os.listdir(sys.argv[3]))

end = time.time() + 180
while time.time() < end and not ready():
    time.sleep(1)
ok = ready()
# The welcome screen fades in, so the picture waits for it to settle.
time.sleep(3)
print("picture:", call("snap", {"path": sys.argv[2]}))
print("quit:", call("quit", {"confirm": True}))
sys.exit(0 if ok else 1)
EOF
wait
[[ -s $review/first-start.png ]] || { echo "No picture of the first start" >&2; exit 1; }
if grep -a -i -l -E 'plugin error|TypeError|ReferenceError|panicked' "$review"/*.log; then
  echo "The app reported errors" >&2
  exit 1
fi
