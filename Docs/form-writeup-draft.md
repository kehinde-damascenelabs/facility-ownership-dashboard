# Draft for the submission form

Edit freely. Every figure here comes from the check of 23 December 2026 and is repeated in [decision-log.md](decision-log.md). Items in `[brackets]` are yours to fill in or confirm.

Links: repository `[link]` · recording `[link]` · time spent `[estimate]`

---

**The operational problem**

Facility ownership in the CRM goes stale whenever an operator buys, sells or renames a community. Accounts sit under the wrong parent, one facility has two records, new communities have none, and facilities the operator no longer runs still look current. Sales and billing then act on the wrong owner. The fix has to run every day, and it has to be safe: a wrong automatic correction, especially on an account with an unpaid balance, is worse than a stale record.

**What I built**

A local dashboard that reads every community from the operator's website and every facility account from the CRM, and turns each difference into a choice with its evidence and its exact effect. A reviewer opens one row per facility, answers everything about it and submits once: update, keep the CRM value, or decide later. An uncertain match can be left unresolved with a reason. Every choice keeps its own result. Approved changes go through the CRM API with a read before and a read after. A create is sent at most once per approval, so a failed change can be approved again without making a second record. By default they go to a simulated copy of the CRM on my machine. The real CRM stays read-only until writes are switched on explicitly, and an approval saved earlier is never sent later.

**How to run it**

Node.js 24, no packages to install. Copy `.env.example` to `.env` and fill in three values, then `npm run sim:seed`, `npm start`, open http://127.0.0.1:4320 and press Run Check. `npm test` runs the tests. `npm run check` is the same check from the command line, which is what the daily schedule calls. The schedule definition is in `schedule/` and is created disabled.

**How matching works**

A shared address is a reason to look, not proof. A record is linked to a listing only when the street address matches and the name, phone or administrator also matches. A record with only one thing in common, such as the address alone, is a possible match: it never changes the CRM, the reviewer is asked, and no new account is proposed meanwhile. The record's current parent is never used as evidence, because the parent is what is being checked. Once linked, every differing field is its own decision. Ownership changes follow the billing rule: an account with revenue history and an unpaid balance is kept, a new account is created under the right parent, and the old one points to it. Duplicates are flagged and made Inactive, never merged or deleted.

**What it found**

35 communities (34 in the directory across 3 pages and 1 announced only on the home page) against 115 facility accounts: 59 review items across 32 facilities. 5 ownership corrections (2 of them keep-and-create), 3 communities with no account, 1 clear duplicate, 3 accounts under the operator that are no longer on its website, 9 records that might be a listed community but are not proven (8 share only an address, 1 only a similar name), and 31 other field differences on linked accounts: names, phones, administrators, one ZIP, and three that should be kept as they are. In the simulated CRM, 52 changes were applied and read back and 7 items were left unresolved with a reason, because the evidence does not settle them. `[The real CRM has not been changed yet / has been corrected and read back on DATE.]`

**How AI was used, and how I checked it**

I did the project twice. First I worked through it in phases with an AI coding agent. Then I gave a second agent (Claude, in Claude Code) one written brief and had it build an independent version, so I could compare the two. The checks: automated tests on invented data for every rule and named case; the agent driving the real dashboard against the simulated CRM with every write read back; separate reviewer agents for the code, the configuration, and an independent re-derivation of the differences from the raw pages and data (the re-derivation found no wrong link or value; the code review found two ways a retry or a late billing change could have caused a wrong write, which were fixed and tested before the review was recorded again; a second review of those fixes found five further edge cases, none present in the current data, which were also fixed and tested); and a cross-check between the runs, where the second engine reproduced the first audit's count of 42 differences across 30 linked records. The agent could only read from the assessment CRM. Where the two runs disagree (three records), the decision log explains why. `[One sentence on what you checked yourself.]`

**What I would build next**

Confirm the API's write fields with one approved live write of each kind before applying the rest. Add a second operator, which is a new website reader and a configuration entry. Send a daily summary when new items open or a check fails. Bring in outside evidence, such as state licence records, for the cases that an address alone cannot settle.
