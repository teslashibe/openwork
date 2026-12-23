# Run only on a disposable hosted runner, before creating any test credentials.
param($App, $Out)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$env:RUNE_DIRS_ROOT) { throw 'Expected an isolated profile' }
$since = Get-Date
$env:RUNE_GPU_LOG = '1'
$env:RUST_BACKTRACE = '1'
$original = $env:RUNE_DIRS_ROOT
function Launch($name, $arguments) {
    $env:RUNE_DIRS_ROOT = Join-Path $env:USERPROFILE "Launch $name René"
    $child = Start-Process $App -ArgumentList $arguments -PassThru -RedirectStandardError "$Out/$name.err" -RedirectStandardOutput "$Out/$name.txt"
    $timedOut = !$child.WaitForExit(120000)
    if ($timedOut) { $child.Kill(); $child.WaitForExit() }
    $child.WaitForExit()
    "$name $($child.Id) $($child.ExitCode) timeout=$timedOut" | Tee-Object -FilePath "$Out/launches.txt" -Append
    if ($timedOut -or $child.ExitCode) { throw "$name failed" }
}
try {
    Launch 'version' '--version'
    Launch 'unwind' '--unwind-check'
    Launch 'window' "--no-local-server --launch-marks --launch-trace `"$Out\window.json`" --launch-trace-quit 10000"
    $off = Select-String -Path "$Out/window.err" -SimpleMatch 'updater: off (Install OpenWork updates from makesmores.com/openwork/)' -Quiet
    "Manual updates: $([bool]$off)" | Set-Content "$Out/updates.txt"
    Launch 'dark' "--live --no-local-server --scheme dark --size 1440x900 --at 6 --snap `"$Out\dark.png`""
    Launch 'default' "--live --no-local-server --scheme light --size 1440x900 --at 6 --snap `"$Out\default.png`""
    Launch 'cpu' "--live --no-local-server --renderer cpu --scheme light --size 1440x900 --at 6 --snap `"$Out\cpu.png`""
    # Force the rendering path where the original build crashed, using the same WARP adapter.
    Launch 'warp' "--live --no-local-server --renderer gpu --scheme light --size 1440x900 --at 6 --snap `"$Out\warp.png`""
    $script = Join-Path $env:RUNNER_TEMP 'guest.json'
    # Resolve the real controls by key: Windows places the footer below the Mac coordinates.
    '{"events":[{"type":"tap","key":"welcome-skip","t":1.5},{"type":"tap","key":"bring-start-fresh","t":4.0}]}' | Set-Content $script
    Launch 'guest' "--live --no-local-server --scheme light --size 1440x900 --script `"$script`" --realtime --at 6 --tree `"$env:RUNNER_TEMP\guest-tree.json`" --snap `"$Out\guest.png`""
    $tree = Get-Content "$env:RUNNER_TEMP/guest-tree.json" -Raw
    foreach ($label in 'Connect your models','Set up later','OpenRouter','ChatGPT','Claude') {
        if (!$tree.Contains("`"$label`"")) { throw "Missing guest option: $label" }
        $label | Add-Content "$Out/guest-options.txt"
    }
    # Repeat onboarding through Open the app, using a separate empty guest profile.
    '{"events":[{"type":"tap","key":"welcome-skip","t":1.5},{"type":"tap","key":"bring-start-fresh","t":4},{"type":"tap","key":"models-later","t":6},{"type":"tap","key":"folder-open-app","t":8}]}' | Set-Content $script
    Launch 'workspace' "--live --no-local-server --scheme light --size 1440x900 --script `"$script`" --realtime --at 12 --snap `"$Out\workspace.png`""
    $workspace = Join-Path $env:RUNE_DIRS_ROOT 'Documents\OpenWork'
    if (!(Test-Path $workspace -PathType Container)) { throw 'Guest setup failed to create its workspace' }
    $workspace | Set-Content "$Out/guest-workspace.txt"
    (Get-Content "$env:RUNE_DIRS_ROOT/.config/opencode/opencode.json" -Raw | ConvertFrom-Json).providers.PSObject.Properties.Name | Set-Content "$Out/guest-providers.txt"
    # Let the installed app start its bundled local server as on a normal first launch.
    $env:RUNE_DIRS_ROOT = Join-Path $env:USERPROFILE 'Launch connected René'
    $env:OPENCODE_CONFIG_DIR = Join-Path $env:RUNE_DIRS_ROOT '.config\opencode'
    $child = Start-Process $App -ArgumentList "--launch-trace `"$Out\connected.json`" --launch-trace-quit 15000" -PassThru
    $timedOut = !$child.WaitForExit(120000)
    if ($timedOut) { $child.Kill(); $child.WaitForExit() }
    "connected $($child.Id) $($child.ExitCode) timeout=$timedOut" | Add-Content "$Out/launches.txt"
    if ($timedOut -or $child.ExitCode) { throw 'Connected launch failed' }
} finally {
    $env:RUNE_DIRS_ROOT = $original
    Remove-Item Env:OPENCODE_CONFIG_DIR -ErrorAction SilentlyContinue
    Remove-Item Env:RUNE_GPU_LOG,Env:RUST_BACKTRACE
    Get-WinEvent -FilterHashtable @{LogName='Application'; Id=1000; StartTime=$since} -ErrorAction SilentlyContinue |
        Where-Object { $_.Message -like '*opencode-desktop*' } |
        Select-Object TimeCreated, Message | ConvertTo-Json -AsArray | Set-Content "$Out/errors.json"
}
