# Decision log

Check of 23 December 2026: the Bellhaven Senior Living website against the CRM sandbox.

Every decision below was recorded in the **simulated CRM** on this computer. Nothing has been written to the assessment CRM: only read requests were sent to it. The decisions are proposals. They are not carried over to the live CRM; each one has to be approved again there once live writes are authorised.

Phone numbers, people's names, record IDs and billing amounts are left out of this file on purpose. The dashboard shows them.

## Result in one screen

| | Count |
| --- | --- |
| Communities on the website | 35 (34 in the directory across 3 pages, plus 1 announced only on the home page) |
| CRM accounts read | 121: 6 parent-company accounts and 115 facility accounts, with 67 contacts |
| Listings linked to a CRM account | 29 |
| Listings with only possible matches | 3 (Union Square, Kettering, Willow Creek) |
| Listings with no account | 3 (Amberly Manor, Batavia, Carlisle) |
| CRM records proven to be a listed community | 30 (27 main records, 2 that must be kept for billing, 1 duplicate) |
| Field differences on those 30 records | 42, on 23 of the records. 7 records are fully clean |
| Bellhaven accounts not on the website | 3 (Alliance, Coldwater, Sandusky) |
| Other records sharing an address with a community | 9 possible matches, plus 1 at the Sandusky address |
| Review items | 59 across 32 facilities: 40 ready to approve, 10 need judgment, 3 recommend no change, 6 wait on another item |

After my decisions and a fresh check: **0 items need a decision, 7 are unresolved, 34 of 35 listings are linked**, and the check reports nothing new.

| Decisions recorded | Count |
| --- | --- |
| Approved and applied to the simulated CRM, each read back | 52 |
| Approved with no CRM change (keep as is, or "same facility") | 5 |
| Unresolved, with a reason | 7 |
| Rejected, with a reason | 2 (one item; I corrected my reason, and both rows stay in the history) |
| **Total** | **66** |

The 52 applied changes: 5 parent corrections (3 direct, 2 keep-and-create), 4 missing accounts created, 2 duplicates marked, 8 names, 14 phones, 14 administrators added, 1 ZIP, 3 accounts flagged "Needs Review", 1 contact moved. Facility accounts went from 115 to 121 and contacts from 67 to 81.

## How a record is tied to a listing

A shared address is a reason to look, not proof.

- **Linked**: the street address matches **and** the name, phone or administrator also matches. Or the name matches in the same city **and** the phone or administrator confirms it.
- **Possible match**: the address matches and nothing else does. A possible match never changes the CRM. The reviewer is asked whether it is the same facility.
- The **current CRM parent is never used** to link a record, because the parent is the thing being checked.

Each difference on a linked record is its own item with its own decision, so settling one never hides another.

## Completeness of the two reads

- **Website.** The directory says "Page 1 of 3" and "34 communities listed". The tool read 16 + 16 + 2 = 34. A request for page 4 returns page 3 again, so the tool stops on the stated page count instead of following pages until they are empty. The home page states 35 communities and announces Bellhaven Meadows of Findlay, which is not in the directory. Total 35, which matches the stated figure. If the counts had disagreed, the check would have failed and saved nothing.
- **CRM.** The list endpoints are paged. The tool reads every page and refuses a partial list. 121 accounts and 67 contacts, matching the totals the API reports.

## Findings and decisions

"Approved" means approved in the simulated CRM, applied, and read back.

### 1. Ownership (parent) corrections

| Facility | Evidence | Billing check | Action | Decision |
| --- | --- | --- | --- | --- |
| Bellhaven Crossings of Lima | Name and street address match. Filed under Harborview Care Group | Revenue, no unpaid balance | Set the parent to Bellhaven on the existing account | Approved. A fresh check afterwards left the phone and administrator items open, as they should be |
| Bellhaven of Zanesville | Street address and administrator match. Filed as "Cedar Trail of Zanesville" under Cedar Trail Communities | No revenue, no unpaid balance | Set the parent to Bellhaven on the existing account | Approved |
| Bellhaven Meadows of Findlay | Name, street address and administrator match. The account has no parent at all | Revenue, no unpaid balance | Set the parent to Bellhaven | Approved |
| Bellhaven of Tiffin | Name and street address match. Filed under Cedar Trail Communities | Revenue **and** an unpaid balance | Keep the account, its parent and billing history. Create a new account under Bellhaven. Set `chow_current_account` on the old account to the new ID | Approved |
| Bellhaven of Marietta | Name and street address match. Filed under Cedar Trail Communities | Revenue **and** an unpaid balance | Same as Tiffin | Approved |

The keep-and-create change is safe to repeat. Before creating, it looks for an account under Bellhaven with the same name and address and reuses it. It re-reads the old account's parent and billing figures at the moment of writing and stops if they changed.

