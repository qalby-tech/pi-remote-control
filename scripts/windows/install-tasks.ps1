# Registers a scheduled task that starts pi remote control at boot, without anyone signed in.
# Run from an elevated PowerShell in the repository: .\scripts\windows\install-tasks.ps1
param([string]$Node = (Get-Command node -ErrorAction Stop).Source)
$web = Resolve-Path (Join-Path $PSScriptRoot '..\..\web')
$user = $env:USERNAME
$p = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Highest
$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$t = New-ScheduledTaskTrigger -AtStartup
$a = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"`"$Node`" server.mjs >> web.log 2>&1`"" -WorkingDirectory $web
Register-ScheduledTask -TaskName 'pi-remote' -Action $a -Principal $p -Settings $s -Trigger $t -Force | Out-Null
"Registered task pi-remote (runs $Node server.mjs in $web). Start it now with: Start-ScheduledTask pi-remote"
