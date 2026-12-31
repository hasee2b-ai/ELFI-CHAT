$ErrorActionPreference = 'Stop'
$nativeNode = (Get-Command node.exe -ErrorAction Stop).Source
$hostName = 'ep-fixture-pooler.c-18.us-east-1.aws.neon.tech'
$database = 'elfi_request_hosted_00000011c001'
$keys = @(
    'ELFI_SYNTHETIC_SEED_URL',
    'ELFI_SYNTHETIC_CONFIRM_DATABASE',
    'ELFI_SYNTHETIC_CONFIRM_HOST',
    'ELFI_SYNTHETIC_TESTER_PASSWORD'
)
$original = @{}
foreach ($key in $keys) {
    $original[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
}

function Read-Host {
    param([string]$Prompt, [switch]$AsSecureString)
    if ($AsSecureString) {
        if ($fixture -eq 'empty') { return (New-Object System.Security.SecureString) }
        if ($fixture -cne 'encoded') { throw 'Unexpected masked prompt.' }
        return (ConvertTo-SecureString 'fixture @:/?#[%]+' -AsPlainText -Force)
    }
    if ($Prompt -like 'Confirm the approved database*') {
        if ($handoff.Reads -ne 2 -or $handoff.Starts -ne 1) {
            throw 'Target confirmation must follow credential capture and preflight.'
        }
        foreach ($key in $keys) {
            if ([Environment]::GetEnvironmentVariable($key, 'Process') -cne ('before-' + $key)) {
                throw 'Temporary environment was not restored before confirmation.'
            }
        }
        $handoff.Confirmed = $true
        $handoff.Clipboard = 'clipboard changed after both credentials were captured'
        if ($fixture -eq 'wrong-target') { return 'wrong-database' }
        return $database
    }
    if ($Prompt -notlike 'Copy only the following credential*') { throw 'Unexpected prompt.' }
    if ($fixture -eq 'decline' -or ($fixture -eq 'decline-tester' -and $handoff.Reads -eq 1)) { return '' }
    $handoff.Consent = $true
    if ($Prompt -like '*Saved tester password*') {
        $handoff.Clipboard = "`t" + ('A' * 43) + "`r`n "
    } else {
        $handoff.Clipboard = " `tfixture @:/?#[%]+`r`n "
    }
    return 'READ'
}

function Get-Clipboard {
    [CmdletBinding()]
    param([switch]$Raw)
    if (!$Raw -or !$handoff.Consent) { throw 'Clipboard read without consent.' }
    $handoff.Consent = $false
    $handoff.Reads++
    if ($fixture -eq 'unavailable') { throw 'Synthetic sensitive clipboard error.' }
    if ($fixture -eq 'clipboard-empty') { return " `r`n`t " }
    if ($fixture -eq 'multiline') { return "fixture`r`nfixture" }
    return $handoff.Clipboard
}

function node {
    $handoff.Starts++
    if ($args.Count -ne 2 -or $args[0] -ne (Join-Path $PSScriptRoot 'seed-hosted-synthetic.mjs')) {
        throw 'Unexpected operator arguments.'
    }
    $expectedMode = if ($handoff.Starts -eq 1) { '--preflight' } else { '--provision' }
    if ($args[1] -cne $expectedMode -or ($expectedMode -eq '--provision' -and !$handoff.Confirmed)) {
        throw 'Unexpected operator mode or missing confirmation.'
    }
    # Start real Node with the inherited environment, but load only configuration
    # validation. This test cannot create a database connection.
    & $nativeNode (Join-Path $PSScriptRoot 'check-hosted-synthetic-handoff.mjs') '--from-powershell' $args[1] $fixture
    if ($LASTEXITCODE -ne 0) { return }
    if ($fixture -eq 'child-failure') { $global:LASTEXITCODE = 19; return }
    if ($expectedMode -eq '--preflight') {
        switch ($fixture) {
            'existing' { '{"status":"preflight","account":"existing","coordinator":"sealed","canProvision":false}' }
            'blocked' { '{"status":"preflight","account":"empty","coordinator":"uninitialized","canProvision":false}' }
            default { '{"status":"preflight","account":"empty","coordinator":"uninitialized","canProvision":true}' }
        }
    } else {
        '{"status":"created"}'
    }
}

try {
    foreach ($key in $keys) {
        [Environment]::SetEnvironmentVariable($key, 'before-' + $key, 'Process')
    }
    $failures = @{
        decline = 'Clipboard input canceled. The clipboard was not read for this prompt.'
        'decline-tester' = 'Clipboard input canceled. The clipboard was not read for this prompt.'
        multiline = 'Clipboard input must be a single nonempty line containing only the requested credential.'
        'clipboard-empty' = 'Clipboard input must be a single nonempty line containing only the requested credential.'
        unavailable = 'Clipboard text could not be read. Copy the credential and run the command again.'
        'wrong-target' = 'Provisioning target was not confirmed.'
        blocked = 'Preflight did not authorize provisioning.'
    }
    foreach ($fixture in @('encoded', 'empty', 'clipboard', 'provision', 'decline', 'decline-tester', 'clipboard-empty', 'multiline', 'unavailable', 'wrong-target', 'child-failure', 'existing', 'blocked')) {
        $handoff = @{ Consent = $false; Confirmed = $false; Reads = 0; Starts = 0; Clipboard = $null }
        $params = @{
            PooledHost = $hostName
            Database = $database
            UseClipboard = $fixture -notin @('encoded', 'empty')
            Provision = $fixture -in @('provision', 'wrong-target', 'decline-tester', 'child-failure', 'existing', 'blocked')
        }
        $failure = $null
        try {
            & (Join-Path $PSScriptRoot 'invoke-hosted-synthetic.ps1') @params
        } catch {
            $failure = $_.Exception.Message
        }
        if ($failure -cne $failures[$fixture]) { throw "Unexpected failure for $fixture." }
        $expectedStarts = switch ($fixture) {
            'provision' { 2 }
            { $_ -in @('decline', 'decline-tester', 'clipboard-empty', 'multiline', 'unavailable') } { 0 }
            default { 1 }
        }
        if ($handoff.Starts -ne $expectedStarts) { throw "Unexpected Node launch count for $fixture." }
        $expectedReads = switch ($fixture) {
            { $_ -in @('provision', 'wrong-target', 'child-failure', 'existing', 'blocked') } { 2 }
            { $_ -in @('clipboard', 'multiline', 'unavailable', 'clipboard-empty', 'decline-tester') } { 1 }
            default { 0 }
        }
        if ($handoff.Reads -ne $expectedReads) { throw 'Unexpected clipboard read count.' }
        $expectedExit = if ($fixture -eq 'child-failure') { 19 } else { 0 }
        if (!$failure -and $LASTEXITCODE -ne $expectedExit) { throw 'Node configuration assertion failed.' }
        foreach ($key in $keys) {
            if ([Environment]::GetEnvironmentVariable($key, 'Process') -cne ('before-' + $key)) {
                throw 'Operator did not restore the inherited environment.'
            }
        }
        Write-Output "PASS Windows PowerShell handoff ($fixture)"
    }
} finally {
    foreach ($key in $keys) {
        [Environment]::SetEnvironmentVariable($key, $original[$key], 'Process')
    }
}
exit 0