### 2. Communities with no CRM account

| Facility | Evidence | Action | Decision |
| --- | --- | --- | --- |
| Amberly Manor (Hudson, OH) | No record at the address. No record in the city matches the name, phone or administrator. An "Amberly Manor" in Colorado Springs under another operator is a different facility: different state, address, phone and parent | Create the account under Bellhaven, then add the published administrator | Approved both |
| Bellhaven of Batavia | No record at the address, none in the city matching name, phone or administrator | Create, then add the administrator | Approved both |
| Bellhaven of Carlisle | Same | Create, then add the administrator | Approved both |
| Bellhaven at Union Square | See section 5 | Create, then add the administrator | Approved both, after ruling out the similarly named record |

### 3. Duplicates

| Facility | Evidence | Action | Decision |
| --- | --- | --- | --- |
| Bellhaven of Owosso | Two records with the listing's name and street address, both under Bellhaven. One also matches the published phone and administrator, so it is the one to keep | On the other record: set `duplicate_of_account` and status Inactive. Nothing is merged or deleted | Approved |
| Owosso, the contact on the extra record | The extra record has one contact (an admissions director) who is not on the record being kept | Move the contact to the kept record. This became decidable only after the duplicate was applied | Approved |
| Owosso, the phone on the extra record | It is not the published number. Nothing in either record says where it came from | It stays on the inactive record. Not copied anywhere | No action proposed |
| Bellhaven Shores of Erie | See section 5 | Mark "Harborview Shores of Erie" as a duplicate | Approved, after confirming it is the same facility |

### 4. Under Bellhaven in the CRM, not on the website

| Account | Evidence | Action | Decision |
| --- | --- | --- | --- |
| Bellhaven Care Center of Alliance | No listing matches by address, name, phone or administrator. No revenue, no contacts | Set status "Needs Review" and add a dated note: not on the operator's website, operator unverified. The parent is not changed | Approved |
| Bellhaven of Coldwater | Same | Same | Approved |
| Bellhaven of Sandusky | Same, but it has revenue and an unpaid balance, so it must not be re-parented or made Inactive | Same flag and note | Approved |
| Sandusky, the other record at its address | "Millstone Care of Sandusky", under Millstone Health Partners, has the same address and care type, no contacts and no revenue | If the new operator is confirmed: set `chow_current_account` on the Bellhaven record to the Millstone record. Nothing is created, because the new account already exists | **Unresolved.** The website shows Bellhaven no longer lists it. It does not show who operates it now |

A missing listing means the operator stopped advertising the facility. It does not say whether it was sold or closed, so the parent stays as it is until someone confirms.

### 5. Possible matches: records that share only an address, or only a name

| Listing | Other record | What agrees | What does not | Decision |
| --- | --- | --- | --- | --- |
| Bellhaven Shores of Erie | Harborview Shores of Erie (Harborview Care Group) | Street address. Care type. The name is identical once the operator's name is set aside | Phone. It has no contacts | **Same facility.** Then marked as a duplicate of the Bellhaven record |
| Bellhaven Willow Creek | Sunny Acres Retirement Home (already under Bellhaven) | Street address. Care type. It is the only Bellhaven record at the address | Name. Phone. It has no contacts | **Same facility.** Then renamed, phone corrected, administrator added |
| Bellhaven at Union Square | Union Square Senior Living (Juniper Point Healthcare) | The words "Union Square", the city, the ZIP, the care type | Street, phone, administrator and parent all differ | **Different facility.** The record is left untouched and a new account was created |
| Bellhaven of Port Clinton | Harborview Nursing & Rehab of Port Clinton | Street address. Care type | Name. Phone. No contacts | **Unresolved.** No CRM change |
| Bellhaven Gardens of Monroe | Cedar Trail of Monroe | Street address. Care type | Name. Phone. No contacts | **Unresolved** |
| Bellhaven Gardens of Monroe | Monroe Gardens Care Center (Harborview Care Group) | Street address. Care type | Name. Phone. No contacts | **Unresolved** |
| Bellhaven of Kettering | Kettering Care Centre, Kettering Nursing & Rehabilitation, Kettering Senior Campus | All three share the street address and care type | None shares a name, phone or administrator with the listing. Two sit under different parents and one has no parent | **Unresolved** (all three). No account is created, so a fourth record is not added to the address |

### 6. Field corrections on linked accounts

