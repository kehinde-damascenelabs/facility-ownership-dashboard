# Phase 2 checklist

Plan: [phase-2-plan.md](phase-2-plan.md). Automated results and creator acceptance are tracked separately.

## Build

| ID | Task | How it is checked |
| --- | --- | --- |
| B1 | Scrape every community | 35 found: 34 in the directory plus one announced only on the home page |
| B2 | Read accounts and contacts, GET only | Test fails if any code can send a write |
| B3 | Matching and classification | Unit tests per case; review of real results |
| B4 | Local storage and decisions | Unit tests; two consecutive real runs |
| B5 | Three tabs, filters, comparison, Run Check | Browser walkthrough |
| B6 | Inactive daily schedule | Script registers the task disabled |

## Creator walkthrough

Start: `npm start`, open http://127.0.0.1:4310/, press **Run Check** once. Expect success with 35 communities and 115 facility accounts. Counts can change if the website or CRM changes.

| ID | Do | Expect | Result |
| --- | --- | --- | --- |
| W1 | Press Run Check | Status shows Running, then Success with a new time | Awaiting |
| W2 | Press Run Check again | No new proposals; same pending count | Awaiting |
| W3 | Review **Bellhaven of Tiffin** | Billing check shows both above $0; effect is create new record and link old one | Awaiting |
| W4 | Review **Bellhaven Crossings of Lima** | Unpaid balance is $0, so the existing record is updated directly | Awaiting |
| W5 | Review **Bellhaven of Kettering** | Approve is disabled until you pick a surviving record | Awaiting |
| W6 | Review **Bellhaven at Union Square** | You choose "same facility" or "a different facility"; the effect changes | Awaiting |
| W7 | Review **Bellhaven of Ashtabula** | Proposal adds a note and keeps the PO Box billing address | Awaiting |
| W8 | Review **Amberly Manor** | New account proposed; the Colorado record with the same name is ruled out | Awaiting |
| W9 | Review **Bellhaven of Sandusky** | Verify-ownership note only; parent unchanged | Awaiting |
| W10 | Approve one, reject one, press Run Check | Both stay in their views; neither returns to Pending; approved shows "Not sent to CRM" | Awaiting |
| W11 | Open a decided proposal, press "Move back to pending" | It returns to Pending | Awaiting |
| W12 | CRM Accounts: press the "filed elsewhere" shortcut | Facilities Bellhaven lists that sit under another parent or none | Awaiting |
| W13 | CRM Accounts: Parent is Bellhaven = Yes, Matches listing = No | Records under Bellhaven missing from the website | Awaiting |
| W14 | Bellhaven Communities: filter "Missing from CRM", then Compare | CRM side empty with search evidence | Awaiting |
| W15 | Disconnect the network, press Run Check | Failed banner; earlier results stay; proposal count unchanged | Awaiting |
| W16 | Check a record in the CRM browser | It is unchanged by any approval | Awaiting |

## Post-implementation workflow

- [x] Unit tests written and passing: 165 of 165 (`npm test`)
- [x] Environment and configuration audit: no secrets or service address in tracked files; findings fixed
- [x] Code review: 8 findings, all fixed; 3 further bugs found by tests, all fixed
- [x] Dependency scan: not applicable, no dependencies added
- [x] Commit and pull request opened; merge waits for creator approval

## Automated evidence (2026-12-22)

- Real website and CRM, GET only: 35 communities, 115 facility accounts, 22 proposals.
- A repeat run added 0 proposals.
- Approve, reject and survivor choice, then another run: all three stayed decided, then were moved back to pending.
- Not yet checked: W15 (network disconnected) and W16 (CRM browser) are creator steps. The schedule script has not been run.
