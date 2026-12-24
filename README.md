# Facility ownership review

I built this for the Clipboard Sales Operations Analyst take-home. It is a dashboard that runs on your own computer, compares an operator's public list of communities with the facility accounts in a CRM, and asks a person to decide each difference before anything changes.

Repository: `[TO CONFIRM: link]`. Walkthrough recording: `[TO CONFIRM: link]`. Time spent: `[TO CONFIRM: hours]`.

## The ownership problem

When a senior-living operator buys, sells or renames a community, the CRM often isn't updated. The account stays under the old parent company, a second record turns up for the same building, or a newly acquired community has no account at all. Sales and billing then work from the wrong owner.

Bellhaven is the operator in this exercise. Its community in Chagrin Falls is still called "Riverbend Manor Care Center" in the CRM. Its Lima community is filed under Harborview Care Group.

The operator's website is the best public statement of what it runs today, so I use it as the thing to compare against. I don't treat it as proof on its own, and I never let the tool correct the CRM by itself.

## What I built

The dashboard has three tabs:

The **Operator** menu at the top sets what they show:

- **Bellhaven Senior Living** has a website connected. It covers the accounts filed under Bellhaven and any account that evidence ties to it, whoever it's filed under.
- **Every other parent company in the CRM**, and **No operator** for accounts with no parent, show their own accounts. No website is connected for them, so nothing is compared with one.
- **All operators** shows every facility account once, with every finding.

The tabs:

1. **CRM Accounts** lists the facility accounts. For Bellhaven it shows whether each record is linked to a website listing and, separately, whether its fields agree. A record can be the right building and still be wrong.
2. **Source Listings** lists every community read from the website and the account it is linked to.
3. **Review Queue** has one row for each facility. Open it to answer every question about that facility and submit the answers together. Each choice still gets its own result. Accounts are always shown with their CRM ID, so two with the same name stay separate.

**Run Check** reads the website and the CRM and works out the queue. The same code can run once a day from the command line. There is also a simulated CRM, so I could test writes without touching the real one.

## Run it

You need Node.js 24 or later. There are no packages to install.

```powershell
Copy-Item .env.example .env
```

Put the three values from the assessment workspace in `.env`: `BELLHAVEN_SITE_URL`, `CRM_API_BASE` and `CRM_API_TOKEN`. Git ignores the file. Each command checks the settings it needs and names any that are missing or still hold the example value.

```powershell
npm run sim:seed
```

This copies accounts and contacts from the CRM into the simulated CRM on your computer. It only sends read requests.

```powershell
npm start
```

Open http://127.0.0.1:4320 and press **Run Check**. The header should say **Simulated CRM**.

| Command | What it does |
| --- | --- |
| `npm test` | Runs the automated tests. They use invented data and no network |
| `npm run check` | Runs one check from the command line |
| `npm run sim:reset` | Stop the dashboard first. Puts the simulated CRM back to its seeded copy and sets the decision history aside (renamed, not deleted) |

A daily schedule is in [schedule/](schedule/README.md). The Windows task is created disabled and the cron line is commented out, so nothing runs until you turn it on.

## How matching works

A shared address on its own doesn't prove two records are the same facility. Several facilities can use one address.

A CRM record is linked to a website listing in either of these cases:

- the street address matches, and so does the name, the phone or the administrator
- the name matches in the same city, and the phone or the administrator confirms it

The record's current parent company is never used as evidence, because the parent is what's being checked. "Rd" and "Road", or "Centre" and "Center", compare as equal. One record can only stand for one community.

Chagrin Falls links this way. The names have nothing in common, but the street address and the administrator match, so the tool proposes a rename and nothing else.

Once a record is linked, each differing field is its own choice: name, parent, address, phone, administrator and care type. I can fix Lima's parent and leave its phone and administrator open in the same row.

### Uncertain matches

A record that shares only one thing with a listing is a possible match. That one thing can be the address, the phone, or (within the same city) the name or the administrator. It never changes the CRM on its own. The reviewer is asked whether it's the same facility, and no new account is proposed for that listing while the question is open. The answer then feeds back into matching.

The dashboard labels these "Unconfirmed match" when the listing has no confirmed account yet, and "Relationship unverified" when it already has one.

In Kettering, three records share the listing's street address and none shares its name, phone or administrator. All three are unresolved in my saved review, and nothing was created. Union Square went the other way. "Union Square Senior Living" has a similar name in the same city, but its street, phone, administrator and parent all differ, so the match is rejected there and a new account was created in the simulator.

### The billing rule

For an account filed under the wrong parent, the tool checks two billing fields:

