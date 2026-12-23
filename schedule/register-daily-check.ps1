# Daily schedule for Run Check, INACTIVE by default.
# Running this script registers a Windows scheduled task in a disabled state.
# Turn it on later with:  Enable-ScheduledTask -TaskName 'Bellhaven ownership check'
# It runs the same pipeline as the Run Check button and only reads from the CRM.

$project = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source

$action = New-ScheduledTaskAction -Execute $node -Argument '--env-file=.env src/run-check.js' -WorkingDirectory $project
$trigger = New-ScheduledTaskTrigger -Daily -At '6:00AM'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
$settings.Enabled = $false

Register-ScheduledTask -TaskName 'Bellhaven ownership check' -Action $action -Trigger $trigger -Settings $settings `
  -Description 'Daily read-only facility ownership check (disabled until enabled by hand)'
