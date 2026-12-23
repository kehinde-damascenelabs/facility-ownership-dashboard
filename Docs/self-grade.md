# Self-grade against the assignment

Graded on 23 December 2026 against the original assignment, not against the first implementation.

Two columns are scored separately on purpose:

- **Simulated**: proven on this computer, against the real website and a simulated CRM filled from the real CRM with read-only requests, or in automated tests on invented data.
- **Live**: proven against the assessment CRM itself. Only reads have been sent to it, so anything that needs a write is **Not verified**.

Grades: **Met**, **Partial**, **Unmet**, **Not verified**.

## Summary

| Area | Simulated | Live |
| --- | --- | --- |
| Scraper | Met | Met (the website is only ever read) |
| Reading and reconciling the CRM | Met | Met for reading. Corrections not applied |
| Review app | Met | Not verified for writes |
| Rerun safety | Met | Met for reads |
| Daily schedule | Met, left inactive | Not activated |
| Billing procedure | Met | Not verified |
| Corrected CRM | Met in the simulated CRM | **Unmet: open until authorised changes are applied and read back** |
| Submission material | Partial: drafts complete; links, time estimate, your own confirmations and the recording are outstanding | |

## Scraper

| Requirement | Simulated | Live | Evidence |
| --- | --- | --- | --- |
| Every community, with name, street, city, state, ZIP, care offerings | Met | Met | 35 of 35 read with all six fields. The check fails if any is missing. `test/scrape.test.js` |
| Phone and administrator where published | Met | Met | All 35 publish both. A page without them is accepted and the field is treated as "not published" |
| Pagination | Met | Met | 3 pages, 16 + 16 + 2. Each page must state its own number and the same totals. Page 4 repeats page 3 on this site, so the tool stops on the stated count. The number read must equal the number the directory states |
| Other pages that announce a community | Met | Met | The home page and every page linked from the navigation are scanned for community links. Bellhaven Meadows of Findlay is announced on the home page only. The home page's stated total (35) must be reached or the check fails |
| Limit | | | A page that is not linked from the navigation is not crawled. It would be caught only if it made the stated total disagree |

## Reading and reconciling the CRM

| Requirement | Simulated | Live | Evidence |
| --- | --- | --- | --- |
| Read all facility accounts | Met | Met (read-only) | 121 accounts (6 parents, 115 facilities) and 67 contacts. Every page is read; a partial list is refused |
| Clean matches | Met | n/a | 7 linked records agree on every field and produce no item |
| Corrections | Met | Not verified | 5 parent corrections and 31 other field differences, each its own item. Applied and read back in the simulated CRM |
| Missing accounts | Met | Not verified | Amberly Manor, Batavia, Carlisle. The same-named record in another state is not touched |
| Possible duplicates | Met | Not verified | Owosso proposed as a duplicate. 9 other records are raised as possible matches and change nothing without a reviewer's ruling |
| Under Bellhaven, no longer on the site | Met | Not verified | Alliance, Coldwater, Sandusky flagged "Needs Review" with a note, as their own approved items |

### Named cases

| Case | Expected | Result | Evidence |
| --- | --- | --- | --- |
| Lima | Direct parent correction; phone and administrator stay open; existing contact kept | Met | Real data: parent approved, check rerun, the two other items still open, existing administrator contact unchanged. `findings.test.js`, `pipeline.test.js` |
| Goshen | A phone-only difference must appear in the queue | Met | Its one item is the phone. `findings.test.js` |
| Port Clinton | The Harborview record is unresolved, with no inactivation; the Bellhaven record's phone is separate | Met | Real data: marked unresolved, the record stayed Active with no duplicate pointer, the phone was decided on its own |
| Tiffin, Marietta | Keep the account, create a new one, link them | Met | Real data, both applied and read back |
| Safe retries for ownership change | A retry never creates a second account | Met | `apply.test.js`: lost answer after create, failed link, lost answer after link, parent changed meanwhile, billing figures changed meanwhile |
| Owosso | Duplicate; say what happens to the contact on the extra record; the other phone's origin is unknown | Met | Duplicate marked, contact moved as its own decision, phone left on the inactive record and stated as unexplained |
| Sandusky | Compare both records; new owner unverified | Met | Flagged for review. The other operator's record is shown beside it as a lead, left unresolved |

## Review app

