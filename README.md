# Facility ownership review

A local dashboard that keeps facility ownership accurate in a CRM. It reads an operator's public list of communities, compares it with the CRM's facility accounts, and puts every difference in front of a reviewer as one decision with its evidence and its exact effect. Nothing changes in the CRM until a person approves it.

> **Submission details to fill in**
> - Repository: `[link]`
> - Walkthrough recording: `[link]`
> - Time spent: `[estimate]`

## The problem

When a senior-living operator buys, sells or renames a community, the CRM falls behind. Accounts stay under the old parent company, the same facility ends up with two records, new communities have no account, and facilities the operator no longer runs still look current. Sales and billing then work from the wrong owner.

The operator's own website is the best public statement of what it runs today. The job is to compare the two every day, propose corrections that can be defended, and leave the judgment calls to a person.

## What the dashboard shows

Three tabs, in this order:

1. **CRM Accounts.** Every facility account. One column says whether the record is *linked to a website listing*. A separate column says whether *all fields agree*. A record can be the right facility and still be wrong.
2. **Source Listings.** Every community read from the website, with where it was found and which account it is linked to.
3. **Review Queue.** Compact tables. **All items**, **Approved** and **History** have one row for each CRM account, told apart by account ID, with that account's findings or past decisions inside; a finding with no account yet stays under its website listing. **Approved** shows each approval's status, what it did, the values before and after, and how an applied change was read back. The other views have one row per difference, with the facility, the finding, its status or decision and a short reason. Open a finding, by mouse or keyboard, to see the CRM value beside the website value, why the tool thinks they are the same facility, exactly what approving would do, and three choices: **Approve**, **Reject**, or **Unresolved** with a reason.

Tables can be searched and filtered from the column headers. Active filters show as chips, and one button clears them. A side-by-side comparison opens from any row. **Run Check** and the result of the latest check stay in the header.

With the simulated CRM, the dashboard opens on your saved review. **Reset review** opens a rehearsal: a separate copy of the simulated CRM as it was seeded, with an empty History, where every finding can be decided again. It is labelled across the top. **Return to saved review** goes back; the saved CRM values, decisions and History are not changed by anything done in a rehearsal. A rehearsal is kept under `data/simulator/rehearsals/` until the next reset, and the dashboard always starts on the saved review.

## Run it

Needs Node.js 24 or later. There are no packages to install.

```powershell
Copy-Item .env.example .env
```

Fill in the three values in `.env` from the assessment workspace (`BELLHAVEN_SITE_URL`, `CRM_API_BASE`, `CRM_API_TOKEN`). The file is ignored by git. Every command checks its settings first and stops with the name of the setting if one is missing or still holds the example value.

```powershell
npm run sim:seed
```

This copies the CRM's accounts and contacts into a simulated CRM on this computer. It sends read requests only.

```powershell
npm start
```

Open http://127.0.0.1:4320 and press **Run Check**.

Other commands:

| Command | What it does |
| --- | --- |
| `npm test` | Runs the automated tests. No network and no real data are used |
| `npm run check` | Runs one check from the command line. This is what the daily schedule calls |
| `npm run sim:reset` | Puts the simulated CRM back to its seeded copy and sets the decision history aside (renamed, not deleted), for a clean rehearsal |

## How matching works

A shared address is a reason to look, not proof.

- A record is **linked** to a listing when the street address matches **and** the name, phone or administrator also matches. Or when the name matches in the same city and the phone or administrator confirms it.
- A record with only one of those in common (only the address, only the name in the same city, only the phone, or only the administrator in the same city) is a **possible match**. It never changes the CRM. The reviewer is asked whether it is the same facility, the answer feeds back into matching, and no new account is proposed for the listing while the question is open. In the dashboard's Website link column a possible match carries one of two labels. **Unconfirmed match** means the listing has no confirmed CRM account yet and this record is a candidate for it. **Relationship unverified** means the listing already has a confirmed account and this is an additional record that shares details with it. Each one shows its own reason, such as "Shares address with linked facility". The Review Queue's Type filter uses the same two labels, and each open question there shows its label, reason and explanation. An earlier record that already points to another account also has two labels, decided by the CRM field it points through. **Legacy account** is an account kept for billing that points to the current account through `chow_current_account`. **Duplicate** is an account marked as a duplicate that points to the account that was kept through `duplicate_of_account`. The account it points to is shown beside the label. Every status badge explains itself in a short tooltip, on hover and on keyboard focus. One address can be used by more than one facility, so neither label claims the records are the same facility.
- One record stands for one community. If a record matched two listings, the stronger match keeps it and the other listing gets a question.
- The record's **current parent is never used** to link it, because the parent is what is being checked.
- "Rd" and "Road", "Centre" and "Center", and similar spellings are treated as the same before comparing.

Once a record is linked, each field that differs (name, parent, address, phone, administrator, care type) becomes its own item. Approving the parent correction on an account does not approve its phone.

**Ownership changes follow the billing rule.** If the account has revenue history **and** an unpaid balance, it is kept as it is, with its parent and billing history. A new account is created under the correct parent and `chow_current_account` on the old account points to it. If the account under the correct parent already exists, nothing is created and the old account is only pointed at it. Otherwise the parent is corrected on the existing account. The billing figures are read again at the moment of writing, and the change stops if they no longer fit the rule.

