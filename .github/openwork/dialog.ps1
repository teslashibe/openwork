# Exercise Setup and its registered uninstall command. Only interact with the
# Win32 task dialog owned by the process we just started on this hosted runner.
param($Setup, $Root, $Key, $Out)
$ErrorActionPreference = 'Stop'
$since = Get-Date
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or (Test-Path $Key) -or (Test-Path $Root)) { throw 'Expected a clean runner' }
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class OpenWorkDialog {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern bool PostMessage(IntPtr window, uint message, IntPtr button, IntPtr data);
}
'@
function Click-OpenWorkButton($Child, $Title, $Button) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (!$Child.HasExited -and $timer.Elapsed.TotalSeconds -lt 90) {
        $Child.Refresh()
        $window = $Child.MainWindowHandle
        # TaskDialog uses DirectUI. Its buttons need not have child HWNDs.
        # Wait for this process's TDN_NAVIGATED notification, independent of worker timing.
        $ready = $Button -ne 102 -or (Select-String -Path "$Out/dialog-install.log" -SimpleMatch "[setup pid $($Child.Id)] Finish page ready" -Quiet)
        if ($window -ne 0 -and $Child.MainWindowTitle -ceq $Title -and $ready) {
            if ($Button -eq 102 -and $env:CHECK_FINISH -eq 'visible') {
                Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
                $dialog = [System.Windows.Automation.AutomationElement]::FromHandle($window)
                $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, 'Finish')
                $finish = $dialog.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
                if (!$finish -or !$finish.Current.IsEnabled -or $finish.Current.IsOffscreen) {
                    Start-Sleep -Milliseconds 100
                    continue
                }
                if ($finish.Current.ProcessId -ne $Child.Id) { throw 'Wrong Finish owner' }
                "Finish ready in $($Child.Id)" | Add-Content "$Out/controls.txt"
            }
            "$($Child.Id) $button $([DateTime]::UtcNow.ToString('O'))" | Add-Content "$Out/clicks.txt"
            # On Finish, uncheck "Launch" so that setup exits without a second app instance.
            if ($Button -eq 102 -and ![OpenWorkDialog]::PostMessage($window, 1137, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Cannot uncheck Launch' }
            if (![OpenWorkDialog]::PostMessage($window, 1126, [IntPtr]$Button, [IntPtr]::Zero)) { throw 'Cannot click button' }
            return
        }
        Start-Sleep -Milliseconds $(if ($Button -eq 102 -and $env:CHECK_FINISH -eq 'immediate') { 3 } else { 100 })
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
    if (!$install.WaitForExit(60000)) { throw 'Setup still running' }
    "$setupTitle | $button | $($install.ExitCode) | $(Test-Path $Root) | $(Test-Path $Key)" | Add-Content "$Out/wizard.txt"
    if ($button -eq 2 -and ($install.ExitCode -ne 2 -or (Test-Path $Root) -or (Test-Path $Key))) { throw 'Setup cancellation failed' }
}
if ($install.ExitCode) {
    Get-WinEvent -FilterHashtable @{LogName='Application'; Id=1000,1001; StartTime=$since} -ErrorAction SilentlyContinue |
        Where-Object { $_.Message -like '*OpenWork*' -or $_.Message -like '*opencode-desktop*' } |
        Select-Object TimeCreated, Message | ConvertTo-Json -AsArray | Set-Content "$Out/setup-errors.json"
    throw "Setup exited $($install.ExitCode) after Install"
}
if (Select-String -Path "$Out/dialog-install.log" -SimpleMatch "[setup pid $($install.Id)] started " -Quiet) { throw 'Setup ignored the unchecked Launch option' }
if ((Get-ItemProperty $Key).UninstallString -cne "`"$app`" --uninstall") { throw 'Unexpected uninstall command' }
$shell = New-Object -ComObject WScript.Shell
foreach ($link in $links) {
    if (!(Test-Path $link) -or $shell.CreateShortcut($link).TargetPath -ne $app) { throw "Incorrect shortcut: $link" }
}
$title = "Uninstall S’more OpenWork"
foreach ($button in 2,100) {
    $child = Start-Process $app -ArgumentList '--uninstall' -PassThru -RedirectStandardError "$Out/dialog-$button.err"
    Click-OpenWorkButton $child $title $button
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
    foreach ($link in $links) { if ((Test-Path $link) -ne $cancel) { throw "Shortcut cleanup: $link" } }
    if ($child.ExitCode -ne $(if ($cancel) { 2 } else { 0 }) -or $folder -ne $cancel -or $entry -ne $cancel -or $scheme -ne $cancel) {
        throw 'Unexpected uninstall result'
    }
}
