# Company library: plan

The owner's request (December 2026, spoken): the company's documents are
scattered, and finding them is always a mess. TaskFlow should hold them in one
well-arranged place, where:

- every kind of document has its place: investors, the business plan,
  marketing, proposals, MOUs, research, patents and trademarks, company papers
  and more. That includes Google Docs, Sheets and Slides, Drive files and
  folders, Canva designs and decks, Excel files and PDFs;
- each place has its own people. Internal and investor papers are only for
  the people who are allowed, and marketing is open to everyone;
- anyone can go straight to the right folder and open or copy the link at
  once;
- a document can be shared from TaskFlow, with people outside the company
  too, without downloading it and attaching it again;
- a link copied from TaskFlow pastes well into Gmail.

This plan builds a **Library** for that. **It changes no existing role or
permission, touches no existing table's rows, and widens nobody's access to
existing data.** It does not touch the CRM's own link library
(`crm_resource_*`). It adds two new permission keys, `library.view` and
`library.manage`, which the owner approved; a third, `library.share.outside`,
waits for phase 2 (see "New permission keys for the owner to approve").

**Adopted on 17 December 2026.** The owner approved the recommended answer to
each of questions 1 to 9 under "Left for the owner to decide". Phase 1 is built
on those answers.

This is the second version. The first was reviewed from two sides: access and
data safety, and whether it fits a build and everyday use. Their findings are
folded in. The main changes are listed under "How this plan was put together".

## In one screen

**Phase 1 gives** (one migration, built in two steps, 1a then 1b):

- **Library** in the menu, and a Library button in the top bar on phones;
- **spaces** such as Investors, Marketing and Agreements & MOUs, each with its
  own people, and **folders** inside them;
- **documents** that are links to Google Docs, Sheets, Slides, Drive files and
  folders, Canva, OneDrive, Excel, PDFs or any web address. Each has its
  **versions**, so "the investor deck" is always one result;
- **one search box** that finds "latest investor deck" from titles, kinds,
  tags and places, also with Ctrl K from any page;
- **adding** by pasting a link anywhere, or by pasting a whole list of
  existing links at once;
- **one tap** to open, copy the link, copy a titled link for Gmail, start a
  Gmail or WhatsApp message, or use the phone's share sheet;
- **two locks** on every document: who can find it in TaskFlow, and how it is
  shared at Google or Canva, as someone recorded it;
- **safeguards:** hidden things never show; anything that lets more people see
  a document needs a manager of the place it leaves, and a confirmation;
  department moves, switched-off people and password resets that touch a
  limited space are recorded and flagged; a wrong link can be fixed or
  withdrawn.

**Before phase 1, the owner answered** questions 1 to 9 under "Left for the
owner to decide", approving each recommended answer (17 December 2026).

**Never built:** files kept in TaskFlow. A document is only a link to where
the file lives (Google Drive, Canva, OneDrive or any web address), opened from
there when needed. The owner decided this on 18 December 2026.

**Not built in phase 1:** no outside links (phase 2), no reminders (phase 3),
no change to sharing at Google or Canva, no fetching of pasted addresses,
nothing sent by TaskFlow, no deleting for good.

## The idea in a paragraph

A **document** is a **link** to where the file really lives. TaskFlow never
keeps the file itself. Documents sit in **spaces** and in **folders** inside them, and **where a document sits
decides who may see it**. A space is open to everyone or limited to named
people (and, in some spaces, departments). A folder can be made more private,
never more open. Every document shows **two locks** side by side: who can find
it in TaskFlow, which TaskFlow enforces, and who can open it at Google or
Canva, which TaskFlow can only show as recorded. Sharing is one tap. Anything
that would let more people see a document is refused by the server unless a
manager makes the change and confirms it, and every change to who can see what
is recorded where it cannot be edited.

## The promises this plan keeps

1. **What you may not see does not exist for you.** A hidden space, folder or
   document never shows up anywhere: no name, no count, no search result, no
   "already here" warning, no history line, no notice. Asking for it by number
   gets the same answer as a number that was never used. (Numbers are given in
   order, so a gap between two numbers can show that something else was
   added. It never shows what, where or by whom.)
2. **Nothing widens silently, and nobody widens alone.** A change that would
   let more people see a document is refused unless a manager of that place
   (for a move, the place it leaves) makes it and confirms how many people
   gain access. Changes made outside the Library that give someone access (a
   department move on the Team page, a password reset) are recorded and shown
   to the space's managers.
3. **Both locks are visible, and honest.** TaskFlow's lock is enforced. The
   Google or Canva lock is shown as "Restricted (recorded by Priya, 3 Dec).
   TaskFlow did not check."
4. **The latest is always one result.** A new version replaces the old one in
   lists, search, stars and the TaskFlow link. The old one stays listed under
   the document.
5. **TaskFlow never claims what it did not do.** "Recorded as sent by you.
   TaskFlow did not send anything."
6. **Mistakes can be contained.** A wrong link can be fixed or withdrawn, and
   the history never keeps a document's address.
7. **Fast for everyone.** Open and copy are one tap from any list, and two
   keystrokes from anywhere in TaskFlow. The safeguards show up only where
   they matter.

## What already exists (and is reused)

| Need | Already there |
|---|---|
| A link is a pointer, not a copy, and the honest words ("Saved as a link. TaskFlow has not changed who can open it") | the CRM link library (migration 011, services/resources.js, CrmResources.jsx). Its ideas and words are reused. **Its tables are not** (see "The CRM's Links tab stays as it is") |
| A safe link check: http(s) only, no localhost or private addresses | `assertUsableLink()` (services/resources.js) |
| Link labels | `detectProvider()` (lib/uploads.js) and its client mirror (TaskExtras.jsx). Neither knows Canva. Both stay unchanged, and so does every stored `provider` value; the library gets its own list in `shared/libraryLinks.js` |
| One visibility rule written once, answering 404 for hidden things | `projectVisibilitySql` / `visibleProject()` (services/projects/index.js), `crmScope` / `canSee` (services/sales/core.js) |
| A module switch: API answers 404 when off, data kept | `requireModule()` (middleware/modules.js), `DEFAULT_SETTINGS`, the Workspace modules card (WorkspaceSettings.jsx, `PUT /workspace/settings`), `module:` on the NAV item |
| Append-only history | `taskflow_append_only()` (migration 022), the `crm_audit_events` actor column |
| One row per reader and day | `crm_wa_chat_reads` |
| A hook when a person is switched off | the two `onUserDeactivated()` calls in routes/users.js (`PATCH /:id`, `DELETE /:id`) |
| A pasted list becomes several items | `splitLines()` and "Add 7 to-dos?" (lib/todos.js, AddTodo.jsx) |
| A top-bar button hidden behind the check-in screen | `TodosHeaderButton` (Layout.jsx) |
| Copy, share sheet, WhatsApp | `CopyButton` (marketing/parts.jsx), `navigator.share` with a clipboard fallback (sales/PhoneCall.jsx), `wa.me` and `mailto:` builders (CrmPeople.jsx) |
| Sheets, badges, empty states, a focus-trapped dialog | `Modal size='sheet'`, `Badge`, `EmptyState`, `ConfirmButton` (ui.jsx) |
| Keeping sensitive reads off a shared phone | the service worker's never-cache list (client/public/sw.js) |
| *Later phases* | `checkAttachment()`, `cleanFilename()` and the campaign attachment route; BYTEA storage (018, 046); `crm_capture_keys` (027) and the extension codes (050); `page()` and `html()` (publicPages.js, lib/brand.js); `looksAutomatic()`; `lib/password.js`; `makeLimiter()`; `RULES`, `registerPlanner()`, `canSeeRecord()`, `recordLabel()` |

## The structure

### Spaces, folders, documents

- A **space** is a top-level area with its own people and its own rules, for
  example Investors or Marketing.
- A **folder** sits inside a space, nested up to three levels. A folder
  normally has the space's people. From 1b it can be made **more private**,
  with its own list of named people ("Term sheets: only Ana and Sam"). It can
  never be more open than its space. A folder stays in its space for good.
- A **document** is one link, with its versions. TaskFlow keeps no files.
  It sits in a space and usually in a folder.

**Access only narrows going down.** To see a document you must be allowed by
its space **and** by every more private folder above it. Nothing below a space
can add people the space does not have. **Nothing else gives access either:**
being a document's owner or the person who added it, a search, a star, a
copied link, and later a notice, a reminder, a linked deal or an outside link,
never do. So the people list on a space is a true upper bound.

**Places and kinds are kept apart.** The space and folder say where a document
lives and who sees it. The **kind** (Pitch deck, MOU, Trademark…) and free
**tags** say what it is. A search for "MOU" finds MOUs in every space you can
see.

### Limited places

One test is used everywhere: a document is in a **limited place** when not
everyone who uses the Library can see it. That is, its space is Limited, or a
folder above it is more private. The sharing question in Add, the copy
messages, and later the outside-link preview card, Chat and email titles and
suggested task titles all use this one test.

### Starter spaces (offered at first run; the owner picks)

The list lives in `shared/libraryStarter.js`. **The migration creates
nothing.** No space exists until a super admin presses **Create these spaces**.

| Space | Suggested folders | Who sees it (suggested) | Expected at Google / Canva | Outside links (phase 2) |
|---|---|---|---|---|
| **Company papers** | Incorporation (certificate, MoA, AoA); Registrations (PAN, TAN, GST, Udyam, DPIIT); Licences & certificates; Board & shareholders; Bank & insurance | Limited: named people | Restricted | Managers only, passcode required |
| **Investors & fundraising** | Pitch decks; Investor updates; Data room; Financial model; Term sheets & agreements (more private); Cap table (more private) | Limited: named people | Restricted | Managers only, passcode required |
| **Business plan & strategy** | Business plan; Projections; Market research; Annual plans; Board decks | Limited: named people | Restricted | Off |
| **Finance & tax** | Audited accounts; Tax & GST returns; Budgets; Banking | Limited: named people | Restricted | Off |
| **Agreements & MOUs** | MOUs; NDAs; Customer contracts; Partner & distributor agreements; Vendor & service agreements; Leases | Limited: named people, more private folders where needed | Restricted | Managers only, passcode required |
| **Patents & trademarks** | Trademarks; Patents; Designs & copyright; Office actions & letters; Domain names | Limited: named people | Restricted | Managers only, passcode required |
| **Research & product** | Field trials & data; Lab reports; Research papers; Product specs & datasheets; Manuals & SOPs | Limited: the R&D department + named people | Within the company | Managers only |
| **Grants & schemes** | Applications; Incubators & accelerators; Government schemes; Sanction letters; Reports to funders | Limited: named people | Restricted | Managers only |
| **Sales & proposals** | Proposal formats; Proposals sent; Price lists; Tenders & RFPs; Case studies | Limited: the Sales department + named managers | Within the company | People who can add |
| **Marketing** | Company decks; One-pagers & brochures; Social media kits; Videos; Press & media; Events | Everyone; the Marketing department can add | Anyone with the link | Everyone who can see it |
| **Brand kit** | Logos; Brand guidelines; Photos; Presentation formats | Everyone; named people manage | Anyone with the link | Everyone who can see it |
| **Policies & handbook** | Leave & attendance; Code of conduct; POSH; IT & data; Travel & expenses; Standard procedures | Everyone; named people in HR manage | Within the company | Off |
| **Forms & letterheads** | Letterheads; Invoice & quotation formats; NDA format; Onboarding forms | Everyone; named people manage | Within the company | Off |

