param([string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $workspace '.cache\deveagent-entry' }
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (-not $output.StartsWith($workspace.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Build output must stay within the selected workspace.' }
$visualStudio = Join-Path ${env:ProgramFiles} 'Microsoft Visual Studio\2022'
$compilerRoot = Get-ChildItem $visualStudio -Directory -ErrorAction SilentlyContinue | ForEach-Object { Get-ChildItem (Join-Path $_.FullName 'VC\Tools\MSVC') -Directory -ErrorAction SilentlyContinue } | Where-Object { Test-Path (Join-Path $_.FullName 'bin\Hostx64\x64\cl.exe') } | Sort-Object { [Version]$_.Name } -Descending | Select-Object -First 1
$sdk = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10'
$sdkVersion = Get-ChildItem (Join-Path $sdk 'Lib') -Directory | Where-Object { Test-Path (Join-Path $sdk "bin\$($_.Name)\x64\rc.exe") } | Sort-Object { [Version]$_.Name } -Descending | Select-Object -First 1
if (-not $compilerRoot -or -not $sdkVersion) { throw 'The installed MSVC x64 compiler and Windows SDK are required.' }
$compiler = Join-Path $compilerRoot.FullName 'bin\Hostx64\x64\cl.exe'
$resourceCompiler = Join-Path $sdk "bin\$($sdkVersion.Name)\x64\rc.exe"
$include = @((Join-Path $compilerRoot.FullName 'include')) + @('ucrt', 'shared', 'um') | ForEach-Object { if ($_ -in @('ucrt', 'shared', 'um')) { Join-Path $sdk "Include\$($sdkVersion.Name)\$_" } else { $_ } }
$libraries = @((Join-Path $compilerRoot.FullName 'lib\x64'), (Join-Path $sdk "Lib\$($sdkVersion.Name)\ucrt\x64"), (Join-Path $sdk "Lib\$($sdkVersion.Name)\um\x64"))
New-Item -ItemType Directory -Path $output -Force | Out-Null
$resource = Join-Path $output 'deveagent-entry.res'
$object = Join-Path $output 'deveagent-entry.obj'
$entry = Join-Path $output 'Pi DeveAgent.exe'
Push-Location $PSScriptRoot
try {
    & $resourceCompiler /nologo @($include | ForEach-Object { '/i'; $_ }) /fo $resource 'deveagent-entry.rc'
    if ($LASTEXITCODE) { throw "Resource compilation failed: $LASTEXITCODE" }
    & $compiler /nologo /utf-8 /O1 /MT /EHsc /std:c++17 /DUNICODE /D_UNICODE @($include | ForEach-Object { '/I'; $_ }) "deveagent-entry.cpp" $resource "/Fo$object" "/Fe$entry" /link /SUBSYSTEM:WINDOWS /MACHINE:X64 /MANIFEST:NO /DYNAMICBASE /NXCOMPAT /OPT:REF /OPT:ICF @($libraries | ForEach-Object { "/LIBPATH:$_" }) kernel32.lib user32.lib
    if ($LASTEXITCODE) { throw "GUI entry compilation failed: $LASTEXITCODE" }
} finally { Pop-Location }
Get-Item $entry | Select-Object FullName, Length, @{ Name = 'Version'; Expression = { $_.VersionInfo.ProductVersion } }
