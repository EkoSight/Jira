# Roles and access

Highest first:

| Role | Who | What they can do |
|---|---|---|
| **Super admin** | The founders | Everything, always. No permission can be taken away from them, so they can never be locked out. Outside daily work tracking (see below). |
| **Admin** | Runs TaskFlow day to day | Everything except the powers kept for super admins. Can manage anyone below admin. |
| Manager | Runs a team | Assigns work, adds people, waives black marks, approves leave for their teams |
| Member | Everyone else | Works on their own cards |
| Viewer | Read only | |

Extra permissions can still be given to, or taken from, one person on the Team
page. A super admin can do this for an admin too.

## Giving one person access to one feature

**Team → the person → Edit → Permissions** shows the permissions grouped by
area of work, so access to one feature can be given without reading every
permission or changing the person's department:

| Area | What it covers |
|---|---|
| Tasks and projects | Seeing, creating, assigning and editing task cards; projects |
| Team and access (HR) | Team members, accounts, roles, permissions, departments |
| Attendance, leave and holidays (HR) | Other people's attendance, corrections, leave, holidays, the policy |
| Daily standup | The daily plan review and its set-up |
| Payroll (finance) | Salary estimates and payroll months |
| Sales CRM (sales) | Leads, customers, deals, calls, imports, exports, CRM settings |
| Email marketing (marketing) | Contacts, audiences, campaigns, approvals, sending |
| Goals | Objectives and key results |
| Black marks and recognition | Black marks and their rules, kudos, performer of the month |
| Company library | Using the company library and making its spaces |
| Settings, reports and requests (admin) | System settings, board columns, dashboards, notes, feature requests |

- Each area shows how many of its permissions are on, and has **All on** and
  **All off**. All on turns on only what you may give.
- **Find a permission** searches the words and the key ("assign", "leave",
  "export").
- The ones that come with the person's role are highlighted.

The grouping changes nothing any role or person may do. It is in
`server/src/lib/permissions.js` (`PERMISSION_GROUPS`); a test checks that
every permission is in exactly one area.

### Different from the role

A person's access is their role's permissions, plus any **added** to them,
minus any **taken away**. These changes stay when the role changes: a
permission taken away from someone as a member is still taken away after they
are made a manager.

- **The Edit dialog** says so at the top of Permissions: "Different from the
  manager role: Taken away …, Added …". When you change the role, it adds
  that these changes carry over. **Use the role's defaults** clears them.
- **The Team list** marks people whose access differs from their role, for
  example "−1 access".

### When a change reaches the person

The server applies a new role or permission to the person's next action at
once. Their app, open on a computer or installed on a phone, used to keep
the access it loaded when it opened until it was restarted. It now checks
again when it comes back into view and every three minutes. It then reloads
the team list, so for example the task owner list fills in without signing
out.

### "I can't choose a task owner"

The task owner list offers everyone to people with **Assign / reassign task
cards** (`task.assign`, which members and managers have). Without it, people
can choose only themselves. The list itself needs **View team members**
(`user.view`, which every role has). The dialog now says which is missing,
and always offers the person themselves. To fix it for someone:

1. **Team → the person → Edit → Permissions**. Look at the box at the top for
   "Taken away: Assign / reassign task cards" or "View team members". Press
   **Use the role's defaults**, or tick it again, and save.
2. Ask them to switch back to TaskFlow, or reload it. The change reaches them
   within a few minutes anyway.

## Kept for super admins

An admin does not have these:

- **Approve and lock payroll months** (`payroll.approve`)
- **Reopen a locked payroll month** (`payroll.reopen`)
- **Record and change salary amounts** (`payroll.salary.edit`)

Only a super admin can hand any of them to a named person, for example to
someone in accounts. It is done on the Team page, as an extra permission, and
the change is recorded.

The list is in `server/src/lib/permissions.js` (`SUPER_ADMIN_ONLY`). Moving a
power on or off the list is a one-line change.

## Who may change whose account

