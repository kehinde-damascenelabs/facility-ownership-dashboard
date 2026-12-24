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
| Review items | 59 across 32 facilities: 39 ready to approve, 11 need judgment, 3 recommend no change, 6 wait on another item |

After my decisions and a fresh check: **0 items need a decision, 7 are unresolved, 34 of 35 listings are linked**, and the check reports nothing new.

| Decisions recorded | Count |
| --- | --- |
| Approved and applied to the simulated CRM, each read back | 52 |
| Approved with no CRM change (keep as is, or "same facility") | 5 |
| Unresolved, with a reason | 7 |
| Rejected, with a reason | 1 |
| **Total** | **65** |

These 65 were recorded on the code as it stands after the independent reviews. I first recorded the same decisions on the earlier code, then fixed what the reviews found, reset the simulated CRM and recorded everything again, so that the record comes from the code being submitted. The first run's history was set aside, not deleted (`data/simulator/review.*.bak.db`).

The 52 applied changes: 5 parent corrections (3 direct, 2 keep-and-create), 4 missing accounts created, 2 duplicates marked, 8 names, 14 phones, 14 administrators added, 1 ZIP, 3 accounts flagged "Needs Review", 1 contact moved. Facility accounts went from 115 to 121 and contacts from 67 to 81.

## How a record is tied to a listing

A shared address is a reason to look, not proof.

- **Linked**: the street address matches **and** the name, phone or administrator also matches. Or the name matches in the same city **and** the phone or administrator confirms it.
- **Possible match**: exactly one kind of evidence. The address matches and nothing else does; or only the name matches, in the same city; or only the phone; or only the administrator, in the same city. A possible match never changes the CRM. The reviewer is asked whether it is the same facility, and no new account is proposed for the listing while the question is open. In this data all the possible matches but one share only an address. The one exception shares part of a name (Union Square). The dashboard shows a possible match under one of two labels, depending on whether the listing already has a confirmed account. **Unconfirmed match**: no CRM account is confirmed for the listing, and this record is a candidate (Kettering, where three records share the address). **Relationship unverified**: the listing has a confirmed account, and this is an additional record sharing details with it (Monroe and Port Clinton). The Review Queue files each of these questions under the same label, so its Type filter has the same two entries as the Website link filter. A question that has been answered stays under the label of the question that was asked. The label is a display choice only. It does not change what is proposed, what a ruling means, or whether an earlier ruling still stands. A shared address can belong to more than one facility, so neither label says the records are the same facility. In the same column, an earlier record that already points to another account is a **Legacy account** when it points through `chow_current_account` (kept for billing; the other account is the current one) and a **Duplicate** when it points through `duplicate_of_account` (the other account is the one that was kept). The two used to share the label "Superseded", which hid which of the two rules had been applied. A second linked record that the CRM has not marked yet is not called "Duplicate": it stays "Linked to a listing", with "Possible duplicate" beside it.
- **One record stands for one community.** If a record matched two listings, the listing it matches on more points would keep it and the other would get a question.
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

The keep-and-create change is safe to repeat. A create is sent at most once per approval: the new account's ID is saved with the attempt, also when a later step of that attempt fails, and a later attempt looks that record up before it would create anything. It also looks for any account with the same name and address, under any parent, and stops if it finds one it cannot explain. If the Bellhaven account already exists, nothing is created and the old account is only pointed at it. Every parent change re-reads the billing figures at the moment of writing: a direct correction stops if an unpaid balance has appeared, and a keep-and-create stops if the balance is gone.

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
| Bellhaven of Sandusky | Same, but it has revenue and an unpaid balance, so it must not be re-parented or made Inactive. Another operator has a record at its address (next row) | Same flag and note | Approved, as a judgment call with my reason. The tool does not recommend this one by itself, because the operator question is open. I flagged it because that question cannot be settled from the website or the CRM, and until it is the record should not read as a current Bellhaven community. The flag changes neither the parent nor the billing history |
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

## Independent check of the findings

A separate reviewer agent, which had not seen the tool's reasoning, re-derived the comparison from the saved website pages and CRM data with its own scripts, and only then opened the tool's output.

- It reached the same 35 communities and the same 29 linked main records, account for account.
- It checked all 59 items against the source data and found no wrong link, no wrong value and no difference that does not exist.
- It counted 40 field differences on those 29 records. The 42 above is the same 40 plus the 2 on the Owosso duplicate.

What it raised, and what was done:

| Point raised | Outcome |
| --- | --- |
| It would rule out "Union Square Senior Living" and create the account, where the tool asks a person first | That is the decision I recorded. The tool still asks, because a similar name in the same city is worth one question |
| It judged the Harborview records at both Erie and Port Clinton to be almost certainly the same buildings | I confirmed Erie and left Port Clinton unresolved, because only Erie has a second signal (the name). If you accept "same address, same care type, operator known to have been acquired" as enough, Port Clinton becomes a duplicate too |
| No account in the CRM has the status "Needs Review" today; only Active and Inactive appear | The assignment names it as an allowed status. Whether the live API accepts it is now on the unverified list |
| Sandusky's "Needs Review" flag was offered as ready to approve while the question about its new operator was still open | Changed. That flag is now a judgment item that tells the reviewer to settle the operator question first |
| On the two accounts kept for billing, the approver did not see the two phone values | Changed. The ownership item now shows both numbers |
| "Name and street address match" was shown for a record whose name is only a spelling variant | Changed. It now reads "Name (written differently)" |
| The other operator's Sandusky record showed as "Not related" in the accounts table | Changed. It now shows as "Possible new operator" |
| Four accounts end up with two contacts titled Administrator | Known and left as is. The website shows who the administrator is now, not what happened to the previous person, so the tool does not propose changing the earlier contact |
| The parent-company account has no address although the website footer shows a head office | Outside the scope of facility accounts. Noted only |

