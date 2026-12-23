$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$since = Get-Date
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\com.makesmores.openwork'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or (Test-Path $key)) { throw 'Use a clean hosted runner' }
$out = "$env:RUNNER_TEMP/runtime"
$name = 'Smore-OpenWork-0.0.4-rc.10-windows-x64-setup.exe'
$setup = "$env:RUNNER_TEMP/publish/$name"
$hash = (Get-FileHash $setup).Hash.ToLowerInvariant()
if ((Get-Content "$env:RUNNER_TEMP/publish/SHA256SUMS.txt" -Raw).Trim() -cne "$hash  $name") { throw 'Setup checksum mismatch' }
"$hash  $name" | Set-Content "$out/SHA256SUMS.txt"
$root = Join-Path $env:LOCALAPPDATA 'Programs\OpenWork Preview René'
if (Test-Path $root) { throw 'Occupied installation folder' }
$install = Start-Process $setup -ArgumentList "--silent --dir `"$root`" --log `"$out\install.log`"" -Wait -PassThru
if ($install.ExitCode -or (Get-ItemProperty $key).InstallLocation -ne $root) { throw 'Cannot install to the custom folder' }
$app = Join-Path $root 'opencode-desktop.exe'
try {
    foreach ($test in @(
        @{ name = 'plan'; arguments = '--uninstall --plan' },
        @{ name = 'quiet-plan'; arguments = '--uninstall --quiet --plan' },
        @{ name = 'plan-log'; arguments = "--uninstall --plan --log `"$out\plan.log`"" }
    )) {
        $name = $test.name
        $child = Start-Process $app -ArgumentList $test.arguments -PassThru -RedirectStandardOutput "$out/$name.txt" -RedirectStandardError "$out/$name.err"
        if (!$child.WaitForExit(15000)) { $child.Kill(); throw "$name timed out" }
        $child.WaitForExit()
        "$name exit=$($child.ExitCode) receipt=$(Test-Path "$root/install.json") entry=$(Test-Path $key)" | Tee-Object -FilePath "$out/plan-results.txt" -Append
        if ($child.ExitCode -or !(Test-Path "$root/install.json") -or !(Test-Path $key)) { throw 'Invalid uninstall plan' }
        if ("delete $root" -cnotin (Get-Content "$out/$name.txt")) { throw 'Plan did not name the installation' }
    }
    $env:RUNE_DIRS_ROOT = Join-Path $env:USERPROFILE 'OpenWork Review René'
    New-Item -ItemType Directory $env:RUNE_DIRS_ROOT | Out-Null
    & "$PSScriptRoot/launch.ps1" $app $out
    $tools = New-Item -ItemType Directory "$env:RUNNER_TEMP/helpers"
    Copy-Item source/packages/desktop/plugins/smore-openwork/*.js $tools
    Copy-Item "$PSScriptRoot/runtime.cjs" $tools
    Copy-Item "$PSScriptRoot/provider.cjs" $tools
    & "$root/python/python.exe" -I -B -X utf8 "$PSScriptRoot/credential.py" | Set-Content "$out/credential.json"
    node --experimental-strip-types "$tools/runtime.cjs" $root $out
    $paths = Get-Content "$out/paths.json" -Raw | ConvertFrom-Json
    foreach ($path in $paths) {
        $acl = Get-Acl -LiteralPath $path
        [ordered]@{
            name = Split-Path -Leaf $path
            protected = $acl.AreAccessRulesProtected
            access = @($acl.Access | ForEach-Object {
                [ordered]@{ user = $_.IdentityReference.Value -eq [Security.Principal.WindowsIdentity]::GetCurrent().Name
                    sid = $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
                    type = $_.AccessControlType.ToString()
                    rights = $_.FileSystemRights.ToString() }
            })
        } | ConvertTo-Json -Depth 4 -Compress | Add-Content "$out/access.jsonl"
    }
    $local = New-Item -ItemType Directory "$env:USERPROFILE/OpenWork Local René"
    node "$tools/provider.cjs" "$root/opencode-cli.exe" "$root/python/python.exe" "$root/openwork-bundled/openwork-memory/manage.py" $local.FullName
    Copy-Item "$local/provider.json" $out
    Remove-Item Env:RUNE_DIRS_ROOT
    Move-Item "$root/install.json" "$out/install.json"
    try {
        $reinstall = Start-Process $setup -ArgumentList "--silent --log `"$out\refused-reinstall.log`"" -Wait -PassThru
        $remove = Start-Process $app -ArgumentList "--uninstall --quiet --log `"$out\refused-uninstall.log`"" -Wait -PassThru
        "Reinstall: $($reinstall.ExitCode)", "Removal: $($remove.ExitCode)", "Registration: $(Test-Path $key)", "Application: $(Test-Path $app)" | Set-Content "$out/without-receipt.txt"
        if ($reinstall.ExitCode -ne 1 -or $remove.ExitCode -ne 1) { throw 'Missing receipt was not refused' }
    } finally { Copy-Item "$out/install.json" "$root/install.json" }
} finally {
    Remove-Item Env:RUNE_DIRS_ROOT -ErrorAction SilentlyContinue
    $uninstall = Start-Process $app -ArgumentList "--uninstall --quiet --log `"$out\uninstall.log`"" -Wait -PassThru -RedirectStandardError "$out/uninstall.err"
    "Exit: $($uninstall.ExitCode)", "Registration: $(Test-Path $key)", "Folder: $(Test-Path $root)" | Set-Content "$out/cleanup.txt"
    if ($uninstall.ExitCode -or (Test-Path $key) -or (Test-Path $root)) { throw 'Incomplete custom uninstall' }
}
foreach ($i in 1..10) {
    $env:CHECK_FINISH = if ($i % 2) { 'visible' } else { 'immediate' }
    $folder = New-Item -ItemType Directory "$env:RUNNER_TEMP/dialog-$i"
    $prefix = if ($i -eq 1) { '' } else { "$i-" }
    try {
        & pwsh -NoProfile -File "$PSScriptRoot/dialog.ps1" $setup $root $key $folder.FullName
        if ($LASTEXITCODE) { throw "Dialog $i failed" }
        "$i $env:CHECK_FINISH passed" | Add-Content "$out/runs.txt"
    } finally {
        Get-ChildItem $folder -File | ForEach-Object { Copy-Item $_.FullName "$out/$prefix$($_.Name)" }
    }
}
$faults = @(Get-WinEvent -FilterHashtable @{LogName='Application'; Id=1000,1001; StartTime=$since} -ErrorAction SilentlyContinue |
    Where-Object { $_.Message -like '*OpenWork*' -or $_.Message -like '*opencode-desktop*' } |
    Select-Object Id, TimeCreated, Message)
ConvertTo-Json -InputObject $faults | Set-Content "$out/application-faults.json"
if ($faults.Count) { throw 'Windows recorded a fault during review' }