| The account has | What approving does |
| --- | --- |
| Revenue history and an unpaid balance | Keeps the account, its parent and its billing history. Creates a new account under the right parent and sets `chow_current_account` on the old one to point to it |
| Anything else | Changes the parent on the existing account |

Lima has revenue but no unpaid balance, so its parent is corrected in place. Tiffin has both, so the old account is kept and a new one is created. If the correct account already exists, the tool links to it and creates nothing. The open review shows both figures beside the proposed change, so you can decide without opening the full comparison. The tool reads the billing fields again at the moment of writing and stops if they no longer fit.

Duplicates are never merged or deleted. The extra record gets `duplicate_of_account` and the status Inactive.

### CRM data quality findings

The queue has two types of work. **Source reconciliation** compares the website with the CRM and takes a decision. **CRM data quality** looks at the CRM records alone, for every operator. Each of those findings shows its evidence, a priority and what would confirm it. None has an Update button, so none can change the CRM.

| Finding | Priority | How far to trust it |
| --- | --- | --- |
| Inactive with an outstanding balance | High | Two records conflict. Billing has to confirm it |
| Two active administrators | Medium | Two records conflict |
| No parent company, or an active account with no contact | Medium if the account has revenue or a balance, otherwise low | A gap. A blank isn't an error by itself |
| Two people sharing one email address | Low | It may be wrong for one of them |

A facility's name alone never raises a finding, because names often outlive a change of service or owner. Neither does a contact on an inactive account, which can be right.

A question the website already raises isn't asked a second time here. The findings are worked out again at each check and never stored, so a rerun shows the same list.

## Reviewing a proposed change

Open the Review Queue and choose **Needs decision**. Each row is a facility, with its CRM accounts and the number of open choices.

![Review Queue on the Needs decision view: one row per facility, with its CRM accounts and IDs, the number of open choices and what they are about](Docs/screenshots/needs-decision.jpg)

*Simulator screenshot with invented test data, before any decision.*

Open a row. It shows the website listing beside each CRM record and the evidence for and against a match. If a match is uncertain, it also shows which choices open up if you confirm it and which if you rule it out. That preview saves nothing, and nothing is selected for you.

Willow Creek is the case I designed this around. The CRM has "Sunny Acres Retirement Home" at the listing's address, with a different name and phone and no administrator. In one submission I can confirm it's the same facility, keep the CRM name, update the phone and add the administrator.

![An open facility review: Same facility is chosen, the CRM name is kept, the phone is updated and the administrator is added. Below, a list of exactly what submitting will do, the note, and the Submit button](Docs/screenshots/facility-review.jpg)

*Simulator screenshot with invented test data. The box at the bottom lists what will happen before anything is sent.*

- **Update** carries out the change. **Keep CRM value** leaves the record alone. **Decide later**, or no choice at all, leaves that field open and doesn't hold back the rest.
- A match can be **Same facility**, **Different facility** or **Leave unresolved**.
- For a possible duplicate, both accounts are shown and you say which one to keep. The other is only marked once you've chosen.
- One note covers the submission. It's required if you leave something unresolved or go against a recommendation.

If one change fails, the others carry on. A step that relies on the failed one is recorded as **Not attempted**. For example, a duplicate isn't marked if the record being kept couldn't be moved to the right parent. If the billing rule stops a parent change, nothing else is written to that account. The result says what succeeded, what failed and what is still open, and a retry sends only what's missing.

**History** has one entry for each submission, with every choice and its result inside.

Some choices depend on another one, and they go in the same submission:

- creating the account once you rule out the last possible match
- adding the administrator to an account that is being created
- moving a contact off a record that is being marked as a duplicate
- pointing an account kept for billing at an existing account whose parent is being corrected

A dependent choice sits under the one it relies on, marked ↳, and can't be picked without it. It's sent only after the first change has been read back from the CRM. Before sending it, the tool looks at the record again and stops if it's no longer what you approved.

**Reset review** (simulator only) opens a rehearsal: a separate copy of the simulated CRM as it was seeded, with an empty History. Decide anything you like there, then press **Return to saved review**, the button that appears beside **Reset review** during a rehearsal. The saved decisions and CRM values stay as they were.

## How an approved change is written and read back

Each write follows the same steps:

1. Read the record as it is now. If the change is already there, stop. If the record no longer looks the way it did when the item was shown, stop and ask for a new check.
2. Send the change.
3. Read the record again and compare. It only counts as applied if the read-back matches.

A create is sent at most once per approval. The new record's ID is saved with the attempt, even if a later step fails, and a retry looks for that record (and for any account with the same name and address) before creating anything. One case I can't close from my side: if the CRM creates an account, loses the response and also stores it without its name or address, a retry wouldn't find it.

