#Requires -Version 7.2
using namespace System.Security.Cryptography
using namespace System.Security.Cryptography.X509Certificates
using namespace System.Security.Cryptography.Pkcs
using namespace System.Reflection.PortableExecutable

<#
.SYNOPSIS
Signs a new copy of a Windows setup EXE or verifies an existing signature.
.DESCRIPTION
Release mode requires a trusted Windows My-store code signing certificate,
the x64 Windows SDK SignTool and an explicit RFC 3161 timestamp service.
LocalTest creates a one-use, untrusted in-memory key. No stores are changed.
The result is a PowerShell object. Preserve the SHA256 and signer thumbprint.
.EXAMPLE
.\sign-tianqi-release.ps1 -InputPath .\setup.exe -OutputPath .\setup.signed.exe -Thumbprint $thumb -TimestampUrl $tsa -ExpectedSHA256 $hash
.EXAMPLE
.\sign-tianqi-release.ps1 -InputPath .\probe.exe -OutputPath .\probe.local-test.exe -LocalTest
.EXAMPLE
.\sign-tianqi-release.ps1 -VerifyOnly -InputPath .\setup.signed.exe -Thumbprint $thumb -ExpectedSHA256 $signedHash
#>
[CmdletBinding(DefaultParameterSetName = 'Release')]
param(
    [Parameter(Mandatory)][string]$InputPath,
    [Parameter(Mandatory, ParameterSetName = 'Release')]
    [Parameter(Mandatory, ParameterSetName = 'Test')][string]$OutputPath,
    [Parameter(Mandatory, ParameterSetName = 'Release')]
    [Parameter(Mandatory, ParameterSetName = 'Verify')]
    [ValidatePattern('^[a-fA-F0-9]{40}$')][string]$Thumbprint,
    [Parameter(Mandatory, ParameterSetName = 'Release')][uri]$TimestampUrl,
    [Parameter(ParameterSetName = 'Release')]
    [ValidateSet('CurrentUser','LocalMachine')][string]$Store = 'CurrentUser',
    [Parameter(Mandatory, ParameterSetName = 'Test')]
    [Parameter(ParameterSetName = 'Verify')][switch]$LocalTest,
    [Parameter(Mandatory, ParameterSetName = 'Verify')][switch]$VerifyOnly,
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$ExpectedSHA256
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$IsWindows) { throw 'Windows is required.' }
if (($PSCmdlet.ParameterSetName -eq 'Test' -and !$LocalTest) -or
    ($PSCmdlet.ParameterSetName -eq 'Verify' -and !$VerifyOnly)) { throw 'Invalid mode switch.' }
$testSubject = 'CN=Tianqi LOCAL TEST ONLY - DO NOT DISTRIBUTE'
$sha256Oid = '2.16.840.1.101.3.4.2.1'

function Get-SdkSignTool {
    $bin = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Windows Kits\10\bin'
    $tool = Get-ChildItem -Path "$bin\*\x64\signtool.exe" -File |
        Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
    if (!$tool) { throw 'Windows SDK x64 SignTool is required.' }
    $auth = Get-AuthenticodeSignature -LiteralPath $tool.FullName
    if ($auth.Status -ne 'Valid' -or $auth.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,') {
        throw 'Windows SDK SignTool signature is not trusted.'
    }
    $tool.FullName
}

