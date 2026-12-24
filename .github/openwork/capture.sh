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
  local name=$1
  shift
  env HOME="$home" RUNE_DIRS_ROOT="$home" SMORE_OPENWORK_MIGRATION_HOME="$home" \
    OPENCODE_CONFIG_DIR="$home/.config/opencode" XDG_CONFIG_HOME="$home/.config" XDG_DATA_HOME="$home/.local/share" \
    XDG_CACHE_HOME="$home/.cache" XDG_STATE_HOME="$home/.local/state" \
    xvfb-run --auto-servernum timeout 180 "$RUNNER_TEMP/squashfs-root/AppRun" --scheme light --size 1440x900 \
    --openwork-auth-origin http://127.0.0.1:59999 --chrome "$@" --snap "$review/$name.png" --tree "$review/$name.json" \
    > "$review/$name.log" 2>&1 || true
  [[ -s $review/$name.png ]] || { echo "No picture of $name" >&2; tail -n 40 "$review/$name.log" >&2; exit 1; }
}
# Set-up screens drawn from fixed sample data, with no server behind them.
for screen in welcome bring models camp-team camp-jobs camp-ready settings-about; do
  app "$screen" --no-local-server --scene demo --openwork-screen "$screen" --at 5
done
# A real first start: the app has to find its own CLI and Camp's bundled files inside the package.
app first-start --at 45
for skill in "$skills"/*/; do
  [[ -d $home/.config/opencode/skills/$(basename "$skill") ]] || { echo "Camp's bundled skills were not set up" >&2; exit 1; }
done
if grep -a -i -l -E 'plugin error|TypeError|ReferenceError|panicked' "$review"/*.log; then
  echo "The app reported errors" >&2
  exit 1
fi
