[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^ep-[a-z0-9-]+-pooler\.[a-z0-9.-]+\.neon\.tech$')]
    [string]$PooledHost,
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^elfi_request_hosted_[0-9a-f]{12}$')]
    [string]$Database,
    [switch]$Provision,
    [switch]$UseClipboard
)

$ErrorActionPreference = 'Stop'
$variables = @(
    'ELFI_SYNTHETIC_SEED_URL',
    'ELFI_SYNTHETIC_CONFIRM_DATABASE',
    'ELFI_SYNTHETIC_CONFIRM_HOST',
    'ELFI_SYNTHETIC_TESTER_PASSWORD'
)
$previous = @{}
foreach ($name in $variables) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

function Read-ProcessSecret([string]$Label) {
    if ($UseClipboard) {
        $consent = Read-Host -Prompt "Copy only the following credential to the clipboard now: $Label. Type READ to allow a single clipboard read, or press Enter to cancel"
        if ($consent -cne 'READ') {
            throw 'Clipboard input canceled. The clipboard was not read for this prompt.'
        }
        try {
            try {
                $clipboardValue = ([string](Get-Clipboard -Raw -ErrorAction Stop)).Trim()
            } catch {
                throw 'Clipboard text could not be read. Copy the credential and run the command again.'
            }
            if ([string]::IsNullOrEmpty($clipboardValue) -or $clipboardValue -match '[\r\n]') {
                throw 'Clipboard input must be a single nonempty line containing only the requested credential.'
            }
            return (ConvertTo-SecureString $clipboardValue -AsPlainText -Force)
        } finally {
            $clipboardValue = $null
        }
    }

    return (Read-Host -Prompt $Label -AsSecureString)
}

function Convert-ProcessSecret([Security.SecureString]$Secret) {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secret)
    try {
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
}

function Invoke-Seed([string]$Mode) {
    try {
        $env:ELFI_SYNTHETIC_CONFIRM_DATABASE = $Database
        $env:ELFI_SYNTHETIC_CONFIRM_HOST = $PooledHost
        $encodedPassword = [Uri]::EscapeDataString((Convert-ProcessSecret $runtimeSecret))
        $env:ELFI_SYNTHETIC_SEED_URL = "postgresql://elfi_synthetic_runtime:${encodedPassword}@${PooledHost}:5432/${Database}?sslmode=verify-full"
        $encodedPassword = $null
        if ($Mode -eq '--provision') {
            $env:ELFI_SYNTHETIC_TESTER_PASSWORD = Convert-ProcessSecret $testerSecret
        } else {
            Remove-Item -LiteralPath Env:ELFI_SYNTHETIC_TESTER_PASSWORD -ErrorAction SilentlyContinue
        }

        # PowerShell 5.1 may surface native stderr as an error record. Keep the Node exit code.
        $ErrorActionPreference = 'Continue'
        $output = @(& node (Join-Path $PSScriptRoot 'seed-hosted-synthetic.mjs') $Mode)
        return @{ ExitCode = $LASTEXITCODE; Output = $output }
    } finally {
        $encodedPassword = $null
        foreach ($name in $variables) {
            [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
        }
    }
}

$runtimeSecret = $null
$testerSecret = $null
try {
    if ($env:NODE_TLS_REJECT_UNAUTHORIZED -eq '0' -or
        @(Get-ChildItem Env: | Where-Object { $_.Name -match '^SENSENOVA_' }).Count) {
        throw 'Use a shell with normal TLS verification and without provider settings.'
    }
    $runtimeSecret = Read-ProcessSecret 'Saved Neon runtime password'
    if ($Provision) {
        $testerSecret = Read-ProcessSecret 'Saved tester password (32 bytes encoded as unpadded base64url)'
    }

    $preflight = Invoke-Seed '--preflight'
    $outcome = $preflight.ExitCode
    $preflight.Output | Write-Output
    if ($Provision -and $outcome -eq 0) {
        $state = ConvertFrom-Json -InputObject ($preflight.Output -join "`n")
        if ($state.status -cne 'preflight') { throw 'Unexpected preflight response.' }
        if ($state.account -cne 'existing') {
            if ($state.account -cne 'empty' -or $state.canProvision -isnot [bool] -or
                !$state.canProvision -or $state.coordinator -cnotin @('uninitialized', 'sealed')) {
                throw 'Preflight did not authorize provisioning.'
            }
            if ((Read-Host "Confirm the approved database $Database by typing its full name") -cne $Database) {
                throw 'Provisioning target was not confirmed.'
            }
            $creation = Invoke-Seed '--provision'
            $outcome = $creation.ExitCode
            $creation.Output | Write-Output
        }
    }
} finally {
    if ($runtimeSecret) { $runtimeSecret.Dispose() }
    if ($testerSecret) { $testerSecret.Dispose() }
}
exit $outcome
