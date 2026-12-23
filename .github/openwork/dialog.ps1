# Run the registered command on a fresh, disposable installation. Only interact
# with the Win32 task dialog owned by the process we just started.
param($Setup, $Root, $Key, $Out)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or (Test-Path $Key) -or (Test-Path $Root)) { throw 'Expected a clean runner' }
$install = Start-Process $Setup -ArgumentList "--silent --dir `"$Root`" --log `"$Out\dialog-install.log`"" -Wait -PassThru
$app = Join-Path $Root 'opencode-desktop.exe'
if ($install.ExitCode -or (Get-ItemProperty $Key).UninstallString -cne "`"$app`" --uninstall") { throw 'Unexpected uninstall command' }
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class OpenWorkDialog {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern bool PostMessage(IntPtr window, uint message, IntPtr button, IntPtr data);
}
'@
foreach ($button in 2,100) {
    $child = Start-Process $app -ArgumentList '--uninstall' -PassThru -RedirectStandardError "$Out/dialog-$button.err"
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (!$child.HasExited -and $child.MainWindowHandle -eq 0 -and $timer.Elapsed.TotalSeconds -lt 20) {
        Start-Sleep -Milliseconds 100
        $child.Refresh()
    }
    $title = $child.MainWindowTitle
    if ($title -cne "Uninstall S’more OpenWork") { throw "Unexpected dialog: $title" }
    # TDM_CLICK_BUTTON with the dialog's own Cancel and Uninstall ids.
    if (![OpenWorkDialog]::PostMessage($child.MainWindowHandle, 1126, [IntPtr]$button, [IntPtr]::Zero)) { throw 'Dialog unavailable' }
    if (!$child.WaitForExit(30000)) { throw 'No response to dialog button' }
    $child.WaitForExit()
    if ($button -eq 100) {
        $cleanup = Get-Process -Name "opencode-rune-uninstall-$($child.Id)" -ErrorAction SilentlyContinue
        if ($cleanup -and !$cleanup.WaitForExit(30000)) { throw 'Uninstall helper is still running' }
    }
    $folder = Test-Path $Root
    $entry = Test-Path $Key
    $scheme = Test-Path 'HKCU:\Software\Classes\openwork'
    "$title | $button | $($child.ExitCode) | $folder | $entry | $scheme" | Add-Content "$Out/dialog.txt"
    $cancel = $button -eq 2
    if ($child.ExitCode -ne $(if ($cancel) { 2 } else { 0 }) -or $folder -ne $cancel -or $entry -ne $cancel -or $scheme -ne $cancel) {
        throw 'Unexpected uninstall result'
    }
}
