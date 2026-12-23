# Capture a real per-user install on a disposable Windows runner for human review.
$ErrorActionPreference = 'Stop'
$review = Join-Path $env:RUNNER_TEMP 'review'
New-Item -ItemType Directory $review | Out-Null
$setup = (Get-ChildItem "$env:RUNNER_TEMP/publish/*.exe").FullName
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\com.makesmores.openwork'
function Run($file, $arguments) {
    $child = Start-Process -FilePath $file -ArgumentList $arguments -PassThru
    if (!$child.WaitForExit(150000)) { $child.Kill(); throw "Timed out: $file" }
    if ($child.ExitCode) { throw "$file exited with $($child.ExitCode)" }
}
if (Test-Path $key) { throw 'Use a clean Windows runner' }
Run $setup "--silent --log `"$review\install.log`""
$entry = Get-ItemProperty -LiteralPath $key
$root = $entry.InstallLocation
$exe = Join-Path $root 'opencode-desktop.exe'
$entry | Select-Object DisplayName,DisplayVersion,Publisher,InstallLocation,UninstallString | ConvertTo-Json | Set-Content "$review/registration.json"
try {
    & $exe --version | Out-File "$review/versions.txt"
    & "$root/opencode-cli.exe" --version | Out-File "$review/versions.txt" -Append
    & "$root/python/python.exe" -I -B -X utf8 -c 'import openwork_win, sqlite3, http.server, sys; print(sys.version)' | Out-File "$review/versions.txt" -Append
    Get-ChildItem $root -File -Recurse -Force | Get-FileHash | ForEach-Object {
        "$($_.Hash.ToLowerInvariant())  $([IO.Path]::GetRelativePath($root, $_.Path))"
    } | Set-Content "$review/installed.txt"
    # Record the real guest flow in an empty profile before rendering the named screens.
    $env:RUNE_DIRS_ROOT = Join-Path $env:RUNNER_TEMP 'OpenWork Guest'
    $script = Join-Path $env:RUNNER_TEMP 'guest.json'
    '{"events":[{"type":"tap","x":720,"y":313,"t":1.5},{"type":"tap","x":442,"y":724,"t":4.0}]}' | Set-Content $script
    Run $exe "--live --no-local-server --scheme light --size 1440x900 --script `"$script`" --realtime --at 6 --snap `"$review\guest.png`""
    Get-ChildItem "$env:RUNE_DIRS_ROOT/.config/opencode" -Force | Select-Object Name,Length | ConvertTo-Json | Set-Content "$review/guest-files.json"
    $env:RUNE_DIRS_ROOT = Join-Path $env:RUNNER_TEMP 'preview-profile'
    foreach ($page in 'welcome','bring','models-no-account','folder','done-no-account','settings-providers','settings-about') {
        $mode = if ($page -match '^(done|settings)') { '' } else { '--live --no-local-server' }
        Run $exe "$mode --scheme light --size 1440x900 --openwork-screen $page --at 6 --snap `"$review\$page.png`""
    }
    Remove-Item Env:RUNE_DIRS_ROOT
    Run $setup "--silent --log `"$review\reinstall.log`""
    & $exe --version | Out-File "$review/versions.txt" -Append
} finally {
    Remove-Item Env:RUNE_DIRS_ROOT -ErrorAction SilentlyContinue
    Run $exe "--uninstall --quiet --log `"$review\uninstall.log`""
    "Registration present: $(Test-Path $key)" | Set-Content "$review/after.txt"
    "Executable present: $(Test-Path $exe)" | Add-Content "$review/after.txt"
}
