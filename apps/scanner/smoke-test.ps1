# Checks a deployed scanner: health, a clean file and the EICAR test file.
# Usage (same window as the deploy):   .\smoke-test.ps1 -Url https://askalert-scanner.fly.dev -Token $token
# To test a cold start, stop the machine first:  fly machine list ; fly machine stop <id>
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [Parameter(Mandatory = $true)][string]$Token
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Url = $Url.TrimEnd('/')

# Waits for a sleeping machine the same way the scan job does: retry on timeout or 5xx, about 2 minutes.
function Invoke-WithColdStart([scriptblock]$Call) {
  $started = Get-Date
  $wait = 5
  while ($true) {
    try {
      $result = & $Call
      Write-Host ("  answered after {0:N0} s" -f ((Get-Date) - $started).TotalSeconds)
      return $result
    } catch {
      $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
      if (($status -ne 0 -and $status -lt 500) -or ((Get-Date) - $started).TotalSeconds -gt 115) { throw }
      Write-Host ("  not ready yet (status {0}), waiting {1} s" -f $status, $wait)
      Start-Sleep -Seconds $wait
      $wait = [Math]::Min($wait + 5, 20)
    }
  }
}

function Send-File([byte[]]$Bytes) {
  Invoke-RestMethod -Uri "$Url/scan" -Method Post -Body $Bytes -ContentType 'application/octet-stream' `
    -Headers @{ Authorization = "Bearer $Token" } -TimeoutSec 30
}

Write-Host '1. Clean file (this may wake the machine)'
$clean = Invoke-WithColdStart { Send-File ([Text.Encoding]::ASCII.GetBytes('AskAlert clean test file')) }
Write-Host ("  " + ($clean | ConvertTo-Json -Compress))

Write-Host '2. Health'
$health = Invoke-WithColdStart { Invoke-RestMethod -Uri "$Url/health" -TimeoutSec 30 }
Write-Host ("  " + ($health | ConvertTo-Json -Compress))

Write-Host '3. EICAR test file (harmless; every scanner must reject it)'
# Built from two halves so antivirus on this computer does not flag the script itself.
$eicar = 'X5O!P%@AP[4\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
$bad = Send-File ([Text.Encoding]::ASCII.GetBytes($eicar))
Write-Host ("  " + ($bad | ConvertTo-Json -Compress))

Write-Host '4. A photo (a plain 1 by 1 square)'
$pixel = [Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')
$photo = Invoke-RestMethod -Uri "$Url/photo" -Method Post -Body $pixel -ContentType 'application/octet-stream' `
  -Headers @{ Authorization = "Bearer $Token" } -TimeoutSec 40
Write-Host ("  type {0}, QR code found: {1}" -f $photo.mime, $photo.qr)

if ($clean.clean -eq $true -and $health.ok -eq $true -and $bad.clean -eq $false -and $photo.mime -eq 'image/png' -and $photo.qr -eq $false) {
  Write-Host 'PASS'
} else {
  Write-Host 'FAIL'
  exit 1
}
