# Facility ownership dashboard

A daily workflow that keeps facility ownership accurate in a CRM: it compares an operator's published community list with CRM accounts, proposes corrections, and leaves every decision to a reviewer.

## Status

| Phase | Scope | State |
| --- | --- | --- |
| 1 | Dashboard mockups | Approved |
| 2 | Read-only scraper, matching, dashboard | Built, awaiting walkthrough |
| 3 | Approval-triggered CRM writes | Not started |

**The application cannot change the CRM.** Its only outbound request helper (`src/http.js`) sends GET. Approvals and rejections are saved on this computer.

## Run it

Needs Node.js 24 or later. There are no packages to install.

1. Copy `.env.example` to `.env` and fill in the website address, CRM address and token.
2. Start the dashboard with `npm start` and open http://127.0.0.1:4310/.
3. Press **Run Check**.

`npm run check` runs the same check without the dashboard. `npm test` runs the tests, which use invented data and no network.

The daily schedule is inactive: see `schedule/register-daily-check.ps1`.

## How matching works

The rules are in `src/match.js` and are deterministic (no AI at run time).

| Situation | Result |
| --- | --- |
| One record at the same address, everything agrees | Clean match, nothing proposed |
| Same address, different parent, name or ZIP | Proposed correction |
| Different parent, with revenue above $0 **and** unpaid balance above $0 | Keep the old record, create a new one, link them |
| Several records at one address | Reviewer picks the survivor; others become duplicates and Inactive |
| Similar name in the same city, different street, confirmed by phone or administrator | Add a note; keep the billing address |
| Same, unconfirmed | Reviewer decides whether it is the same facility |
| No record at the address or by name in that city | Propose a new account |
| Under the operator in the CRM but not on the website | Propose a "verify ownership" note; parent unchanged |

Names never match across cities or states.

A decision is remembered against the exact change proposed. The same change is not proposed again; a different one returns to review.

## Documents

See [Docs/README.md](Docs/README.md).
