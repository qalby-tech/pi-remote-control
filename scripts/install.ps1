# Installs or updates pi remote control on Windows.
#
#   irm https://raw.githubusercontent.com/qalby-tech/pi-remote-control/main/scripts/install.ps1 | iex
#
# Start it at sign-in too:  $env:PI_REMOTE_SERVICE = 1; irm .../install.ps1 | iex
# Or, from a clone:         .\scripts\install.ps1 -Service [-Dir D:\pi-remote] [-Port 8790] [-NoSpeech]
# Run it again to update: it pulls, reinstalls the pi packages and rebuilds the interface; config.json is kept.
param(
  [string]$Dir = $(if ($env:PI_REMOTE_DIR) { $env:PI_REMOTE_DIR } else { Join-Path $HOME '.pi-remote\app' }),
  [int]$Port = $(if ($env:PI_REMOTE_PORT) { [int]$env:PI_REMOTE_PORT } else { 8790 }),
  [switch]$Service = [bool]$env:PI_REMOTE_SERVICE,
  [switch]$NoSpeech
)
$ErrorActionPreference = 'Stop'
$Repo = if ($env:PI_REMOTE_REPO) { $env:PI_REMOTE_REPO } else { 'https://github.com/qalby-tech/pi-remote-control.git' }
function Say($t) { Write-Host "==> $t" -ForegroundColor Cyan }
function Fail($t) { Write-Host "Error: $t" -ForegroundColor Red; throw $t }
function Run($exe, [string[]]$a) { & $exe @a; if ($LASTEXITCODE -ne 0) { Fail "$exe $($a -join ' ') failed" } }

# 1. What it needs
foreach ($c in 'git', 'node', 'npm') { if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { Fail "$c is not installed. Node.js 22+: https://nodejs.org  Git: https://git-scm.com" } }
$major = [int](node -p "process.versions.node.split('.')[0]")
if ($major -lt 22) { Fail "Node.js $major found, 22 or newer is needed: https://nodejs.org" }
if (-not (Get-Command pi -ErrorAction SilentlyContinue)) { Fail "pi is not installed. Install it first: https://pi.dev" }

# 2. The code
if (Test-Path (Join-Path $Dir '.git')) { Say "Updating $Dir"; Run git @('-C', $Dir, 'pull', '--ff-only') }
else { Say "Downloading to $Dir"; New-Item -ItemType Directory -Force (Split-Path $Dir) | Out-Null; Run git @('clone', '--depth', '1', $Repo, $Dir) }

# 3. The pi side
Say 'Installing the pi packages'
Run pi @('install', (Join-Path $Dir 'packages\pi-remote-tools'))
if (-not $NoSpeech) { Run pi @('install', (Join-Path $Dir 'packages\pi-transcribe')) }

# 4. The interface
Say 'Building the interface (a minute or two)'
Push-Location (Join-Path $Dir 'web\app')
try { Run npm @('ci', '--no-audit', '--no-fund', '--loglevel=error'); Run npm @('run', 'build', '--silent') } finally { Pop-Location }

# 5. Settings: a password, asked once
$cfg = Join-Path $Dir 'web\config.json'
if (-not (Test-Path $cfg)) {
  $pw = ''
  if (-not [Console]::IsInputRedirected) { try {
    $s = Read-Host 'Choose a password for pi remote (empty: make one for me)' -AsSecureString
    $pw = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
  } catch {} }
  $made = $false
  if (-not $pw) { $pw = node -e "console.log(require('crypto').randomBytes(12).toString('base64url'))"; $made = $true }
  $json = [ordered]@{ port = $Port; host = '0.0.0.0'; password = $pw; projectRoots = @('~/projects'); maxAgents = 4 } | ConvertTo-Json
  [IO.File]::WriteAllText($cfg, $json + "`n", (New-Object Text.UTF8Encoding $false))
  if ($made) { Say "Your password: $pw   (it is in $cfg)" }
} else { Say "Keeping $cfg" }

# 6. Start at sign-in (optional)
$web = Join-Path $Dir 'web'
if ($Service) {
  $node = (Get-Command node).Source
  $a = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"`"$node`" server.mjs >> web.log 2>&1`"" -WorkingDirectory $web
  $t = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive
  $st = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName 'pi-remote' -Action $a -Trigger $t -Principal $p -Settings $st -Force | Out-Null
  Stop-ScheduledTask 'pi-remote' -ErrorAction SilentlyContinue; Start-ScheduledTask 'pi-remote'
  Say 'Starts at sign-in (scheduled task pi-remote), and is running now'
}

Write-Host ''
Say 'Done.'
if ($Service) { Write-Host "  pi remote is running: http://localhost:$Port" }
else { Write-Host "  Start it:  node `"$web\server.mjs`"     then open http://localhost:$Port" }
Write-Host '  From your phone: put it behind HTTPS (Tailscale, Cloudflare Tunnel, a reverse proxy).'
Write-Host '  Guide: https://github.com/qalby-tech/pi-remote-control/blob/main/docs/install.md'
