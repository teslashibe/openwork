$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Disposable Windows jobs only' }
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\com.makesmores.openwork'
$root = Join-Path $env:LOCALAPPDATA 'Programs\OpenWork Preview René'
$setup = "$env:RUNNER_TEMP/publish/Smore-OpenWork-0.0.4-rc.10-windows-x64-setup.exe"
if ((Get-FileHash $setup).Hash -ne '9b1d92e2da27e8f9248b378d1d87873db682fe3fab82f4e3efdfeb741dae108e') { throw 'Unexpected installer' }
$out = "$env:RUNNER_TEMP/runtime"
$failed = 0
foreach ($i in 1..12) {
    $folder = New-Item -ItemType Directory "$env:RUNNER_TEMP/attempt-$i"
    $env:CHECK_FINISH = if ($i % 3) { 'immediate' } else { 'visible' }
    $timer = [Diagnostics.Stopwatch]::StartNew()
    & pwsh -NoProfile -File "$PSScriptRoot/dialog.ps1" $setup $root $key $folder.FullName
    $code = $LASTEXITCODE
    Get-ChildItem $folder -File | ForEach-Object { Copy-Item $_.FullName "$out/$i-$($_.Name)" }
    "$i action=$env:CHECK_FINISH exit=$code elapsed=$($timer.Elapsed.TotalSeconds)" | Tee-Object -FilePath "$out/runs.txt" -Append
    if ($code) {
        $failed++
        Get-Process -Name 'Smore-OpenWork-0.0.4-rc.10-windows-x64-setup' -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -eq $setup } | Stop-Process
        if ((Test-Path "$root/install.json") -and (Get-ItemProperty $key).InstallLocation -eq $root) {
            $uninstall = Start-Process "$root/opencode-desktop.exe" -ArgumentList "--uninstall --quiet --log `"$out\$i-cleanup.log`"" -Wait -PassThru
            if ($uninstall.ExitCode -or (Test-Path $key) -or (Test-Path $root)) { throw 'Failed cleanup' }
        } else { throw 'Unexpected installation state' }
    }
}
if ($failed) { throw "$failed dialog failures" }
