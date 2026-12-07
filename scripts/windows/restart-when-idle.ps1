# Restarts the pi-remote task once no chat is working (for updates). Waits up to an hour.
param([string]$Url = 'http://127.0.0.1:8790', [string]$Task = 'pi-remote')
$cfg = Get-Content (Join-Path $PSScriptRoot '..\..\web\config.json') -Raw | ConvertFrom-Json
for ($i = 0; $i -lt 720; $i++) {
  try {
    Invoke-WebRequest "$Url/api/login" -Method Post -Body (@{ password = $cfg.password } | ConvertTo-Json) -ContentType 'application/json' -SessionVariable s -UseBasicParsing | Out-Null
    $h = Invoke-RestMethod "$Url/api/health" -WebSession $s
  } catch { $h = $null }
  if ($h -and -not $h.busy -and -not $h.running) { break }
  Start-Sleep 5
}
Stop-ScheduledTask $Task; Start-Sleep 2; Start-ScheduledTask $Task
"$(Get-Date) restarted $Task"
