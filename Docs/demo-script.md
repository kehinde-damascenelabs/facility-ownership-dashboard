# Two-minute walkthrough script

About 290 words at a normal speaking pace. Every on-screen action below was run against the real data in the rehearsal setup, on the final code, and the quoted labels are what the dashboard shows.

There are two versions of one step:

- **Local rehearsal** uses the simulated CRM. This is what you can record today.
- **Final recording** has to show an approved change in the assessment's own CRM browser. That needs live writes switched on, which needs your separate go-ahead. Only the step at 1:05 changes. See "Before the final recording" at the end.

## Set up a clean rehearsal

A separate data folder keeps the recorded decisions in `data/simulator` untouched. Use one terminal for all three commands: the `DATA_DIR` setting lasts until that terminal is closed.

```powershell
$env:DATA_DIR = 'data/rehearsal'; npm run sim:seed
```

```powershell
npm start
```

Before each new take, stop the dashboard and run:

```powershell
npm run sim:reset
```

**Reset review** in the dashboard also gives a clean rehearsal without restarting, and leaves your saved review alone. It starts with the check already done, so the empty-dashboard opening (0:00 and 0:12) does not apply to it, and the header shows no status line until you press **Run Check**. The only sign of a rehearsal on the page is the **Return to saved review** button beside **Reset review**. It brings back the saved review and its History.

Keep the terminal and the `.env` file off screen. The token must not appear in the recording.

Open http://127.0.0.1:4320. The header should read "No check has run yet. Press Run Check."

If a command stops with "Setup problem", it names the setting in `.env` that is missing or still holds the example value.

## Script

| Time | On screen | Say (word for word) |
| --- | --- | --- |
| 0:00 | Dashboard, empty. Pointer on **Run Check**. | "When an operator buys or sells a community, the CRM falls behind. This tool compares the operator's website with our CRM every day and lets a person decide each correction." |
| 0:12 | Click **Run Check**. Wait for the header line: "35 listings (34 in the directory over 3 pages + 1 announced elsewhere; site states 35) · 115 facility accounts · 32 facilities need a decision (53 open choices)". | "One check reads every community. Thirty-four are in the directory across three pages, and one is only announced on the home page. If either source can't be read completely, the check fails and nothing changes." |
| 0:27 | **CRM Accounts** tab. Open the **Website link** column filter, tick **Linked to a listing**. The chip "Website link: Linked to a listing" appears, "30 of 43 shown". Point at the **Field agreement** column. | "Thirty accounts are proven to be listed communities. Linked doesn't mean correct: this column shows which ones still differ. A record is linked only when its address and a second fact match. The current parent is never used as evidence." |
| 0:43 | Click the **Bellhaven Crossings of Lima** row. The side-by-side panel opens. Point at Parent company, Phone, Administrator, each marked "Differs". Click **Open this review**. | "Lima is filed under the wrong parent, and its phone and administrator also differ. That's three choices in one review." |
| 0:55 | The Lima row is already open. At the top, under "Filed under a different parent", point at Lifetime revenue and the $0 Outstanding balance. Choose **Update** for it, leave the other two alone, point at "What submitting will do", and click **Submit**. | "It has revenue but no unpaid balance, so the parent is corrected in place. I approve only that." |
| 1:05 | The result box appears above the table with "Succeeded" and "Still needs review". Click **See it in the simulated CRM**, show the changed parent, return. *Final recording: show the same account in the assessment CRM browser instead.* | "The change is written, read back, and here it is in the CRM. Phone and administrator are still open in the same row." |
| 1:17 | Click **Needs decision** (one row per facility), search the queue for `tiffin` and open the row. At the top, point at Lifetime revenue, Outstanding balance and the proposed change beside them. | "Tiffin has revenue and an unpaid balance. So the old account is kept with its billing history, a new one is created under Bellhaven, and the old one points to it. A retry can't create a second account." |
| 1:32 | Search for `port clinton`, open the row, choose **Leave unresolved** for the Harborview record, paste a prepared note (for example "Shares only the address. Needs the account owner to confirm."), click **Submit**. | "This record shares only an address with the listing. That's a reason to look, not proof, so I mark it unresolved with a reason. No status changes in the CRM." |
| 1:45 | Click **Run Check** again. Header shows "0 new in this check". | "Running it again changes nothing. Decisions stay put unless the evidence changes, and then the item reopens." |
| 1:53 | Stay on the queue. | "The same check runs on a daily schedule. It was built with an AI agent and checked with tests, a simulated CRM and independent reviews." |
| 2:00 | End. | |

## Before the final recording

These steps change the assessment CRM. Do them only once you have decided to.

1. Decide which proposals in [decision-log.md](decision-log.md) you accept.
2. Set `CRM_TARGET=live` in `.env` and start the dashboard. The header reads "Live CRM, read-only". Run a check and confirm the queue matches the rehearsal.
3. Add `CRM_LIVE_WRITES=enabled` and restart. The header reads "Live CRM, writes ON". The review no longer says that writes are switched off.
4. Approve **one** low-risk item first (the Lima parent correction) and confirm it in the assessment CRM browser. The tool reads every write back and reports a failure if the value did not stick. This is the first real test of the API's write fields, which its published description does not list.
5. Record the walkthrough with the CRM browser tab ready for the step at 1:05. In live mode the result box has no link, so switch to the CRM browser tab by hand.
6. Decisions made in the rehearsal or in `data/simulator` are not sent. Each item is approved again in live mode.