### Code review and configuration audit

Two more reviewer agents read the code and the configuration. They did not change any finding above, but they found ways the tool could have done the wrong thing under conditions this data does not happen to contain. Each was fixed and has a test.

| What could have gone wrong | Now |
| --- | --- |
| A create that succeeded, but whose read-back did not match, could be sent again on retry and make a second account | A create is sent once per approval. The new ID is kept, and the account is then compared with the website like any other record |
| A direct parent correction did not re-check the billing rule at the moment of writing | It does. If an unpaid balance appeared since the review, the write stops and a new check proposes keep-and-create |
| A record with the listing's exact name in the same city, at another address, was ignored, so a new account looked ready to create | It is a possible match, and nothing is created until a person rules on it |
| Confirming "same facility" was forgotten after the first correction it allowed, when that correction added no new evidence | The ruling holds while the listing, the record, the published address and the evidence it rested on stay the same |
| An ownership change would create a new account even when the Bellhaven account already existed | It points the old account at the existing one and creates nothing |
| One record that matched two listings got two contradictory sets of proposals | One record, one community. The other listing gets a question |
| Resetting the simulated CRM could lose recent decisions | Fixed, and proven on this run's own data: all 66 earlier decisions survived the reset |
| A scheduled check could save an out-of-date picture if a change was approved while it was reading | The check is refused and the next one goes through |
| The token or the workspace address could end up in an error message | Error text is built only from the request path and a short code, and the token and host are blanked out of anything the CRM sends back |

### Second code review, of the fixes

A further reviewer agent then read the changed code and tried to break it with its own scripts. It found nothing Critical and confirmed the retry and billing fixes above: failing each request in turn, before and after it was carried out, never produced a second record or a false "applied". It found five more ways to a wrong or hidden result, none of which the current data contains. Each was fixed and has a test that fails without the fix.

| What could have gone wrong | Now |
| --- | --- |
| A record already linked to one community could still be confirmed as a second one. That second listing was then left with no account, no proposal to create one, and shown as settled | A weaker match on a record that already stands for another community cannot be approved. It can only be ruled out, and then a new account is proposed |
| A "different facility" ruling kept standing after the record gained the published phone or administrator, so a new account still looked ready to create | A ruling is tied to the evidence it was given on. "Different" is asked again when new evidence points to the record; "same" is asked again when the evidence it rested on is gone |
| Website text with no digits in the phone field, such as "Coming soon", matched every CRM record that has no phone | Nothing to compare is not a match. Such text is shown, is not compared, and is never written to the CRM as a phone |
| The site reader skipped a field whose HTML tag carried an attribute, which then read as "not published" | Tags with attributes are read, and the check stops if any labelled field on a page was not read together with its value |
| A contact that the CRM stored without its title dropped off the worklist, because the person was then "on the account" | A published administrator who is a contact with no title is its own item: set the title. No second contact is created |
| A token that the CRM repeated far into a long error page could survive in part, because the text was shortened before it was blanked | The whole text is blanked first. The host is hidden with or without its port, in any letter case |

Smaller points from the same review, also fixed: a create no longer reports a record the reviewer ruled out as "the account already in the CRM"; a duplicate is not recommended when marking it would leave the community with no Active record; two accounts kept for billing for one community no longer block each other; a billing rule that cannot be checked, because the CRM left the figures out, does not pass; and resetting the simulated CRM sets the decisions aside before it touches anything else. Five tests whose names promised more than they proved were extended or replaced.

Known and left as is: an ownership item that is waiting for another record's parent to be corrected keeps waiting if the reviewer rejects that correction. It stays visible as waiting, so it is not lost, but nothing prompts a second look.

These last fixes were tested, and each new test was shown to fail without its fix, but they have not had a review of their own.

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

- **The "Needs Review" status.** The assignment lists it as a valid status, but no account uses it today. The first live approval of a "Needs Review" flag is the test.
- **The live write contract.** The API description lists the create and update endpoints without their fields. The simulated CRM assumes the same field names that reads return. The first authorised live write of each kind (account update, account create, contact create, contact move) has to be read back before the rest are sent. The tool does this read-back on every write and reports a failure if the value did not stick.
- **The live CRM.** No change has been applied to it, so the "corrected CRM" outcome is still open.
- **One retry case that cannot be closed from this side.** If the CRM creates an account, loses the answer, and also stores the account without its name or address, a later approval cannot find it and would create another. Every other interrupted create is covered by tests. The real API would need an idempotency key to close this last case.
