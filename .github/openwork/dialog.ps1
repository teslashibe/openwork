# Exercise Setup and its registered uninstall command. Only interact with the
# Win32 task dialog owned by the process we just started on this hosted runner.
param($Setup, $Root, $Key, $Out)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or (Test-Path $Key) -or (Test-Path $Root)) { throw 'Expected a clean runner' }
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class OpenWorkDialog {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern bool PostMessage(IntPtr window, uint message, IntPtr button, IntPtr data);
    private delegate bool Callback(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, Callback visit, IntPtr data);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    public static bool HasButton(IntPtr parent, int id) {
        bool seen = false;
        EnumChildWindows(parent, (window, _) => {
            if (GetDlgCtrlID(window) == id && IsWindowVisible(window)) seen = true;
            return !seen;
        }, IntPtr.Zero);
        return seen;
    }
}
'@
function Click-OpenWorkButton($Child, $Title, $Button) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (!$Child.HasExited -and $timer.Elapsed.TotalSeconds -lt 90) {
        $Child.Refresh()
        $window = $Child.MainWindowHandle
        if ($window -ne 0 -and $Child.MainWindowTitle -ceq $Title -and [OpenWorkDialog]::HasButton($window, $Button)) {
            # On Finish, uncheck "Launch" so that setup exits without a second app instance.
            if ($Button -eq 102 -and ![OpenWorkDialog]::PostMessage($window, 1137, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Cannot uncheck Launch' }
            if (![OpenWorkDialog]::PostMessage($window, 1126, [IntPtr]$Button, [IntPtr]::Zero)) { throw 'Cannot click button' }
            return
        }
        Start-Sleep -Milliseconds 100
    }
    throw "Missing $Title button $Button (process $($Child.Id), title $($Child.MainWindowTitle))"
}
$app = Join-Path $Root 'opencode-desktop.exe'
$links = 'DesktopDirectory','Programs' | ForEach-Object { Join-Path ([Environment]::GetFolderPath($_)) "S’more OpenWork.lnk" }
foreach ($link in $links) { if (Test-Path $link) { throw "Unexpected existing shortcut: $link" } }
$setupTitle = "S’more OpenWork Setup"
foreach ($button in 2,100) {
    $install = Start-Process $Setup -ArgumentList "--dir `"$Root`" --log `"$Out\dialog-install.log`"" -PassThru
    Click-OpenWorkButton $install $setupTitle $button
    if ($button -eq 100) { Click-OpenWorkButton $install $setupTitle 102 }
    if (!$install.WaitForExit(30000)) { throw 'Setup still running' }
    "$setupTitle | $button | $($install.ExitCode) | $(Test-Path $Root) | $(Test-Path $Key)" | Add-Content "$Out/wizard.txt"
    if ($button -eq 2 -and ($install.ExitCode -ne 2 -or (Test-Path $Root) -or (Test-Path $Key))) { throw 'Setup cancellation failed' }
}
if ($install.ExitCode -or (Get-ItemProperty $Key).UninstallString -cne "`"$app`" --uninstall") { throw 'Unexpected uninstall command' }
$shell = New-Object -ComObject WScript.Shell
foreach ($link in $links) {
    if (!(Test-Path $link) -or $shell.CreateShortcut($link).TargetPath -ne $app) { throw "Incorrect shortcut: $link" }
}
try {
    $env:RUNE_DIRS_ROOT = Join-Path $env:USERPROFILE 'Launch connected René'
    $env:OPENCODE_CONFIG_DIR = Join-Path $env:RUNE_DIRS_ROOT '.config\opencode'
    $child = Start-Process $App -ArgumentList "--launch-trace `"$Out\connected.json`" --launch-trace-quit 15000" -PassThru
    $timedOut = !$child.WaitForExit(120000)
    if ($timedOut) { $child.Kill(); $child.WaitForExit() }
    "connected $($child.Id) $($child.ExitCode) timeout=$timedOut" | Add-Content "$Out/launches.txt"
    if ($timedOut -or $child.ExitCode) { throw 'Connected launch failed' }
} finally {
    Remove-Item Env:RUNE_DIRS_ROOT,Env:OPENCODE_CONFIG_DIR
    $plain = Start-Process $app -ArgumentList '--uninstall --quiet' -Wait -PassThru
    "Exit: $($plain.ExitCode)", "Registration: $(Test-Path $Key)", "Folder: $(Test-Path $Root)" | Set-Content "$Out/plain.txt"
}
