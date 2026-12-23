# Exercise the packaged desktop against its own local service on a clean runner.
param($App, $Out)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$env:RUNE_DIRS_ROOT) { throw 'Expected a disposable launch' }
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class OpenWorkLaunch {
    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
}
'@
$original = $env:RUNE_DIRS_ROOT
try {
    $env:RUNE_DIRS_ROOT = Join-Path $env:USERPROFILE 'Launch connected René'
    $env:OPENCODE_CONFIG_DIR = Join-Path $env:RUNE_DIRS_ROOT '.config\opencode'
    $start = [Diagnostics.ProcessStartInfo]::new($App, "--launch-marks --launch-trace `"$Out\connected.json`" --launch-trace-quit 15000")
    $start.UseShellExecute = $false
    $start.RedirectStandardOutput = $true
    $child = [Diagnostics.Process]::Start($start)
    $timer = [Diagnostics.Stopwatch]::StartNew()
    # The static welcome page doesn't repaint just because the server answered.
    # Exercise a normal resize so Rune's on_frame_drawn hook can observe live content.
    $resized = $false
    while (!$child.HasExited -and $timer.Elapsed.TotalSeconds -lt 60) {
        $next = $child.StandardOutput.ReadLineAsync()
        if (!$next.Wait(30000) -or $null -eq $next.Result) { break }
        $line = $next.Result
        if ($line.StartsWith('launch-mark ')) { $line | Add-Content "$Out/connected.txt" }
        if (!$resized -and $line.StartsWith('launch-mark server.answered ')) {
            $child.Refresh()
            $window = $child.MainWindowHandle
            [uint32]$owner = 0
            [void][OpenWorkLaunch]::GetWindowThreadProcessId($window, [ref]$owner)
            if ($owner -ne $child.Id) { throw 'Unexpected window owner' }
            if (![OpenWorkLaunch]::SetWindowPos($window, [IntPtr]::Zero, 0, 0, 1040, 740, 0x16)) { throw 'Could not resize the desktop' }
            "Resized $owner after the local server answered" | Set-Content "$Out/resize.txt"
            $resized = $true
        }
    }
    $timedOut = !$child.WaitForExit(120000)
    if ($timedOut) { $child.Kill(); $child.WaitForExit() }
    "connected $($child.Id) $($child.ExitCode) timeout=$timedOut" | Add-Content "$Out/launches.txt"
    if ($timedOut -or $child.ExitCode) { throw 'Connected launch failed' }
    if (!$resized) { throw 'No server response before resize' }
    $marks = (Get-Content -Raw "$Out/connected.json" | ConvertFrom-Json).marks_ns
    if (!$marks.'content.live' -or !$marks.'server.answered' -or $marks.'server.failed') { throw 'No live content after resize' }
} finally {
    $env:RUNE_DIRS_ROOT = $original
    Remove-Item Env:OPENCODE_CONFIG_DIR -ErrorAction SilentlyContinue
}
