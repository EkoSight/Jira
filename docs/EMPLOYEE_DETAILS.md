# Employee details, birthdays and work anniversaries

Each person's **employee ID**, **joining date** and **birthday**, managed on the
Team page. On someone's birthday and on their work anniversary, TaskFlow greets
them by email, in Google Chat and in the bell, and colleagues can celebrate it
on their home page.

**Greetings are automatic:** they are on by default, as the owner asked, and go
out on the day without anyone doing anything. An administrator can switch
birthdays or work anniversaries off in Settings → Celebrations, and each person
chooses in My account whether theirs is celebrated with colleagues, greeted
privately, or not at all.

## Employee details

| Detail | Where it lives | Who can change it | Who can see it |
|---|---|---|---|
| **Employee ID** (for example EKOOPS2104001) | `users.employee_code`, new | Anyone with "Edit team member profiles", for people below their own role. Nobody sets their own. | Everyone who can see the team |
| **Joining date** | `employee_work_profiles.joining_date`, **existing**: attendance, leave and payroll already use it | Those with "Set working hours, holidays… and attendance policy", as before | The same people who could see work profiles before (attendance policy, everyone's attendance, or payroll) |
| **Birthday**: day and month, with an optional year | `users.birth_month`, `birth_day`, `birth_year`, new | Those who edit the person's record, and the person (My account → My birthday) | **Day and month:** colleagues, only if the person lets everyone celebrate it. **Year:** only the person and those who edit their record. Never in the team list, a greeting or the audit trail. |

**Where:**

- **Team → Employee details** (a tab beside People) lists everyone with the
  three details, edited in place, one Save per row. Filters show who has no
  employee ID, birthday or joining date.
- **Team → Edit** (and Add member) has the same three fields.
- **The team list** shows the employee ID under the name, and the search box
  finds it.

**Employee IDs are given automatically** (on by default), in the owner's
pattern: **EKO, the department's code, the year and month of joining in
short, and a number counting up within that department and month.** Someone
in Operations (OPS) who joined in April 2021 gets **EKOOPS2104001**, the next
Operations April 2021 joiner EKOOPS2104002, and the first Sales (SAL) April
2021 joiner EKOSAL2104001. The department's code is its key (the one in task
references such as OPS-11), in capitals.

