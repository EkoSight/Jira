# Employee details and birthdays

Each person's **employee ID**, **joining date** and **birthday**, managed on the
Team page. On someone's birthday, TaskFlow greets them by email, in Google
Chat and in the bell, and colleagues can celebrate it on their home page.
Nothing is sent until an administrator switches greetings on.

## Employee details

| Detail | Where it lives | Who can change it | Who can see it |
|---|---|---|---|
| **Employee ID** (for example EMP-012) | `users.employee_code`, new | Anyone with "Edit team member profiles", for people below their own role. Nobody sets their own. | Everyone who can see the team |
| **Joining date** | `employee_work_profiles.joining_date`, **existing**: attendance, leave and payroll already use it | Those with "Set working hours, holidays… and attendance policy", as before | The same people who could see work profiles before (attendance policy, everyone's attendance, or payroll) |
| **Birthday**: day and month, with an optional year | `users.birth_month`, `birth_day`, `birth_year`, new | Those who edit the person's record, and the person (My account → My birthday) | **Day and month:** colleagues, only if the person lets everyone celebrate it. **Year:** only the person and those who edit their record. Never in the team list, a greeting or the audit trail. |

**Where:**

- **Team → Employee details** (a tab beside People) lists everyone with the
  three details, edited in place, one Save per row. Filters show who has no
  employee ID, birthday or joining date.
- **Team → Edit** (and Add member) has the same three fields.
- **The team list** shows the employee ID under the name, and the search box
  finds it.

**Employee IDs:**

- **Unique:** no two people share one. The check ignores case, so `EMP-1` and
  `emp-1` are the same ID.
- **Characters:** letters, digits, spaces and `. _ / -`, at most 40.
- **Fill missing IDs…** gives everyone without an employee ID one: a prefix
  and a number, counting up in joining-date order (or by name).
  - It skips IDs already in use.
  - It shows a preview first, and changes nothing until you press **Fill**.
  - Each one is recorded in the audit trail.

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

- **On or off.** Off until switched on, with a confirmation.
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

## Decisions for the owner (defaults used)

1. **Birthdays are celebrated with colleagues by default.** Each person can
   choose a private greeting or none. The alternative is private by default,
   with each person opting in.
2. **The team-space post in Chat: off.** Switch it on in Settings →
   Celebrations.
3. **Greeting time 09:45.** Late greetings go until 20:00.
4. **People can enter their own birthday** in My account. HR can also enter
   or correct it.
5. **Work anniversaries** (from the joining date) are not celebrated yet. They
   can be added the same way.

## What an administrator must do on the live site

1. **Settings → Email:** make sure email is set up (it already is if account
   emails go out).
2. **Team → Employee details:**
   - enter or fill in employee IDs;
   - check joining dates;
   - enter birthdays, or ask people to add their own in My account.
3. **Settings → Celebrations:** set the time and the extra line, and press
   **Send a test to me**.
4. **Switch greetings on.**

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

**Not verified:** delivery through a real email service or Google Chat on the
live site.
