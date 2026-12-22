#!/usr/bin/env bash
# Signs S'more OpenWork.app with one fixed signing identity and packs the release files.
# build-app.sh leaves the app ad-hoc signed; an ad-hoc signature changes with every build, so
# macOS treats each release as a new app and asks again for keychain and privacy access. Signing
# every release with the same identity keeps the app's code requirement the same across updates.
#
#   apps/desktop/scripts/openwork-package.sh DIST VERSION
#
# Environment:
#   OPENWORK_CODESIGN_IDENTITY  (required) a name or SHA-1 hash from
#                               `security find-identity -v -p codesigning`. Ad-hoc ("-") is refused.
#   OPENWORK_CODESIGN_TEAM_ID   (optional) the team id every release must carry. The script stops
#                               if the signed app reports another one.
#
# A "Developer ID Application" identity is signed with the hardened runtime and upstream's
# entitlements, ready for notarization. Any other identity (an Apple Development certificate, for
# example) gives a stable signature on this team's Macs, but Gatekeeper on other Macs still
# asks the person to allow the app by hand.
set -euo pipefail

die() { echo "openwork-package: $*" >&2; exit 1; }

DIST=${1:?usage: openwork-package.sh DIST VERSION}
VERSION=${2:?usage: openwork-package.sh DIST VERSION}
IDENTITY=${OPENWORK_CODESIGN_IDENTITY:-}
[ -n "$IDENTITY" ] && [ "$IDENTITY" != "-" ] || die "set OPENWORK_CODESIGN_IDENTITY to the release signing identity (ad-hoc is not a stable key)"

ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
REPO=$(cd "$ROOT/../.." && pwd)
APP="$DIST/S'more OpenWork.app"
[ -d "$APP" ] || die "no app at $APP (run build-app.sh first)"
ARCH=$(lipo -archs "$APP/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")" | tr ' ' '-')
BUILT=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")
[ "$BUILT" = "$VERSION" ] || die "the app says version $BUILT, not $VERSION"

subject=$(security find-identity -v -p codesigning | grep -F "$IDENTITY" | head -n 1 | sed -n 's/.*"\(.*\)"/\1/p')
[ -n "$subject" ] || die "no valid signing identity matches OPENWORK_CODESIGN_IDENTITY"

sign() {
  local path=$1 entitlements=$2
  case "$subject" in
    "Developer ID Application:"*)
      codesign --force --timestamp --options runtime --entitlements "$entitlements" --sign "$IDENTITY" "$path" ;;
    *)
      codesign --force --timestamp --sign "$IDENTITY" "$path" ;;
  esac
}

# Inside out: every Mach-O file in the bundle first, the app itself last.
main="$APP/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")"
while IFS= read -r -d '' item; do
  [ "$item" = "$main" ] && continue
  file -b "$item" | grep -q 'Mach-O' || continue
  if [ "$item" = "$APP/Contents/Resources/opencode-cli" ]; then
    sign "$item" "$REPO/.github/release/entitlements/desktop-cli.plist"
  else
    sign "$item" "$REPO/.github/release/entitlements/desktop.plist"
  fi
done < <(find "$APP/Contents" -type f -print0)
sign "$APP" "$REPO/.github/release/entitlements/desktop.plist"
codesign --verify --deep --strict "$APP"

team=$(codesign -dvv "$APP" 2>&1 | sed -n 's/^TeamIdentifier=//p')
[ -n "$team" ] && [ "$team" != "not set" ] || die "the signed app has no team id"
if [ -n "${OPENWORK_CODESIGN_TEAM_ID:-}" ] && [ "$team" != "$OPENWORK_CODESIGN_TEAM_ID" ]; then
  die "signed by team $team, expected $OPENWORK_CODESIGN_TEAM_ID"
fi

base="Smore-OpenWork-$VERSION-macos-$ARCH"
rm -f "$DIST/$base.zip" "$DIST/$base.dmg"
/usr/bin/ditto -c -k --norsrc --keepParent "$APP" "$DIST/$base.zip"

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
/usr/bin/ditto "$APP" "$stage/S'more OpenWork.app"
ln -s /Applications "$stage/Applications"
hdiutil create -quiet -volname "S'more OpenWork" -srcfolder "$stage" -ov -format UDZO "$DIST/$base.dmg"
codesign --force --timestamp --sign "$IDENTITY" "$DIST/$base.dmg"

(cd "$DIST" && shasum -a 256 "$base.dmg" "$base.zip" > SHA256SUMS.txt)
echo "signed by team $team"
codesign -d -r- "$APP" 2>&1 | sed -n 's/^designated => /requirement: /p'
cat "$DIST/SHA256SUMS.txt"
