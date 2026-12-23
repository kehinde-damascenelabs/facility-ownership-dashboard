# Phase 2 plan: read-only ownership check

Status: approved to build on 2026-12-22 (creator approved the Phase 1 mockups). Phase 3 (CRM writes) is not approved.

## Outcome

Run Check reads the Bellhaven website and the CRM, records proposed ownership corrections locally, and lets a reviewer approve or reject them. Nothing is written to the CRM.

## Approach

Node.js 24 with its built-in web server, SQLite database, `fetch` and test runner. No third-party packages, so there is nothing to install or audit, and every part is short enough to explain and change in a walkthrough.

Considered: Python with a web framework and an HTML parsing library. It would parse HTML more robustly, but adds dependencies and a second language next to the browser code. The website's markup is small and consistent, and the scraper stops the run if it cannot read a page, so the simpler option is enough.

| Part | File | Does |
| --- | --- | --- |
| Settings | `src/config.js` | Reads `.env` values |
| GET-only requests | `src/http.js` | Timeouts and retries; has no way to send a write |
| Website scraper | `src/scrape.js` | Every community, from the directory and announcements |
| CRM reader | `src/crm.js` | Pages through accounts |
| Matching rules | `src/normalize.js`, `src/match.js` | Deterministic matching and classification |
| Storage | `src/db.js` | Snapshot, run history, proposals and decisions |
| Run Check | `src/pipeline.js` | One pipeline for the button and the schedule |
| Dashboard | `src/server.js`, `public/` | The three approved tabs |
| Daily schedule | `schedule/` | Windows Task Scheduler definition, switched off |

## Boundaries

- CRM access is GET only.
- A failed or incomplete run changes no findings.
- The server listens on this computer only.

## Done when

Two consecutive runs against the real website and CRM succeed, the second proposes nothing already decided, and the creator has walked through the checklist.

Detailed steps: [phase-2-checklist.md](phase-2-checklist.md).
