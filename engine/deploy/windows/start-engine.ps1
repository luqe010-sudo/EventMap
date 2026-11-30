# Local pilot launcher for the Event Engine on Windows.
# Started at logon by the scheduled task "MapaImprez Event Engine" (see install-autostart.ps1).
# Keeps the engine running: restarts it after a crash with a growing pause, writes daily logs
# to engine\.data\logs, and waits instead of starting a second copy if port 8787 is already taken
# (for example by a dev preview started from a coding session).

$ErrorActionPreference = "Continue"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
Set-Location $repo
$logDir = Join-Path $repo "engine\.data\logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Write-EngineLog([string]$message) {
  $file = Join-Path $logDir ("launcher-{0:yyyy-MM-dd}.log" -f (Get-Date))
  Add-Content -Path $file -Value ("{0:yyyy-MM-dd HH:mm:ss} {1}" -f (Get-Date), $message) -Encoding utf8
}

# Keep two weeks of logs.
Get-ChildItem -Path $logDir -Filter "*.log" -ErrorAction SilentlyContinue |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } |
  ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-EngineLog "Node.js not found on PATH - engine not started."; exit 1 }

try { [Console]::TreatControlCAsInput = $true } catch { }
# Ignore Ctrl+C / Ctrl+Break sent to the console group (the launcher once died with 0xC000013A).
try {
  Add-Type -Namespace EngineLauncher -Name Native -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(System.IntPtr handler, bool add);
[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);
'@
  [EngineLauncher.Native]::SetConsoleCtrlHandler([System.IntPtr]::Zero, $true) | Out-Null
} catch { }

# Owner decision 2026-11-30: while the launcher runs, the computer does not fall asleep on idle
# (ES_CONTINUOUS | ES_SYSTEM_REQUIRED). The screen still turns off; closing the lid, the power
# button or Start > Sleep still put it to sleep. The request ends when this process ends.
function Request-KeepAwake {
  # Returns the previous state; 0 means Windows rejected the request.
  try { return [EngineLauncher.Native]::SetThreadExecutionState([uint32]"0x80000001") -ne 0 } catch { return $false }
}
$failures = 0
$awake = if (Request-KeepAwake) { "keep-awake on" } else { "keep-awake FAILED" }
Write-EngineLog "Launcher started (repo $repo, node $node, $awake)."
while ($true) {
 try {
  if (Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue) {
    Write-EngineLog "Port 8787 already in use - another engine instance is running; checking again in 60 s."
    Start-Sleep -Seconds 60
    continue
  }
  $stamp = "{0:yyyy-MM-dd}" -f (Get-Date)
  $out = Join-Path $logDir "engine-$stamp.log"
  $err = Join-Path $logDir "engine-$stamp.err.log"
  $started = Get-Date
  Request-KeepAwake | Out-Null
  Write-EngineLog "Starting engine."
  # Own hidden console: stopping or crashing the engine must not send Ctrl+C to this launcher.
  $process = Start-Process -FilePath $node -WorkingDirectory $repo -WindowStyle Hidden -PassThru -Wait `
    -ArgumentList @("--env-file=.env.local", "--env-file=engine/deploy/env/local-pilot.env", "engine/src/main.ts", "run") `
    -RedirectStandardOutput $out -RedirectStandardError $err
  $minutes = ((Get-Date) - $started).TotalMinutes
  if ($minutes -gt 10) { $failures = 0 } else { $failures += 1 }
  $delay = [Math]::Min(300, 10 * [Math]::Pow(2, [Math]::Min($failures, 5)))
  Write-EngineLog ("Engine exited with code {0} after {1:N1} min; restarting in {2} s." -f $process.ExitCode, $minutes, $delay)
  Start-Sleep -Seconds $delay
 } catch {
  Write-EngineLog ("Launcher error: {0}; retrying in 60 s." -f $_.Exception.Message)
  Start-Sleep -Seconds 60
 }
}
