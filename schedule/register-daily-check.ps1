<#
.SYNOPSIS
  Registers the daily facility ownership check with Windows Task Scheduler.
  The task is created DISABLED. Nothing runs until you enable it.

.DESCRIPTION
  The task runs schedule\daily-check.cmd, which runs "npm run check": the same
  check as the dashboard's Run Check button. The check reads the operator's
  website and the CRM and updates the review queue. It never sends a change to
  the CRM.

  Preview without changing anything:
      .\schedule\register-daily-check.ps1 -WhatIf
  Register (disabled):
      .\schedule\register-daily-check.ps1
  Turn it on, turn it off:
      Enable-ScheduledTask  -TaskName 'Facility ownership daily check'
      Disable-ScheduledTask -TaskName 'Facility ownership daily check'
  Remove it:
      .\schedule\register-daily-check.ps1 -Remove

  To change the time, remove the task and register it again with -At.

.PARAMETER At
  Time of day for the daily run, for example 06:30.
#>
[CmdletBinding(SupportsShouldProcess)]
param(
  [string]$TaskName = 'Facility ownership daily check',
  [string]$At = '06:30',
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $PSScriptRoot 'daily-check.cmd'
$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue

if ($Remove) {
  if (-not $existing) { Write-Host "There is no task named '$TaskName'. Nothing to remove."; return }
  if ($PSCmdlet.ShouldProcess($TaskName, 'Remove the scheduled task')) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed '$TaskName'."
  }
  return
}

if (-not (Test-Path $runner)) { throw "Cannot find $runner" }
if ($existing) {
  # Registering over it would silently switch an enabled task off again.
  throw "A task named '$TaskName' already exists (state: $($existing.State)). Remove it first with -Remove, then register it again."
}

# The doubled quotes keep the path in one piece for cmd.exe even when it
# contains spaces or an ampersand.
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"`"$runner`"`"" -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Daily -At $At
# -Disable: the task exists but does not run until someone enables it.
# IgnoreNew: a run that is still going is never doubled up.
# The two battery switches let it run on a laptop that is not plugged in.
$settings = New-ScheduledTaskSettingsSet -Disable -StartWhenAvailable -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 15)
$description = 'Reads the operator website and the CRM once a day and updates the local review queue. Read-only: it never changes the CRM.'

if ($PSCmdlet.ShouldProcess($TaskName, "Register a DISABLED daily task at $At that runs $runner")) {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description $description | Out-Null
  $state = (Get-ScheduledTask -TaskName $TaskName).State
  Write-Host "Registered '$TaskName' (state: $state). It will not run until you enable it:"
  Write-Host "  Enable-ScheduledTask -TaskName '$TaskName'"
}