- **Account changes need a higher role.** Changing someone's role or
  permissions, their sign-in email or password, or switching them off is only
  for someone ranked above them. A super admin may do all of this for anyone,
  including the other super admin. One result: a manager can no longer reset
  an admin's password.
- **Only super admins create admins.** Only a super admin can make someone an
  admin or a super admin.
- **A super admin's record is closed to admins.** An admin cannot change it at
  all, not even the job title.
- **Nobody changes their own role or permissions.** Ask another administrator.
- **There is always someone in charge.** At least one active super admin and
  one active administrator always remain.
- **Every change is recorded.** Changes to role, permissions or active status
  go to the audit trail, with who made them, before and after.

## Passwords and account emails

The full rules are in `docs/ACCOUNT_EMAILS.md`. In short:

- **Who may send.** Emailing someone their sign-in details, resetting their
  password and "Resend sign-in details" follow the same rule as any account
  change: only for someone below you (a super admin: anyone).
- **Temporary passwords.** They are issued by TaskFlow, 14 characters, and
  work for 24 hours (Settings → Email). They work once: choosing your own ends
  them. A password an administrator typed is never emailed.
- **"Forgot password?"** never changes the current password, so a request
  from someone else cannot lock anyone out. It never says whether an account
  exists, and it sends nothing to deactivated or super admin accounts.
- **Failed sign-ins.** After 10 in 15 minutes for one email, sign-in waits.
  The answer is the same whether or not the account exists.
- **Where a password never appears:** server logs, the audit trail, the
  account email record, an answer once it has been emailed, or the browser's
  storage.

## Super admins and daily work

Super admins are not part of daily work tracking:

- **Attendance:** they are never asked to check in. Nothing in TaskFlow is
  blocked for them, and check-in and check-out are refused, so no attendance
  record is ever made for them.
- **Reminders:** no check-in or check-out reminders, by app or by Chat.
- **Team views:** they are not listed in team attendance, the review queue or
  the attendance export.
- **Payroll:** there is no attendance-based payroll month for them. Each payroll
  month lists them as left out, with the reason, so nobody disappears silently.
- **Daily standup:** they are never expected and never chased. They can still
  post one, and can be the people unresolved standups go to.
- **Holidays:** they are still told about holidays. A holiday's attendance
  impact leaves them out.

Everything else is unchanged: tasks and black marks, leave approvals, reports
and settings.

## Making the founders super admins

There are two ways. No person is named in the code either way.

**In the app (no server access needed).** While there is no super admin at
all, every admin sees a card on the Dashboard and under **Settings → My
account**: "There is no super admin yet". A founder enters their own password
and clicks **Make me a super admin**.

- It takes effect at once, in the same session.
- Every other admin is notified, and the change goes to the audit trail.
- It works only once: as soon as anyone is a super admin, the card is gone.
- That first founder then makes the other founder a super admin on the
  **Team** page: Edit → Role → Super admin.
- Before super admins existed, every admin already had every power, so the
  card gives an admin nothing they could not already do. Founders should claim
  it straight after the update.

**On the server.** Use the founders' sign-in emails:

```
npm run access:super-admin                                   # list admins and super admins
npm run access:super-admin -- --grant <email> <email>        # make these accounts super admins
npm run access:super-admin -- --revoke <email>               # back to admin
```

- Run it after the migration that adds the role (`npm run migrate`).
- Each account must already exist and be active. If any email is unknown or
  switched off, nothing changes.
- Running it again changes nothing.
- The people changed are signed out once, so their new role takes effect at
  their next sign-in.
- Each change goes to the audit trail as made from the command line.

After that, a super admin can make or unmake super admins on the Team page.

**Until one of these is done, nobody can approve payroll.** Every admin loses
the kept powers when this release is deployed. `npm run doctor` warns while no
super admin exists.

## WhatsApp chat sync

No new permission; chat sync uses the Sales CRM ones (`docs/WHATSAPP_CHAT_SYNC.md`):

