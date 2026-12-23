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

Start: `npm start`, open http://127.0.0.1:4310/, press **Run Check** once. Expect success with 35 communities, 115 facility accounts and 49 items across 32 facilities (48 to review, in 31 facilities, while Owosso is approved). Counts can change if the website or CRM changes.

| ID | Do | Expect | Result |
| --- | --- | --- | --- |
| W1 | Read the tabs | CRM Accounts, Source Listings, Review Queue, in that order; CRM Accounts opens first | Awaiting |
| W2 | Open Source Listings and the Operator list | Bellhaven Senior Living is selected and is the only choice; 35 listings | Awaiting |
| W3 | Press Compare on a CRM account, then on a source listing | CRM on the left, source listing on the right, with why the records are linked and every difference listed | Awaiting |
| W4 | Press Run Check, then press it again | Running, then Success; the second run adds nothing | Awaiting |
| W5 | Review Queue: click the **Finding** heading, tick **Possible duplicate** | 4 results (5 if Owosso is still pending); the filter is shown with a Clear filters button | Awaiting |
| W6 | Add a search as well, then press Clear filters | Clear filters stays visible while results exist; one click restores everything | Awaiting |
| W7 | CRM Accounts: press **Listed by Bellhaven, filed elsewhere** | 5 results; a banner and two filter chips say what is applied | Awaiting |
| W8 | Press Clear filters | All 115 facility accounts return and the shortcut is off | Awaiting |
| W9 | Use **Parent is Bellhaven** and **Linked to a Bellhaven listing** separately | Each filters on its own question | Awaiting |
| W10 | Review **Bellhaven Crossings of Lima** | "3 open". Parent, phone and administrator each have their own change and buttons. The parent moves on the existing record because the unpaid balance is $0; the old phone goes into a note; the existing contact stays | Awaiting |
| W10a | On Lima, press **Keep CRM value** on the phone with no reason, then with one | A reason is required; the other two items stay open | Awaiting |
| W10b | On Lima, press **Approve all 2 ready items** | The box lists exactly two changes; both are saved as separate decisions | Awaiting |
| W10c | Review **Bellhaven of Goshen** | The phone is the only difference, and it is in the queue | Awaiting |
| W11 | Review **Bellhaven of Port Clinton** | Two items: the Bellhaven record's phone is ready to correct, and the possible duplicate needs review, with no survivor buttons, no Approve and no inactivation | Awaiting |
| W12 | On Port Clinton's duplicate item press **Record as unresolved** with no reason, then with one | A reason is required; it moves to the Unresolved view and the phone item stays open | Awaiting |
| W13 | Review **Bellhaven of Tiffin** | Billing check shows both above $0: keep the old record, create a new one with the published phone and administrator, link them. The old record's own phone is listed as kept on purpose | Awaiting |
| W14 | Review **Bellhaven of Owosso** | Your approval is still there. The page names the contact who is only on the retiring record; they become their own item after the change is applied | Awaiting |
| W15 | Review **Bellhaven of Kettering**, **Union Square** and **Willow Creek** | Review-only, with what would settle each | Awaiting |
| W16 | Review **Bellhaven of Ashtabula** | A note is added; the PO Box billing address is kept | Awaiting |
| W17 | Review **Amberly Manor** | New account proposed; the Colorado record with the same name is ruled out | Awaiting |
| W18 | Review **Bellhaven of Sandusky** | Shown beside another operator's record at the same address; verify-ownership note only; parent unchanged | Awaiting |
| W19 | Approve one, reject one, record one as unresolved, press Run Check | All three stay in their views; none returns to Pending; approved shows "Not sent to CRM" | Awaiting |
| W20 | On a decided item, press **Move back to pending** | It is open again, and "Decision history" lists what you did | Awaiting |
| W21 | Disconnect the network, press Run Check | Failed banner; earlier results stay; nothing changes | Awaiting |
| W22 | Check a record you approved in the CRM browser | It is unchanged: this phase writes nothing to the CRM | Awaiting |

## Automated evidence (2026-12-22, third edition: one decision per difference)

Recorded by the implementing agent. This is not creator acceptance.

- Unit and regression tests: 207 of 207 pass (`node --test test/*.test.js`). They include the Lima rerun, a facility whose only difference is contact information, and a check that duplicate findings keep the identity earlier approvals rely on.
- Real website and CRM, GET only: 35 communities, 115 facility accounts, 49 items across 32 facilities: 38 ready to correct, 11 need review. CRM records: 30 linked, 9 possible candidates, 76 not linked.
- On a copy of the working database, the saved Owosso approval stayed approved and current, with its history intact. A repeat run added 0 items.
- Browser, on that copy: every facility page and every Compare view rendered without errors; keeping a CRM value without a reason was refused; "Approve all" listed and saved exactly the items shown; the Finding filter and Clear filters worked.
- "Applied" is covered by tests on invented data only, because nothing has been written to the CRM.
- Not checked: W21 (network disconnected), W22 (CRM browser). The schedule script has not been run.

Known limit: while a duplicate finding is rejected, the other differences on those records are listed on the facility page but not raised as separate items.

## Post-implementation workflow

- [x] Unit and regression tests
- [x] Environment and configuration audit (first edition; no settings added since)
- [x] Code review of the revised matching: 7 findings, 6 fixed. Declined: carrying first-version decisions forward, because the brief says an old approval must not carry over and none had been saved
- [x] Code review of the per-difference change: 4 medium and 9 low findings. Fixed: 3 medium and 8 low. The fourth medium is the known limit above, now stated in the reject dialog. Left as intended: an approved phone change made by hand without the old-number note is not marked applied
- [x] Dependency scan: not applicable, no dependencies
- [x] Commits and pull request update; merge waits for creator approval