- **The joining date and the department decide the ID,** so a person gets
  theirs the moment both are saved: on Employee details (the Joining date
  column), in Add member (which shows the ID in advance: "Automatic:
  EKOOPS2104003"), through the attendance profile, or when a department is
  chosen with Edit. Someone missing either waits, and Employee details says
  how many are waiting for a joining date and for a department. A typed ID
  still wins.
- **People already in TaskFlow without an ID** get one when the server starts,
  on the reminder worker's next pass (every minute), or at once with **Give
  them IDs now**. They are numbered in joining-date order within each
  department and month.
- **Moving department, or a corrected joining date, keeps the ID.** An ID never
  changes by itself.
- **IDs already given do not change by themselves** (for example the EMP-001
  style, a typed ID, or an EKO ID from before a department move).
  **Renumber existing IDs…** on Employee details (administrators) brings them
  into the pattern:
  - it lists everyone whose ID does not fit their department and joining
    month: person, department, joining date, ID now, new ID;
  - untick anyone who should keep their ID (for example after moving
    department); the new numbers are worked out again around them, so what is
    shown is what is applied;
  - IDs that already fit are kept; people missing a joining date or
    department, and people switched off, keep theirs;
  - nothing changes until you press **Renumber**, and each change is in the
    audit trail with the old ID.
- **Another pattern** can be chosen under **Change format…** (administrators):
  - EKO{DEPT}{YY}{MM}{NNN}: EKOOPS2104001 (the default);
  - EKO-{DEPT}-{YY}{MM}-{NNN}: EKO-OPS-2104-001;
  - EKO{YY}{MM}{NNN}: EKO2104001, without the department;
  - EKO{DEPT}{YYYY}{MM}{NNN}: EKOOPS202104001;
  - EKO-{NNN}: EKO-001, one running number;
  - your own: {DEPT} for the department's code, {YYYY} or {YY} for the year of
    joining, {MM} for the month, {NNN} for the number (one N per digit), and
    letters, digits and `. _ / -` around them.

  The dialog previews the next ID and explains a pattern it cannot use.
- **Switching off** (in the same dialog): new people get an ID only when one is
  typed, and **Fill missing IDs…** (a prefix and a number, previewed first) is
  offered instead.
- **Never twice:** IDs are handed out under a database lock, so two servers or
  two people at the same moment never get the same one.
- **Who:** everyone active, administrators too. People who are switched off
  get one if they are switched on again.
- **The audit trail** records each ID given, by whom (or "automatic"), every
  renumbering with the old ID, and every change of pattern.

**Rules for every ID:**

- **Unique:** no two people share one. The check ignores case, so `EMP-1` and
  `emp-1` are the same ID.
- **Characters:** letters, digits, spaces and `. _ / -`, at most 40.
- **Changing one:** those with "Edit team member profiles", for people below
  their role. While IDs are automatic, an ID can be changed but not emptied.

**Birthdays:**

- **Only real dates.** 31 April is refused. 29 February is accepted without a
  year, or with a leap year.
- **29 February birthdays** are celebrated on 28 February in other years.

## How a birthday is celebrated: each person's choice

In **My account → My birthday** (and shown on Employee details):

| Choice | What happens |
|---|---|
| **Greet me, and let colleagues celebrate it** (the default) | A greeting on the day. Colleagues see it on their home page and can send wishes. When the team-space post is on, it goes in their team's Chat space. |
| **Greet me privately; don't show it to colleagues** | The greeting only. Nobody else sees the date. |
| **No birthday greetings** | Nothing at all. The date stays only for HR. |

## Greetings

**Settings → Celebrations** (administrators):

- **On or off.** On by default (greetings are automatic). Switching them off
  and on again is recorded in the audit trail.
- **The greeting time,** India time (default 09:45). A greeting the server
  could not send then still goes until the "late" limit (default 20:00).
  After that it is recorded as missed.
- **Channels:** by email (from the system sender in Settings → Email) and in
  Google Chat (a direct message). The TaskFlow bell always carries it.
- **The team-space post:** "🎂 Today is Sample Person's birthday! Send your
  wishes in TaskFlow", in the person's team space in Chat. Off by default, and
  only for people who let everyone celebrate.
- **A line to add to every greeting,** for example "Cake at 4 pm in the
  meeting room."
- **Send a test to me:** your own greeting, now, labelled TEST.
- **What went out:** every greeting by channel, with what happened (sent,
  queued, skipped and why).

**The greeting** (the bell, the email and Chat say the same):

> 🎂 **Happy birthday, Mona!**
> Everyone at EkoSight wishes you a wonderful day and a great year ahead.
> *(the extra line, if set)*

- **The email** has an "Open TaskFlow" button and a footer: "You get this
  because your birthday is in TaskFlow…", with a link to **Change your
  birthday settings**. There is no unsubscribe link.
- **Recipients:** only the person's own login email and their own Chat.
- **Each greeting goes once,** per person, year and channel. A channel that
  can't be used (email not set up, Chat not connected, an address that
  bounced) is recorded as skipped with the reason.

## Celebrating at work

**The home page** shows a **Celebrations** card when there is something to
celebrate:

- **Today's birthdays,** with **Send wishes** (one message each, up to 280
  characters; sending again changes it). The person gets a bell notification
  the first time.
- **Coming up:** birthdays in the next 7 days, with the day and month.
- **On your own birthday:** "Happy birthday, Mona!" and the wishes from
  colleagues.

Only people who let everyone celebrate appear to colleagues. A year of birth
is never shown.

## Data (migration 045, additive only)

- **New columns on `users`:**
  - `employee_code`, unique ignoring case;
  - `birth_month`, `birth_day`, `birth_year`, checked to be a real date;
  - `birthday_visibility`, default `EVERYONE`.
- **New tables:** `celebration_log` (one row per greeting and channel) and
  `birthday_wishes` (one per colleague per year).
- **Widened CHECKs** (every old value kept): `email_outbox.kind` and
  `chat_outbox.kind` gain `GREETING`.