| Who | May |
|---|---|
| `crm.settings` | Switch chat sync on and off; the staff policy, keep-for time and personal numbers; add, hand over, pause and remove staff numbers; the official route and the history import; the company do-not-sync list |
| `crm.view` | My WhatsApp: switch their own number on (after ticking the policy), pause, withdraw, their own do-not-sync list, remove chats attributed to them, chats to link. Works without checking in for the day |
| `crm.activity.log` and able to work the lead | Bring a chat file into the lead; link a chat with no number to a lead or contact they can see |
| Reading the words | The salesperson the message is attributed to; the record's owner; `crm.view.team` for their departments; `crm.view.all` or the admin role. Anyone else who can open the lead sees who, which number, how many and when |
| The admin role | Erase a lead's or a contact's synced chats (with a reason); see personal numbers in full |

Every read of someone else's chats is recorded in the audit log.

## Team work

No new permission; My tasks → Team tasks and Managers use the existing ones
(`docs/TEAM_WORK_PLAN.md`). Every card shown is one the person could already
open on the Board, and every figure one they could already read elsewhere.

| Who | May |
|---|---|
| `user.view` | Use Team work at all (every `/team-work` route checks it) |
| `user.view` and people in an option | Team tasks with their own people: their direct reports, the members of the open projects they lead (Projects on), the people on their open goals (Goals on and `okr.view`), the people in the departments they manage. Only cards they can open, counted as "cards you can open" |
| `task.view.all` | The Everyone option (every active person), and every card in the counts |
| `report.view` | Other people's done and on-time figures and this month's review standing; the Managers tab, and opening the page of anyone listed on it |
| Everyone using it | Their own figures and review; their own reporting line (who they report to, who reports to them); the load meter of anyone shown (already open to everyone) |
| `attendance.policy`, `attendance.all` or `payroll.view` | Everyone's reporting lines: "Reports to", direct reports, the Managers tab's people, and the owner's-manager part of "Waiting for their answer". Without them these are left out, never shown as "nobody" |
| `attendance.policy` | Other people's "Who sees whom" department grants (without it, managing a department means the manager role in one's own department, as the Team page shows); changing "Reports to" from a person's page, through `PUT /attendance/profiles/:userId` |
| `task.create`, plus `task.assign` for someone else | Give a person a card |
| `task.assign` | Hand a card over (unchanged server rules) |
| Edit rights on the card (`can_edit`) | Move it to another status |

## Company library

Two permissions (`docs/LIBRARY_PLAN.md`), in the **Company library** area of
the Team page:

| Permission | Key | Comes with |
|---|---|---|
| Use the company library | `library.view` | Every role: super admin, admin, manager, member, viewer |
| Make library spaces and look after the ones they manage | `library.manage` | Super admin and admin |

No permission opens a limited space. Who sees what is set space by space:

| Who | May |
|---|---|
| Anyone with `library.view`, while the Library is switched on | Use the Library; see every space open to everyone, viewers included; their own stars and Recent (nobody else sees a person's Recent) |
| The people on a limited space's list, by name or through their department | See that space, its name, its count and what is in it. Nobody else learns that it exists, admins included |
| Can add, or everyone in a space with "Everyone can add" on | Add documents and folders (folders go three levels deep at most) |
| The space's managers (Manages) | Change its name and rules, its people, archive and restore it; move, archive and restore folders; its history and Needs a look. They see archived and more private folders in it |
| The person who made a folder | Rename it |
| `library.manage` | Make a space; they become its first manager. It never opens a space they are not on |
| Super admins | See and manage every space; set up the starter spaces |
| `settings.manage` | Switch the Library on and off (Settings → Workspace). The setting holds no space or document names |

The rules every answer follows:

- A space or folder the person cannot see answers exactly as one that never
  existed: "Not found". No count, search result, history line or warning
  gives it away. History names a place only when the reader can see it, and
  otherwise says "a place you can't see".
- A space that expects Restricted, and every more private folder, takes named
  people only. The server refuses a department there.
- A change that lets more people see something says how many and asks to
  confirm before it saves.

**The honest limits.** Admins see a limited space only when they are on its
list, but this can be detected, not prevented:

- An admin can reset the password of anyone below them, and a manager can do
  so for members and viewers. When someone else resets the password or
  changes the sign-in email of a person who can see a limited space, that
  space's history records it and its managers and the super admins see it
  under **Needs a look**.
- Anyone with `user.edit` can move people between departments, their own
  included, and `user.create` can add new people straight into one. When a
  move or a new person changes who can see a limited space, the space records
  who moved whom and from where, and a department grant shows it under
  **Needs a look**.
- Switching someone off ends every library grant they hold by name, recorded
  with who did it. Switching them back on restores nothing: the space shows
  that their access was ended, with **Add back**. A department grant keeps
  working for the people still in that department.
- Library access changes are not written to the HR audit (`attendance_audit`),
  whose readers would otherwise see the names of spaces they are not in. The
  Library keeps its own history, which cannot be changed or removed and never
  stores a web address.

### More private folders

A space's managers (and super admins) can make a folder **more private**: it
then has its own list of named people, picked from those who can see the
space. Who sees it and what is in it:

| Who | Sees a more private folder |
|---|---|
| People on its list who can see the space, and who are on the list of every more private folder above it | Yes |
| The space's managers, super admins | Yes, always |
| Anyone else in the space, Can add included | No: it is not in the space's folders, its counts, search, Starred, Recent or Needs a look, and its documents answer "Not found" |

- Named people only, never a department, so no department move ever opens
  one. Someone not in the space, switched off, or not on the list of a more
  private folder above is refused with the reason.
- Making a folder more private, or taking someone off its list, only narrows
  and saves at once, saying who loses access. Turning it off or adding someone
  shows who would gain and how many documents, and asks to confirm.
- Its people page shows everyone who can see it by name ("Also visible to the
  space's managers: …"); only the managers see and change its own list.
- Taken off a list, or switched off, a person's row is ended, not deleted, and
  the history keeps who did it (by id). Switched back on, or added to the
  space again, they do not get the folder back until a manager adds them.

### Who reads what someone recorded as sent

"Sent (recorded)" is a person's own note that they sent a document (by email,
WhatsApp, LinkedIn, in person, a call, another way). TaskFlow sends nothing.

| Who | Reads |
|---|---|
| Anyone who can see the document | That it was sent, how, by whom, when and which version |
| The person who recorded it, the document's owner, the space's managers and super admins | Also who it went to and the note |

The Library's history keeps the way it was sent only, never who it went to or
the note.

### Reports and Needs a look

Anyone who can see a document can **report a problem** ("Doesn't open", "Asks
for access", "Out of date", "Wrong place", with a short note). Only the
space's managers and super admins see reports, with who reported and the
note, under **Needs a look**, with the reasons TaskFlow works out itself
(sharing wider at Google than the space expects, past its end date, an owner
switched off or no longer able to see it, an old draft, a switched-off
department). Needs a look only ever names documents the reader can see.

### Who hears "Ask for it"

When a search finds nothing, **Ask for it** sends a plain notice in TaskFlow
("Ana Example is looking for a document", with the words typed) to every
active person who holds **Make library spaces** (`library.manage`) and can use
the Library, and to the super admins. Nobody else hears it, and the asker
never hears their own. It names no space and nothing about what the asker
could not see. It stays in the app: it is never sent to Google Chat or by
email. Five an hour per person.

### The library where the work is (phase 3)

No new permission. Everything here starts from who can see the document, and
for records elsewhere in TaskFlow from that record's own rule. Nothing here
lets anyone see anything they could not see before.

| Who | May |
|---|---|
| Anyone who can see a document | See its key dates and their notes; follow its dates (for themselves only); set their own Remind me on it; see the records it is linked to that they can also see; link it to a record they can see; send it to a colleague who can see it |
| The document's owner, the person who added it, the space's managers and super admins | Add, change, mark done and remove key dates (patents and trademarks); unlink any link on it |
| The person who made a link | Unlink it |
| The space's managers and super admins | Check-ups for the spaces they manage (nothing for other spaces) |
| `settings.manage` | Switch the Library's date reminders Off, Test mode or Live (Settings → Workspace → Library reminders) |

- **Dates view.** Only documents the reader can see, in places that are not
  archived. A task or to-do made from a date in a limited place has a general
  title ("Renewal due: see Library"), because everyone who can see a task
  reads its title; it links to the document, which opens only for its own
  people.
- **Where it's used** shows a link only to people who can see both the
  document and the record. A record or document they cannot see is left out,
  never counted, and asking for it answers "Not found".
- **Send to a colleague** lists, and accepts, only people who can see the
  document now. The notice stays in the bell (never Chat, never email), and
  the bell checks again when it is read: someone who lost access since reads
  "This item is not available to you".
- **Reminders for dates** go to the owner and followers only while they can
  see the document, checked when planned and again just before each send
  (`canSeeRecord(user, 'LIBRARY_ITEM', id)`). Following a document gives no
  access. For a document in a limited place, Chat and email leave out its
  title and any key date note; the bell, which checks access when read, shows
  them. No bell notice about a library document is relayed to Chat by the
  alert relay (`neverRelayed`), so the only Chat words are the ones without the
  title. The reminders start in Test mode with nobody to receive them.
- The Library's history keeps ids and codes for these (`KEY_DATE_*`,
  `RECORD_LINKED`, `RECORD_UNLINKED`, `ITEM_SENT` with the people's ids), never
  a note, an address or a place's name.

### Collections and Also linked from (phase 4)

No new permission. A collection belongs to one space for good, so the people
who can see it are the space's people; inside it, each person sees only the
documents they can see where those documents sit. Also linked from shows a
record only to people who can see that record by its own module's rule.

| Who | May |
|---|---|
| Anyone who can see the space | See its collections that are not archived; open one; Copy for email, Copy links and Share… the documents in it they can see |
| Can add in the space (or everyone, with "Everyone can add" on) | Make a collection there. Its maker may rename it, change its description, add documents, take them out, reorder them and archive it while they can still add in the space |
| The space's managers and super admins | All of that for every collection in the space; see archived collections and restore them |
| Anyone who can see a document | See Also linked from on it: the records that hold the same file in a link column, each only if they can see that record |

- **A document they cannot see is not there for them.** A document in a more
  private folder, an archived one (counted in "archived documents not shown" only for
  those who could otherwise see it) or one moved to another space since is
  left out of the list, the count on the collection's card, search and the
  limit of 100. Asking to take it out answers "Not found". Reordering lists
  only what the caller sees; the documents they cannot see keep their places,
  so a reorder never tells anyone they exist.
- **Only documents of its own space.** A document is added only if the caller
  can see it and it sits in the collection's space; any other answers "Not
  found" (hidden) or "A collection holds documents from its own space only".
  A collection never lets anyone see a document they could not see before.
- **An archived collection** is seen only by the space's managers and super
  admins. Its maker who is not a manager no longer sees it once archived.
- **Copy for email, Copy links and Share…** copy or hand over only what is on
  the reader's screen. TaskFlow sends nothing; the Share… choices open the
  person's own mail or WhatsApp with the text filled in. When any of them sits
  in a limited place, the Share… window says so above its choices.
- **Also linked from** reads the link columns of tasks (attachments, outcome
  evidence), accounts (their links, restricted ones only with
  `crm.manage.any`), deals and applications (agreement, proposals, orders,
  invoices, payments, requirement evidence, the opportunity page and the
  submitted link) and meetings. Each record passes
  `canSeeRecord(user, type, id)` before it is shown; the others are left out
  and never counted. Free-text notes are not read. Nothing is stored.
- The Library's history keeps ids only for these (`COLLECTION_*` with the
  collection's id and, for a document added or taken out, the document's id),
  never a name, a description, a place's name or an address.
