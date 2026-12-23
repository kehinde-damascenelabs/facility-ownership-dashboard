# Daily schedule

The daily run and the dashboard's **Run Check** button are the same code: both
call `runCheck` in `src/pipeline.js`. The scheduled entry point is
`npm run check` (`src/cli/run-check.js`), which runs one check and exits with
`0` when it finished or `1` when it failed.

A check only reads. It reads the operator's website and the CRM, works out the
review items and saves them locally. It never sends a change to the CRM. A
change is sent only when a person approves an item in the dashboard.

Nothing here is active until you turn it on.

## Windows (Task Scheduler)

Preview what would be registered, without changing anything:

```powershell
.\schedule\register-daily-check.ps1 -WhatIf
```

Register the task. It is created disabled:

```powershell
.\schedule\register-daily-check.ps1
```

Turn it on when you are ready, and off again:

```powershell
Enable-ScheduledTask -TaskName 'Facility ownership daily check'
```

```powershell
Disable-ScheduledTask -TaskName 'Facility ownership daily check'
```

Remove it:

```powershell
.\schedule\register-daily-check.ps1 -Remove
```

The task runs `schedule\daily-check.cmd` at 06:30 by default (`-At 07:15` to
change it). Output is appended to `data\logs\daily-check.log`, which is not
committed.

## macOS or Linux (cron)

Left commented out on purpose. Remove the leading `#` to activate it:

```
# 30 6 * * * cd /path/to/this/repo && npm run -s check >> data/logs/daily-check.log 2>&1
```

## What a scheduled run does when something goes wrong

| Situation | What happens |
| --- | --- |
| The website or the CRM cannot be read, or a page is incomplete | The run is recorded as failed. The saved findings are not touched, so the queue still shows the last good check. The dashboard header says the latest check failed and why. |
| A check is already running | The second one exits without doing anything. |
| Nothing changed since yesterday | No item reopens. Decisions already made stay as they are. |
| The evidence or the proposed action for a decided item changed | That item reopens for a fresh decision, with the earlier decision shown beside it. |

## Which CRM the scheduled run reads

It follows `CRM_TARGET` in `.env`, the same as the dashboard.

- `simulator` (the default): reads the local simulated CRM.
- `live`: reads the real CRM with read-only requests. Writes stay off unless
  `CRM_LIVE_WRITES=enabled` is also set, and even then a scheduled run sends
  nothing, because only an approval click sends a change.
