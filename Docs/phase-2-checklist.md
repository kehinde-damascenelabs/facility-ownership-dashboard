# Phase 2 checklist

Plan: [phase-2-plan.md](phase-2-plan.md). Evidence behind each uncertain finding: [uncertain-findings-audit.md](uncertain-findings-audit.md). Automated results and creator acceptance are tracked separately.

## Build

| ID | Task | How it is checked |
| --- | --- | --- |
| B1 | Scrape every community | 35 found: 34 in the directory plus one announced only on the home page |
| B2 | Read accounts and contacts, GET only | Test fails if any code can send a write |
| B3 | Matching and classification | Unit tests per case; audit of real results |
| B4 | Local storage, decisions and history | Unit tests; repeat real runs |
| B5 | Three tabs, column filters, comparison, Run Check | Browser walkthrough |
| B6 | Inactive daily schedule | Script registers the task disabled |

## Creator walkthrough

Start: `npm start`, open http://127.0.0.1:4310/, press **Run Check** once. Expect success with 35 communities, 115 facility accounts and 22 findings. Counts can change if the website or CRM changes.

| ID | Do | Expect | Result |
| --- | --- | --- | --- |
| W1 | Read the tabs | CRM Accounts, Source Listings, Review Queue, in that order; CRM Accounts opens first | Awaiting |
| W2 | Open Source Listings and the Operator list | Bellhaven Senior Living is selected and is the only choice; 35 listings | Awaiting |
| W3 | Press Compare on a CRM account, then on a source listing | CRM on the left, source listing on the right, with why the records are linked and any correction | Awaiting |
| W4 | Press Run Check, then press it again | Running, then Success; the second run adds nothing | Awaiting |
| W5 | Review Queue: click the **Finding** heading, tick **Possible duplicate** | 5 results; the filter is shown with a Clear filters button | Awaiting |
| W6 | Add a search as well, then press Clear filters | Clear filters stays visible while results exist; one click restores everything | Awaiting |
| W7 | CRM Accounts: press **Listed by Bellhaven, filed elsewhere** | 5 results; a banner and two filter chips say what is applied | Awaiting |
| W8 | Press Clear filters | All 115 facility accounts return and the shortcut is off | Awaiting |
| W9 | Use **Parent is Bellhaven** and **Linked to a Bellhaven listing** separately | Each filters on its own question | Awaiting |
| W10 | Review **Bellhaven Crossings of Lima** | Linked on name and full address; parent changes from Harborview to Bellhaven on the existing record (unpaid balance is $0); phone and administrator differences listed separately as not changed | Awaiting |
| W11 | Review **Bellhaven of Port Clinton** | Possible duplicate, Needs review; both records side by side with the differences marked; no survivor buttons, no Approve, no inactivation | Awaiting |
| W12 | On Port Clinton press **Record as unresolved** with no reason, then with one | A reason is required; it moves to the Unresolved view | Awaiting |
| W13 | Review **Bellhaven of Tiffin** | Billing check shows both above $0: keep the old record, create a new one, link them | Awaiting |
| W14 | Review **Bellhaven of Owosso** | Both records are linked; a survivor is suggested; a warning says one contact stays on the inactive record | Awaiting |
| W15 | Review **Bellhaven of Kettering**, **Union Square** and **Willow Creek** | Review-only, with what would settle each | Awaiting |
| W16 | Review **Bellhaven of Ashtabula** | A note is added; the PO Box billing address is kept | Awaiting |
| W17 | Review **Amberly Manor** | New account proposed; the Colorado record with the same name is ruled out | Awaiting |
| W18 | Review **Bellhaven of Sandusky** | Verify-ownership note only; parent unchanged | Awaiting |
| W19 | Approve one, reject one, record one as unresolved, press Run Check | All three stay in their views; none returns to Pending; approved shows "Not sent to CRM" | Awaiting |
| W20 | Open a decided item, press **Move back to pending**, then open it again | It is pending, and "Earlier decisions" lists what you did | Awaiting |
| W21 | Disconnect the network, press Run Check | Failed banner; earlier results stay; nothing changes | Awaiting |
| W22 | Check a record you approved in the CRM browser | It is unchanged: this phase writes nothing to the CRM | Awaiting |

## Automated evidence (2026-12-22, second edition)

Recorded by the implementing agent. This is not creator acceptance.

- Unit and regression tests: 175 of 175 pass (`npm test`).
- Real website and CRM, GET only: 35 communities, 115 facility accounts, 22 findings: 16 propose a change, 6 are review-only. CRM records: 30 linked, 9 possible candidates, 76 not linked.
- A repeat run added 0 findings.
- Browser, on a throwaway copy of the database: all 22 proposal views and every Compare view rendered; review-only items offered no approval; approve, reject and unresolved decisions survived two further runs; header filters, shortcut and Clear filters behaved as above.
- A copy of a first-version database opened without errors: its old approval stayed in history, was marked out of date and was not carried forward.
- Not checked: W21 (network disconnected), W22 (CRM browser). The schedule script has not been run.

## Post-implementation workflow

- [x] Unit and regression tests
- [x] Environment and configuration audit (first edition; no settings added since)
- [x] Code review of the revised matching: 7 findings, 6 fixed. Declined: carrying first-version decisions forward, because the brief says an old approval must not carry over and none had been saved
- [x] Dependency scan: not applicable, no dependencies
- [x] Commits and pull request update; merge waits for creator approval
