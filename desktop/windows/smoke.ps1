$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '../..')
$stage = Join-Path $env:RUNNER_TEMP "granary-win-smoke-$([guid]::NewGuid().ToString('N'))"
$install = Join-Path $stage 'Installed app'
$tooling = Join-Path $stage 'tools'
$installerDir = Join-Path $root 'out/windows-test-installers'
New-Item -ItemType Directory -Force $stage | Out-Null

npm install --prefix $tooling --ignore-scripts --no-save playwright-core@1.65.2
if ($LASTEXITCODE) { throw 'Playwright installation failed' }
$env:GRANARY_SMOKE_STAGE = $stage
$env:GRANARY_SMOKE_PLAYWRIGHT = Join-Path $tooling 'node_modules/playwright-core'
$firewall = "Granary Windows smoke $([guid]::NewGuid())"
$programs = @(
    (Join-Path $install 'Granary.exe'),
    (Join-Path $installerDir 'Granary-Windows-x64-test-0.0.1.exe'),
    (Join-Path $installerDir 'Granary-Windows-x64-test-0.0.2.exe')
)
try {
    foreach ($program in $programs) {
        New-NetFirewallRule -DisplayName $firewall -Direction Outbound -Action Block -Profile Any -Program $program -RemoteAddress @(
            '0.0.0.0-126.255.255.255', '128.0.0.0-255.255.255.255', '::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'
        ) | Out-Null
    }
    node (Join-Path $PSScriptRoot 'smoke.mjs') $installerDir
    if ($LASTEXITCODE) { throw 'Offline installer smoke test failed' }
} finally {
    Get-NetFirewallRule -DisplayName $firewall -ErrorAction SilentlyContinue | Remove-NetFirewallRule
}