| Field | Facilities | Action | Decision |
| --- | --- | --- | --- |
| Name, a different name | Chagrin Falls (filed as "Riverbend Manor Care Center"), Chesterton (filed as "Chesterton Senior Commons"), Zanesville (filed as "Cedar Trail of Zanesville") | Rename to the published name. Each is tied to its listing by the address plus the administrator, and for Chesterton the phone too | Approved |
| Name, written differently | Sycamore Ridge ("of" for "at"), Ashland ("Health Care Center" for "Healthcare Centre"), Grove City ("Rehab and Nursing" for "Rehabilitation & Nursing"), Dayton (missing "The" and the hyphen) | Bring the CRM name in line with the published name | Approved. These are optional tidying; rejecting them loses nothing |
| Phone | Sycamore Ridge, Lima, Monroe, Ashland, Findlay, Chagrin Falls, Defiance, Goshen, Marion, Port Clinton, Zanesville, Erie, Dayton | Replace the account phone with the published number. The old number stays in the decision history | Approved (13). Goshen's phone is its only difference |
| Administrator differs | Sycamore Ridge, Lima, Saline, Wooster | Add the published administrator as a new contact. The existing administrator contact is not changed or removed | Approved |
| Administrator missing | Monroe, Meadville, Grove City | Add the published administrator as a contact | Approved |
| ZIP | Portsmouth | Same street and city; correct the ZIP | Approved |
| Address is a PO Box | Ashtabula | The CRM's address is a billing address. A PO Box there is deliberate. No change | Approved "keep as is" |
| Care type | Findlay, Erie | The website lists two offerings and the CRM field holds one, which matches one of them. No change | Approved "keep as is" |

### 7. Clean

Bellhaven Court of Altoona, Bellhaven of Kalamazoo, Bellhaven of Maplewood, Bellhaven of New Carlisle, Bellhaven Terrace of Akron and Bellhaven Woods of Toledo agree on every compared field. So does the Owosso record that was kept.

## Where the 42 differences went

The first implementation's audit counted 42 differences across 30 confidently linked records and found its queue covered only 10 of them. My engine was written separately and arrives at the same two numbers, which I take as a cross-check on both. All 42 are in this queue:

- 34 are their own items on the 20 main records that differ.
- 2 are the keep-and-create ownership items for Tiffin and Marietta.
- 6 sit on records that are being retired, not corrected: the phone and administrator on the two accounts kept for billing (the published phone goes on the new account, and the administrator becomes an item once it exists) and on the Owosso duplicate (covered by the duplicate and contact items).

## Where my judgment differs from the first implementation

| Case | First implementation | This run | Why |
| --- | --- | --- | --- |
| Erie, the Harborview record | Review only | Same facility, then duplicate | The address matches and so does the facility's own name: "Shores of Erie" on both, with only the operator's name different. That is address plus name, which is the standard for a link. Port Clinton does not pass the same test, because its Bellhaven name is only the city |
| Willow Creek, "Sunny Acres Retirement Home" | Review only | Same facility, then rename | The CRM already says this is a Bellhaven facility at this address, and the website says Bellhaven has a community at this address. The alternative is two Bellhaven facilities at one address, one unlisted and one with no record. This is the least certain of my three departures |
| Union Square | Review only: neither a correction nor a new account | Different facility; new account created | Every identity signal differs (street, phone, administrator, parent). Leaving it open keeps a listed community without an account. If it later proves to be the same building, the duplicate procedure undoes it without losing anything |
| Alliance, Coldwater, Sandusky | A "verify ownership" note only | Status "Needs Review" plus the note | A note alone does not show in a list of accounts. If "Needs Review" affects collections on the Sandusky balance in the real system, reject that one item and keep the note idea |
| Ashtabula | Add a note with the street address | No CRM change | The street address is on the website and in this tool. I saw no reason to write to the account |
| Owosso's extra contact | Add the contact to the kept record | Move the contact | One record for one person. If the API will not move a contact, adding is the fallback |

I agree with the first implementation on Port Clinton (unresolved, no inactivation), Monroe and Kettering (unresolved), Sandusky's new operator (unverified), Lima (direct correction, with phone and administrator decided separately and the existing contact kept), Tiffin and Marietta (keep and create), and on treating phone and contact writes as unverified against the live API.

## What remains unresolved, and what would settle it

| Item | What would settle it |
| --- | --- |
| Port Clinton: the Harborview record | The account owner, or a call to the published number, confirming whether it is the same building's earlier record |
| Monroe: two other records at the address | The same, for each record |
| Kettering: three records, none linked | Confirmation of which record, if any, is the Bellhaven community. Until then the listing has no linked account |
| Sandusky: who operates it now | Confirmation that Millstone took it over. The link is then one approval and creates nothing |

Marking these unresolved is a local note. It changes no CRM status.

## What has not been verified

- **The live write contract.** The API description lists the create and update endpoints without their fields. The simulated CRM assumes the same field names that reads return. The first authorised live write of each kind (account update, account create, contact create, contact move) has to be read back before the rest are sent. The tool does this read-back on every write and reports a failure if the value did not stick.
- **The live CRM.** No change has been applied to it, so the "corrected CRM" outcome is still open.