| Requirement | Simulated | Live | Evidence |
| --- | --- | --- | --- |
| Shows evidence and the exact proposed effect | Met | Met | Every item has "Exactly what approving does" |
| Approve, Reject, Unresolved with a reason | Met | Met | A reason is required to reject or mark unresolved, and for any approval where the tool has no recommendation. Checked in the browser and in `server.test.js` |
| Approved writes go through the CRM API | Met | **Not verified** | The simulated CRM speaks the same routes. Its write fields are an assumption, because the API description lists the endpoints without their fields |
| Live writes need separate approval | Met | Met by design, never exercised | Two settings must both be set. `safety.test.js` proves no write leaves otherwise |
| A saved approval is not sent when writes are enabled | Met | Met by design, never exercised | No code path sends a stored decision. Each target has its own database. `safety.test.js` |
| Three tabs in order: CRM Accounts, Source Listings, Review Queue | Met | | |
| Search, column-header filters, visible filters, one-click clearing | Met | | Checked in the browser |
| Side-by-side comparison from either data view | Met | | Row click in either table, and from the queue |
| Run Check and the latest result always visible | Met | | Header |
| "Linked" kept apart from "all fields agree" | Met | | Two separate columns and two separate counts |
| Usable without editing code | Met | | Settings come from `.env` |
| Room for other operators | Partial | | The operator is a selector fed from one configuration list, and the engine takes an operator definition. Only Bellhaven exists, and a second operator needs a website reader written for it |

## Safe to run daily

| Requirement | Simulated | Live | Evidence |
| --- | --- | --- | --- |
| A schedule that can stay inactive | Met | Not activated | `schedule/register-daily-check.ps1` creates the task disabled. Verified with `-WhatIf`; it has not been registered on this computer |
| Scheduled and manual runs use the same pipeline | Met | Met | Both call `runCheck`. The wrapper was run once and recorded as a "schedule" run |
| Reruns skip unchanged decisions | Met | Met | Real data: after all decisions, a fresh check reports 0 new. Billing amounts and timestamps are not part of an item's fingerprint. `pipeline.test.js` |
| A material change needs a fresh review | Met | n/a | `pipeline.test.js`, `findings.test.js` |
| A failed or incomplete fetch creates no misleading findings | Met | Met | Forced a website failure on the real setup: exit code 1, findings unchanged, header names the source. `pipeline.test.js`, `scrape.test.js` |

## Billing procedure

| Rule | Simulated | Live | Evidence |
| --- | --- | --- | --- |
| Revenue and unpaid balance: keep the account, its parent and history; create a new account; set `chow_current_account` | Met | Not verified | Tiffin and Marietta |
| Retry-safe, no second account | Met | Not verified | Find before create, and the retry tests above |
| Otherwise change the parent directly | Met | Not verified | Lima, Zanesville, Findlay |
| Both conditions are required, not either | Met | n/a | Lima has revenue and no balance and is updated directly. `findings.test.js` |
| Confirmed duplicate: `duplicate_of_account` and Inactive, no merge or delete | Met | Not verified | Owosso, Erie |
| A status or note change has its own justification and approval | Met | n/a | "Needs Review" is its own item. Marking something unresolved is local and changes no status |

## Corrected CRM

| Requirement | Simulated | Live |
| --- | --- | --- |
| The CRM reflects the approved corrections | Met: 52 changes applied and read back; a fresh check finds nothing new | **Unmet.** No change has been sent. It stays open until you authorise live writes, the approvals are repeated there, and each is read back |

## Submission material

| Item | State |
| --- | --- |
| Working local app and setup commands | Met. `README.md` |
| Focused tests | Met. `npm test` |
| Decision log | Met. `Docs/decision-log.md` |
| README in your voice | Partial. Drafted. Links, time estimate and your own confirmation of the decisions are marked for you |
| Form writeup | Partial. Drafted in `Docs/form-writeup-draft.md` with the same markers |
| Two-minute script | Met for rehearsal. The final recording, which must show a change in the assessment CRM browser, depends on live writes |
| Token kept out of code, logs and commits | Met. The files and the commit history were searched for the token and the workspace addresses before each commit |

## What I would not claim

- That the live API accepts the writes. It has not been tried.
- That the three judgment calls that depart from the first implementation (Erie, Willow Creek, Union Square) are settled. They are argued in the decision log and are yours to confirm.
- That a second operator works. The structure allows it; nothing proves it.
