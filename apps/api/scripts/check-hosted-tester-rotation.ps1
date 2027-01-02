$ErrorActionPreference = 'Stop'
$nativeNode = (Get-Command node.exe -ErrorAction Stop).Source
$database = 'elfi_request_hosted_00000011c001'
$endpoint = 'ep-fixture-pooler.c-18.us-east-1.aws.neon.tech'
$account = 'tester@elfi.invalid'

function Read-Host {
    param([string]$Prompt, [switch]$AsSecureString)
    if ($AsSecureString) {
        $value = if ($Prompt -like '*candidate tester password*') { 'A' * 43 } else { 'fixture @:/?#[%]+' }
        return (ConvertTo-SecureString $value -AsPlainText -Force)
    }
    if ($Prompt -like 'Copy the saved*') {
        if ($case -eq 'decline-read' -or ($case -eq 'decline-candidate' -and $Prompt -like '*candidate tester password*')) { return '' }
        $handoff.Consent = $true
        $handoff.Candidate = $Prompt -like '*candidate tester password*'
        return 'READ'
    }
    if ($Prompt -like 'Verify pooled endpoint*') {
        if ($handoff.Calls -ne 1) { throw 'Expected read-only preflight before confirmation.' }
        if ($case -eq 'wrong-target') { return 'wrong-target' }
        return "$database $account"
    }
    if ($Prompt -like 'Disable Windows clipboard*') { return 'COPY' }
    if ($Prompt -like 'Paste into a new password-manager*') {
        if (!$handoff.Generated) { throw 'No generated credential was offered for secure transfer.' }
        if ($case -eq 'decline-write') { return '' }
        $handoff.Confirmed = $true
        return 'ROTATE'
    }
    throw 'Unexpected prompt.'
}

function Get-Clipboard {
    [CmdletBinding()]
    param([switch]$Raw)
    if (!$Raw -or !$handoff.Consent) { throw 'Clipboard input lacked consent.' }
    $handoff.Reads++
    $handoff.Consent = $false
    if ($case -eq 'multiline') { return "fixture`r`nfixture" }
    if ($handoff.Candidate) { return " `t" + ('A' * 43) + "`r`n " }
    return " `tfixture @:/?#[%]+`r`n "
}

function Set-Clipboard {
    [CmdletBinding()]
    param([string]$Value)
    if ($Value -ceq 'ELFI CHAT clipboard cleared') { $handoff.Clears++; return }
    if ($Value -cnotmatch '\A[A-Za-z0-9_-]{43}\z' -or $handoff.Generated) { throw 'Unexpected clipboard value.' }
    $handoff.Generated = $true
}

function node {
    param([string]$Script, [string]$Mode, [Parameter(ValueFromPipeline = $true)][string]$Wire)
    process {
        $handoff.Calls++
        if ($Script -ne (Join-Path $PSScriptRoot 'rotate-hosted-tester.mjs')) { throw 'Unexpected operator entry.' }
        if ($Mode -eq '--rotate' -and (!$handoff.Confirmed -or $handoff.Clears -ne 1)) {
            throw 'Write attempted before confirmation and cleanup.'
        }
        if ($Mode -cne $(if ($case -in @('reconcile-mask', 'reconcile-clipboard')) { '--reconcile' } elseif ($handoff.Calls -eq 1) { '--preflight' } else { '--rotate' })) {
            throw 'Unexpected operator mode.'
        }
        # Validate real native stdin handoff and parse configuration without connecting.
        $Wire | & $nativeNode (Join-Path $PSScriptRoot 'check-hosted-synthetic-handoff.mjs') '--rotation-stdin' $Mode
        if ($LASTEXITCODE) { throw 'Native validation failed.' }
        if ($Mode -eq '--rotate') { '{"status":"rotated","sessionsRevoked":1}' }
        elseif ($Mode -eq '--reconcile') { '{"status":"reconciled","credentialMatches":false,"unrevokedSessions":2}' }
        else { '{"status":"preflight","coordinator":"sealed","account":"expected","canRotate":true,"loginPrivileges":true}' }
    }
}

foreach ($case in @('masked', 'clipboard', 'rotate', 'decline-read', 'multiline', 'wrong-target', 'decline-write', 'reconcile-mask', 'reconcile-clipboard', 'decline-candidate', 'incompatible')) {
    $handoff = @{ Calls = 0; Reads = 0; Consent = $false; Clears = 0; Generated = $false; Confirmed = $false }
    $params = @{
        PooledHost = $endpoint; Database = $database; Account = $account
        UseClipboard = $case -notin @('masked', 'reconcile-mask')
        Rotate = $case -in @('rotate', 'wrong-target', 'decline-write', 'incompatible')
        Reconcile = $case -in @('reconcile-mask', 'reconcile-clipboard', 'decline-candidate', 'incompatible')
    }
    $before = [Environment]::GetEnvironmentVariables('Process')
    $failed = $false
    try {
        $output = & (Join-Path $PSScriptRoot 'invoke-hosted-tester-rotation.ps1') @params
        if ($LASTEXITCODE -ne 0) { throw 'Unexpected operator exit.' }
        if (($output -join "`n") -match 'fixture @|postgresql:|[A-Za-z0-9_-]{43}') { throw 'Sensitive operator output.' }
        if ($params.Reconcile -and ((ConvertFrom-Json ($output -join "`n")).status -cne 'reconciled')) {
            throw 'Unexpected reconciliation response.'
        }
    } catch {
        if ($case -notin @('decline-read', 'multiline', 'wrong-target', 'decline-write', 'decline-candidate', 'incompatible')) { throw }
        $failed = $true
    }
    $expected = switch ($case) {
        'rotate' { 2 }
        { $_ -in @('decline-read', 'multiline', 'decline-candidate', 'incompatible') } { 0 }
        default { 1 }
    }
    if ($handoff.Calls -ne $expected -or $failed -ne ($case -in @('decline-read', 'multiline', 'wrong-target', 'decline-write', 'decline-candidate', 'incompatible'))) {
        throw "Unexpected operator outcome in $case."
    }
    $expectedReads = switch ($case) {
        'reconcile-clipboard' { 2 }
        { $_ -in @('masked', 'decline-read', 'reconcile-mask', 'incompatible') } { 0 }
        default { 1 }
    }
    if ($handoff.Reads -ne $expectedReads -or
        $handoff.Clears -ne [int]($case -in @('rotate', 'decline-write'))) {
        throw "Unexpected clipboard lifecycle in $case."
    }
    $after = [Environment]::GetEnvironmentVariables('Process')
    if ($before.Count -ne $after.Count -or @($before.Keys | Where-Object { $before[$_] -cne $after[$_] }).Count) {
        throw 'Operator changed the process environment.'
    }
    "PASS Windows PowerShell rotation ($case)"
}
exit 0
