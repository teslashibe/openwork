#!/usr/bin/env bash
# Run from packages/desktop on a clean Linux builder, after scripts/setup-linux-zig-cc.sh.
# Builds S’more Camp and packs it as an AppImage. An AppImage installs nothing system-wide, so
# it cannot take the package name or the /usr/bin/opencode that OpenCode's own .deb and .rpm
# use (apps/desktop/scripts/package-linux.sh builds those).
set -euo pipefail
version=${OPENCODE_RUNE_VERSION:?}
channel=${OPENCODE_RUNE_BUILD_CHANNEL:?}
app_id=${OPENCODE_RUNE_BUNDLE_ID:?}
app_name=${OPENCODE_RUNE_WINDOW_TITLE:?}
scheme=${OPENCODE_RUNE_URL_SCHEME:?}
profile=${OPENWORK_PROFILE:-release-thin}
slug=smore-camp
machine=$(uname -m)
# The CLI is OpenCode's own release. The AppImage runtime is type2-runtime 20251108. The in-app
# browser and document engines are unsigned on Linux, so the app installs only the archives with
# these digests (.github/release/engine-feed.sh --resolve-linux-pins prints them).
case $machine in
  x86_64)
    arch=x64
    cli=opencode-linux-x64-baseline
    cli_sha=66c939505a2f03124afbe472501be419ab12c41458563ae09932c8bc6aa5072e
    runtime_sha=2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d
    browser_sha=d73f93f74dfbd2cd3c46975eb06091d4580b5ef5410a0695c491d7d8c0df6122
    cef_sha=ee19d19d4f5c6d23def5fd7f10172f4717e8cbbd84196ebdc5eaba1ddf1af5b1
    office_sha=cefb50080afab2d62bfbafd9b4719285810bb89554e8882760ef1359b2d04617
    ;;
  aarch64)
    arch=arm64
    cli=opencode-linux-arm64
    cli_sha=503b9673ef2d38ff0ac9253388b9eb51a239d7d11af2fc8388d9872e0a67bba2
    runtime_sha=00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444
    browser_sha=6f7e6b49e66beec02748054016dd1b6c865ead2aa8739d4e5d5712ba4a962bec
    cef_sha=4e4bdf2fa19e9fc36b9569e9fcd842326b2c6ddf50854e177fd97357423fc9ea
    office_sha=f6e396360d09efd62fdcdf027c641896a0b9f2eb0428021c01165777957810f4
    ;;
  *) echo "Unsupported machine: $machine" >&2; exit 1 ;;
esac
out=${RUNNER_TEMP:?}/openwork-build
publish=$RUNNER_TEMP/publish
root=$out/AppDir
share=$root/usr/share/$slug
file=Smore-Camp-$version-linux-$arch.AppImage
expected="opencode-rune $version ($channel)"

download() {
  curl --fail --silent --show-error --location --retry 3 --output "$2" "$1"
  echo "$3  $2" | sha256sum --check --status || { echo "Unexpected digest for $1" >&2; exit 1; }
}

mkdir "$out" "$publish"
download "https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_CLI_VERSION:?}/$cli.tar.gz" "$out/cli.tar.gz" "$cli_sha"
download "https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-$machine" "$out/runtime" "$runtime_sha"
mkdir "$out/cli"
tar -xzf "$out/cli.tar.gz" -C "$out/cli"
mapfile -t found < <(find "$out/cli" -type f -name opencode)
[[ ${#found[@]} == 1 ]] || { echo "Missing or ambiguous OpenCode CLI" >&2; exit 1; }

export OPENCODE_BROWSER_ENGINE_TRUST=sha256:$browser_sha
export OPENCODE_BROWSER_CEF_TRUST=sha256:$cef_sha
export OPENCODE_OFFICE_ENGINE_TRUST=sha256:$office_sha
cargo build --locked -p opencode-desktop --profile "$profile"

# The executable's name is the folder the app looks in for its CLI and Camp's bundled files
# (share/<name>), so no path here has OpenCode's name in it.
install -Dm755 "target/$profile/opencode-desktop" "$root/usr/bin/$slug"
strip --strip-unneeded "$root/usr/bin/$slug"
[[ $("$root/usr/bin/$slug" --version) == "$expected" ]] || { echo "Expected $expected" >&2; exit 1; }
"$root/usr/bin/$slug" --unwind-check > /dev/null
"$root/usr/bin/$slug" --office-check
# Built against glibc 2.31 (Ubuntu 20.04, Debian 11): stop if anything newer got linked in.
newest=$(readelf -dV "$root/usr/bin/$slug" | grep -Eo 'GLIBC_[0-9]+(\.[0-9]+)+' | sed 's/^GLIBC_//' | sort -uV | tail -n 1)
[[ $(printf '%s\n' "$newest" 2.31 | sort -V | tail -n 1) == 2.31 ]] || { echo "The app needs glibc $newest" >&2; exit 1; }

OPENCODE_RUNE_CLI_BIN=${found[0]} node scripts/fetch-cli.mjs --target "linux-$arch" --dest "$share" --version "$OPENCODE_CLI_VERSION"
chmod 0755 "$share/opencode-cli"
cp -R ../../bundled "$share/openwork-bundled"
install -Dm644 LICENSE "$root/usr/share/doc/$slug/LICENSE"
install -Dm644 THIRD_PARTY_NOTICES.md "$root/usr/share/doc/$slug/THIRD_PARTY_NOTICES.md"
icons=usr/share/icons/hicolor
for size in 16 22 24 32 48 64 128 256; do
  install -Dm644 "apps/desktop/assets/icon-prod/linux/$size.png" "$root/$icons/${size}x$size/apps/$slug.png"
done
install -Dm644 apps/desktop/assets/icon-prod/art-512.png "$root/$icons/512x512/apps/$slug.png"
# The file is named for the window's app id, which is how a desktop ties the window to its icon.
desktop=usr/share/applications/$app_id.desktop
mkdir -p "$root/usr/share/applications"
cat > "$root/$desktop" <<EOF
[Desktop Entry]
Type=Application
Name=$app_name
Exec=$slug %u
Icon=$slug
StartupWMClass=$app_id
Categories=Development;
Terminal=false
MimeType=x-scheme-handler/$scheme;
EOF
ln -s "usr/bin/$slug" "$root/AppRun"
ln -s "$icons/512x512/apps/$slug.png" "$root/$slug.png"
ln -s "$icons/512x512/apps/$slug.png" "$root/.DirIcon"
ln -s "$desktop" "$root/$app_id.desktop"
find "$root" -type d -exec chmod 0755 {} +

# A type 2 AppImage is the runtime followed by the app's folder as one squashfs image.
mksquashfs "$root" "$out/app.squashfs" -root-owned -noappend -comp zstd -Xcompression-level 19 -no-progress
cat "$out/runtime" "$out/app.squashfs" > "$publish/$file"
chmod 0755 "$publish/$file"
[[ $(cd "$out" && "$publish/$file" --appimage-extract-and-run --version) == "$expected" ]] || { echo "The AppImage does not start" >&2; exit 1; }
(cd "$publish" && sha256sum "$file" | tee SHA256SUMS.txt)
