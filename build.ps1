# Run on Windows x64 with PowerShell 7, .NET SDK 8 and Node/npm.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$cache = Join-Path $PSScriptRoot 'build'
$stage = Join-Path $cache ('publish-' + [guid]::NewGuid().ToString('N'))
$dest = Join-Path $stage 'Multi Codex'
New-Item -ItemType Directory -Path "$dest\Runtime","$dest\Notices" -Force | Out-Null
$env:NUGET_PACKAGES = Join-Path $cache 'nuget'
$env:npm_config_cache = Join-Path $cache 'npm'
$env:DOTNET_CLI_HOME = $cache
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'

npm.cmd ci --prefix App --ignore-scripts --no-fund --no-audit
if ($LASTEXITCODE) { throw 'Engine dependencies failed.' }
$node = 'v24.24.0'
$hash = '48D1892809AC34D21AED7B21B3FBF6D6A4273B34A6637215E02F2D8FCEFCB38E'
Invoke-WebRequest "https://nodejs.org/dist/$node/win-x64/node.exe" -OutFile "$dest\Runtime\node.exe"
if ((Get-FileHash "$dest\Runtime\node.exe").Hash -ne $hash) { throw 'Node runtime checksum mismatch.' }
if ((Get-AuthenticodeSignature "$dest\Runtime\node.exe").Status -ne 'Valid') { throw 'Node runtime signature could not be verified.' }
Invoke-WebRequest "https://raw.githubusercontent.com/nodejs/node/$node/LICENSE" -OutFile "$dest\Runtime\LICENSE.txt"
& "$dest\Runtime\node.exe" --test "Tests/*.test.cjs"
if ($LASTEXITCODE) { throw 'Engine tests failed.' }
dotnet publish Desktop/Relay.csproj -c Release -o $dest
if ($LASTEXITCODE) { throw 'Desktop publish failed.' }
& ./Tests/reset-clock.ps1 -AssemblyPath "$dest\Multi Codex.dll"

# Allow only engine sources and the WebSocket transport. Never package a working installation.
New-Item -ItemType Directory "$dest\App" | Out-Null
Copy-Item App/*.cjs,App/package*.json "$dest\App"
New-Item -ItemType Directory "$dest\App\node_modules" | Out-Null
Copy-Item -LiteralPath App/node_modules/ws -Destination "$dest\App\node_modules\ws" -Recurse
Copy-Item App/node_modules/ws/LICENSE "$dest\Notices\ws-LICENSE.txt"
Copy-Item Media/*-LICENSE.txt "$dest\Notices"
Copy-Item README.md,ENGINE.md,SECURITY.md "$dest"
# Include only the synthetic illustrations referenced from the offline guide.
New-Item -ItemType Directory "$dest\Media" | Out-Null
Copy-Item -LiteralPath 'Media/Workspaces.png','Media/Routing.png','Media/Mini.png','Media/Connection.png','Media/Paper.png','Media/Appearance.png','Media/Logo.png' -Destination "$dest\Media"
foreach ($package in 'microsoft.web.webview2','microsoft.netcore.app.runtime.win-x64','microsoft.windowsdesktop.app.runtime.win-x64') {
  Get-ChildItem "$env:NUGET_PACKAGES\$package\*\*" -File |
    Where-Object { $_.Name -match '^(LICENSE|NOTICE|THIRD-PARTY-NOTICES)(\.txt)?$' } |
    ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination "$dest\Notices\$package-$($_.Name)" }
}
$version = ([xml](Get-Content Desktop/Relay.csproj -Raw)).Project.PropertyGroup.Version
$zip = Join-Path $cache "Multi-Codex-$version-win-x64.zip"
tar.exe -a -cf $zip -C $stage "Multi Codex"
if ($LASTEXITCODE) { throw 'Packaging failed.' }
Get-FileHash $zip
