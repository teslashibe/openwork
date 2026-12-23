# Diagnostic control for b2a48bad only. No release is verified here.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Use a new GitHub runner' }
$out = "$env:RUNNER_TEMP/runtime"
$setup = (Get-ChildItem "$env:RUNNER_TEMP/publish/*.exe").FullName
if ((Get-FileHash $setup).Hash -ne '09775e25184762974bf4145c2646cad4a9e06ad4694b2a17a06523076d93252d') { throw 'Wrong diagnostic build' }
$upstream = Join-Path $env:RUNNER_TEMP 'opencode-desktop-win-x64.exe'
Invoke-WebRequest 'https://github.com/anomalyco/opencode/releases/download/v2.6.6/opencode-desktop-win-x64.exe' -OutFile $upstream -MaximumRetryCount 3
if ((Get-FileHash $upstream).Hash -ne '695356f591ef62c6f92768e17309e6caa5fca137bcc8ccf6834f80d175804267') { throw 'Unexpected OpenCode installer' }
$base = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
foreach ($installer in $upstream,$setup) {
    $child = Start-Process $installer -ArgumentList '--silent' -PassThru -Wait
    if ($child.ExitCode) { throw 'Install failed' }
}
$original = (Get-ItemProperty "$base\ai.opencode.desktop").InstallLocation
$root = (Get-ItemProperty "$base\com.makesmores.openwork").InstallLocation
# Only the copy in TEMP receives the candidate helper. Leave both installations intact.
$python = Join-Path $env:RUNNER_TEMP 'Python René'
Copy-Item "$root/python" $python -Recurse
Copy-Item 'candidate/.github/openwork/openwork_win.py' $python -Force
$env:RUNE_DIRS_ROOT = Join-Path $env:USERPROFILE 'File control René'
New-Item -ItemType Directory $env:RUNE_DIRS_ROOT | Out-Null
@'
import os, tempfile, openwork_win
from pathlib import Path
home = Path(os.environ['RUNE_DIRS_ROOT'])
fd, name = tempfile.mkstemp(dir=home)
with os.fdopen(fd, 'wb') as out:
    openwork_win.protect(name)
    out.write(b'private')
os.replace(name, home / 'file.json')
directory = Path(tempfile.mkdtemp(dir=home))
openwork_win.protect(directory)
(directory / 'instructions').mkdir()
(directory / 'instructions' / 'AGENTS.md').write_text('example')
'@ | & "$python/python.exe" -I -B -X utf8 -
Get-ChildItem $env:RUNE_DIRS_ROOT -Recurse -Force | ForEach-Object {
    $a = Get-Acl -LiteralPath $_.FullName
    "$($a.PSChildName) $($a.AreAccessRulesProtected) $($a.Access.Count) $($a.Access[0].IdentityReference.Value -eq [Security.Principal.WindowsIdentity]::GetCurrent().Name) $($a.Sddl)"
} | Set-Content "$out/control-acl.txt"
$env:RUNE_GPU_LOG = '1'
function Render($name, $folder, $extra) {
    $env:RUNE_DIRS_ROOT = Join-Path $env:USERPROFILE "Control $name René"
    $argsLine = "--live --no-local-server --scheme light --size 1440x900 $extra --at 6 --snap `"$out\$name.png`""
    $child = Start-Process "$folder/opencode-desktop.exe" -ArgumentList $argsLine -RedirectStandardError "$out/$name.err" -PassThru
    $timeout = !$child.WaitForExit(110000)
    if ($timeout) { $child.Kill() }
    $child.WaitForExit()
    "$name exit=$($child.ExitCode) timeout=$timeout" | Add-Content "$out/control.txt"
}
Render 'upstream' $original ''
Render 'without-welcome' $root '--openwork-screen bring'
Render 'without-welcome-cpu' $root '--openwork-screen bring --renderer cpu'