Where the change goes depends on two settings:

| Setting | Result |
| --- | --- |
| Neither set (default) | Writes go to the simulated CRM. You can browse the saved review's records at http://127.0.0.1:4321 |
| `CRM_TARGET=live` | Reads the real CRM. Approvals are saved and nothing is sent |
| `CRM_TARGET=live` and `CRM_LIVE_WRITES=enabled` | Writes go to the real CRM |

An approval is sent at the moment you click or not at all. Approvals made in the simulator are never replayed against the real CRM; each one has to be approved again there.

## Safe reruns

A check only reads. If the website or the CRM can't be read completely (a missing page, a short list, a timeout), the check is recorded as failed and the earlier findings stay as they were. The same happens if a change is approved while a scheduled check is still reading.

Running it again doesn't ask you the same question twice. A decided item stays decided until its evidence or its proposed change differs in a way that matters, and then it reopens with the old decision shown beside it. A new timestamp, or a billing amount that changes without changing the proposal, doesn't reopen anything.

## What has been verified, and where

The website read is real. Everything that involves a CRM write was done in the simulator.

| | Simulator | Live CRM |
| --- | --- | --- |
| Read accounts and contacts | Yes | Yes, read-only. 121 accounts and 67 contacts |
| Apply an approved change and read it back | 52 changes, all read back | **Not done. Nothing has been written** |
| Keep-and-create, duplicates, contacts | Yes | Not verified |
| Retries and failures | Automated tests, and two forced failures in the browser | Not verified |

The check of 23 December 2026 read 35 communities (34 in a three-page directory and one announced only on the home page) against 115 facility accounts and produced 59 items across 32 facilities. The decisions in my saved review were recorded one at a time, before the facility review existed, and History still lists them that way. In the simulator that review has 52 changes applied, 5 approved with no CRM change, 7 unresolved and 1 rejected. The agent proposed those decisions from the evidence, and it marked Willow Creek as the one it was least sure about. `[TO CONFIRM: that you have reviewed them in Docs/decision-log.md and agree, especially Erie, Willow Creek and Union Square.]`

Two things could behave differently on the real CRM. Its API description lists the create and update endpoints without their fields, so the simulator assumes they match the fields that reads return. It also has no account with the status "Needs Review" today, though the assignment allows it.

`[TO CONFIRM: whether any approved corrections have since been applied to the live CRM, on what date, and what the read-back showed.]`

## How I used AI and checked the work

I ran this project twice. The first time I worked through it in phases with an AI coding agent. This version was built by a second agent (Claude, in Claude Code) working from one written brief, so I could compare the two.

The checks on its work:

- `npm test` runs 212 tests of the matching rules, the CRM data quality rules, the named cases, writes and retries, reruns, failures and settings. Their addresses, phone numbers, people, record IDs and amounts are invented.
- The agent drove the dashboard in a browser against the simulated CRM for the named cases.
- Separate reviewer agents did a code review, a configuration audit and their own comparison from the saved website pages and CRM data. That comparison found no wrong link or value. The code review found two ways a retry or a late billing change could have caused a wrong write. Both are fixed and tested.
- The two runs agree on 42 differences across 30 linked records.
- The agent was only allowed to read from the real CRM.

The [decision log](Docs/decision-log.md) has each finding and where the two runs disagree. The [self-grade](Docs/self-grade.md) goes through the requirements one by one.

`[TO CONFIRM: one or two sentences on what you checked yourself.]`

## Project layout

| Path | What is there |
| --- | --- |
| `src/site/` | Reads the operator's website |
| `src/crm/` | CRM client (writes blocked unless switched on) and the simulated CRM |
| `src/match/` | Text clean-up, the matching rule, the review items and the CRM data quality rules |
| `src/review/` | Decision storage, operator scopes, item status, the facility review and submission, and the code that applies a change |
| `src/pipeline.js` | Run Check |
| `src/reviews.js` | Reset review and Return to saved review |
| `src/server.js`, `public/` | The dashboard |
| `src/cli/`, `schedule/` | Command-line check and the daily schedule |
| `test/` | Automated tests and their invented data |
| `Docs/` | Decision log, self-grade, walkthrough script, screenshots |

## What I would build next

1. Approve one live write of each kind, confirm the fields, then apply the rest.
2. Add a second operator. That needs a new website reader and a configuration entry.
3. Send a daily summary when new items open or a check fails.
4. Bring in state licence records to settle the cases an address can't.
5. Export the decision history for audit.
