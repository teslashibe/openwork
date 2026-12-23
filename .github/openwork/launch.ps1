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
    $timedOut = !$child.WaitForExit(100000)
    if ($timedOut) { $child.Kill(); $child.WaitForExit() }
    $child.WaitForExit()
    "$name $($child.Id) $($child.ExitCode) timeout=$timedOut" | Tee-Object -FilePath "$Out/launches.txt" -Append
}
try {
    Launch 'version' '--version'
    Launch 'unwind' '--unwind-check'
    Launch 'window' "--no-local-server --launch-marks --launch-trace `"$Out\window.json`" --launch-trace-quit 1500"
    Launch 'default' "--live --no-local-server --scheme light --size 1440x900 --at 6 --snap `"$Out\default.png`""
    Launch 'cpu' "--live --no-local-server --renderer cpu --scheme light --size 1440x900 --at 6 --snap `"$Out\cpu.png`""
    $script = Join-Path $env:RUNNER_TEMP 'guest.json'
    '{"events":[{"type":"tap","x":720,"y":313,"t":1.5},{"type":"tap","x":442,"y":724,"t":4.0}]}' | Set-Content $script
    Launch 'guest' "--live --no-local-server --scheme light --size 1440x900 --script `"$script`" --realtime --at 6 --snap `"$Out\guest.png`""
} finally {
    $env:RUNE_DIRS_ROOT = $original
    Remove-Item Env:RUNE_GPU_LOG,Env:RUST_BACKTRACE
    Get-WinEvent -FilterHashtable @{LogName='Application'; Id=1000; StartTime=$since} -ErrorAction SilentlyContinue |
        Where-Object { $_.Message -like '*opencode-desktop*' } |
        Select-Object TimeCreated, Message | ConvertTo-Json -AsArray | Set-Content "$Out/errors.json"
}
