# Keeping facility ownership accurate: my Clipboard case study

## The problem

Sales outreach and contract sign-off often go through a facility's parent company. If the CRM files a facility under the wrong operator, or under none, a rep can pitch the wrong people, miss the corporate approval they need, or work two records for one building. Ownership changes hands, websites get updated and CRM records lag behind.

I tackled that for one operator, Bellhaven Senior Living (fictional). Its website lists its current communities. My tool compares that list with the CRM, proposes corrections with the evidence behind them, and leaves every decision to a reviewer.

## Where it stands

The read-only stage is built. **It cannot change the CRM:** its only outbound request helper sends `GET`, and a test fails if that changes. Approvals are saved on the reviewer's computer. Writing approved changes to the CRM is the next stage and is not built yet.

## What I built

A local dashboard with three tabs:

- **CRM Accounts:** facility accounts, whether each is under Bellhaven, and whether it is linked to a website listing.
- **Source Listings:** every community on the operator's website.
- **Review Queue:** what needs a decision, grouped by facility, with a side-by-side comparison. Each difference has its own exact change and its own decision.

Behind it: a scraper, a CRM reader, deterministic matching rules (no AI at run time), a local SQLite database, and a daily schedule that is set up but switched off.

## Run it

You need Node.js 24 or later. There are no packages to install.

1. Copy `.env.example` to `.env`.
2. Set `BELLHAVEN_SITE_URL`, `CRM_API_BASE` and `CRM_API_TOKEN`. `PORT` and `DB_PATH` are optional.
3. Run `npm start`, open http://127.0.0.1:4310/ and press **Run Check**.

| Command | Does |
| --- | --- |
| `npm start` | Starts the dashboard |
| `npm run check` | Runs the same check without the dashboard, as the schedule would |
| `npm test` | Runs the tests, on invented data with no network |

The schedule script is `schedule/register-daily-check.ps1` (Windows). It registers the task disabled.

## How I match, and how I handle doubt

My rule: **a shared address is a reason to investigate, not proof.** A record is linked to a listing only when its street address matches and its own name, phone or administrator contact also matches, or when its name matches in the same city and phone or administrator confirms it. A candidate that does not meet that bar is shown for review and never changed. And before I propose making a record Inactive, its name has to match too: two businesses on one campus can share an address and a phone.

Once a record is linked, the website is my reference for what Bellhaven publishes. **Every field that differs becomes its own item**, marked *Ready to correct* or *Needs review*. A facility counts as reconciled only when nothing about it is open.

**Lima: one facility, three separate decisions.** Name and full street address match, so the record is linked. The CRM files it under Harborview, and its phone and administrator differ from the website. I propose moving the existing record to Bellhaven, replacing the phone (the old number goes into a note) and adding the published administrator (the existing contact stays). Correcting the parent does not hide the other two.

**Port Clinton: same address, not enough.** Two records share the address. The Bellhaven record also matches on name and administrator. The Harborview record matches on address only: different name, parent and phone. I show both as *Possible duplicate, needs review*, preselect no survivor and recommend inactivating neither. The reviewer can record why it is unresolved.

Some differences are left alone on purpose, with the reason shown: a billing PO Box, or an old account kept for its billing history.

On the current data: 35 communities, 115 facility accounts and 49 items across 32 facilities. 38 are ready to correct and 11 need review. The evidence for the uncertain ones is in [Docs/uncertain-findings-audit.md](Docs/uncertain-findings-audit.md).

## Review, reruns and billing

- A reviewer can approve an item, keep the CRM value with a reason, or (for review-only findings) record it as unresolved with a reason. All ready items for one facility can be approved together and are still saved as separate decisions.
- A decision is tied to that item's own evidence and change. Re-running with the same inputs does not ask again. If either changes materially, the item returns for a fresh decision, the old approval does not carry over, and earlier decisions stay visible. A change to one field does not reopen another.
- An approved item is marked *Applied* only when a later check finds the change in the CRM. If the CRM reverts, it is asked again.
- A run that fails or reads only part of the website changes nothing.
- **Billing rule.** If an account needs a new parent and has both lifetime revenue and unpaid receivables, I propose keeping the old record and parent, creating a new account under the right parent, with the published phone and administrator, and linking them with `chow_current_account`. Otherwise I propose updating the parent directly.
- **Duplicates.** For a confirmed duplicate the proposed write marks the extra record `Inactive` and points it at the survivor with `duplicate_of_account`. Nothing is deleted.

These are proposed effects, shown before approval. None is sent yet.

## How I used AI

I used Claude Code to build the mockups, the code, the tests and these documents from briefs I wrote. I had it show mockups and wait for my approval before writing code. After the first version I tightened the matching standard, because it proposed inactivating records that shared only an address, and I set Lima and Port Clinton as acceptance cases. I then had it audit every linked facility field by field. That showed the queue missed most phone and administrator differences, so each difference now gets its own decision.

How the output was checked:

- Automated tests on invented data.
- Repeat runs against the case-study website and CRM.
- Clicking through the dashboard in a browser.
- Separate AI agents reviewing the code and settings. Their first pass found real bugs, including an ownership change that would have been shown as "add a note".

My own walkthrough of [the checklist](Docs/phase-2-checklist.md) is tracked separately from these automated checks.

## What I would build next

1. **Approval-triggered writes**, safe to retry: look for the facility again before creating it, record each step, and finish a half-done "create then link" without creating a second account.
2. **Confirmation by reading the CRM back** after every write, and showing what succeeded.
3. **Ownership of the daily run:** alert a named person when a run fails or finds nothing where it usually finds something.
4. **Measure it:** share of proposals approved as shown (are the rules right?), unresolved items and their age, and facilities still under the wrong parent.
5. **More operators.** Each needs its own website reader; appearing in the CRM does not make an operator's website available.

## Submission

| Item | Link or value |
| --- | --- |
| Repository or ZIP | _to be added_ |
| Demo video (about two minutes) | _to be added_ |
| Time spent | _to be added_ |

More detail: [Docs/README.md](Docs/README.md).
