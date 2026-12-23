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
$occupied = (New-Item -ItemType Directory -Path "$env:RUNNER_TEMP/Other application").FullName
'Keep this document' | Set-Content "$occupied/notes.txt"
$attempt = Start-Process -FilePath $setup -ArgumentList "--silent --dir `"$occupied`" --log `"$review\occupied.log`"" -PassThru -Wait
"Exit: $($attempt.ExitCode)" | Set-Content "$review/occupied.txt"
Get-Content "$occupied/notes.txt" | Add-Content "$review/occupied.txt"
Run $setup "--silent --log `"$review\install.log`""
$entry = Get-ItemProperty -LiteralPath $key
$root = $entry.InstallLocation
$exe = Join-Path $root 'opencode-desktop.exe'
$entry | Select-Object DisplayName,DisplayVersion,Publisher,InstallLocation,UninstallString | ConvertTo-Json | Set-Content "$review/registration.json"
try {
    Copy-Item "$root/install.json" $review
    (Get-Item -LiteralPath 'HKCU:\Software\Classes\openwork\shell\open\command').GetValue('') | Set-Content "$review/scheme.txt"
    & $exe --version | Out-File "$review/versions.txt"
    & "$root/opencode-cli.exe" --version | Out-File "$review/versions.txt" -Append
    & "$root/python/python.exe" -I -B -X utf8 -c 'import openwork_win, sqlite3, http.server, sys; print(sys.version)' | Out-File "$review/versions.txt" -Append
    Get-ChildItem $root -File -Recurse -Force | Get-FileHash | ForEach-Object {
        "$($_.Hash.ToLowerInvariant())  $([IO.Path]::GetRelativePath($root, $_.Path))"
    } | Set-Content "$review/installed.txt"
    # Record the real guest flow in an empty profile before rendering the named screens.
    $env:RUNE_DIRS_ROOT = Join-Path $env:USERPROFILE 'OpenWork Guest René'
    $script = Join-Path $env:RUNNER_TEMP 'guest.json'
    '{"events":[{"type":"tap","x":720,"y":313,"t":1.5},{"type":"tap","x":442,"y":724,"t":4.0}]}' | Set-Content $script
    Run $exe "--live --no-local-server --scheme light --size 1440x900 --script `"$script`" --realtime --at 6 --snap `"$review\guest.png`""
    Get-ChildItem "$env:RUNE_DIRS_ROOT/.config/opencode" -Force | Select-Object Name,Length | ConvertTo-Json | Set-Content "$review/guest-files.json"
    $python = Join-Path $root 'python/python.exe'
    function Memory($request) {
        $request | ConvertTo-Json -Compress | & $python -I -B -X utf8 "$root/openwork-bundled/openwork-memory/manage.py" | ConvertFrom-Json
    }
    $files = Join-Path $env:RUNE_DIRS_ROOT '.config/opencode'
    $initial = Memory @{action='list'}
    $saved = Memory @{action='save'; version=$initial.version; text='Use short comments'; enabled=$true; share=$true; folder=$null}
    $saved | ConvertTo-Json -Depth 5 | Set-Content "$review/saved.json"
    Get-Acl "$files/.openwork-memory.json","$files/opencode.json" | ForEach-Object {
        "$($_.PSChildName) $($_.AreAccessRulesProtected) $($_.Access.Count) $($_.Access[0].IdentityReference.Value -eq [Security.Principal.WindowsIdentity]::GetCurrent().Name)"
    } | Set-Content "$review/permissions.txt"
    $read = '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"openwork_memories"}}'
    $read | & $python -I -B -X utf8 $saved.mcp | Set-Content "$review/shared.json"
    $paused = Memory @{action='pause'; version=$saved.version}
    $read | & $python -I -B -X utf8 $saved.mcp | Set-Content "$review/paused.json"
    Memory @{action='forget'; version=$paused.version; id=$saved.notes[0].id} | ConvertTo-Json | Set-Content "$review/forgotten.json"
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
    # The uninstaller removes the install directory from a second process.
    Start-Process -FilePath $exe -ArgumentList "--uninstall --quiet --log `"$review\uninstall.log`"" -Wait
    "Registration present: $(Test-Path $key)" | Set-Content "$review/after.txt"
    "Executable present: $(Test-Path $exe)" | Add-Content "$review/after.txt"
    "Scheme present: $(Test-Path 'HKCU:\Software\Classes\openwork')" | Add-Content "$review/after.txt"
}