# Standard contiguous PE files, including the installer overlay. Hash through
# the alignment padding, excluding the checksum, security directory and certificate.
function Get-PeContent([IO.FileStream]$Stream, [bool]$Signed) {
    $Stream.Position = 0
    $reader = [PEReader]::new($Stream, [PEStreamOptions]::LeaveOpen)
    try {
        $header = $reader.PEHeaders.PEHeader
        if (!$header -or $header.NumberOfRvaAndSizes -lt 5) { throw 'Missing PE security directory.' }
        $start = $reader.PEHeaders.PEHeaderStartOffset
        $checksum = $start + 64
        $security = $start + $(if ($header.Magic -eq 'PE32Plus') { 144 } else { 128 })
        $table = $header.CertificateTableDirectory
        [long]$end = $table.RelativeVirtualAddress
        $size = $table.Size
    } finally { $reader.Dispose() }
    if ($Signed) {
        if ($end -lt $security + 8 -or $end % 8 -or $size -lt 8 -or $size -gt 16MB -or
            $end + $size -ne $Stream.Length) { throw 'Invalid or missing PE certificate table.' }
    } else {
        if ($end -or $size) { throw 'Refusing to replace an existing PE signature.' }
        $end = $Stream.Length
    }
    $hash = [IncrementalHash]::CreateHash([HashAlgorithmName]::SHA256)
    try {
        $buffer = [byte[]]::new(1MB)
        foreach ($range in @(@(0,$checksum), @(($checksum+4),$security), @(($security+8),$end))) {
            $Stream.Position = $range[0]
            while ($Stream.Position -lt $range[1]) {
                $count = $Stream.Read($buffer, 0, [Math]::Min([long]$buffer.Length, $range[1] - $Stream.Position))
                if (!$count) { throw 'Unexpected end of file.' }
                $hash.AppendData($buffer, 0, $count)
            }
        }
        if ($end % 8) { $hash.AppendData([byte[]]::new(8 - ($end % 8))) }
        $digest = [Convert]::ToHexString($hash.GetHashAndReset())
    } finally { $hash.Dispose() }
    $cms = $null
    if ($Signed) {
        $binary = [IO.BinaryReader]::new($Stream, [Text.Encoding]::UTF8, $true)
        try {
            if ($binary.ReadUInt32() -ne $size -or $binary.ReadUInt16() -ne 0x200 -or
                $binary.ReadUInt16() -ne 2) { throw 'Expected a single PKCS#7 signature.' }
            $cms = [SignedCms]::new()
            $cms.Decode($binary.ReadBytes($size - 8))
        } finally { $binary.Dispose() }
        $cms.CheckSignature($true)
        if ($cms.ContentInfo.ContentType.Value -ne '1.3.6.1.4.1.311.2.1.4' -or
            $cms.SignerInfos.Count -ne 1 -or $cms.SignerInfos[0].DigestAlgorithm.Value -ne $sha256Oid) {
            throw 'Expected a single SHA256 Authenticode signature.'
        }
        $asn = [System.Formats.Asn1.AsnReader]::new([ReadOnlyMemory[byte]]::new($cms.ContentInfo.Content), 'DER')
        $data = $asn.ReadSequence()
        [void]$data.ReadSequence()
        $info = $data.ReadSequence()
        if ($info.ReadSequence().ReadObjectIdentifier() -ne $sha256Oid -or
            [Convert]::ToHexString($info.ReadOctetString()) -ne $digest) { throw 'PE digest mismatch.' }
    }
    [pscustomobject]@{ Digest = $digest; Cms = $cms }
}

function Test-SignedCopy([string]$Path, [string]$ExpectedSigner, [string]$OriginalDigest) {
    $stream = [IO.File]::OpenRead($Path)
    try {
        $pe = Get-PeContent $stream $true
        if ($OriginalDigest -and $pe.Digest -ne $OriginalDigest) { throw 'Installer content changed.' }
        $signer = $pe.Cms.SignerInfos[0]
        $auth = Get-AuthenticodeSignature -LiteralPath $Path
        if ($signer.Certificate.Thumbprint -ne $ExpectedSigner -or $auth.SignerCertificate.Thumbprint -ne $ExpectedSigner) {
            throw 'Unexpected signer thumbprint.'
        }
        $timestamp = $null
        if ($LocalTest) {
            if ($auth.Status -notin @('UnknownError','NotTrusted') -or $auth.TimeStamperCertificate -or
                $signer.Certificate.Subject -ne $testSubject -or $signer.Certificate.Issuer -ne $testSubject) {
                throw 'Expected only the untrusted, untimestamped local test signer.'
            }
        } else {
            if ($auth.Status -ne 'Valid' -or !$auth.TimeStamperCertificate) { throw 'Missing trusted signature or timestamp.' }
            $attrs = @($signer.UnsignedAttributes | Where-Object { $_.Oid.Value -eq '1.3.6.1.4.1.311.3.3.1' })
            if ($attrs.Count -ne 1 -or $attrs[0].Values.Count -ne 1) { throw 'Missing RFC 3161 timestamp.' }
            $raw = $attrs[0].Values[0].RawData
            $token = $tsa = $null
            $used = 0
            if (![Rfc3161TimestampToken]::TryDecode([ReadOnlyMemory[byte]]::new($raw), [ref]$token, [ref]$used) -or
                $used -ne $raw.Length -or $token.TokenInfo.HashAlgorithmId.Value -ne $sha256Oid -or
                !$token.VerifySignatureForSignerInfo($signer, [ref]$tsa, $null) -or
                $tsa.Thumbprint -ne $auth.TimeStamperCertificate.Thumbprint) { throw 'Invalid RFC 3161 SHA256 timestamp.' }
            $timestamp = $token.TokenInfo.Timestamp.ToUniversalTime().ToString('o')
            & $signTool verify /q /pa /all /tw /sha1 $ExpectedSigner $Path | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "SignTool verification failed ($LASTEXITCODE)." }
        }
        [pscustomobject]@{
            Mode = $(if ($LocalTest) { 'LOCAL TEST ONLY - DO NOT DISTRIBUTE' } else { 'Release' })
            Path = $Path
            SHA256 = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
            PeDigestSHA256 = $pe.Digest
            CmsSignatureVerified = $true
            Subject = $signer.Certificate.Subject
            Thumbprint = $signer.Certificate.Thumbprint
            TimestampUtc = $timestamp
            WindowsStatus = $auth.Status.ToString()
            WindowsTrusted = $auth.Status -eq 'Valid'
            WindowsMessage = $auth.StatusMessage
        }
    } finally { $stream.Dispose() }
}

