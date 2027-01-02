[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('\Aep-[a-z0-9-]+-pooler\.[a-z0-9.-]+\.neon\.tech\z')]
    [string]$PooledHost,
    [Parameter(Mandatory = $true)]
    [ValidatePattern('\Aelfi_request_hosted_[0-9a-f]{12}\z')]
    [string]$Database,
    [Parameter(Mandatory = $true)]
    [ValidateScript({ $_ -ceq 'tester@elfi.invalid' })]
    [string]$Account,
    [switch]$Rotate,
    [switch]$Reconcile,
    [switch]$UseClipboard
)

$ErrorActionPreference = 'Stop'

function Invoke-TesterOperator([string]$Mode, [hashtable]$Payload) {
    # Native stderr can surface as an error record on Windows PowerShell 5.1.
    $ErrorActionPreference = 'Continue'
    $result = @(ConvertTo-Json -InputObject $Payload -Compress | & node (Join-Path $PSScriptRoot 'rotate-hosted-tester.mjs') $Mode)
    return @{ Code = $LASTEXITCODE; Output = $result }
}

function Read-OperatorCredential([string]$Label) {
    $secret = $null
    if ($UseClipboard) {
        if ((Read-Host "Copy the saved $Label now. Type READ to authorize one clipboard read") -cne 'READ') {
            throw 'Clipboard read canceled.'
        }
        try {
            $clipboardValue = ([string](Get-Clipboard -Raw -ErrorAction Stop)).Trim()
            if (!$clipboardValue -or $clipboardValue -match '[\r\n]') {
                throw 'Expected one credential.'
            }
            $secret = ConvertTo-SecureString $clipboardValue -AsPlainText -Force
        } catch {
            throw 'Copy exactly one credential. Embedded newlines are not accepted.'
        } finally {
            $clipboardValue = $null
        }
    } else {
        $secret = Read-Host "Saved $Label" -AsSecureString
    }
    if (!$secret -or !$secret.Length) {
        if ($secret) { $secret.Dispose() }
        throw 'A password is required.'
    }
    $pointer = [IntPtr]::Zero
    try {
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    } finally {
        if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
        $secret.Dispose()
    }
}

$buffer = $null
$rng = $null
$payload = @{}
$ownsClipboard = $false
$outcome = 1
try {
    if ($Reconcile -and $Rotate) { throw 'Choose either read-only reconciliation or rotation.' }
    if ($env:NODE_TLS_REJECT_UNAUTHORIZED -eq '0' -or
        @(Get-ChildItem Env: | Where-Object { $_.Name -match '^SENSENOVA_' }).Count) {
        throw 'Use a shell with normal TLS verification and without provider settings.'
    }
    $encoded = [Uri]::EscapeDataString((Read-OperatorCredential 'Neon runtime password'))
    $payload = @{
        url = "postgresql://elfi_synthetic_runtime:${encoded}@${PooledHost}:5432/${Database}?sslmode=verify-full"
        host = $PooledHost
        database = $Database
        account = $Account
    }
    $encoded = $null
    if ($Reconcile) {
        $payload.password = Read-OperatorCredential 'candidate tester password from the attempted rotation'
        $preflight = Invoke-TesterOperator '--reconcile' $payload
    } else {
        $preflight = Invoke-TesterOperator '--preflight' $payload
    }
    $preflight.Output | Write-Output
    $outcome = $preflight.Code
    if ($Rotate -and $outcome -eq 0) {
        $state = ConvertFrom-Json -InputObject ($preflight.Output -join "`n")
        if ($state.status -cne 'preflight' -or $state.account -cne 'expected' -or
            $state.coordinator -cne 'sealed' -or $state.canRotate -isnot [bool] -or
            !$state.canRotate -or $state.loginPrivileges -isnot [bool] -or !$state.loginPrivileges) {
            throw 'Read-only preflight did not authorize rotation.'
        }
        $expected = "$Database $Account"
        if ((Read-Host "Verify pooled endpoint $PooledHost. Type $expected") -cne $expected) {
            throw 'Rotation target was not confirmed.'
        }
        if ((Read-Host 'Disable Windows clipboard history and sync, then open your password manager. Type COPY to allow writing the new tester password to the clipboard') -cne 'COPY') {
            throw 'Password transfer canceled.'
        }
        $buffer = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        $rng.GetBytes($buffer)
        $payload.password = [Convert]::ToBase64String($buffer).TrimEnd('=').Replace('+', '-').Replace('/', '_')
        try {
            $ownsClipboard = $true
            Set-Clipboard -Value $payload.password -ErrorAction Stop
            $saved = Read-Host 'Paste into a new password-manager entry for the ELFI CHAT tester. Type ROTATE after saving and verifying it to authorize updating the password and revoking every existing tester session'
            Set-Clipboard -Value 'ELFI CHAT clipboard cleared' -ErrorAction Stop
            $ownsClipboard = $false
        } catch {
            throw 'Password transfer or clipboard cleanup failed. No rotation request was sent.'
        }
        if ($saved -cne 'ROTATE') { throw 'Rotation canceled before writing.' }
        $payload.confirmation = $expected
        $result = Invoke-TesterOperator '--rotate' $payload
        $outcome = $result.Code
        $result.Output | Write-Output
    }
} finally {
    if ($ownsClipboard) {
        try { Set-Clipboard -Value 'ELFI CHAT clipboard cleared' -ErrorAction Stop }
        catch { Write-Warning 'Clear the clipboard now and check clipboard history and sync.' }
    }
    $encoded = $null
    if ($rng) { $rng.Dispose() }
    if ($buffer) { [Array]::Clear($buffer, 0, $buffer.Length) }
    $payload.Clear()
}
exit $outcome
