# Registers (or replaces) the Windows scheduled task that starts the Event Engine local pilot
# when the current user logs in. No administrator rights and no stored password are needed:
# the task runs as the logged-in user, hidden, without a time limit.
#   Install:   powershell -ExecutionPolicy Bypass -File engine\deploy\windows\install-autostart.ps1
#   Remove:    Unregister-ScheduledTask -TaskName "MapaImprez Event Engine" -Confirm:$false
#   Stop now:  Stop-ScheduledTask -TaskName "MapaImprez Event Engine"  (or the kill switch in /admin/engine)

$taskName = "MapaImprez Event Engine"
$script = (Resolve-Path (Join-Path $PSScriptRoot "start-engine.ps1")).Path
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

# Headless console host: no window flashes at logon, so nobody can close it by accident
# (closing the console ended the launcher with 0xC000013A on 2026-11-29).
$action = New-ScheduledTaskAction -Execute "conhost.exe" -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$trigger.Delay = "PT1M"   # let the network come up first
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description "Starts the MapaImprez Event Engine (local pilot) at logon; restarts it after crashes. Logs: engine\.data\logs." -Force | Out-Null
Write-Output "Registered scheduled task '$taskName' for $user."