$source = (Get-Item -LiteralPath $InputPath -Force).FullName
if ($source -notmatch '^[a-z]:\\[^:]+\.exe$') { throw 'Expected a local EXE input.' }
if (!$VerifyOnly) {
    $target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
    if ($target -notmatch '^[a-z]:\\[^:]+\.exe$' -or !(Test-Path -LiteralPath ([IO.Path]::GetDirectoryName($target)) -PathType Container)) {
        throw 'Choose a local EXE output in an existing directory.'
    }
    if ($target -eq $source -or (Test-Path -LiteralPath $target)) { throw 'Refusing to overwrite existing output.' }
    if ($LocalTest -and $target -notlike '*.local-test.exe') { throw 'Test output must end with .local-test.exe.' }
}
$inputStream = [IO.File]::OpenRead($source)
$key = $cert = $stage = $null
try {
    $sourceHash = (Get-FileHash -InputStream $inputStream -Algorithm SHA256).Hash
    if ($ExpectedSHA256 -and $sourceHash -ne $ExpectedSHA256) { throw 'Input SHA256 mismatch.' }
    if (!$LocalTest) { $signTool = Get-SdkSignTool }
    if ($VerifyOnly) { return Test-SignedCopy $source $Thumbprint '' }
    $original = Get-PeContent $inputStream $false
    if ((Get-AuthenticodeSignature -LiteralPath $source).Status -ne 'NotSigned') {
        throw 'Only unsigned PE files may be signed.'
    }
    if ($LocalTest) {
        Write-Warning 'LOCAL TEST ONLY. This signature is untrusted and has no timestamp. Do not distribute.'
        $key = [RSACng]::new(3072)
        if (!$key.Key.IsEphemeral) { throw 'An ephemeral CNG key is required.' }
        $request = [CertificateRequest]::new($testSubject, $key, [HashAlgorithmName]::SHA256, [RSASignaturePadding]::Pkcs1)
        $eku = [OidCollection]::new()
        [void]$eku.Add([Oid]::new('1.3.6.1.5.5.7.3.3'))
        $request.CertificateExtensions.Add([X509EnhancedKeyUsageExtension]::new($eku, $true))
        $request.CertificateExtensions.Add([X509KeyUsageExtension]::new([X509KeyUsageFlags]::DigitalSignature, $true))
        $cert = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-5), [DateTimeOffset]::UtcNow.AddHours(1))
        $Thumbprint = $cert.Thumbprint
    } else {
        if ($TimestampUrl.Scheme -notin @('http','https') -or $TimestampUrl.UserInfo) { throw 'Invalid timestamp URL.' }
        $cert = Get-ChildItem -LiteralPath "Cert:\$Store\My" -CodeSigningCert | Where-Object Thumbprint -eq $Thumbprint
        if (!$cert -or !$cert.HasPrivateKey -or $cert.Subject -eq $cert.Issuer -or !$cert.Verify()) {
            throw 'No matching trusted code signing certificate with a private key.'
        }
    }
    $temp = Join-Path ([IO.Path]::GetDirectoryName($target)) ('.tianqi-' + [guid]::NewGuid().ToString('N') + '.exe')
    [IO.File]::Copy($source, $temp, $false)
    $stage = $temp
    if ((Get-FileHash -LiteralPath $stage -Algorithm SHA256).Hash -ne $sourceHash) { throw 'Copy SHA256 mismatch.' }
    if ($LocalTest) {
        Set-AuthenticodeSignature -LiteralPath $stage -Certificate $cert -IncludeChain Signer -HashAlgorithm SHA256 | Out-Null
    } else {
        $options = @('/s','My','/sha1',$Thumbprint,'/fd','SHA256','/tr',$TimestampUrl.AbsoluteUri,'/td','SHA256')
        if ($Store -eq 'LocalMachine') { $options += '/sm' }
        & $signTool sign /q @options $stage | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "SignTool signing failed ($LASTEXITCODE)." }
    }
    # Keep the signed bytes read-only through verification and the final rename.
    $locked = [IO.File]::Open($stage, 'Open', 'Read', [IO.FileShare]'Read, Delete')
    try {
        $result = Test-SignedCopy $stage $Thumbprint $original.Digest
        [IO.File]::Move($stage, $target, $false)
        $stage = $null
    } finally { $locked.Dispose() }
    $result.Path = $target
    $result | Add-Member -NotePropertyName SourceSHA256 -NotePropertyValue $sourceHash -PassThru
} finally {
    $inputStream.Dispose()
    if ($cert) { $cert.Dispose() }
    if ($key) { $key.Dispose() }
    if ($stage) { [IO.File]::Delete($stage) }
}