- **Settings:** `celebrations` (enabled false, time 09:45, until 20:00, email
  and Chat on, team-space post off).

Nothing existing changes. The joining date is not copied or moved.

**Rollback:** the previous version ignores the new columns and tables.
Greetings already queued in the outboxes would still be delivered. To stop
them, switch greetings off first and let the outboxes empty.

## Work anniversaries

From each person's **joining date**: the one attendance, leave and payroll
already use (`employee_work_profiles.joining_date`). Nothing is copied.

- **Automatic,** like birthdays: on by default, at the same time of day, on
  the same channels (the bell, email, Google Chat, and the team-space post when
  that is on). **Settings → Celebrations → Work anniversaries** switches them
  off, sets an extra line ("Lunch is on us today.") and sends a test.
- **Who:** active people completing one year or more, who have not left (an
  exit date in the past). Nobody in the year they join. People who joined on
  29 February are celebrated on 28 February in other years.
- **The greeting:**

  > 🎉 **Happy work anniversary, Mona!**
  > 4 years at EkoSight today. Thank you for everything you do.
  > *(the extra line, if set)*

  The email's footer links to **Change your work anniversary settings**.
- **Each person's choice,** in **My account → My work anniversary** (which also
  shows them their own joining date): celebrate with colleagues (the default),
  a private greeting, or no greetings. Only HR changes the joining date.
- **The home page:** today's work anniversaries ("Mona Sample · 4 years with us
  today") with **Congratulate** (one message each a year; sending again changes
  it), and those in the next 7 days with the years. Colleagues see the day and
  the number of years, which together show when the person joined; the API
  does not send the joining date itself to colleagues.
- **Once:** one log row per person, year and channel, kept apart from
  birthdays, so someone whose birthday is the same day gets both.

**Data (migration 047, additive only):**

- `users.anniversary_visibility`, default `EVERYONE`, with a CHECK;
- `celebration_log.kind` also allows `ANNIVERSARY` (the CHECK widened,
  `BIRTHDAY` kept);
- a new table `anniversary_wishes`.

Rollback: the previous version ignores the column and the table. Its CHECK on
the log would still allow `ANNIVERSARY`, which it never writes.

## Decisions for the owner (defaults used)

1. **Birthdays are celebrated with colleagues by default.** Each person can
   choose a private greeting or none. The alternative is private by default,
   with each person opting in.
2. **The team-space post in Chat: off.** Switch it on in Settings →
   Celebrations.
3. **Greeting time 09:45.** Late greetings go until 20:00.
4. **People can enter their own birthday** in My account. HR can also enter
   or correct it.
5. **Work anniversaries** are celebrated the same way (see "Work
   anniversaries" above), with each person's own choice, default "celebrate
   with colleagues".
6. **Employee IDs are given automatically, to everyone** (as you asked),
   including people already in TaskFlow, in the pattern you asked for: EKO,
   the department's code, the year and month of joining in short, and a
   3-digit number within that department and month (EKOOPS2104001). People
   without a joining date or a department wait for it. Moving department keeps
   the ID. IDs given before (such as EMP-001) change only through Renumber,
   which you confirm person by person.
7. **Greetings are automatic** (as you asked): birthdays and work
   anniversaries are on by default. If an administrator had already saved
   Settings → Celebrations with greetings off, that choice is kept.

## What an administrator must do on the live site

1. **Settings → Email:** make sure email is set up (it already is if account
   emails go out).
2. **Team → Employee details:**
   - check joining dates and departments: each person's employee ID (EKO +
     department + year and month of joining + number) is given as soon as
     both are there;
   - **Renumber existing IDs…** if older IDs (EMP-001 style or typed) should
     follow the pattern: check the preview, then press Renumber;
   - enter birthdays, or ask people to add their own in My account.
3. **Settings → Celebrations:** greetings are already on. Check the time and
   the extra lines, and press **Send a test to me** for a birthday and for a
   work anniversary. If greetings show as off there, someone saved them off
   before this update: switch them on.

## What was tested