- **Spaces that expect Restricted take named people only** (see "Admins,
  password resets and departments").
- **Kept out on purpose:** personnel files (identity papers, offer and salary
  letters) and payroll. They hold personal data and already have their own
  permissions; a library space would be a second way in. The set-up screen
  says so.
- **Names** avoid "templates" and "assets", which already mean email things in
  TaskFlow.

### Kinds (a fixed list in `shared/libraryKinds.js`)

The kind decides which extra fields the form shows (from 1b; the columns exist
from 1a). The server and the screens read the same file, which also holds each
kind's search words ("MOU" also finds "memorandum of understanding").

| Group | Kinds | Extra fields shown (1b) |
|---|---|---|
| Decks and documents | Pitch deck, Investor update, Company deck, One-pager, Brochure, Presentation, Report, Case study, Research paper, Business plan, Financial model, Spreadsheet, Proposal, Price list, Video, Image or logo, Brand guidelines, Form or format, Design, Folder | none |
| Policies | Policy, Procedure (SOP) | Review by |
| Agreements | MOU, NDA, Contract, Term sheet, Letter of intent, Lease | Other party, Reference no., Signed on, Starts on, Ends on, Notice period (days). "Renew or give notice by" is worked out from Ends on minus the notice period, never typed |
| Company and IP | Certificate or registration, Licence, Board resolution or minutes, Statutory filing, Trademark, Patent, Design registration, Copyright, Domain | Reference no., Office or jurisdiction, Filed on, Granted or registered on, Valid until. Trademark adds Class; Patent adds Next fee due (kept in `details`) |
| Other | Other | all optional |

"Ends on" for an MOU and "Valid until" for a trademark are both `expires_on`.
Only the label changes.

### What a document is

**Versions.** A document is "the investor deck". It has versions, each a link
in phase 1, with a label ("v7", "Signed copy") and a note. **New version…**
adds one and marks the previous one superseded. The document keeps its
address, its stars and its place. Older versions stay listed.

**Fix this link** corrects a mistyped or wrong address on a version, without a
false "v2". **Withdraw this version** (the space's managers) hides a version
and its address from everyone else. If it was the current one, the latest
earlier version that is not withdrawn becomes current again; if there is none,
the document shows "No link" until one is added.

**Link types** are worked out by one detector in `shared/libraryLinks.js`, used
by the server and the screens. Each version stores the address **as pasted**,
its type and a **match key**, so the same file is recognised from its edit
link, its view link or its Drive link.

| The link looks like | Shown as | Match key |
|---|---|---|
| `docs.google.com/document/d/<id>` (also with `/u/N/` or `/a/<domain>/`) | Google Doc | `google:<id>` |
| `docs.google.com/spreadsheets/d/<id>` | Google Sheet | `google:<id>` |
| `docs.google.com/presentation/d/<id>` | Google Slides | `google:<id>` |
| any of these with `rtpof=true` | Word in Drive, Excel in Drive, PowerPoint in Drive | `google:<id>` |
| `docs.google.com/…/d/e/2PACX…/pub` or `/pubhtml` | the same type, recorded as **Published on the web** ("from the link's address") | fallback |
| `docs.google.com/forms/…`, `…/drawings/…` | Google Form, Google Drawing | `google:<id>` |
| `drive.google.com/file/d/<id>`, `open?id=<id>`, `uc?id=<id>` | Drive file | `google:<id>` |
| `drive.google.com/drive/(u/N/)folders/<id>`, `drive/mobile/folders/<id>` | Drive folder | `gfolder:<id>` |
| `canva.com/design/<id>/…` | Canva design | `canva:<id>` |
| `canva.link/…` | Canva link (short) | fallback |
| `*.sharepoint.com/:x:/…`, `:p:`, `:w:`, `:b:`, `:f:` | Excel, PowerPoint, Word, PDF or folder on OneDrive | fallback |
| `onedrive.live.com/…`, `1drv.ms/…`, `dropbox.com/…`, `notion.so/…`, `figma.com/…` | OneDrive, Dropbox, Notion, Figma | fallback |
| `youtube.com/watch?v=<id>`, `youtu.be/<id>`, `youtube.com/shorts/<id>`; `loom.com/share/<id>` | Video | `yt:<id>`; `loom:<id>` |
| a path ending in `.pdf` | PDF | fallback |
| anything else | Web link, with the site's name | fallback |

- **Fallback key:** the host in lower case, the path exactly as typed (short
  links such as `canva.link/AbC` and Dropbox `/s/` are case-sensitive), and
  the query without `utm_*`, `usp`, `fbclid` and `gclid`. Pages told apart
  only by `?id=` therefore stay apart.
- **The clean form** is what Open, Copy and Share use: for Google addresses,
  `/u/N/` and `authuser=` are removed, because they send the recipient to the
  wrong Google account. `resourcekey`, `gid` (a Sheet's tab) and everything
  else are kept.
- **Type tiles** are plain coloured squares with a short mark in each
  provider's familiar colour (blue Docs, green Sheets, yellow Slides, teal to
  violet Canva, dark green Excel, orange PowerPoint, red PDF, grey Drive
  folder). They are not the providers' logos, and the type name is always
  written beside the tile.

**Fields:** title (required, up to 200 characters); description (up to 1,000);
space and folder; kind; status (**Draft** or **Current**; archiving is
separate, and "Expired" or "Renews in 21 days" are worked out from the dates);
version label and note; owner (the person adding it by default; only people
who can see the place can be picked); sharing at Google or Canva; other party,
reference no., office or jurisdiction; the dates the kind needs; extra details
per kind; tags (with suggestions from tags in places you can see); featured
(managers, 1b); your own star.

## The two locks

Every document shows, side by side:

| In TaskFlow | At Google / Canva |
|---|---|
| "Investors: 4 people" (tap for the list) | "Restricted: only people added in Google (recorded by Priya, 3 Dec)" |
| | or "Anyone at the company with the link (recorded…)" |
| | or "Anyone with the link (recorded…)" ⚠ |
| | or "Published on the web (from the link's address)" ⚠ |
| | or "Not checked" |

- **How the right side is known.** "How is this shared in Google / Canva?" is
  a row of one-tap chips, with **Not checked** already chosen. It is never
  required. In limited places the chips sit in the main form; in spaces open
  to everyone they sit under **More details**. The answer is stored with who
  gave it and when. (Canva's "Team" and OneDrive's "People in your
  organization" count as "Anyone at the company"; "Specific people" counts as
  Restricted.) Published Google links are recognised from their address.
- **No tick for a recorded answer.** A tick appears only after an automatic
  check, which phase 4 may add.
- **The expected setting.** Each space has one. Investors expects Restricted;
  Marketing allows "Anyone with the link".
- **Wider than expected:** the document carries an amber badge, "Wider at
  Google than in TaskFlow", and appears under the space's **Needs a look**
  (1b).
- **Narrower than expected:** a grey note, "Narrower at Google: some people
  here may see Request access." This is the everyday failure in spaces open to
  everyone.
- **Not checked** is a filter chip on the space, not a Needs a look item, so a
  large import does not flood the managers.
- **When adding** "Anyone with the link" in a limited place, the form says:
  "This place is for 4 people, but anyone who gets this Google link can open
  it, even people with no TaskFlow account. To keep it to these 4 people, open
  it in Google, press Share, set General access to Restricted and add them."
- **A Drive folder** in a limited place adds: "Anything put in this Drive
  folder later is shared the same way."
- **The same file in a wider place.** When a link is saved (added, new version
  or fixed) and the same file (by match key) is also saved where people
  outside this place can see it, the narrower space's managers get a Needs a
  look item naming the other place. It is shown only to readers who can see
  that other document, and always to super admins. The person saving is never
  told about a copy they cannot see.
- **Copy messages are short:** "Link copied · Recorded as Restricted at Google
  (not checked by TaskFlow)", "Link copied · Anyone with the link can open it
  (recorded)" in amber, "Link copied · Sharing at Google not checked". The
  longer words are in the Share window.
- **The limit, said plainly.** TaskFlow never changes sharing at Google or
  Canva, and saving a link changes nobody's access there. Opening a document
  from a Google bookmark is not seen by TaskFlow.

## The screens

Parts marked **(1b)** come in the second build step. Everything else is 1a.

### In the menu, and on phones

- The side menu gains **Library** (folder icon, `module: 'library'`), right
  after To-dos. The menu for people whose home is My workspace takes
  `NAV.slice(1, 5)` and `NAV.slice(5)` (Layout.jsx), so its first block stays
  unchanged and Library shows after Applications there.
- It shows only to people who can see at least one space or make one
  (`has_spaces` and `can_make_space` from `GET /library/access`), so turning
  the Library on never shows everyone an empty page.
- **Phones have no "More" menu.** At phone width the side menu is hidden and
  the only navigation is the five phone tabs, which stay as they are. So a
  **Library button** (folder icon) sits in the top bar beside the To-dos
  button, at phone width only. Like `TodosHeaderButton`, it is hidden behind
  the check-in screen.
- The installed app's **shortcuts** gain "Library", in both manifest copies
  (client/public/manifest.webmanifest and `manifest()` in
  services/branding.js).
- Each Library screen has its own top-bar title.

### Library home (`/library`)

**Desktop**

- **The search box comes first**, large and focused: "Find a deck, an MOU, a
  policy…", with the hint "Searches titles, kinds, tags and places, not the
  words inside documents." `/` also focuses it. Results appear from two
  characters. Each row shows the type tile and name, the title with the
  matching words in bold, where it sits ("Investors › Pitch decks"), the
  version and status, and when it was added to the library.
- **Keys:** ↑ and ↓ move, **Enter** opens, **Ctrl/⌘ Enter** copies the link,
  **Shift Enter** copies it for email. Filter chips: Space, Kind, Type, Owner,
  Status, Sharing ("Not checked" among them), and (1b) "Has a date in the next
  60 days". Archived documents are left out unless chosen ("3 archived not
  shown"). Matching folders are listed first as **Go to folder**.
- **Below the box, when not searching:**
  - **Starred** (your own) and **Recent** (what you opened or copied in the
    last 30 days);
  - **New in your spaces** (1b): added or given a new version in the last 14
    days;
  - **Featured** (1b), from spaces you can see;
  - **Coming up** (1b, only when there is something): end, notice and review
    dates in the next 60 days, for documents you own or spaces you manage;
  - **Spaces**, as cards: icon, colour and name; a globe and "Everyone" or a
    lock and "Limited · 6 people"; how many documents in it you can see; when
    it last changed; your part ("You manage this", "You can add").
- **+ Add** (top right). **Pasting a link anywhere on the page** (Ctrl V with
  no box focused), or dropping one from the address bar, opens Add filled in.
  Pasting several lines opens **Add several**.
- **No spaces for you:** "Nothing here for you yet. Ask a library manager to
  add you to a space."
- **No results:** "Nothing called 'MOU Sample Agro' that you can see. Searches
  titles, kinds, tags and places, not the words inside documents." (1b) adds
  **Ask for it**. The words never hint that a hidden document exists.

**Phone**

- The search box, then a switch: **Starred · Recent · Spaces**.
- Single rows: tile, title, "Investors · v7", and a **⋯** button. There is no
  long-press, because on a link row the browser shows its own menu. The ⋯ menu
  is Open, Copy link, Share… and Star; Copy for email, Email and WhatsApp sit
  inside Share….
- A round **+** button adds a link. It sits at
  `bottom: calc(84px + env(safe-area-inset-bottom))`, above the phone tabs.
  Its window has a **Paste** button; where reading the clipboard is refused
  or missing (as in the company's Android app), it focuses the address box
  with the hint "Long-press and Paste".

### Find a document (Ctrl K / ⌘ K, anywhere in TaskFlow)

The library's search in a small window, from any page, so a link is two
keystrokes away while writing an email. The same keys work, and Esc closes.
It appears only while the Library is on and shows for you, and not behind the
check-in screen. No other part of TaskFlow uses Ctrl K; the to-do shortcut is
Alt N.

### A space (`/library/s/:spaceId`) and a folder (`/library/s/:spaceId/f/:folderId`)

- **Header:** the breadcrumb, name and description; **Who can see** ("Everyone",
  "Limited · 4 people", "Sales department + 2"), which opens the people list
  (everyone in the space can read it, as in Drive; it ends with "and super
  admins, who see every space (2)"); **Expected at Google**; **Also in Drive ↗**
  when the space or folder has its own Drive folder (1b); **Manage** and
  **Needs a look (3)** for managers; **+ Add** and **New folder** for people
  who can add.
- **Folders** come first, as rows with a count of what you can see. A more
  private folder (1b) shows a lock and "More private · 3 people".
- **Documents**, as a list. Each row: tile, title and version; kind and status
  badge (Draft grey, Current none, Archived muted); the owner's face and date;
  a date badge when one is near (1b); in limited places the Google lock
  ("Restricted (recorded)", "Anyone with link ⚠", "Not checked"); a star; on
  hover or ⋯: **Open ↗**, **Copy link**, **Copy for email**, **Share…**.
- **Select several** (a tick on each row): **Copy for email (3)** (one block,
  one line per document), **Move…** and **Archive**.
- **Sort:** newest (Featured first, 1b), Title, Date (1b). **Filters:** kind,
  status, tag, owner, starred, sharing.
- **Phone:** one column, with the folders as a scrolling row of chips.

### Needs a look (the space's managers and super admins)

**From 1a**, the things that change access from outside the Library, each with
its date and who did it:

- "Ravi moved to Sales on 3 Dec (moved by Sam) and can now see this space",
  amber, with **Remove from this space** and **Keep**;
- "Ravi moved out of Sales and can no longer see this space", grey, with
  **Add back**;
- "Meera was switched off on 3 Dec; her access was ended", with **Add back**;
- "Ana's password was reset by Sam on 3 Dec. Ana can see this space", amber;
- "This file is also saved in Marketing › Company decks, where more people can
  see it" (shown only to readers who can see that copy).

**From 1b**, worked out from the data: wider at Google than the space expects;
past its end date with no newer version; its owner switched off or unable to
see it (**Give to…**); a draft older than 60 days; a grant to a switched-off
department; and **reports** from people ("Doesn't open", "Asks for access",
"Out of date", "Wrong place"), which clear when an editor fixes the link, adds
a version or presses **Resolved**.

Each item has **Resolved**, with an optional note, which is recorded.

### A document (a panel on desktop, a full sheet on phones; address `/library/d/:id`)

The address names the document, never a version, so a TaskFlow link always
opens its current version.

- **Top:** title, type tile and name, version and status.
- **Actions:**
  - **Open**, in a new tab, without telling the other site where you came
    from;
  - **Copy link ▾**: the button copies the clean address. The menu offers the
    **TaskFlow link (for colleagues)**, and (1b) for Google Slides a **link
    that opens as a slideshow**; for native Docs, Sheets and Slides a **link
    that offers "Make a copy"** and a **PDF download link**; for Drive files a
    **preview link** and a **direct download link**. These variants are well
    known but not formally documented by Google, keep `resourcekey`, and open
    only for people Google already lets open the file;
  - **Copy for email**, **Share…**, **Star**;
  - **⋯** for people who may edit: Edit, New version…, Fix this link, Move…,
    Archive; for managers also Feature (1b) and Withdraw this version;
  - **Report a problem** (1b), for anyone who can see it.
- **The two locks box**, with **Change** for people who may edit.
- **Details:** kind, owner, other party, reference no., dates (with the
  worked-out "Renew or give notice by"), tags and description.
- **Versions:** current first, each with label, note, who added it and when,
  and "Superseded on 3 Dec" for older ones. Withdrawn versions show only to
  managers ("Withdrawn by Ana on 3 Dec: wrong file").
- **Sent (recorded)** (1b): the "I sent it" records with channel, person and
  date. The recipient shows only to the person who recorded it, the document's
  owner and the space's managers.
- **History** (see "Audit").
- **Archive** says: "Archiving keeps it out of lists. It does not change who
  can see it. To keep it from people, move it to a more private place, or ask
  a manager to withdraw the version."
- A hidden or missing document gets one message for both: "This document isn't
  available to you. It may have been moved or archived, or it is in a space
  you're not in."

### Add

1. **Paste the address.** The type tile and name appear at once. TaskFlow does
   not fetch the address. The title is filled only if the clipboard carried
   one (a link copied from a Doc, Sheet or email does); otherwise the hint is
   "What would a colleague search for?".
2. **Where:** a picker offering only places you may add to, opening on the
   place you came from. (1b) From the home page it suggests a place from words
   in the title ("MOU", "NDA", "agreement" → Agreements & MOUs; "deck",
   "pitch" → Investors or Marketing; "trademark", "patent" → Patents &
   trademarks), only among places you may add to.
3. **Kind** (suggested from the link type, folder and title), **Status**
   (Current), **Version label**.
4. **How is it shared in Google / Canva?**: the chips, with Not checked
   chosen.
5. (1b) **The dates the kind needs.**
6. **More details** (folded): description, owner, other party, tags.
7. **Already in the library?** The window asks first when the title's first
   words match a Current document of the same kind in the same folder: "Add as
   a new version of Investor deck (v7)?". A new deck is often a new Canva
   design or PDF with a different address, so this keeps "the latest is one
   result". It also says: "A Google file edited in place keeps its link and
   needs no new version." Then, when the same file (by match key) is already
   in a place you can see: "Already here: Investor deck (v7) in Investors ›
   Pitch decks", with **Open it**, **Add as a new version** or **Save
   anyway**. Copies in places you cannot see, and withdrawn versions, are
   never mentioned.
8. **Canva edit links** (ending in `/edit`) get a note: "This is an edit link.
   Anyone it reaches can change the design if Canva lets them. For a view-only
   link, open Share in Canva and copy the view link."

**Save**, or **Save and copy link**.

### Add several

For bringing in the links that already exist. Pasting several lines anywhere,
or **+ Add → Add several**, reads the clipboard in this order:

1. links with their text from the rich clipboard (`<a href>Title</a>`), so
   copying an existing "important links" Doc, a Sheet or an email gives the
   titles for free;
2. tab-separated rows (Title ⇥ link, or link ⇥ Title), as copied from a Sheet;
3. "Title - link" lines;
4. bare links.

A review table shows, per row: the type tile, an editable title (rows with no
title are marked and cannot be saved until named), the place (one for all,
changeable per row), the kind (suggested), and an "Already here" flag with
**Skip**, **Add as a new version** or **Save anyway**. One sharing answer
covers all rows. **Save 23** saves up to 100 at a time. Rows that are refused
come back with their reason; the rest are saved.

### Move (one or several)

- The picker offers places where you may add.
- **When the move would let more people see it**, only a manager of the space
  it leaves (or a super admin) can make it. Anyone else sees: "Moving to
  Marketing would let 41 more people see it. Ask a manager of Investors to move
  it (Ana, Sam)." A manager sees: "Moving to Marketing: 41 more people will be
  able to see it (Ravi, Meera and 39 others)." **Cancel** is focused. The
  server refuses the move without the confirmation.
- When fewer people will see it, the window says who loses access.
- For several documents, the numbers are summed, and each document that would
  widen needs a manager of its own space.

### Space settings (the space's managers; super admins for every space)

- Name, description, icon, order, **colour** (from the theme's colours, so it
  works in dark mode), and (1b) **Also in Drive** (the space's own Drive
  folder link).
- **Who can see it:**
  - **Everyone** (everyone who can use the Library). One switch, **Everyone
    can add**, off by default. Named people and departments can also be **Can
    add**, and named people **Manages**.
  - **Limited**: named people and (see below) departments, each **Can view**,
    **Can add** or **Manages**. A department is never Manages.
- **Expected sharing at Google / Canva:** Restricted, Within the company, or
  Anyone with the link.
- **Departments.**
  - A space that expects Restricted takes named people only. Changing a space
    to Restricted while it has department grants offers "Add the 12 people in
    Sales by name instead".
  - Elsewhere, adding a department says: "Anyone who can edit team members (9
    people: managers and admins) can move people into Sales, and so give them
    access. Every such move is recorded and shown under Needs a look."
- **Adding a person** says which folders they will see, by name: "Ana will see
  Pitch decks, Investor updates, Data room and Financial model." Adding a
  manager, member or viewer to a limited space adds: "People above Ana's role
  who can edit the team (admins, and managers for members and viewers) can
  reset her password, and so could sign in as her. A reset is recorded and
  shown here."
- **Saving a wider audience** shows "6 more people will be able to see
  everything in Investors: Ravi, Meera and 4 others. Save?", with **Cancel**
  focused. A narrower one shows who loses access.
- **Archive space:** it disappears for everyone except its managers and the
  super admins. **Restore** shows how many people will see it again, and needs
  the same confirmation.

### Folder settings

- **Rename:** the space's managers and the folder's maker.
- **Move, archive, restore, make more private:** the space's managers only.
  Archiving a folder that still holds current documents asks to move them
  first. Restoring counts as widening.
- **(1b) Make this folder more private:** its own list of **named people**,
  picked from those who can see the space. Departments are never used here, so
  no department move can open a private folder. The effective list is shown
  by name, with "Also visible to the space's managers: Ana, Sam".

### Set up the library (first run)

- When the Library is on and no space exists, a super admin opening `/library`
  gets **Set up your library**: the starter spaces as a checklist, with their
  suggested access and folders. They can untick and rename. There are no
  people pickers here: "Limited spaces start with only you and the other super
  admins. Add people from each space's Manage."
- Nothing is created until **Create these spaces**.
- Super admins can add the remaining starters later from **Manage**. Holders of
  `library.manage` who are not super admins make plain spaces (they may reuse a
  starter's folder list); those carry no starter mark, so nobody learns which
  starters exist.

### Switching it on (Settings → Workspace)

- The card now titled "Projects and to-dos" is renamed **Modules** and gets a
  third switch, **Library**. Its toast takes its words from a small label map
  instead of today's two-way choice.
- It is **off** until a holder of `settings.manage` turns it on.
- While no space exists, the switch reads **Turn on and set up**. For a super
  admin it opens the set-up. For anyone else it says: "A super admin sets up
  the first spaces. Until then the Library shows only to people who can make
  spaces."
- **Off:** the menu item, the top-bar button and Ctrl K hide, every Library
  address answers 404, and all data is kept.

## Copy, share and Gmail

### The buttons

- **Copy link** copies the clean address as plain text only, as Drive's and
  Canva's own Copy link do. For Google files, a bare address is what Gmail is
  most likely to turn into a file chip.
- **Copy for email** puts a short block on the clipboard in two forms, and the
  place you paste into picks one:
  - rich (`text/html`, read by Gmail, Outlook, Docs and Slack):

    ```html
    <a href="{link}"><b>{Title}</b></a><br>
    <span style="color:#5f6368;font-size:13px">{Google Slides} · {v7}</span>
    ```

  - plain: `{Title} ({Google Slides}, {v7}): {link}`.

  It never says "updated": TaskFlow cannot know when the file was last edited
  at Google or Canva. Browsers that cannot write rich text get the plain form,
  with a note.
- **Open in Gmail** (desktop only) opens a new message in a new tab:
  `https://mail.google.com/mail/?view=cm&fs=1&su={Title}&body={Title}%0A{link}`.
  It says "Opens Gmail in this browser", because Gmail opens in the account
  last used there. `authuser=` is added only if a hand test shows it works.
- **Email** (phones; "Other email" on desktop) opens `mailto:` with the subject
  and body. On Android it opens the Gmail app.
- **WhatsApp** opens the person's own WhatsApp: `https://web.whatsapp.com/send?text=*{Title}*%0A{link}`
  on desktop, `https://wa.me/?text=…` on phones. TaskFlow's WhatsApp Business
  number is never used, and TaskFlow sends nothing.
- **Share…** on phones opens the phone's own share sheet
  (`navigator.share({ title, text, url })`). Where it is missing, including
  the company's Android app (a web view without it), it copies instead and
  says so. A real share sheet there needs the `@capacitor/share` plugin later.
- (1b) After any of these, a small line offers **Did you send it? Record it**:
  who, channel, when and an optional recipient, labelled "Recorded as sent by
  you. TaskFlow did not send anything."
- Copying and opening add the document to your own Recent.

### Outside the company, with the original link (phase 1)

Phase 1 sends outside people the original Google or Canva address. In a
limited place, the Share window first says what will happen, from the recorded
sharing:

- **Restricted:** "People outside can open this only if you share it with them
  in Google first. Open it in Google and press Share."
- **Anyone with the link:** "Anyone you send this to can open it and pass it
  on. Taking it back means changing its sharing in Google."
- **Not checked:** "TaskFlow doesn't know how this is shared in Google. They
  may see 'Request access'."

### What happens when you paste into Gmail

**A pasted link never becomes an attached file. That much is certain.** The
rest comes from Google and was not tested in the company's Gmail; hand test 1
settles it, and the defaults follow the result.

| You paste | What the recipient gets | How sure |
|---|---|---|
| **Copy link** of a Google Docs, Sheets, Slides or Drive file (the bare address) | A link. Gmail on the web often shows it as a Drive chip with the file's title. On **Send**, Gmail usually checks whether the recipients can open it, and offers to share it if you may change its sharing. Accepting changes the file's sharing in Drive | certain it is a link; medium for the chip and the check |
| **Copy for email** of the same (a titled link) | A clickable title. Whether Gmail gives a titled link the same chip and check is not known | certain it is a link; low to medium for the chip and the check |
| A Drive folder | A link, with the same check | medium |
| A Canva, OneDrive, Dropbox, Notion or Figma link | A plain link. It opens only if that service's own link setting allows it | high |

**When a real attachment is wanted**, Gmail's own **Insert files using Drive**
can attach the actual file for formats such as PDF and PPTX.

The words beside the buttons: **"Copy link gives the bare address, which Gmail
is most likely to show as a file chip for Google files. Copy for email gives a
neat clickable title. Nothing is attached by pasting."**

## Who may see what

| | Needs |
|---|---|
| Using the Library at all | the Library switched on, being active, and `library.view` (new). Without that key: any active, signed-in person |
| A space open to everyone | everyone who can use the Library, viewers included (question 3) |
| A limited space: its name, its count, anything in it | an unended grant to you by name or to your department, or being a super admin. Nobody else learns that it exists |
| A space that expects Restricted; every more private folder | named people only. A department is refused |
| An archived space or folder | the space's managers and super admins |
| A more private folder and what is in it (1b) | seeing its space, and being on that folder's list and on the list of every more private folder above it; or managing the space; or being a super admin |
| A document, its versions, its address | being able to see where it sits. Nothing else: being its owner or the person who added it, a search, a star, a copied TaskFlow link, and later a notice, a reminder, a linked record or an outside link, never grant it |
| A withdrawn version and its address | the space's managers and super admins |
| Search, counts, Starred, Recent, New, Featured, Coming up, Needs a look, "already here", "3 archived not shown" | the same one rule, inside the same query |
| A space's people list | everyone who can see the space |
| Adding documents and folders | Can add or Manages in the space, or everyone when "Everyone can add" is on; in a more private folder, also being on its list |
| Editing a document, New version, Fix this link, archiving | its owner, the person who added it, and the space's managers, each only while they can see it |
| Withdrawing a version | the space's managers and super admins |
| Moving a document | edit rights where it is and add rights where it goes. A move that lets more people see it also needs Manages on the space it leaves, and the confirmation |
| Renaming a folder | the space's managers and the folder's maker |
| Moving, archiving or restoring a folder, making it more private | the space's managers |
| Making a space | `library.manage` (new); without that key, `settings.manage`. The maker becomes its first manager. Starter spaces: super admins only |
| Changing a space's people and rules, featuring | that space's managers, and super admins |
| Needs a look | the space's managers and super admins. An item that names another document shows only to readers who can see that document |
| Open, Copy link, Copy for email, Gmail, WhatsApp, share sheet, Record it, Report a problem | anyone who can see the document. No key: they hand over an address the person can already see |
| Ask for it (1b) | anyone who can use the Library |
| "Sent (recorded)" (1b) | channel, person and date: anyone who can see the document. The recipient: the person who recorded it, the owner and the space's managers |
| Your Recent | you only (question 8) |
| History | see "Audit" |
| The switch | `settings.manage`. The `library` settings hold no space or document names, because every signed-in person can read `GET /settings` |

### Admins, password resets and departments: the honest limits

**Super admins** see every space, through the existing `isSuperAdmin` rule, so
the founders can never be locked out of their own company papers. **Admins**
are treated like anyone else: they see a limited space only when they are on
its list. `library.manage` lets an admin make spaces and run the ones they
manage. **No permission key opens a limited space.**

**But a space can be kept from admins only in part.** An admin can reset the
password of any manager, member or viewer, and a manager can do so for members
and viewers (`user.edit` and the rank rule in routes/users.js). When the new
password is not emailed, it is shown on screen, so the person who reset it
could sign in as that person and see their spaces. Stopping that would change
existing powers, which this plan does not do. What the Library does instead:

- a reset already signs the person out everywhere, so they notice, and is
  recorded as `PASSWORD_RESET` in the team audit;
- when the password or sign-in email of someone who can see a limited place is
  reset or changed by another person, the Library records
  `MEMBER_ACCOUNT_RESET` for each such space and shows it under Needs a look to
  the space's managers and the super admins;
- adding a manager, member or viewer to a limited space says so.

So keeping a space from admins can be detected, not prevented, unless every
person on it is an admin or super admin and it has no department grants.

**Departments.** Anyone with `user.edit` (managers and admins by default) can
change the department of anyone below a super admin, **their own included**,
on the Team page, and holders of `user.create` (the same roles) can create new
people straight into a department. Department moves are not in the team audit
today. So:

- spaces that expect Restricted, and every more private folder, take named
  people only; the server refuses a department there (400);
- elsewhere, the grant dialog says how many people can move others into that
  department;
- every department change (and every switch back on) that changes what someone
  can see in the Library is recorded (`ACCESS_GAINED_BY_DEPARTMENT`,
  `ACCESS_LOST_BY_DEPARTMENT`, with who moved them and from where) and shown
  under Needs a look;
- a grant to a switched-off department keeps working for the people still in
  it (switching a department off moves nobody). The people list shows
  "(department switched off)", and (1b) Needs a look lists it;
- removing an empty department removes its grants with it, which only narrows.
  The grant's history row keeps the department's name.

**Switched-off people.** Switching someone off ends all their named library
grants at once, recorded with who switched them off. Switching them back on
restores nothing: their spaces show "Meera was switched off; her access was
ended", with **Add back** (a widening, with its confirmation).

**Not written to the HR audit.** Library access changes are not written to
`attendance_audit`, which holders of `attendance.all`, `payroll.view` and
`attendance.policy` read; they would otherwise see the names of spaces they
are not in. The library keeps its own history.

## How the server enforces it (one rule, used everywhere)

- **One module**, `services/library/access.js`, holds the rule.
  `libraryScope(user)` runs two queries once per request:
  1. **The spaces you can see, and your part in each.** Super admins get every
     space as Manages. Everyone else (active, and holding `library.view` if
     approved) gets spaces open to everyone (Can view, or Can add with
     "Everyone can add"), and spaces with an unended grant to them or their
     department. Your part is the highest grant that reaches you. Archived
     spaces count only for their managers.
  2. **The folders you can see.** One recursive query (`UNION`, at most three
     levels) walks down from the top folders of those spaces. A folder is
     visible when it is not more private, or you manage the space, or you are
     on its active list. The walk stops at a folder you cannot see.
- **Every Library query** adds the same condition:
  `space_id = ANY($spaces) AND (folder_id IS NULL OR folder_id = ANY($folders))`,
  plus `withdrawn_at IS NULL` on versions for anyone but managers. That covers
  lists, search, counts, Starred, Recent, Featured, Coming up, Needs a look,
  "already here", history and the document page. Nothing is worked out per
  space in a loop.
- **Helpers:** `visibleSpace`, `visibleFolder` and `visibleItem` return the row
  or throw `notFound('Not found')`, with the same words for "hidden" and "no
  such number". **Every other check runs after them**: `canAddIn`,
  `canEditItem` (owner, creator or manager, only once the item is visible),
  `canManageSpace`. `owner_user_id` and `created_by` never grant anything on
  their own.
- **Counting people** counts effective access only: active people, holding
  `library.view` if approved, with an unended grant to them or their
  department. Super admins are counted apart.
- **Refusals:** a write on something visible but not yours answers 403 in
  plain words. A write on something hidden answers 404.
- **Widening, on the server:**
  - `PUT /spaces/:id/people`, `PATCH /spaces/:id` (Limited to Everyone),
    `POST /spaces/:id/restore`, `PUT /folders/:id/people`, `PATCH /folders/:id`
    (out of a more private folder), `POST /folders/:id/restore` and
    `POST /items/move` work out who would gain access. When anyone would and
    the request lacks `confirm_widen: true`, the answer is
    `409 { code: 'WIDENS_ACCESS', adds: n, sample: [up to 5 names], documents: n }`.
    Each has a `…/preview` that answers the same numbers without changing
    anything.
  - **A confirmation is not a permission.** A move that widens needs Manages on
    the space it leaves, or a super admin; anyone else gets
    `403 { code: 'NEEDS_MANAGER', managers: [names] }`, "Ask a manager of
    Investors to move it". Folder moves, privacy, archive and restore are for
    the space's managers only. Managers see every folder in their space, so a
    folder move never carries content the mover cannot see.
  - **Previews and 409 bodies** name only places the caller can see, and count
    only documents the caller can see.
- **Departments:** a department grant on a space that expects Restricted is
  refused with 400. More private folders have no department column at all.
- **Hooks from the Team page**, in `services/library/hooks.js`, each called by
  one added line in routes/users.js. They only write library rows; the users
  routes keep their checks and answers:
  - `libraryOnPersonChanged({ userId, before, after, actorId })` after a
    department or "active" change in `PATCH /users/:id`, and after
    `POST /users`. It compares the person's spaces before and after, and
    writes a history row and a Needs a look item for each space gained or
    lost.
  - `libraryOnUserDeactivated(userId, actorId)` beside each
    `onUserDeactivated()` call. It ends the person's named grants
    (`end_reason = 'SWITCHED_OFF'`, `ended_by` the actor) and raises Needs a
    look items.
  - `libraryOnAccountReset({ userId, actorId, what })` in `issueAndSend()` and
    in `PATCH /users/:id` when another person changes the email or password.
- **Folder cycles:** a folder move walks up the new parent's ancestors under
  `SELECT … FOR UPDATE` and refuses a folder under itself or its own child, or
  more than three levels. The database also ties a folder's parent, and a
  document's folder, to the same space.
- **No addresses in the history**, and no place names: history rows hold ids,
  and names are looked up when read (see "Audit").
- **No request accepts `file_id`.** The zod schemas leave it out. Since the
  owner decided on 18 December 2026 that TaskFlow keeps no files, the column
  stays empty for good; migration 051 is not changed.
- **Phones and shared devices:** sw.js adds `/library` to the never-cached
  list, as `/payroll` is.

## Phase 1 tables (migration `051_company_library.sql`, new tables only)

The newest migration today is `050_wa_extension.sql` (there are 51 files,
because two share the number 045), so this is 051. It changes no existing
table and seeds nothing. It contains none of the words the migration guard
refuses (DROP TABLE/COLUMN/SCHEMA, TRUNCATE, DELETE FROM, `ALTER TABLE …
RENAME`), comments included. It adds no column to an existing table. **Every
list of allowed values that a later phase may widen is a named
`ADD CONSTRAINT … CHECK (col IN (…))`**, the only form the guard's "still
allows every value" test reads.

```sql
-- Company library, phase 1: spaces, folders, documents as links, versions,
-- stars, each person's own recent list, recorded shares, flags for a space's
-- managers, and the history. Additive only. No space is created here: a super
-- admin makes them in the app.

CREATE TABLE IF NOT EXISTS library_spaces (
  id               SERIAL PRIMARY KEY,
  name             TEXT NOT NULL,
  description      TEXT,
  icon             TEXT,
  color            TEXT,                            -- a theme colour's name, never a hex value
  position         INTEGER NOT NULL DEFAULT 0,
  audience         TEXT NOT NULL DEFAULT 'LIMITED',
  everyone_can_add BOOLEAN NOT NULL DEFAULT FALSE,  -- read only while audience is EVERYONE
  expected_sharing TEXT NOT NULL DEFAULT 'RESTRICTED',
  source_url       TEXT,                            -- "Also in Drive"
  starter_key      TEXT UNIQUE,                     -- set only by the super admins' set-up
  archived_at      TIMESTAMPTZ,
  archived_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE library_spaces ADD CONSTRAINT library_spaces_audience_check
  CHECK (audience IN ('EVERYONE', 'LIMITED'));
ALTER TABLE library_spaces ADD CONSTRAINT library_spaces_expected_sharing_check
  CHECK (expected_sharing IN ('RESTRICTED', 'DOMAIN', 'ANYONE_WITH_LINK'));

-- who is in a space, and as what. A grant is ended, not removed, so who could
-- see what stays readable. A department is never a manager.
CREATE TABLE IF NOT EXISTS library_space_access (
  id            SERIAL PRIMARY KEY,
  space_id      INTEGER NOT NULL REFERENCES library_spaces(id),
  user_id       INTEGER REFERENCES users(id) ON DELETE CASCADE,
  department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
  role          TEXT NOT NULL DEFAULT 'VIEW',
  granted_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  granted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at      TIMESTAMPTZ,
  ended_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  end_reason    TEXT,
  CHECK ((user_id IS NULL) <> (department_id IS NULL)),
  CHECK (department_id IS NULL OR role <> 'MANAGE'),
  CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);
ALTER TABLE library_space_access ADD CONSTRAINT library_space_access_role_check
  CHECK (role IN ('VIEW', 'ADD', 'MANAGE'));
ALTER TABLE library_space_access ADD CONSTRAINT library_space_access_end_reason_check
  CHECK (end_reason IN ('BY_MANAGER', 'SWITCHED_OFF', 'CONVERTED'));
CREATE UNIQUE INDEX IF NOT EXISTS library_space_access_user ON library_space_access (space_id, user_id)
  WHERE user_id IS NOT NULL AND ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS library_space_access_dept ON library_space_access (space_id, department_id)
  WHERE department_id IS NOT NULL AND ended_at IS NULL;
CREATE INDEX IF NOT EXISTS library_space_access_person ON library_space_access (user_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS library_space_access_department ON library_space_access (department_id) WHERE ended_at IS NULL;

-- folders sit in one space for good: the pair (id, space_id) ties a folder's
-- parent, and a document's folder, to the same space
CREATE TABLE IF NOT EXISTS library_folders (
  id          SERIAL PRIMARY KEY,
  space_id    INTEGER NOT NULL REFERENCES library_spaces(id),
  parent_id   INTEGER,
  name        TEXT NOT NULL,
  description TEXT,
  position    INTEGER NOT NULL DEFAULT 0,
  is_private  BOOLEAN NOT NULL DEFAULT FALSE,   -- "more private": only its own named people, inside the space's
  source_url  TEXT,                             -- "Also in Drive"
  archived_at TIMESTAMPTZ,
  archived_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, space_id),
  FOREIGN KEY (parent_id, space_id) REFERENCES library_folders (id, space_id),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX IF NOT EXISTS library_folders_place ON library_folders (space_id, parent_id, position);

-- a more private folder's own list: named people only
CREATE TABLE IF NOT EXISTS library_folder_access (
  id         SERIAL PRIMARY KEY,
  folder_id  INTEGER NOT NULL REFERENCES library_folders(id),
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at   TIMESTAMPTZ,
  ended_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  end_reason TEXT,
  CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);
ALTER TABLE library_folder_access ADD CONSTRAINT library_folder_access_end_reason_check
  CHECK (end_reason IN ('BY_MANAGER', 'SWITCHED_OFF'));
CREATE UNIQUE INDEX IF NOT EXISTS library_folder_access_user ON library_folder_access (folder_id, user_id)
  WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS library_folder_access_person ON library_folder_access (user_id) WHERE ended_at IS NULL;

-- a document: what people talk about ("the investor deck"); its versions hold the links.
-- Archived is archived_at, not a status, so restoring brings back the status it had.
CREATE TABLE IF NOT EXISTS library_items (
  id                 SERIAL PRIMARY KEY,
  space_id           INTEGER NOT NULL REFERENCES library_spaces(id),
  folder_id          INTEGER,
  title              TEXT NOT NULL,
  description        TEXT,
  kind               TEXT NOT NULL DEFAULT 'OTHER',   -- checked in code against shared/libraryKinds.js
  tags               TEXT[] NOT NULL DEFAULT '{}',
  status             TEXT NOT NULL DEFAULT 'CURRENT',
  owner_user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  source_sharing     TEXT NOT NULL DEFAULT 'UNKNOWN',
  source_sharing_how TEXT,                            -- who said so: a person, or the link's own address
  source_sharing_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  source_sharing_at  TIMESTAMPTZ,
  counterparty       TEXT,
  reference_no       TEXT,
  jurisdiction       TEXT,
  signed_on          DATE,
  filed_on           DATE,
  effective_on       DATE,
  granted_on         DATE,
  expires_on         DATE,
  review_on          DATE,
  notice_days        INTEGER CHECK (notice_days IS NULL OR notice_days BETWEEN 0 AND 3650),
  details            JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_featured        BOOLEAN NOT NULL DEFAULT FALSE,
  featured_position  INTEGER,
  created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at        TIMESTAMPTZ,
  archived_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (folder_id, space_id) REFERENCES library_folders (id, space_id)
);
ALTER TABLE library_items ADD CONSTRAINT library_items_status_check
  CHECK (status IN ('DRAFT', 'CURRENT'));
ALTER TABLE library_items ADD CONSTRAINT library_items_source_sharing_check
  CHECK (source_sharing IN ('UNKNOWN', 'RESTRICTED', 'DOMAIN', 'ANYONE_WITH_LINK', 'PUBLIC'));
ALTER TABLE library_items ADD CONSTRAINT library_items_source_sharing_how_check
  CHECK (source_sharing_how IN ('PERSON', 'ADDRESS'));
CREATE INDEX IF NOT EXISTS library_items_place ON library_items (space_id, folder_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS library_items_expires ON library_items (expires_on) WHERE expires_on IS NOT NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS library_items_review ON library_items (review_on) WHERE review_on IS NOT NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS library_items_owner ON library_items (owner_user_id) WHERE archived_at IS NULL;

-- each version of a document; at most one is current (superseded_at IS NULL),
-- and a withdrawn version is never the current one
CREATE TABLE IF NOT EXISTS library_versions (
  id               SERIAL PRIMARY KEY,
  item_id          INTEGER NOT NULL REFERENCES library_items(id),
  version_no       INTEGER NOT NULL,
  label            TEXT,
  note             TEXT,
  url              TEXT,
  link_type        TEXT,             -- from shared/libraryLinks.js, worked out when saved
  match_key        TEXT,             -- e.g. 'google:<id>', to find the same file again
  file_id          INTEGER,          -- phase 2 adds its foreign key; phase 1's API never accepts it
  added_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_at    TIMESTAMPTZ,
  superseded_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  withdrawn_at     TIMESTAMPTZ,
  withdrawn_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  withdrawn_reason TEXT,
  UNIQUE (item_id, version_no),
  CHECK (url IS NOT NULL OR file_id IS NOT NULL),
  CHECK (withdrawn_at IS NULL OR superseded_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS library_versions_current ON library_versions (item_id) WHERE superseded_at IS NULL;
CREATE INDEX IF NOT EXISTS library_versions_match ON library_versions (match_key)
  WHERE match_key IS NOT NULL AND withdrawn_at IS NULL;

CREATE TABLE IF NOT EXISTS library_stars (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    INTEGER NOT NULL REFERENCES library_items(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_id)
);

-- one row per person, document and day: feeds that person's own Recent.
-- Rows older than 90 days are cleared by the nightly sweep.
CREATE TABLE IF NOT EXISTS library_opens (
  item_id  INTEGER NOT NULL REFERENCES library_items(id),
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day      DATE NOT NULL,
  opens    INTEGER NOT NULL DEFAULT 0,
  copies   INTEGER NOT NULL DEFAULT 0,
  first_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, user_id, day)
);
CREATE INDEX IF NOT EXISTS library_opens_person ON library_opens (user_id, last_at DESC);
CREATE INDEX IF NOT EXISTS library_opens_day ON library_opens (day);

-- "Recorded as sent by you. TaskFlow did not send anything."
CREATE TABLE IF NOT EXISTS library_share_claims (
  id         SERIAL PRIMARY KEY,
  item_id    INTEGER NOT NULL REFERENCES library_items(id),
  version_id INTEGER REFERENCES library_versions(id),
  channel    TEXT NOT NULL,
  recipient  TEXT,
  note       TEXT,
  shared_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  shared_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE library_share_claims ADD CONSTRAINT library_share_claims_channel_check
  CHECK (channel IN ('EMAIL', 'WHATSAPP', 'LINKEDIN', 'IN_PERSON', 'CALL', 'OTHER'));
CREATE INDEX IF NOT EXISTS library_share_claims_item ON library_share_claims (item_id, shared_at DESC);

-- what a space's managers should look at: access that changed from outside
-- the Library, the same file in a wider place, and (1b) reports from people
CREATE TABLE IF NOT EXISTS library_flags (
  id              SERIAL PRIMARY KEY,
  space_id        INTEGER NOT NULL REFERENCES library_spaces(id),
  folder_id       INTEGER REFERENCES library_folders(id),
  item_id         INTEGER REFERENCES library_items(id),
  other_item_id   INTEGER REFERENCES library_items(id),   -- the copy in a wider place
  kind            TEXT NOT NULL,
  subject_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason          TEXT,                                    -- a report's choice, checked in code
  note            TEXT,
  raised_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  raised_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ,
  resolved_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  resolution      TEXT
);
ALTER TABLE library_flags ADD CONSTRAINT library_flags_kind_check
  CHECK (kind IN ('ACCESS_GAINED_BY_DEPARTMENT', 'ACCESS_LOST_BY_DEPARTMENT', 'MEMBER_SWITCHED_OFF', 'MEMBER_ACCOUNT_RESET', 'SAME_FILE_WIDER', 'REPORTED'));
CREATE INDEX IF NOT EXISTS library_flags_open ON library_flags (space_id, raised_at DESC) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS library_flags_item ON library_flags (item_id) WHERE item_id IS NOT NULL;

-- the history. It only grows, so it holds plain ids and no foreign keys to
-- library rows; the actor column follows crm_audit_events. It never holds a
-- document's address or a place's name: names are looked up when it is read.
CREATE TABLE IF NOT EXISTS library_activity (
  id         BIGSERIAL PRIMARY KEY,
  space_id   INTEGER,
  folder_id  INTEGER,
  item_id    INTEGER,
  version_id INTEGER,
  actor_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  detail     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS library_activity_space ON library_activity (space_id, created_at DESC);
CREATE INDEX IF NOT EXISTS library_activity_item ON library_activity (item_id, created_at DESC);

CREATE TRIGGER library_activity_append_only
  BEFORE UPDATE OR DELETE ON library_activity
  FOR EACH ROW EXECUTE PROCEDURE taskflow_append_only();
```

Notes on the tables:

- **Tried on a scratch database.** This SQL, and the drafts for phases 2 and 3
  below, were applied to a throwaway database built from all 51 existing
  migration files, and the database was then removed. They run cleanly, and 33
  checks behaved as intended. Among them:
  - a department as manager is refused, and so is a second live grant for one
    person;
  - removing an empty department removes its grant with it;
  - a folder whose parent is in another space, a folder under itself, a
    document whose folder is in another space, and changing a document's space
    without its folder are all refused;
  - a second current version, a version with neither link nor file, and a
    withdrawn version that is still current are refused; withdrawing the
    current version and making the earlier one current works;
  - the history refuses changes and removal;
  - the phase 2 draft refuses a version pointing at a missing file and one file
    as two versions' copy; the phase 3 draft accepts `LIBRARY_ITEM` reminders
    and still accepts every older kind.

  The guard's rules were also run over the three files: no refused words, and
  all 18 lists of allowed values (10 of them in 051) are named constraints the
  guard follows.
- **What the guard does not see.** Its NOT NULL rule skips
  `ADD COLUMN IF NOT EXISTS`, the form phases 2 and 3 use. Every such column in
  the drafts has a default, and the build adds one assertion to
  `migrations.test.js` that checks this for files from 051 on, so no existing
  migration is judged again.
- **Nothing in the Library is removed at run time** except: a person's own
  star; and their own `library_opens` rows older than 90 days. Spaces,
  folders and documents are archived, grants ended with a reason, versions superseded or withdrawn. So library rows
  have plain foreign keys with no cascade, and nothing cascades into the
  append-only history.
- **The current version** is the one with `superseded_at IS NULL`. The unique
  index allows at most one per document. A new version is written in one
  transaction: the old one is superseded, then the new one is inserted.
- **Users** are switched off, never removed, so the `ON DELETE` choices on user
  columns are never exercised. **Departments** can be removed when empty; their
  grants go with them, which only narrows, and the grant's history row keeps
  the department's name.
- **More private folders take named people only**, so `library_folder_access`
  has no department column.
- **Plain `ADD CONSTRAINT` and `CREATE TRIGGER`** are enough: the runner
  records each file in `schema_migrations`, runs it once, in one transaction.
- **Search** splits what you type into words. Filler words (latest, current,
  new, final, the, our, a, of, for) are dropped while other words remain, and
  simple plurals are folded (MOUs → MOU, policies → policy). **Every remaining
  word must match** one of: title, tags, kind (with its search words), space
  name, folder path, other party, reference no., description. `ILIKE` is used,
  with `%` and `_` escaped. Matches in the title rank first, then kind, place
  and tags, then the rest; your stars, recent opens and Featured add weight.
  No `pg_trgm` is needed for thousands of documents.
- **Settings default** (services/settings.js): `library: { enabled: false }`.
  It holds no names.

## Phase 1 API (under `/api/taskflow/library`, signed in)

**The mount:** `router.use('/library', requireAttendance,
requireModule('library', 'The Library is switched off'),
requirePermission('library.view'), libraryRoutes)`. Without the new key, the
`requirePermission` step is left out.

- `requireAttendance` blocks only writes before check-in. The client keeps the
  Library behind the check-in screen like every work page (question 4).
- Any request for a hidden or missing id answers `404 { error: 'Not found' }`.
- Every list is one query with the visibility condition. Responses never carry
  a TaskFlow secret; the `url` in a row is the document's own address, and
  withdrawn versions' addresses appear only for managers.

**Overview and search**

- `GET /access` → `{ has_spaces, can_make_space, can_set_up, starters_left[] }`.
  `can_set_up` and `starters_left` are filled for super admins only.
- `GET /home` → `{ spaces[], starred[], recent[], new_in_spaces[], featured[], coming_up[] }`
  (the last three from 1b). Each space is `{ id, name, description, icon, color,
  audience, my_role, people_count|null, item_count, updated_at, archived }`.
- `GET /search?q=&space_id=&folder_id=&kind=&type=&status=&sharing=&owner_id=&tag=&has_date_within=&archived=0&sort=relevance|updated|title&limit=30&cursor=`
  → `{ folders[], items[], total, archived_hidden, next_cursor }`. A document
  row is `{ id, title, kind, status, space{ id, name }, folder{ id, name }|null,
  path[], version{ id, no, label, link_type, url, added_at }|null,
  owner{ id, full_name, avatar_color }|null, sharing{ value, how, by_name, at,
  wider, narrower }, next_date|null, tags[], starred, featured, archived,
  created_at, can{ edit, move, archive } }`.
- (1b) `POST /ask` `{ words }` → 204. A plain in-app notice to holders of
  `library.manage` (or super admins), with the words typed. It names no space.

**Spaces**

- `POST /spaces/starter` (super admins) `{ spaces[{ key, name? }] }` → `{ spaces[] }`.
  Creates the starters not yet made, with their folders, skips the others
  without a word, and adds the caller as Manages.
- `POST /spaces` (`library.manage`) `{ name, description?, icon?, color?, audience, everyone_can_add?, expected_sharing?, people[], departments[], folders_from_starter? }`
  → `{ space }`. The maker is added as Manages. A starter's folder list can be
  copied; the space gets no starter mark.
- `GET /spaces/:id` → `{ space, my_role, folders[], needs_look|null, can{ add, manage } }`.
- `PATCH /spaces/:id` (managers) `{ name?, description?, icon?, color?, position?, audience?, everyone_can_add?, expected_sharing?, source_url?, confirm_widen?, convert_departments? }`.
  Limited to Everyone needs `confirm_widen`. Restricted with department grants
  answers `409 { code: 'NAMED_PEOPLE_ONLY', departments[] }` unless
  `convert_departments: true`.
- `GET /spaces/:id/people` (anyone in it) → `{ audience, people[], departments[{ …, switched_off, people[] }], super_admins: n }`.
- `POST /spaces/:id/people/preview` (managers) → `{ adds, removes, sample_adds[], sample_removes[], documents, folders_for[{ user_id, folders[] }], can_be_reset_by: n }`.
- `PUT /spaces/:id/people` (managers) `{ people[{ user_id, role }], departments[{ department_id, role }], confirm_widen? }`.
  A department on a Restricted space answers 400. Ended grants keep their rows.
- `POST /spaces/:id/archive`; `POST /spaces/:id/restore` `{ confirm_widen? }` (managers).
- `GET /spaces/:id/activity?cursor=` (managers, super admins).
- `GET /spaces/:id/needs-look` (managers, super admins) → `{ flags[], reasons[] }`
  (`reasons` from 1b). `POST /flags/:id/resolve` `{ note? }`.

**Folders**

- `POST /folders` `{ space_id, parent_id?, name, description? }`: needs Can
  add; at most three levels.
- `PATCH /folders/:id`: `{ name?, description? }` for the space's managers and
  the folder's maker; `{ position?, parent_id?, confirm_widen? }` for managers,
  within the same space.
- (1b) `POST /folders/:id/people/preview`, then `PUT /folders/:id/people`
  `{ is_private, people[], confirm_widen? }` (managers).
- `POST /folders/:id/archive`, `POST /folders/:id/restore` `{ confirm_widen? }` (managers).

**Documents**

- `GET /items?space_id=&folder_id=&kind=&status=&sharing=&tag=&owner_id=&starred=&archived=0&sort=newest|title|date&limit=50&cursor=`
  → `{ items[], total, archived_hidden, next_cursor }`.
- `POST /items/check-url` `{ url, title?, space_id?, folder_id?, kind? }` →
  `{ link_type, label, clean_url, published, matches[], same_title[] }`. A POST,
  so pasted addresses stay out of server logs. It looks only in places you can
  see, and never at withdrawn versions.
- `GET /items/:id` → `{ item, versions[], claims[], people_summary{ audience, count }, can{ edit, add_version, fix, withdraw, move, archive, feature } }`.
- `POST /items` `{ space_id, folder_id?, title, kind, url, version_label?, version_note?, status?, owner_user_id?, source_sharing?, description?, tags?, counterparty?, reference_no?, jurisdiction?, signed_on?, filed_on?, effective_on?, granted_on?, expires_on?, review_on?, notice_days?, details?, confirm_duplicate? }`
  → `{ item }`, or `409 { code: 'ALREADY_HERE', matches[] }` without
  `confirm_duplicate`. The url must pass `assertUsableLink()`; the type, key
  and clean form come from `shared/libraryLinks.js`. `source_sharing` defaults
  to `UNKNOWN`. The owner must be someone who can see the place.
- `POST /items/bulk` `{ space_id, folder_id?, source_sharing?, rows[≤100]{ title, url, kind?, folder_id?, confirm_duplicate? } }`
  → `{ saved[{ row, item }], refused[{ row, error, matches? }] }`. Each row is
  checked as `POST /items` is.
- `PATCH /items/:id`: any field above except the place and the version.
- `PUT /items/:id/sharing` `{ source_sharing }`: records who said it and when.
- `POST /items/:id/versions` `{ url, label?, note?, expires_on? }` → `{ item }`.
- `PATCH /items/:id/versions/:versionId` `{ url?, label?, note? }` (Fix this
  link; the document's editors). Re-runs the link check, the detector and the
  duplicate check.
- `POST /items/:id/versions/:versionId/withdraw` `{ reason }` and
  `…/restore` (the space's managers, super admins).
- `POST /items/move/preview`, then `POST /items/move`
  `{ item_ids[≤100], space_id, folder_id?, confirm_widen? }` →
  `409 WIDENS_ACCESS` or `403 NEEDS_MANAGER` when it applies.
- `POST /items/archive` `{ item_ids[] }`; `POST /items/:id/restore`.
- `PUT /items/:id/star`, `DELETE /items/:id/star`.
- (1b) `PUT /items/:id/feature` (managers) `{ featured, position? }`.
- `POST /items/:id/used` `{ action: 'OPEN'|'COPY'|'EMAIL'|'SHARE' }` → 204,
  sent with `fetch(…, { keepalive: true })` so it survives the tab leaving.
- (1b) `GET /items/:id/claims`, `POST /items/:id/claims` `{ channel, recipient?, note?, version_id? }`.
- (1b) `POST /items/:id/report` `{ reason, note? }`.
- `GET /items/:id/activity`.

## Changes to existing code (additive only)

- **router.js:** the one mount line above.
- **services/settings.js:** `library: { enabled: false }` in `DEFAULT_SETTINGS`.
- **routes/workspace.js:** the `modules` schema and answer gain `library`.
- **routes/users.js:** one added line at each of these places, calling the
  library hooks: after the update in `PATCH /:id` (department or active
  changed; email or password changed by another person), after `POST /`, inside
  `issueAndSend()`, and beside both `onUserDeactivated()` calls. Their checks,
  answers and team audit rows are unchanged.
- **lib/permissions.js:** the new keys and their group, only if approved.
- **A nightly sweep** clears `library_opens` rows older than 90 days.
- **client:**
  - a lazy `/library/*` route in App.jsx;
  - in Layout.jsx: the NAV item after To-dos and its titles; the phone top-bar
    Library button; the Ctrl K finder. Both are hidden behind the check-in
    screen and shown only with `has_spaces` or `can_make_space`;
  - WorkspaceSettings.jsx: the card renamed **Modules**, the third switch, a
    label map for the toast, and "Turn on and set up";
  - ui.jsx: `folder`, `lock`, `star`, `globe` and `external` icons.
- **client/public/sw.js:** `/library` on the never-cached list.
- **Manifests:** a "Library" shortcut in client/public/manifest.webmanifest and
  in `manifest()` (services/branding.js).
- **tests/migrations.test.js:** one added assertion, for files from 051 on.
- **Docs:** `docs/LIBRARY.md`; a Library section in `docs/ACCESS.md`; every
  endpoint in `docs/API.md`; in `docs/DEPLOY.md`, suggested nginx lines that
  log `/api/taskflow/library/` without the query string (question 9).
- **Unchanged:** the CRM's resources, task attachments, `detectProvider`,
  reminders, the team audit, and every existing screen apart from the menu
  item, the top-bar button, the Workspace card and the finder. 1b's "Ask for
  it" adds one notice type and its bell label.

## Audit

| What | Where | Who reads it |
|---|---|---|
| A space made, renamed, archived or restored; its people and rules changed, with before, after and the number of people gained or lost | `library_activity` (append-only) | that space's managers, super admins |
| A folder made, renamed, moved, made more or less private, archived, restored | `library_activity` | the same |
| A document added (with its link type and host), edited (before and after for status, owner, dates and the sharing answer), moved (from, to, "widened"), new version, link fixed (old and new type and host), version withdrawn or restored, archived, restored | `library_activity` | the same; the document's owner for that document, while they can see it |
| Access changed from the Team page: department moves, switch-offs, password and email resets | `library_activity`, and `library_flags` for Needs a look | the space's managers, super admins |
| Needs a look items resolved, with the note | `library_activity` | the same |
| "I sent it" records | `library_share_claims` | see "Who may see what" |
| Each person's own opens and copies | `library_opens` | that person (Recent) |
| The Library switch | the existing `updated_by` on the setting. Settings changes have no audit row today (question 26) | — |

- **Every entry is written in the same transaction as the change.**
- **No addresses.** History records version ids, link types and hosts, never a
  full address, so a link pasted by mistake can be contained. For the same
  reason **Fix this link does not keep the wrong address**: keeping it would
  keep the mistake.
- **No hidden names.** History rows hold place ids. A place's name is shown
  only to a reader who can see that place now; otherwise it reads "a place you
  can't see". An entry about a document shows only to readers who can see that
  document now. The same rule applies to preview and 409 answers.
- "Add several" writes one entry per document, with a shared batch number.

## Tests

- **One access matrix**, built once: a super admin; an admin on no list; a
  manager; a member in Sales; a member elsewhere; a viewer; a switched-off
  person; an Adder; a document owner later removed from the space; and, if the
  key is approved, a member with `library.view` revoked. There is a space open
  to everyone, a limited space that takes departments, a Restricted space, and
  a more private folder. Every surface is checked for "can see" and "does not
  even learn it exists":
  - home, counts, search (a hidden folder's name never makes a result), the
    space and folder pages, the people list;
  - the document, its versions, Starred, Recent, New, Featured, Coming up,
    Needs a look, "already here", "archived not shown";
  - history, claims, and every write: 403 for visible but not allowed, 404 for
    hidden, with the same body as for an id never used;
  - the removed owner gets 404 on the document, its edit, history, versions and
    claims, and their Coming up is empty;
  - `GET /settings` holds no space or folder name; `GET /access` gives an
    admin no starter names.
- **Widening:** each widening endpoint answers 409 without `confirm_widen`; an
  Adder sending `confirm_widen` on a widening move gets 403; a non-manager
  moving or archiving a folder gets 403; restoring an archived space needs the
  confirmation; preview numbers equal what actually changes, counting effective
  access only; ended grants stop at once.
- **Departments and accounts:** a department grant on a Restricted space gets
  400; a manager changing their own department gains a space and a history row
  and Needs a look item appear; `POST /users` into Sales does the same;
  switching a person off and on again leaves them with 404 on the space and an
  "Add back" item; department access regained by switching back on is flagged;
  resetting the password of a member who can see a limited space raises
  `MEMBER_ACCOUNT_RESET`, and of someone who sees only open spaces raises
  nothing.
- **History:** a Marketing manager reading the history of a document moved in
  from Investors never sees "Investors"; no `library_activity` row holds
  "http".
- **Withdraw:** a withdrawn version's address appears in no answer to a
  non-manager (lists, search, the document, check-url, history, claims);
  withdrawing the current version makes the previous one current.
- **Versions:** exactly one current; the TaskFlow link opens it; stars, place
  and history follow the document.
- **Search:** "latest investor deck" finds "Pitch deck" in Investors › Pitch
  decks; "mous" finds MOUs; "sample agro mou" finds the MOU whose other party
  is Sample Agro; every word must match.
- **Add several:** fixtures for rich anchors, tab-separated rows, "Title -
  link" lines and bare links; 100 rows; per-row refusals and duplicates.
- **The same file in a wider place:** the item is raised, shown only to
  readers who can see the other copy, always to super admins, and the person
  saving is never told.
- **The link detector:** a table of addresses per type; `/u/1/` and
  `authuser` cleaned, `resourcekey` and `gid` kept; `rtpof` labels; edit, view
  and Drive links of one Google file share a key; YouTube keys; pages told
  apart by `?id=` stay apart; short links keep their case; refused addresses
  (`javascript:`, localhost, private ranges).
- **The migration:** `migrations.test.js` passes with 051 applied to a
  populated database, with every library CHECK followed by name and the new
  assertion; removing an empty department works while it holds library
  grants; the server refuses folder cycles.
- **No real email, WhatsApp or Chat:** `EMAIL_PROVIDER` unset (the `log`
  outbox) and the stub Chat transport. **No real names or contact data:**
  "Sample Agro", "Example Capital", "Ana", "Sam", "Priya", "Ravi", "Meera", and
  `example.com` addresses.

## Checked by hand during the build

These come from general knowledge, not from tests, so they are tried once and
the app's words are tuned to the result:

1. **Gmail** (the owner, in the company's Gmail, on the web and on a phone):
   for a Google Slides link and a Canva link, paste each of a bare address,
   **Copy link** and **Copy for email**, send to an outside address, and note
   whether a chip shows and whether Gmail offers to share on send. The default
   for Copy link follows the result.
2. **Open in Gmail** with `authuser=` on desktop, and **Email** (`mailto:`) on
   an Android phone: do subject and body arrive?
3. **The Google variants** (`/present`, `/copy`, `/export`, Drive `/preview`
   and `uc?export=download`) on a Doc, a Sheet, a Slides deck and a Drive PDF,
   with and without `resourcekey`.
4. **Canva edit and view links:** is a view address made from an edit link
   accepted? If not, only the note is shown.
5. **The company's Android app:** does rich-text copy work, and does Share fall
   back to copy?
6. *Phase 2:* the WhatsApp preview card of an outside link; the "Continue"
   page.

## Not in this build

- **The CRM library is not changed.**
- **No sending.** TaskFlow sends no email or WhatsApp to outside people, and
  makes no Gmail draft with an attachment. Putting a real attachment into a
  Gmail draft would need access to every person's mailbox.
- **No change to sharing elsewhere**, and nothing fetches a pasted address to
  read its title (that would be TaskFlow's first server request to an address
  a person typed, and would need its own guard).
- **No deleting for good.** Archiving, withdrawing and ending only.
- **No per-document access lists.** To limit one document, put it in a more
  private folder.
- **Nothing existing changes** beyond the items under "Changes to existing
  code".

## The CRM's Links tab stays as it is

The organization page's **Links** tab (`crm_resources` and its global shelves)
is not changed, moved or merged. The Library does not reuse its tables: they
sit behind `crm.view` and the CRM switch, and viewers hold `crm.view`; their
`is_restricted` flag filters a list but does not control access; and moving
their rows would change who can see them.

**Pre-existing gaps found while planning** (read in the code, not tested on a
running server). Fixing them tightens existing access, so each waits for the
owner's word as its own change, with tests:

1. `POST /resources/:id/pin` checks neither ownership nor restriction, and
   returns the whole row, address included. Any `crm.view` holder, viewers
   included, can read a restricted resource's address by its number, and pin
   or unpin anything (one pin shared by everyone).
2. `GET /resources/:id/shares` and `GET /resources/shares/account/:accountId`
   (which returns `url`) check neither `is_restricted` nor the CRM's record
   visibility.
3. `GET /resources?account_id=N` checks that the organization exists, not
   `assertVisible` as accounts.js does.
4. Restricted global items referenced on an organization are not filtered out
   of its list, and folder counts include restricted rows.
5. `DELETE /resources/:id/reference/:accountId` needs only `crm.view`.

## How the owner's standing rules are kept

| Rule | How |
|---|---|
| The existing database, data, relationships and app stay safe | New tables only in phase 1. Later phases add defaulted or nullable columns to library tables and widen one CHECK, keeping every value. No existing row is touched. Removing an empty department keeps working. The users routes gain calls that only write library rows |
| Additive migrations | 051 has no refused words, no column added to an existing table, and named CHECKs the guard follows; it ran on a scratch copy of every existing migration |
| Nothing silently reinterpreted | The CRM library keeps its meaning. Task attachments keep `detectProvider()` and their stored values. Recent is recorded as "only you read it", and phase 3's "Who opened it" would count only opens recorded after it is switched on |
| Never widen who sees existing data | The Library holds only what people put in it. Later, records linked to a document are shown only to people who can already see them |
| No change to existing roles or permissions | Three new keys, named below, for approval, or the version with none. No existing key or role list changes unless approved |
| No secrets in the repo; tokens never returned | Phase 1 has no tokens. Phase 2's outside-link secrets are random, stored as SHA-256, shown once at creation (question 15); passcodes are scrypt hashes; the cookie key is derived from the existing server secret |
| No real email, WhatsApp or Chat in tests | The `log` email provider, the stub Chat transport |
| Customer-facing assets stay Soil Doctor; staff emails are TaskFlow's | The outside page's brand is chosen per space, Soil Doctor for customer-facing spaces. Staff notices stay TaskFlow's |
| No real names or contact data | Made-up people and organizations throughout. The starter list holds space and folder names only |

## Later phases

Phases 2 to 4 (outside links and files, the library where the work is, and
around the edges) are outlined in `docs/LIBRARY_LATER.md`, with the tried
draft SQL for phases 2 and 3.

## How this plan was put together

Version 1 combined two independent designs: **Delight** (everyday use) as the
base, with **Trust**'s access and outside-sharing safeguards grafted in.
Version 2 answers two reviews of version 1, both checked against the code.

From the **safety review**: department grants that anyone with `user.edit`
could widen unrecorded; grants coming back when a person is switched on again;
password resets that let admins and managers sign in as someone on a list;
widening moves by people who are not managers; place names leaking through
history; owner and creator rights read as if they granted access; no way to
contain a wrong link; and, for phase 2, files reachable by id across spaces and
outside links outliving their maker's access. All of these are now answered.

From the **feasibility review**: phones had no way in (there is no "More"
menu); search could not find "latest investor deck"; there was no way to bring
in existing links; Copy link wrote rich text where a bare address works best in
Gmail; phase 2's Open button would have been refused by the page's own rules;
and phase 1 was too big, so it is now 1a and 1b.

Where this plan answers a point differently from the change a review proposed:

1. **More private folders take named people only, everywhere**, not only in
   Restricted spaces. It is a simpler rule, and no department move can open a
   private folder.
2. **Fix this link keeps no copy of the wrong address**, where the review asked
   for old and new in the history. An address in an append-only history could
   never be removed, and a wrong paste is often exactly what must not be kept.
   History keeps the type and host.
3. **Outside pages open the original through a "Continue" page**, not a wider
   `form-action`, because Google and Canva redirect on to sign-in hosts that a
   wider `form-action` would still block.
4. **Add several writes one history entry per document**, with a batch number,
   so each document's own history is complete.
5. **Reports and flags share one table**, `library_flags`, instead of a
   separate `library_reports`.
6. **A grant to a switched-off department keeps working** for people still in
   it, because switching a department off moves nobody; it is labelled and
   listed.
7. **Search stays a GET**, like every TaskFlow search, with an nginx log line
   that drops query strings; the address check, which carries document
   addresses, becomes a POST.
8. **Phases 2 to 4 moved to `docs/LIBRARY_LATER.md`** when phase 1 was
   adopted (17 December 2026). They were kept here, condensed, while this was
   one plan.

## New permission keys for the owner to approve

| Key | What it allows (the Team page words) | Default roles | Phase |
|---|---|---|---|
| `library.view` | Use the company library: the spaces open to everyone, and any they are added to | super_admin, admin, manager, member, viewer | 1 |
| `library.manage` | Make library spaces and look after the ones they manage. It never opens a space they are not on | super_admin, admin | 1 |
| `library.share.outside` | Make links that people outside the company can open, where the space allows it | super_admin, admin; anyone else only as an extra permission on their Team page | 2 |

- **What changes for existing roles:** only these keys are added, and only if
  approved. No existing key is changed, and no role gains or loses anything
  outside the Library. Adding `library.view` to the manager, member and viewer
  lists is the one change to those roles, and it only gates the new module.
- **Admins get every new key automatically**, because the admin role is every
  key except `SUPER_ADMIN_ONLY`. Keeping a key from admins would mean putting
  it on that list, which also stops admins handing it out; not recommended.
- Each key goes in a new **Company library** group in `PERMISSION_GROUPS`, so
  it appears on the Team page with no client change (permissionGroups.test.js
  needs every key in exactly one group). Keys need no migration.
- **No permission key opens a limited space.** Only the space's own list and
  the super admin role do.
- **With no new key at all**, the plan still works: every active person can
  use the Library; holders of `settings.manage` make spaces; outside links
  follow the space's own rule alone; nobody can be kept out of open spaces one
  by one.
- **Why not reuse `crm.*`:** it would give library powers to everyone with CRM
  access, viewers included, and hide the library whenever the CRM is off.

## Left for the owner to decide

**Before phase 1** (answered 17 December 2026: the owner approved the
recommended answer to each of 1 to 9)

1. **The keys.** Approve `library.view` (all five roles) and `library.manage`
   (super admins and admins), or run without new keys? *Recommended:* approve
   both.
2. **Admins and limited spaces.** Should admins always see every space, as
   super admins do? *Recommended:* no. Accept that, because admins can reset
   most people's passwords, keeping a space from admins can be detected and
   flagged, not prevented.
3. **Viewers.** Should viewers see the spaces open to everyone, such as
   Marketing and Policies? *Recommended:* yes.
4. **Check-in.** Keep the Library behind the check-in screen, like every work
   page? *Recommended:* yes for now. If links are needed before check-in,
   reading and copying can be opened later; `POST /items/:id/used` and the star
   routes would then be mounted before the check-in rule, so Recent and stars
   keep working.
5. **Starter spaces.** Which of the 13 to create, under which names?
   *Recommended:* all 13 as listed; add people from each space afterwards.
   Personnel files stay out.
6. **Department grants.** Allow departments only in spaces that do not expect
   Restricted, with every move that changes access flagged? *Recommended:* yes.
7. **Switched-off people.** End their library grants when they are switched
   off, and restore nothing when they come back? *Recommended:* yes.
8. **Recent.** Record, per person and day, which documents a person opened or
   copied, read only by them and kept 90 days? *Recommended:* yes.
9. **Logs.** Add the suggested nginx lines that keep the Library's search words
   out of the access log? *Recommended:* yes.

**Before phase 2**

10. **`library.share.outside`.** Who holds it by default? *Recommended:* super
    admins and admins; give it to named people in marketing or sales as an
    extra permission.
11. **Files at all.** Should TaskFlow hold file bytes, or links only?
    *Decided on 18 December 2026: links only.* TaskFlow keeps no files and no
    PDF copies; documents are links to Google Drive, Canva or any other place
    they can be opened from later. Questions 12 and 13 fall away with it.
12. **File size.** Decks exported from Canva or PowerPoint with photos are
    often 20 to 60 MB (a general estimate, not measured here). Raise the limit
    to 50 MB on the library's upload address only, or keep 15 MB and ask
    people to export a smaller PDF? *Recommended:* 50 MB on that one address,
    2 GB in all to start.
13. **A virus scanner.** None is installed. Add ClamAV before files can go
    outside? *Recommended:* yes.
14. **The outside page.** Its brand per space, the company name and logo,
    whether the sender's name shows, and its host? *Recommended:* Soil Doctor
    for customer-facing spaces and a plain company page for the rest; show the
    sender's first name; a neutral, cookie-free host on the company domain
    (for example docs.ekosight.com), so outsiders never see "taskflow". That
    is a DNS and nginx change.
15. **Shown once.** An outside link and its passcode appear only in the answer
    that makes them, and are stored only as hashes. Is that acceptable under
    "tokens never returned by an API"? *Recommended:* yes. Without it, links
    could not be copied at all.
16. **End dates.** Every outside link ends, 90 days at most? *Recommended:*
    yes, marketing included.
17. **The email check.** Keep it as "a check, not proof", with no emailed
    codes? *Recommended:* yes.
18. **Keeping outside records.** Clear matched email addresses, and blank
    labels and allowed addresses on ended links, after 12 months?
    *Recommended:* yes.
19. **When the maker can no longer share.** Links stop working once their
    maker is switched off, loses the key, or can no longer see the document,
    and the space's managers see them listed to make again? *Recommended:*
    yes.
20. **Switching the Library off** stops every outside link? *Recommended:* yes.

**Later**

21. **Titles in Chat and email** for limited places stay out (phase 3)?
    *Recommended:* yes.
22. **"Who opened it"** for the space's managers in limited places, counting
    only opens after it is switched on? *Recommended:* not now.
23. **The Google side** (phase 4): the Picker, oEmbed title lookups, or the
    Drive check? *Recommended:* the Picker first; oEmbed only with approval;
    the Drive check only after the Workspace admin reviews the Shared Drive's
    outside-member setting.
24. **The CRM library.** Leave it as it is, and fix the five gaps as their own
    change? *Recommended:* leave it; fix gaps 1 and 2 first.
25. **Deleting for good.** Should anyone ever remove a document or file for
    good? *Recommended:* no; withdraw and archive only.
26. **An audit row** when the Library switch or its limits change?
    *Recommended:* yes, as a small change of its own.

## Phase 1 (build list) and Later

**Phase 1a** (the owner's five asks, with every safeguard)

1. Migration `051_company_library.sql` as above, with every phase 1 column,
   including those only 1b's screens use; the added `migrations.test.js`
   assertion.
2. `shared/libraryLinks.js` (detector, match keys, clean form),
   `shared/libraryKinds.js` (kinds, labels, search words),
   `shared/libraryStarter.js`.
3. `services/library/access.js`: `libraryScope`, `visible*`, `can*`,
   effective-access counts, widening and manager checks, names looked up
   through visibility.
4. `services/library/hooks.js` and the added lines in routes/users.js
   (department and active changes, new people, switch-offs, resets).
5. `routes/library.js`: access, home (spaces, starred, recent), word search;
   spaces (starter, create, read, change, people, preview, archive, restore,
   history, Needs a look flags); folders (create, rename, move, archive,
   restore); documents (list, check-url, read, add, add several, edit,
   sharing, new version, fix, withdraw, move one or several, archive,
   restore, star, used, history).
6. The Library switch: settings default, the workspace route, the **Modules**
   card, "Turn on and set up".
7. Client: menu item, phone top-bar button and Ctrl K (only with
   `has_spaces` or `can_make_space`, hidden behind check-in); home; space and
   folder pages with select-several; the document panel; Add and Add several;
   Move; Space settings with people pickers and the department and reset
   wording; the set-up checklist; Needs a look (flags); Copy link, Copy for
   email (one or several), Gmail, Email, WhatsApp, Share; the two locks with
   chips and short copy messages.
8. sw.js never-cache entry, manifest shortcuts, the five icons.
9. The tests above; `docs/LIBRARY.md`, `docs/ACCESS.md`, `docs/API.md`, the
   DEPLOY.md log lines.
10. Hand checks 1 to 5.

**Phase 1b** (no new table)

1. More private folders: named lists, preview, effective list.
2. Per-kind fields and dates, the worked-out notice date, Coming up.
3. Featured; New in your spaces; Also in Drive links.
4. Needs a look's worked-out reasons; Report a problem.
5. Place and kind suggestions from title words.
6. The Google link variants.
7. "Did you send it? Record it" and Sent (recorded), with recipients shown only
   to the recorder, the owner and managers.
8. Ask for it (one in-app notice type).

**Later**

- **Phase 2:** outside links to a recognised provider's original, after
  answers 10 and 14 to 20. No files are kept in TaskFlow (decided 18 December
  2026).
- **Phase 3:** reminders for dates, key dates, the Dates view, links to
  records, Send to a colleague, Check-ups.
- **Phase 4:** sharing into the Library from Android, Also linked from,
  Collections, previews, and knowing the Google side.
- **Separately, on the owner's word:** the five CRM link-library gaps; an audit
  row for settings changes.
