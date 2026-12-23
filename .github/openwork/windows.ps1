# Run from packages/desktop on a clean x64 Windows builder.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$out = Join-Path $env:RUNNER_TEMP 'openwork-build'
$stage = Join-Path $out 'stage'
$publish = Join-Path $env:RUNNER_TEMP 'publish'
$version = $env:OPENCODE_RUNE_VERSION
$stem = "Smore-OpenWork-$version-windows-x64-setup.exe"
function Download($url, $zip, $digest) {
    Invoke-WebRequest -Uri $url -OutFile $zip -MaximumRetryCount 3
    if ((Get-FileHash -LiteralPath $zip).Hash -ne $digest) { throw "Unexpected digest for $url" }
}
New-Item -ItemType Directory -Path $out | Out-Null
Download "https://github.com/anomalyco/opencode/releases/download/v$env:OPENCODE_CLI_VERSION/opencode-windows-x64-baseline.zip" "$out/cli.zip" '54bb4740b05b2be103e7dfaea15add8069a36eeffd4c3fbb940a69c2f1a0fa15'
Download 'https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip' "$out/python.zip" '9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38'
Expand-Archive "$out/cli.zip" "$out/cli"
$cli = @(Get-ChildItem "$out/cli" -Recurse -File -Filter 'opencode.exe')
if ($cli.Count -ne 1) { throw 'Missing or ambiguous OpenCode CLI' }
& ./apps/installer/scripts/package.ps1 -Out $out -Arch x64 -Profile release-thin -NoPgo -StageOnly
$env:OPENCODE_RUNE_CLI_BIN = $cli[0].FullName
node scripts/fetch-cli.mjs --target windows-x64 --dest $stage --version $env:OPENCODE_CLI_VERSION
Expand-Archive "$out/python.zip" "$stage/python"
Copy-Item "$PSScriptRoot/openwork_win.py" "$stage/python"
Copy-Item -LiteralPath '../../bundled' -Recurse -Force -Destination "$stage/openwork-bundled"
$entries = @(Get-ChildItem -LiteralPath $stage -Force | Sort-Object Name | ForEach-Object Name)
$archive = "$out/openwork.tar.zst"
& "$env:SystemRoot\System32\tar.exe" --format paxr --zstd --options 'zstd:compression-level=9,zstd:threads=0' -cf $archive -C $stage -- @entries
& ./apps/installer/scripts/package.ps1 -Out $out -Arch x64 -Profile release-thin -Payload $archive
New-Item -ItemType Directory -Path $publish | Out-Null
Move-Item "$out/OpenCode-Rune-$version-windows-x64-setup.exe" "$publish/$stem"
$hash = (Get-FileHash "$publish/$stem").Hash.ToLowerInvariant()
"$hash  $stem" | Set-Content "$publish/SHA256SUMS.txt" -Encoding ascii
Write-Host "$hash  $stem"