**Duplicates are never merged or deleted.** The extra record gets `duplicate_of_account` and status Inactive.

## How a change reaches the CRM

- By default the dashboard works against the **simulated CRM**. Approvals are written to the local copy, which has its own browser page so a change can be seen.
- `CRM_TARGET=live` points it at the real CRM, **read-only**. Approvals are saved but not sent.
- Only `CRM_LIVE_WRITES=enabled` together with `CRM_TARGET=live` lets a write through.
- **A saved approval is never sent later.** A change is sent in the same step as the approval click or not at all. Decisions made against the simulated CRM do not count against the live one; each has to be approved again there.
- Every write is: read the record, stop if the change is already there or the record has moved on, write, read back. Only a confirmed read-back counts as applied.
- A create is sent at most once per approval. The new record's ID is saved with the attempt, also when a later step of that attempt fails, and a later attempt looks that record up, and looks for any account with the same name and address, before it would create anything. So a failed change can be approved again safely.

## Running it daily

`schedule/` holds a Windows scheduled task definition that is **created disabled**, and a commented-out cron line. Both call `npm run check`, which runs the same code as the **Run Check** button. See [schedule/README.md](schedule/README.md).

- A check only reads. It never sends a change.
- If the website or the CRM cannot be read completely, the check is recorded as failed and the saved findings are left exactly as they were. The failure names the source and the request, never the address.
- If a change is approved in the dashboard while a scheduled check is reading the CRM, that check saves nothing, because what it read may predate the change. The next one goes through.
- An item that was already decided stays decided while its evidence and proposed action are unchanged. If either changes in a way that matters, the item reopens with the earlier decision shown beside it. Billing amounts and timestamps do not reopen anything.

## What the check found

35 communities on the website (34 in the directory over 3 pages, and 1 announced only on the home page) against 115 facility accounts. 59 review items across 32 facilities.

Every item has a decision recorded in the simulated CRM: 52 changes applied and read back, 5 approved with no CRM change, 7 left unresolved with a reason, and 1 rejected. A fresh check afterwards reports nothing new. The agent proposed these decisions from the evidence.

> **To confirm before submitting:** that you have gone through the decisions in [Docs/decision-log.md](Docs/decision-log.md) and either agree or have changed them. The three that depart from the first run (Erie, Willow Creek, Union Square) are listed there.

The findings, the evidence and each decision are in [Docs/decision-log.md](Docs/decision-log.md). The requirement-by-requirement assessment is in [Docs/self-grade.md](Docs/self-grade.md).

**The assessment CRM itself has not been changed.** Only read requests have been sent to it. Applying the approved corrections there needs a separate go-ahead.

## How AI was used, and how the work was checked

I ran this project twice. The first time I worked through it in phases with an AI coding agent, approving each phase. This version was built by a second agent (Claude, in Claude Code) working independently from one written brief, so that I could compare the two.

What checked the agent's work:

- **Automated tests** (`npm test`, 159 tests) cover the matching rules, the named cases, the write path and its retries, rerun behaviour, failure handling and the settings checks. The test data keeps the facility and operator names of the cases it reproduces; every address, phone number, person, record ID and amount in it is invented.
- **The real data.** The agent drove the dashboard in a browser against the simulated CRM for the named cases, and every applied change was read back.
- **A cross-check between the two runs.** The first run's audit counted 42 differences across 30 linked records. The second engine, written separately, arrives at the same numbers.
- **Separate reviewer agents** that had not seen the reasoning: a code review, a configuration audit, and an independent re-derivation of the differences from the saved website pages and CRM data. The re-derivation found no wrong link and no wrong value. The code review found two ways a retry or a late change in billing could have produced a wrong write; both were fixed and tested, and the whole review was then recorded again on the fixed code. What each review raised is in the decision log.
- **A hard limit on writes.** The agent was only allowed to read from the assessment CRM.

Where the second run disagrees with the first, the decision log says so and why.

> **To add before submitting:** one or two sentences on what you checked yourself.

## Project layout

| Path | What is there |
| --- | --- |
| `src/site/` | Reads the operator's website |
| `src/crm/` | CRM client (blocks writes unless switched on) and the simulated CRM |
| `src/match/` | Text clean-up, the identity rule, and the function that turns two snapshots into review items |
| `src/review/` | Decision storage, item status, and the code that applies an approved change |
| `src/pipeline.js` | Run Check: read, verify both reads are complete, save |
| `src/server.js`, `public/` | The dashboard |
| `src/cli/`, `schedule/` | Command-line check and the daily schedule |
| `test/` | Automated tests and their invented data |
| `Docs/` | Decision log, self-grade, walkthrough script, form writeup draft |

## What I would build next

1. Confirm the write contract with one approved live write of each kind, then apply and read back the approved corrections.
2. A second operator. The engine takes an operator definition (website reader, parent account, brand words, care-type wording), so this is a new reader and a configuration entry.
3. A daily summary by email or chat when new items open or a check fails.
4. Outside evidence for the unresolved cases, such as state licence records, so "same address" questions can be settled without a phone call.
5. An export of the decision history for audit.
