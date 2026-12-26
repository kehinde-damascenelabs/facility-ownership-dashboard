# Facility ownership review

I built this dashboard for the Clipboard Sales Operations Analyst take-home. It compares Bellhaven Senior Living’s published communities with facility accounts in the CRM, shows the evidence for each proposed correction, and lets a reviewer decide which changes to apply.

When a senior-living operator buys, sells, or renames a community, the CRM can retain an old name or parent, hold duplicate accounts, or be missing the facility entirely. Bellhaven’s Lima community, for example, appears in the CRM under Harborview Care Group.

## Run it

Use Node.js 24 or later. There are no packages to install.

```powershell
Copy-Item .env.example .env
```

Add `BELLHAVEN_SITE_URL`, `CRM_API_BASE`, and `CRM_API_TOKEN` from the assessment workspace to `.env`. Git ignores this file.

```powershell
npm run sim:seed
npm start
```

Seeding reads accounts and contacts from the assessment CRM and copies them into the local simulator. Open [the dashboard](http://127.0.0.1:4320), check that the header says **Simulated CRM**, and press **Run Check**.

| Command | Purpose |
| --- | --- |
| `npm test` | Run the automated tests using invented data |
| `npm run check` | Run the same reconciliation from the command line |
| `npm run sim:reset` | Restore the simulated CRM from its seed and archive the current review history. Stop the dashboard first |

## Schedule and monitor daily checks

To try a single run without setting up a schedule, run `npm run check` after completing the setup above. This is the same read-only reconciliation as **Run Check**. It compares Bellhaven’s website with the configured CRM and saves the findings locally. CRM changes require a reviewer’s explicit approval in the dashboard.

For automatic runs, follow the [daily schedule setup](schedule/README.md). On Windows, the registration script creates the **Facility ownership daily check** task disabled. Once enabled in Task Scheduler, it runs at 6:30 a.m. local time by default. The setup guide also includes an optional macOS and Linux cron example.

- Open the saved review and look beside **Run Check** for the latest result. **Last check OK** shows when the check finished. **Check failed** shows the error, and the queue continues to show the last successful snapshot when one exists.
- On Windows, check the task’s **Last Run Time** and **Last Run Result** in Task Scheduler. Read `data/logs/daily-check.log` for timestamped check output, including configuration errors that can occur before the dashboard records a run. The check command exits with `0` on success and `1` on failure.

Decisions stay closed across reruns unless their evidence or proposed change materially changes.

## My matching approach

I standardized facility names, addresses, and phone numbers, then compared each Bellhaven listing against the full CRM. A matching street address plus another detail, such as the name, phone number, or administrator, supported a link. I checked the parent company after identifying the facility, since a Bellhaven community could be filed under another operator. I also checked for accounts still filed under Bellhaven that didn’t appear on its website. For example, Willow Creek and Sunny Acres shared an address, but the available evidence wasn’t enough for me to link them. I’d leave that finding unresolved and document what could confirm the match before changing the CRM. I also implemented a CRM-wide audit to flag mismatched records, inconsistent values, and missing information outside the Bellhaven review.

The matcher can also link a record when the name and city match and the phone or administrator confirms it. A weaker match goes to the reviewer, with account creation held until the remaining candidates are resolved. For Willow Creek, I’d look for an operator or licensing record that ties both names to the same facility.

## Review and apply changes

The **Operator** menu scopes the three dashboard tabs. Bellhaven includes both its own CRM accounts and accounts linked to it by evidence. Other operators show their CRM accounts. **All operators** shows every facility account and all findings.

- **CRM Accounts** shows each account’s ID, website link status, and field differences.
- **Source Listings** shows the communities found on Bellhaven’s website and their linked accounts.
- **Review Queue** groups choices by facility. Open **Needs decision** to compare records side by side and see what a proposed choice would do. Submit several field-level decisions together, leave uncertain items open, and see each result in **History**.

If a reparented account has both revenue history and an unpaid balance, approval keeps the original account for billing and links it to an account under the correct parent. Otherwise, approval updates the parent in place. Approving a duplicate marks the extra account inactive and links it to the account you chose to keep.

The **CRM data quality** findings flag inactive accounts with an outstanding balance and active accounts without an active contact. Each finding shows its evidence, priority, and what would verify it. They’re for review only.

**Reset review** opens a separate rehearsal using the seeded simulator and an empty history. **Return to saved review** reopens the saved decisions and simulator records.

These screenshots show what the dashboard looks like.

![CRM Accounts tab showing facility accounts across all operators](docs/screenshots/01-crm-accounts-all-operators.png)

![Source Listings tab showing Bellhaven communities and their CRM match status](docs/screenshots/02-source-listings-bellhaven.png)

![Bellhaven Review Queue filtered to facilities that need a decision](docs/screenshots/03-review-queue-bellhaven-needs-decision.png)

![Expanded Sycamore Ridge review comparing website and CRM values and showing the available choices](docs/screenshots/04-sycamore-ridge-pending-review.png)

## Check and write safeguards

**Run Check** reads the website and CRM and saves findings locally. A failed or incomplete check preserves the last successful results. A decision stays closed across reruns until its evidence or proposed change materially changes.

Before applying an approved change, the dashboard reads the current record and checks that the proposal still fits. It reads the record back after writing and marks the change applied only when the read-back matches. History records failures and dependent changes wait for their prerequisites. Retries skip completed steps.

| Configuration | Where approvals go |
| --- | --- |
| Default | Local simulator |
| `CRM_TARGET=live` | Saved locally in read-only mode |
| `CRM_TARGET=live` and `CRM_LIVE_WRITES=enabled` | Assessment CRM after explicit approval in that mode |

## What I verified

The assessment read covered 35 Bellhaven communities, 115 CRM facility accounts, and 67 CRM contacts. The simulator was used to exercise approved writes and read-backs, including ownership changes, duplicate handling, and contact updates. Live CRM verification covered reads.

## How I used AI

I used AI to work through the case-study brief and figure out what I needed to submit. It helped me think through how to match records, handle uncertain matches, and make the review queue easier to use. I used Claude Code to build the dashboard, including the matching logic and review workflow, and to test how proposed changes would behave in the CRM simulator.