- **`server/tests/employeeDetails.test.js`, 7 tests:**
  - employee IDs: unique ignoring case, who may set them, on adding someone,
    filling the missing ones;
  - joining dates, and who sees them;
  - birthdays: real dates only, and who sees the year (never the team list or
    the audit trail);
  - the three choices;
  - greetings: off by default, then once each; the team-space post only when
    allowed; own address only;
  - 29 February; a missed greeting; email not set up;
  - the test greeting.
- **The full server suite and client tests:** see the commit message for the
  numbers on this change.
- **A browser walk** on the walk-through copy with made-up people, the worker
  running and email to the development outbox only. It covered:
  - Fill missing IDs, then editing Employee details and the Edit dialog;
  - Settings → Celebrations with a test, then on;
  - My birthday;
  - the worker greeting by email and the bell;
  - a colleague's home card and their wishes;
  - the person's own home card at phone width in dark mode;
  - the privacy choice;
  - axe (WCAG A/AA) on Employee details and the home card.

  23 of 23 passed.

**Automatic employee IDs in the EKO pattern, with the department** (added
later; replaces the first version, which followed the IDs in use):

- **`server/tests/employeeDetails.test.js`, 3 tests:**
  - the pattern: EKOOPS2104001, the department code in capitals, the other
    choices, numbering within each department and month, patterns refused
    with a reason, what a person still needs;
  - people from before numbered in joining order within their department and
    month; someone without a joining date or a department waits, and gets the
    ID when it is saved;
  - a new person: no ID until the joining date, then the next one; a typed ID
    wins; moving department keeps the ID;
  - three passes at once never give the same ID;
  - an ID cannot be emptied while automatic;
  - the pattern is an administrator setting, previewed;
  - switching off and on;
  - renumbering: previewed without changes, IDs that fit kept, some people
    only (the others keep theirs, numbers worked out around them), then the
    rest, with the old IDs in the audit trail, no ID twice.
- **`client/tests/employeeIds.test.js`:** a pattern in words.
- **A browser walk on the walk-through copy,** 23 of 23:
  - nobody has an ID before a joining date, and the waiting count is shown;
  - a joining date typed in the table gives EKOPRG2104001 at once;
  - the next Programmes April 2021 joiner gets EKOPRG2104002, Operations
    November 2023 EKOOPS2311001;
  - someone without a department is shown waiting, then gets EKOPRG2104003
    when a department is chosen;
  - Add member says it needs the department and joining date, then shows
    EKOPRG2104004 and gives it;
  - renumbering two EMP IDs, one unticked: she keeps hers, he gets
    EKOSAL2202001;
  - the dashed pattern previewed, a bad one explained and not saveable;
  - phone width in dark mode;
  - axe on Employee details, the format dialog and the renumber dialog.
- **The first version's walk** also found that initials on the first Add
  member colour (#2a78d6) missed the contrast minimum by a hair. Initials now
  use pure black whenever neither white nor near-black is readable enough.

**Work anniversaries and automatic greetings** (added later):

- **`server/tests/employeeDetails.test.js`, 2 more tests:**
  - greeted once with the years and the extra line;
  - not in the joining year or after leaving;
  - private choices kept; the team-space post only when allowed;
  - a birthday on the same day still greeted;
  - 29 February joiners on 28 February;
  - the home page only while on, and only who lets everyone celebrate;
  - congratulations once a year; My account shows the person's own joining
    date and saves their choice;
  - the anniversary test greeting.
- **A browser walk** on the walk-through copy with the workers running
  (made-up people, the development outbox only), 27 of 27:
  - automatic: nothing switched on by hand, and both already on in Settings;
  - the extra line and a test;
  - the worker greeting a work anniversary (bell and email) and a birthday,
    and nobody in their joining year;
  - a colleague's home card with today's and coming anniversaries, and
    congratulations;
  - the person's own card at phone width in dark mode;
  - My work anniversary, made private;
  - the log; switching work anniversaries off and on again;
  - axe (WCAG A/AA) on every new screen. It found the small grey notes in
    the home card too faint on its tinted rows in dark mode (4.45:1); they now
    use the stronger text colour there.

**Not verified:** delivery through a real email service or Google Chat on the
live site.
