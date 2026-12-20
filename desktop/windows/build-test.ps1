$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '../..')
Set-Location $root

$installers = Join-Path $root 'out/windows-test-installers'
New-Item -ItemType Directory -Force $installers | Out-Null
$compiler = (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source
if (!$compiler) {
    $compiler = @(${env:ProgramFiles(x86)}, $env:ProgramFiles) |
        ForEach-Object { Join-Path $_ 'Inno Setup 6/ISCC.exe' } |
        Where-Object { Test-Path $_ } |
        Select-Object -First 1
}
if (!$compiler) { throw 'Inno Setup 6 is required' }
$metadata = Join-Path $root 'package.json'
$original = [System.IO.File]::ReadAllText($metadata)
$encoding = [System.Text.UTF8Encoding]::new($false)
$source = Join-Path $root 'out/Granary-win32-x64'

pnpm build
if ($LASTEXITCODE) { throw 'Desktop build failed' }
try {
    foreach ($version in '0.0.1', '0.0.2') {
        $manifest = $original | ConvertFrom-Json
        $manifest.version = $version
        [System.IO.File]::WriteAllText($metadata, ($manifest | ConvertTo-Json -Depth 100), $encoding)
        pnpm exec electron-forge package --platform=win32 --arch=x64
        if ($LASTEXITCODE) { throw "Electron packaging failed for $version" }

        & $compiler "/DTestVersion=$version" "/DPackageDir=$source" "/DInstallerDir=$installers" (Join-Path $PSScriptRoot 'test-installer.iss')
        if ($LASTEXITCODE) { throw "Installer build failed for $version" }
    }
} finally {
    [System.IO.File]::WriteAllText($metadata, $original, $encoding)
}
