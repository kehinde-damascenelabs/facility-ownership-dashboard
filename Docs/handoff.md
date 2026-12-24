# Handoff: independent run

Written 23 December 2026, updated 24 December. This is the state of the dashboard on `main` and what is left before you submit.

## Where it is

| | |
| --- | --- |
| Branch | `main`. It was built on `experiment/fable-independent-run`, which is kept |
| Checkout | A separate git worktree at `.claude/worktrees/fable-run` inside the project folder. The project folder itself still has the first run's branch (`phase-2-read-only`) checked out. That branch and its `data/` folder were only read, never changed |
| Local data | `data/` inside that worktree, ignored by git. `data/simulator/` holds the simulated CRM and the recorded decisions |
| Assessment CRM | Read only. No create, update or delete request has been sent to it, by the app, a script or a reviewer agent |
| Remote | The private repository `kehinde-damascenelabs/facility-ownership-dashboard` |
| Pull requests | [PR 3](https://github.com/kehinde-damascenelabs/facility-ownership-dashboard/pull/3) put the dashboard on `main`. A follow-up removed what it replaced. [PR 2](https://github.com/kehinde-damascenelabs/facility-ownership-dashboard/pull/2), the first run's dashboard, is still open and is not part of `main` |

## Commits on the branch

| Commit | What it holds |
| --- | --- |
| `eb4eb5b` feat: add reconciliation engine, review workflow and simulated CRM | Site reader, CRM client, matching rules, review items, write path, simulated CRM, first tests |
| `fad4fd3` feat: add review dashboard | The three tabs, filters, comparison drawer, Run Check |
| `9292449` fix: tighten bulk approval and add two evidence lines for possible matches | |
| `bad47e0` feat: add inactive daily schedule and name the source of a failed read | Schedule wrapper and registration script |
| `fe62e60` docs: add decision log, README, walkthrough script, form draft and self-grade | First version of the documents |
| `4b48030` fix: close the write-path and matching gaps found by independent review | First code review and configuration audit |
| `51506e4` chore: harden the schedule wrapper, ignore rules and line endings | |
| `1202b5f` fix: close the edge cases found by the second independent review | Second code review |
| `0937546` docs: record the second review, final counts and the handoff | Final documents, including the first version of this file |
| `0dbdde4` style: give the dashboard a little more side space | One shared side margin for the header, the tab bar and the page, 20px on a phone and up to 56px on a wide window |
| `a9f1f6b` feat: split "Possible match" into two Website link statuses | **Unconfirmed match** and **Relationship unverified**, each with its own reason, in the table, the filter and the comparison view. Display only, so saved rulings still stand |
| `2e5c8f8` style: switch the dashboard to a dark gray theme | Dark gray page with lighter surfaces. Colours only |
| feat: use the two match labels in the Review Queue's Type filter (the commit after `8e53897`) | The queue's "Possible match" type is split the same way, and each open question shows its label, reason and explanation. Display only |
| feat: replace "Superseded" with Legacy account and Duplicate, and add status tooltips (the commit after `e5abc1a`) | The label follows the CRM field the record points through, the account it points to stays visible, and every link status badge has a tooltip on hover and keyboard focus. Display only |
| feat: separate field agreement from the CRM record count (the commit after `fd7dc2f`) | Source Listings has its own **CRM records compared** column; Field agreement describes only the confirmed account. Display only |
| feat: show only additional CRM records in Source Listings (the commit after `57cea52`) | The column is now **Additional CRM records**: it counts the records in Compare beyond the first and shows a dash for zero or one. Display only |
| feat: filter Source Listings by additional CRM records (the commit after `f57717c`) | Checkboxes for the dash, 1, 2, 3 and any higher count in the data; any combination, alongside the other column filters. Display only |
| fix: count every Compare record except the confirmed account (the commit after `3a1727d`) | With no confirmed account every candidate counts, so Kettering reads 3 (was 2). Table, filter and tooltip use the one rule; all 35 listings were checked against Compare in the simulator. Display only |
| feat: compact, expandable rows in every Review Queue view (the commit after `a1bdee2`) | One row per item or past decision; evidence, decision, notes and actions open underneath. History rows now carry the evidence the decision was made on. Matching and saved decisions are unchanged |
| feat: reorganize the Review Queue views and show each decision's outcome (the commit after `b30db6c`) | All items (default), Needs decision, Approved, Rejected, Unresolved, History. Applied approvals stay visible in Approved and All items; an Outcome filter includes No CRM change; a waiting item names the step that comes first. Matching and saved decisions are unchanged |
| feat: show a progress bar while a check runs (after the Review Queue views commit) | A pulsing bar beside the status from the click until the check finishes or fails, with the last result still shown; still under reduced motion. Display only |
| feat: group review decisions by CRM account (after the progress bar commit) | All items, History and a new Applied to CRM view have one expandable row per account ID; findings with no account stay under their listing. Applied to CRM shows each change before and after with its read-back. Filters apply to items before grouping. Display only: matching and saved decisions are unchanged |
| feat: group Approved by account (after the account grouping commit) | The separate Applied to CRM view is gone. Approved has one row per account with Status and Decision columns; Applied to CRM is one of its statuses, filterable. Display only |
| feat: add Reset review and Return to saved review (after the Approved grouping commit) | Simulator only. A rehearsal is a second copy of the simulated CRM and an empty decision database in `data/simulator/rehearsals/`; the saved review is only read. The dashboard starts on the saved review. A page drawn for one review cannot record in another |
| fix: show the Approved badge beside each CRM outcome in the grouped view | The green Approved badge and the outcome, on account rows and on each approval. A row with both outcomes shows one line each |
| fix: remove the CRM browser link and copy time from the header | The mode label stays |
| `dc44e3d` feat: submit one review per facility, with a result for each choice | Read-only preview of what a match answer opens up, one submission checked as a whole, a result for each choice. The database structure is unchanged |
| `53caeae` feat: review a facility in one row and list submissions in History | All items, Needs decision and Unresolved count facilities. History has one entry per submission |
| docs: rewrite the README for the evaluator, with two simulator screenshots | First-person rewrite, checked against the Humanizer skill's patterns |

The tests pass on an exported copy of each of these commits, not only on the last.

**The history was rebuilt once before anything was pushed.** The first test data had copied a few real values from the CRM and the website: seven street addresses, one person's name and six billing amounts. It also reused real street names with the house number changed. I replaced all of them with invented values in every commit, dropped the commit whose only job had been to replace some of them later, and checked the result three ways: the tests give the same pass list on each rebuilt commit as on the original, the files outside `test/` are byte-for-byte the same, and a search of the rebuilt history for the 701 real values finds only the three code numbers named under "Search result" below. The old commits were never pushed. They still exist in this computer's local git storage until git clears them out on its own schedule.

## Quieter header for the demo, 24 December 2026

- A rehearsal shows no banner, no CRM badge and no "Rehearsal prepared" message. **Return to saved review** sits beside **Reset review** in the toolbar, only during a rehearsal.
- "Source: website connected" is no longer shown. "No source connected" and the All operators source label stay, because they limit what is on screen.
- The CRM badge stays on the saved review and always shows for a live CRM.
- Checked in a browser on a copy of the saved review: reset, one approval, one rejection, a missing-note error, a Run Check and the return. The restored review was identical to the one before the reset.

## Operator scopes and CRM data quality findings, 24 December 2026

The Operator menu lists All operators, each parent company in the CRM and No operator. The rules are in `src/match/audit.js` and the scopes in `src/review/scopes.js`. A finding has no action and takes no decision, so it is kept apart from the review items and cannot be submitted.

| Operator | Accounts | Findings to verify |
| --- | --- | --- |
| All operators | 115 | 50 |
| Bellhaven Senior Living | 43 | 11 |
| Cedar Trail Communities | 5 | 2 |
| Harborview Care Group | 5 | 4 |
| Juniper Point Healthcare | 30 | 15 |
| Millstone Health Partners | 1 | 1 |
| Stonebridge Eldercare | 25 | 9 |
| No operator | 20 | 16 |

These are the counts before any decision. The rows add up to more than the total because an account can be under its CRM parent and under Bellhaven. All operators counts it once.

**The 50 findings:** 49 active accounts with no contact and 1 inactive account with a balance (Harvest Hill Estates).

**Rules removed later the same day,** because each describes something that can be right as it is:

| Rule | Findings it raised |
| --- | --- |
| No parent company recorded | 19 |
| Name suggests a different care type | 14 |
| Inactive account with an active contact | 2 |
| Name suggests a different parent company | 1 |
| Two contacts share one email address | 1 |
| More than one active administrator | 0 before any decision, 4 in the saved review |

The website comparisons were not changed. They still say when a listed facility has a different parent, or none.

**Worth knowing**

- The saved review has 46 findings: 45 active accounts with no contact and Harvest Hill Estates.
- An account a reviewer ruled out, such as Union Square, stays under Bellhaven with the label "Ruled out by reviewer".

## Dependent steps in the same submission, 24 December 2026

The four kinds of work that used to need a second submission are now part of the first one. The follow-up step is worked out on a throwaway copy of the snapshot (`src/review/imagine.js`), so nothing is saved and the CRM is not asked. When the submission is carried out, the step waits for the one before it to be read back, is looked up again under the real record ID, and is sent only if it is still what was approved.

**Passed, all in isolated simulator copies**

- Full dataset: one submission for each of the 32 facilities, with every match answered "same", then "different", then "unresolved". Nothing was left waiting. The only open choice was the Sandusky "possible new operator" question, which the check leaves alone on purpose. No submission changed another facility's row, and a rerun opened nothing new.
- The same with the first CRM change of 28 facilities made to fail, once before it was saved and once after. Each time 9 dependent steps were recorded as Not attempted. Retries ended with 8 new accounts, 15 administrators and no record created twice.
- Every account with revenue and an unpaid balance kept its parent in all five runs.
- In the browser: Willow Creek ruled out, with its account and administrator created together, also after a lost answer and a retry. Owosso (duplicate and contact), Tiffin (ownership change and administrator) and the Port Clinton preview when the second record is kept.
- Saved review: the same 65 decisions, snapshot and runs after opening it with this version. The simulated CRM file is unchanged.
- No request that creates, updates or deletes was sent to the live CRM.

**Independent code review.** A separate reviewer agent read the submission code in an exported copy. It found nothing that blocks a merge, three defects worth fixing and six minor ones. All nine are fixed, and each has a test that fails on the code before the fix. The three:

- Two accounts kept for billing at the same facility could lead to two new accounts if the CRM did not store the address of the first. The second is now recorded as Not attempted.
- Sending an interrupted submission again reported success, although some choices were never reached. The page now says how many were not carried out.
- An account kept for billing could be left pointing at a record that was later marked as a duplicate. Moving that link to the record that was kept is now offered in the same submission.

**Worth knowing**

- Pointing an account kept for billing at an account whose parent is corrected in the same submission is covered by a test only. No facility is in that position today.
- If the administrator of the record you keep is the contact being moved to it, the move goes first and no second contact is added.

## One review and one submission per facility, 24 December 2026

**Passed, all in isolated simulator copies**

- Full dataset: a submission for each of the 32 facilities, three times over, with every match answered "same", then "different", then "unresolved". No submission changed another facility's row, a rerun opened nothing new, and every account with revenue and an unpaid balance kept its parent.
- Willow Creek in the browser: match confirmed, name kept, phone updated, administrator added in one submission. Four results in one History entry, both writes read back, no new queue rows, and nothing new on a rerun.
- Failures in the browser: with the phone write refused, the administrator was still added and the retry sent only the phone. With the parent change refused on the record to keep, the duplicate was recorded as Not attempted.
- Saved review: opened by the new version with the same 65 decisions, snapshot and run history, compared row by row. The simulated CRM file is unchanged.
- No request that creates, updates or deletes was sent to the live CRM.

**Separate steps at the time** (since added to the same submission, see above)

- Adding the administrator after an account is created: Amberly Manor, Batavia, Carlisle, Marietta and Tiffin, and Union Square, Kettering or Willow Creek if their matches are ruled out.
- Creating the account after the last possible match is ruled out: Union Square, Kettering, Willow Creek.
- Moving a contact off a duplicate: Owosso, or any facility where the record being marked has a contact the kept one lacks.
- Pointing an account kept for billing at an existing account whose parent has to be corrected first. No facility is in this position today.

**Worth knowing**

- The route that decided one item at a time (`/api/decide`) was removed in the cleanup after the merge. Its tests now go through a facility submission, as the page does.
- The README screenshots now use the invented test data, because each row shows account IDs.

## Overnight pass, 24 December 2026

**Passed**

- Approved view: all 57 approvals on 34 accounts carry the right badge and outcome, including 17 accounts with one approval and 4 with both outcomes.
- Header: the CRM browser link and the copy time are gone; "Simulated CRM" stays.
- Both screenshots (since replaced, see above) were taken from a rehearsal. They show no street address, phone number, person, record ID or amount, because the list is filtered to name and parent-company findings. The saved review was restored afterwards.
- README: the commands `npm test`, `npm run check` and `npm run sim:reset` were run. The last two ran on a throwaway copy.
- No create, update or delete was sent to the live CRM.

**Needs you**

1. Repository link, recording link and time spent in `README.md`.
2. Your review of the decisions in [decision-log.md](decision-log.md), especially Erie, Willow Creek and Union Square.
3. One or two sentences on what you checked yourself.
4. Whether to apply corrections to the live CRM. The README says nothing has been written; change that if you do.
5. A read of the README in your own voice. It says you ran the project twice and worked through the first run in phases; correct that if it is not how you would put it.

The Humanizer skill is installed for Codex, not for this app, so its instructions were read and followed by hand.

## Run counts (check of 23 December 2026)

| | Before decisions | After decisions |
| --- | --- | --- |
| Communities read from the website | 35 (34 in the directory over 3 pages, 1 announced on the home page) | 35 |
| Facility accounts | 115 | 121 (4 new communities and 2 keep-and-create accounts, in the simulated CRM) |
| Contacts | 67 | 81 |
| Review items | 59 across 32 facilities: 39 ready, 11 judgment, 3 keep as is, 6 waiting on another item | 10 left visible: 7 unresolved, 3 approved "keep as is" |
| Items needing a decision | 53 | 0 |
| Listings linked to an account | 29 linked, 3 possible, 3 missing | 34 linked, 1 possible (Kettering) |
| Decisions recorded | 0 | 65 |
| New items on the next check | | 0 |

The 65 decisions:

| Decision | Count | What |
| --- | --- | --- |
| Approved, applied and read back | 52 | 3 direct parent corrections, 2 keep-and-create, 4 new accounts, 2 duplicates, 8 names, 14 phones, 14 administrators, 1 ZIP, 3 "Needs Review" flags, 1 contact move |
| Approved with no CRM change | 5 | 2 "same facility" rulings, 2 care types kept, 1 billing PO Box kept |
| Unresolved, with a reason | 7 | Port Clinton, Monroe (2), Kettering (3), Sandusky's possible new operator |
| Rejected | 1 | Union Square: a different facility |
| Failed | 0 | |

Details and the evidence for each decision: [decision-log.md](decision-log.md).

Two things to know about how these were recorded:

- The decisions were recorded twice. The first recording (66 decisions) was made before the first code review. After its fixes I reset the simulated CRM and recorded all of them again on the fixed code. The first recording is kept, set aside as `data/simulator/review.2026-12-23T05-56-56-620Z.bak.db`.
- After the second code review I did not record them a third time. I ran a fresh check with the final code instead. Every recorded decision still stands (10 items, 0 need a decision, 0 new, 7 unresolved), and the starting list of 59 items is line for line the same as before those fixes.

## What was tested

| Check | Result |
| --- | --- |
| Automated tests (`npm test`) | 212 tests, 212 pass, 0 fail |
| The same tests on an exported copy of each commit | All pass on every commit listed above |
| Real data, before and after the review fixes | The list of 59 items is identical except for two intended changes from the first review: Sandusky's flag became a judgment item, and the other operator's Sandusky record is labelled "possible new operator" |
| Named cases, through the dashboard in a browser | Lima rerun, Goshen phone-only item, Port Clinton unresolved with no CRM change, Tiffin and Marietta keep-and-create, Owosso duplicate and contact move, Union Square rule-out then create: all behaved as intended |
| The walkthrough script, step by step in a browser | Done on a clean rehearsal copy before the second review. The second review changed no screen and no item in the real data, so I did not repeat it |
| Safe retries for ownership change | Tests interrupt the change at each step, and the second reviewer failed every request in turn, before and after it was carried out, for eight kinds of change: never a second record, never a false "applied". Not forced on the real data |
| Rerun after all decisions | 0 new items, from both the button and the command-line check |
| Failed or incomplete fetch | Website unreachable, a setting left at its example value, a bad port, a missing token: each stops with exit code 1, names the setting or the request path, and leaves the findings unchanged |
| Schedule | `register-daily-check.ps1 -WhatIf` previews correctly and registers nothing. The wrapper ran one check beside the running dashboard. No task is registered on this computer |
| Secrets and raw data | The tracked files and the whole branch history were searched for the token, the two workspace addresses, and every real street address, phone number, person, record ID, email and billing amount in the CRM snapshot and the website. Result below |

**Search result.** No token, no workspace address, no real address, phone, person, ID or email. Three hits remain, and all three are ordinary numbers in the code that happen to equal a billing amount: a 5000 millisecond timer in `public/app.js`, a 5000 millisecond database wait and a `10 * 60 * 1000` in `src/review/store.js`.

### Independent reviews

Four reviewer agents. Each was told not to contact the CRM or the website and not to run git commands. The last one worked on an exported copy that held no settings file and no data.

| Review | Found | Outcome |
| --- | --- | --- |
| Re-derivation of every difference from the raw pages and CRM data, without reading my code | No wrong link and no wrong value. Several points of wording and judgment | Listed in the decision log, changed where it says so |
| Code review | 2 Critical, 9 Medium | All fixed, each with a test |
| Configuration audit | Settings, schedule and ignore rules | All fixed |
| Second code review, of the fixes | 0 Critical, 5 Medium, 10 Low, and 5 tests that proved less than their names said | All 5 Medium fixed. 8 Low fixed, 1 left as is and 1 was a wording error that I corrected. All 5 tests extended or replaced |

The two Critical findings were both about the write path: a create whose read-back did not match could be sent again on a retry, and a direct parent correction did not re-check the billing rule at the moment of writing. What each review found is written out in the decision log.

**Not reviewed:** the fixes for the second code review. They are covered by tests, and I confirmed that each new test fails when its fix is taken out, but no other agent has read them.

## Decisions that are yours

1. **The three judgment calls that depart from your first run.** Erie (same facility, so duplicate), Willow Creek (same facility, so rename) and Union Square (different facility, so new account). The reasoning is in the decision log. Willow Creek is the least certain.
2. **"Needs Review" on Alliance, Coldwater and Sandusky.** Your first run added a note only. No account in the CRM uses that status today, so its effect in the real system is unknown. The tool itself does not recommend the Sandusky flag while the question about its new operator is open; I approved it as a judgment call and wrote the reason on the decision.
3. **Whether record names stay in the repository when it becomes public.** `Docs/decision-log.md` names CRM records, and the tests keep the facility and operator names of the cases they reproduce. Neither holds a real address, phone number, person, ID or amount.
4. **Real values in the history of `main`.** The Phase 1 mockup (commit `a82c24d`) contains five figures that equal real billing amounts, and older versions of `test/changes.test.js` contain one listing's street address and phone number. Both are gone from the current files but stay in the history. Before the repository goes public, decide whether they matter. Removing them means rewriting `main`.
5. **The first run's pull request.** [PR 2](https://github.com/kehinde-damascenelabs/facility-ownership-dashboard/pull/2) builds the same dashboard a different way and now conflicts with `main`. Close it if you no longer want it.

## Before you submit

1. Read the decision log and settle the points above.
2. Decide whether to apply corrections to the assessment CRM. If yes, follow "Before the final recording" in [demo-script.md](demo-script.md): switch to the live CRM read-only, compare, enable writes, approve one item, read it back, then continue. Approvals recorded in the simulated CRM are not sent; each is approved again.
3. Record the walkthrough.
4. Fill in the bracketed parts of `README.md` and [form-writeup-draft.md](form-writeup-draft.md): links, time spent, and what you checked yourself.
5. Before making the repository public, search the full history once more for the token and the workspace addresses.

## Left on disk, not committed

| Path | What it is | Safe to delete |
| --- | --- | --- |
| `data/simulator/review.db`, `crm-simulator.json` | The 65 recorded decisions and the simulated CRM they were applied to | Keep: this is the record of the review |
| `data/simulator/review.*.bak.db` | The first recording, 66 decisions, set aside | Yes, once you no longer want to compare |
| `data/rehearsal/` | A clean second copy for rehearsing the walkthrough, with three set-aside files from earlier rehearsals | Yes |
| `data/recon/`, `data/review-input/` | Saved website pages, the CRM snapshot, and the scratch scripts used for the investigation, the searches and the history rebuild | Yes, after you have what you need. They hold raw CRM data, so they must stay out of git |
| `data/logs/` | Output of the scheduled-check wrapper | Yes |
| `.env`, `.env.rehearsal` | Settings. `.env` holds the token | Keep `.env` out of any commit |
| `.claude/launch.json` | Preview settings for the dashboard, ignored by git | Yes |
| `%LOCALAPPDATA%\Temp\fable-review-2` | The copy the second reviewer worked on. No settings file, no data | Yes |
