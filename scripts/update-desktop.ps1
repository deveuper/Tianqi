# Read-only check for the desktop installed next to scripts\.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$webRoot = 'https://github.com/deveuper/Tianqi/releases'
$apiRoot = 'https://api.github.com/repos/deveuper/Tianqi/releases'
$versionPattern = '(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)'

function Get-DesktopVersion {
    $exe = Join-Path (Split-Path $PSScriptRoot -Parent) 'Pi DeveAgent.exe'
    if (!(Test-Path -LiteralPath $exe -PathType Leaf)) {
        throw '安装根目录缺少 Pi DeveAgent.exe，无法判断当前桌面版本。'
    }
    $product = [Diagnostics.FileVersionInfo]::GetVersionInfo($exe).ProductVersion
    if ($product -cnotmatch "\A($versionPattern)(?:\.0)?\z") {
        throw '无法识别 Pi DeveAgent.exe 的产品版本。'
    }
    return [version]$Matches[1]
}

function Get-PublicMetadata([string]$Uri, [switch]$Redirect) {
    # Never follow redirects, even for the public release page. Return only its Location.
    for ($attempt = 1; $attempt -le 2; $attempt++) {
        $response = $null
        try {
            $response = $client.GetAsync($Uri).GetAwaiter().GetResult()
            $status = [int]$response.StatusCode
            if ($Redirect -and $status -in 301,302,303,307,308) {
                return $response.Headers.Location.OriginalString
            }
            if (!$Redirect -and $status -eq 200) {
                return $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
            }
            if ($status -lt 500 -and $status -notin 408,429) { break }
        } catch {
            if ($attempt -eq 2) { break }
        } finally {
            if ($response) { $response.Dispose() }
        }
        if ($attempt -eq 1) { Start-Sleep -Milliseconds 500 }
    }
    throw '无法连接 GitHub 或服务暂时不可用，最新版本未知。请检查网络后重试。'
}

function Get-DesktopRelease {
    try {
        $json = Get-PublicMetadata "$apiRoot/latest"
    } catch {
        Write-Host 'GitHub API 暂不可用，改查天启公开发行页。'
        $location = Get-PublicMetadata "$webRoot/latest" -Redirect
        if ($location -isnot [string] -or $location -cnotmatch "\A$([regex]::Escape($webRoot))/tag/(v$versionPattern)\z") {
            throw 'GitHub 发行页地址或版本标签校验失败。'
        }
        $tag = $Matches[1]
        $html = Get-PublicMetadata "$webRoot/expanded_assets/$tag"
    }
    if ($null -ne $json) {
        try { $release = ConvertFrom-Json -InputObject $json }
        catch { throw 'GitHub 发行信息格式错误。' }
        $tag = $release.tag_name
        if ($release.draft -isnot [bool] -or $release.draft -or
            $release.prerelease -isnot [bool] -or $release.prerelease -or
            $tag -isnot [string] -or $tag -cnotmatch "\Av$versionPattern\z" -or
            $release.url -isnot [string] -or $release.url -cnotmatch "\A$([regex]::Escape($apiRoot))/[1-9][0-9]*\z" -or
            $release.html_url -isnot [string] -or !$release.html_url.Equals("$webRoot/tag/$tag") -or
            $release.assets -isnot [array]) {
            throw 'GitHub 仓库、版本标签或正式发行状态校验失败。'
        }
    }
    $version = [version]$tag.Substring(1)
    $stem = "Pai-Tianqi-$version-win-x64"
    foreach ($name in "$stem-Setup.exe","$stem-Setup.exe.sha256","$stem.zip","$stem.zip.sha256") {
        $url = "$webRoot/download/$tag/$name"
        if ($null -ne $json) {
            $items = @($release.assets | Where-Object { $_.name -is [string] -and $_.name.Equals($name) })
            $valid = $items.Count -eq 1 -and $items[0].state -ceq 'uploaded' -and
                ($items[0].size -is [int] -or $items[0].size -is [long]) -and $items[0].size -gt 0 -and
                $items[0].browser_download_url -is [string] -and $items[0].browser_download_url.Equals($url)
        } else {
            # Only trust the exact relative paths in GitHub's expanded asset list.
            $path = [regex]::Escape(([uri]$url).AbsolutePath)
            $valid = [regex]::Matches($html, '<a\s+href="' + $path + '"').Count -eq 1
        }
        if (!$valid) { throw "正式发行附件缺失或下载地址校验失败（$name）。" }
    }
    return $version
}

try {
    $current = Get-DesktopVersion
    Write-Host "当前桌面版本：v$current（Pi DeveAgent.exe）"
    Add-Type -AssemblyName System.Net.Http
    $previousTls = [Net.ServicePointManager]::SecurityProtocol
    $handler = New-Object System.Net.Http.HttpClientHandler
    $handler.AllowAutoRedirect = $false
    $handler.UseCookies = $false
    $client = New-Object System.Net.Http.HttpClient($handler)
    try {
        [Net.ServicePointManager]::SecurityProtocol = $previousTls -bor [Net.SecurityProtocolType]::Tls12
        $client.Timeout = [TimeSpan]::FromSeconds(10)
        $client.MaxResponseContentBufferSize = 2MB
        $client.DefaultRequestHeaders.UserAgent.ParseAdd('Tianqi-Desktop-Update-Check')
        $latest = Get-DesktopRelease
    } finally {
        $client.Dispose()
        [Net.ServicePointManager]::SecurityProtocol = $previousTls
    }
    Write-Host "天启最新正式版本：v$latest"
    if ($latest -gt $current) {
        Write-Host '发现新版本，可在官方发行页查看升级说明。' -ForegroundColor Yellow
    } elseif ($latest -eq $current) {
        Write-Host '当前桌面已是最新正式版本。' -ForegroundColor Green
    } else {
        Write-Host '本地版本高于最新正式版本，建议保留当前版本。'
    }
    Write-Host "官方发行页：$webRoot/tag/v$latest"
} catch {
    Write-Host "检查桌面更新失败：$($_.Exception.Message)" -ForegroundColor Red
    Write-Host "可手动查看：$webRoot/latest"
    exit 1
} finally {
    Write-Host '本次仅检查版本，未下载或安装更新，未上传本地数据。官方 Pi CLI 使用独立更新入口。'
}
