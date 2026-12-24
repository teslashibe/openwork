# Capture a real per-user install on a disposable Windows runner for human review.
$ErrorActionPreference = 'Stop'
$review = Join-Path $env:RUNNER_TEMP 'review'
New-Item -ItemType Directory $review | Out-Null
$setup = (Get-ChildItem "$env:RUNNER_TEMP/publish/*.exe").FullName
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\com.makesmores.openwork'
$upstreamKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ai.opencode.desktop'
function Run($file, $arguments) {
    $stream = Join-Path $review "launch-$([IO.Path]::GetRandomFileName()).log"
    $child = Start-Process -FilePath $file -ArgumentList $arguments -PassThru -RedirectStandardError $stream
    if (!$child.WaitForExit(150000)) { $child.Kill(); throw "Timed out: $file" }
    $child.WaitForExit()
    "$($child.Id) $($child.ExitCode) $stream $arguments" | Add-Content "$review/launches.txt"
    if ($child.ExitCode -and $env:RUNE_DIRS_ROOT -and (Test-Path $env:RUNE_DIRS_ROOT)) {
        Get-ChildItem $env:RUNE_DIRS_ROOT -Filter last-fault.txt -Recurse -File | Copy-Item -Destination $review
    }
    if ($child.ExitCode) { throw "$file exited with $($child.ExitCode)" }
}
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or (Test-Path $key) -or (Test-Path $upstreamKey)) {
    throw 'Use a clean GitHub-hosted Windows runner'
}
# Record the official desktop installation before and after installing OpenWork.
$upstream = Join-Path $env:RUNNER_TEMP 'opencode-desktop-win-x64.exe'
Invoke-WebRequest 'https://github.com/anomalyco/opencode/releases/download/v2.6.6/opencode-desktop-win-x64.exe' -OutFile $upstream -MaximumRetryCount 3
if ((Get-FileHash $upstream).Hash -ne '695356f591ef62c6f92768e17309e6caa5fca137bcc8ccf6834f80d175804267') {
    throw 'Unexpected OpenCode installer'
}
Run $upstream '--silent'
function Record-OpenCode($stage) {
    $other = Get-ItemProperty -LiteralPath $upstreamKey
    [ordered]@{
        root = $other.InstallLocation
        version = $other.DisplayVersion
        command = (Get-Item -LiteralPath 'HKCU:\Software\Classes\opencode\shell\open\command').GetValue('')
        exe = (Get-FileHash "$($other.InstallLocation)/opencode-desktop.exe").Hash
        dll = (Get-FileHash "$($other.InstallLocation)/opencode-desktop.dll").Hash
    } | ConvertTo-Json | Set-Content "$review/opencode-$stage.json"
}
Record-OpenCode 'before'
$otherRoot = (Get-ItemProperty -LiteralPath $upstreamKey).InstallLocation
$attempt = Start-Process -FilePath $setup -ArgumentList "--silent --dir `"$otherRoot`" --log `"$review\overlap.log`"" -PassThru -Wait
"Exit: $($attempt.ExitCode)" | Set-Content "$review/overlap.txt"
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
    Record-OpenCode 'alongside'
    Copy-Item "$root/install.json" $review
    (Get-Item -LiteralPath 'HKCU:\Software\Classes\openwork\shell\open\command').GetValue('') | Set-Content "$review/scheme.txt"
    & $exe --version | Out-File "$review/versions.txt"
    & "$root/opencode-cli.exe" --version | Out-File "$review/versions.txt" -Append
    & "$root/python/python.exe" -I -B -X utf8 -c 'import openwork_win, sqlite3, http.server, sys; print(sys.version)' | Out-File "$review/versions.txt" -Append
    Get-ChildItem $root -File -Recurse -Force | Get-FileHash | ForEach-Object {
        "$($_.Hash.ToLowerInvariant())  $([IO.Path]::GetRelativePath($root, $_.Path))"
    } | Set-Content "$review/installed.txt"
    $env:RUNE_DIRS_ROOT = Join-Path $env:RUNNER_TEMP 'window'
    $env:RUNE_GPU_LOG = '1'
    Run $exe "--no-local-server --launch-marks --launch-trace `"$review\window.json`" --launch-trace-quit 8000"
    # Record the real guest flow in an empty profile before rendering the named screens.
    $env:RUNE_DIRS_ROOT = Join-Path $env:USERPROFILE 'OpenWork Guest René'
    $script = Join-Path $env:RUNNER_TEMP 'guest.json'
    '{"events":[{"type":"tap","x":720,"y":313,"t":1.5},{"type":"tap","x":442,"y":724,"t":4.0}]}' | Set-Content $script
    Run $exe "--live --no-local-server --scheme light --size 1440x900 --script `"$script`" --realtime --at 6 --snap `"$review\guest.png`""
    $files = Join-Path $env:RUNE_DIRS_ROOT '.config/opencode'
    Get-ChildItem $files -Force | Select-Object Name,Length | ConvertTo-Json -AsArray | Set-Content "$review/guest-files.json"
    (Get-Content "$files/opencode.json" -Raw | ConvertFrom-Json).providers.PSObject.Properties.Name | Set-Content "$review/providers.txt"
    $python = Join-Path $root 'python/python.exe'
    # Use the plugin's own migration scripts with the installed Python runtime.
    $tools = New-Item -ItemType Directory -Path "$env:RUNNER_TEMP/helpers"
    Copy-Item 'plugins/smore-openwork/config.js','plugins/smore-openwork/migration.js' $tools.FullName
    $source = (New-Item -ItemType Directory -Path "$env:RUNE_DIRS_ROOT/.codex").FullName
    'Keep release notes short' | Set-Content "$source/AGENTS.md"
    Push-Location $tools.FullName
    try {
        @'
const migration = require("./migration.js");
const { execFileSync } = require("node:child_process");
const runtime = { RunAsync: async ({args}) => ({
    ok: true, stdout: execFileSync(process.argv[2], ["-X", "utf8", "-B", ...args], {encoding: "utf8"})
}) };
(async () => {
    const scan = await migration.scanMacToolsAsync(runtime);
    // Everything found starts ticked, so the list names what stays behind: all but Codex's instructions.
    const archive = await migration.importMacToolsAsync(runtime, ["cc", "oc", "cu", "cx/skills", "cx/tools", "cx/sess"]);
    const workspace = await migration.prepareWorkspaceFolderAsync(runtime, {mode: "new"});
    console.log(JSON.stringify({scan, archive, workspace}));
})();
'@ | node --input-type=commonjs - $python | Set-Content "$review/migration.json"
    } finally { Pop-Location }
    $migration = Get-Content "$review/migration.json" -Raw | ConvertFrom-Json
    Get-Content "$($migration.archive.dest)/instructions/codex-AGENTS.md" | Set-Content "$review/archive.txt"
    Get-Content "$source/AGENTS.md" | Add-Content "$review/archive.txt"
    Get-Item $migration.workspace.path | Select-Object -ExpandProperty FullName | Set-Content "$review/workspace.txt"
    function Memory($request) {
        $request | ConvertTo-Json -Compress | & $python -I -B -X utf8 "$root/openwork-bundled/openwork-memory/manage.py" | ConvertFrom-Json
    }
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
    $cleanup = Start-Process -FilePath $exe -ArgumentList "--uninstall --quiet --log `"$review\uninstall.log`"" -Wait -PassThru -RedirectStandardError "$review/uninstall.err"
    "Registration present: $(Test-Path $key)" | Set-Content "$review/after.txt"
    "Executable present: $(Test-Path $exe)" | Add-Content "$review/after.txt"
    "Scheme present: $(Test-Path 'HKCU:\Software\Classes\openwork')" | Add-Content "$review/after.txt"
    Record-OpenCode 'after'
    if ($cleanup.ExitCode -or (Test-Path $key) -or (Test-Path $root) -or (Test-Path 'HKCU:\Software\Classes\openwork')) {
        throw "Incomplete uninstall (exit $($cleanup.ExitCode))"
    }
}
