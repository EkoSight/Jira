# TaskFlow API

Base path: `API_PREFIX`, default `/api/taskflow`.

All routes except `GET /health` and `POST /auth/login` require
`Authorization: Bearer <token>`, or a host-supplied session when
`TRUST_HOST_AUTH=true`.

Errors come back as `{ "error": "...", "details": [...] }` with a matching status
code — 400 validation, 401 signed out, 403 not permitted, 404 missing, 409
duplicate.

---

## Auth

| Method | Route | Permission | Notes |
|---|---|---|---|
| POST | `/auth/login` | — | `{ email, password }` → `{ token, user }`. After 10 failed attempts for one email within 15 minutes, every attempt for it (right or wrong, account or not) gets 429 "Too many sign-in attempts. Wait N minutes and try again." A temporary password TaskFlow issued that has expired → 401 "This temporary password has expired. Ask your administrator to send a new one." A "Forgot password?" temporary password also signs in: it becomes the password, `must_change_password` is set and every other session ends (docs/ACCOUNT_EMAILS.md) |
| GET | `/auth/options` | — | `{ forgot_password }`: whether the sign-in page offers "Forgot password?" (switched on and email set up) |
| POST | `/auth/forgot-password` | — | `{ email }` → always `{ message }`, the same whether or not the address has an account. Emails a temporary password that works alongside the current one. 3 per address and 20 per IP address an hour; beyond that the same answer and nothing sent. Nothing to deactivated or super admin accounts. 404 when switched off or email is not set up |
| GET | `/auth/me` | signed in | Current user with effective permissions |
| POST | `/auth/change-password` | signed in | `{ currentPassword, newPassword }`, returns a fresh token. The new password must differ from the current one. Ends the temporary password and its expiry and any open "Forgot password?" request, and emails "Your password was changed" (no password in it) |
| PUT | `/auth/me/preferences` | signed in | `{ theme_mode?: LIGHT/DARK/SYSTEM, theme_accent?: preset key or null }`. The look follows the person to every device; an accent outside the offered presets → 400 |

---

## Tasks

| Method | Route | Permission |
|---|---|---|
| GET | `/tasks` | view scope applies |
| GET | `/tasks/mine` | signed in | Each card carries `relation` (OWNER / SUPPORTING) and `can_edit` (whether the caller may move it, so "Done" is offered only then) |
| GET | `/tasks/:id` | view scope applies |
| POST | `/tasks` | `task.create` |
| PATCH | `/tasks/:id` | `task.edit.any` or `task.edit.own` |
| POST | `/tasks/:id/move` | as above |
| DELETE | `/tasks/:id` | `task.delete` (archives; `?permanent=true` deletes) |
| POST | `/tasks/:id/restore` | `task.delete` |
| POST | `/tasks/:id/comments` | `task.comment` |
| DELETE | `/tasks/:taskId/comments/:commentId` | author, or `task.edit.any` |
| POST | `/tasks/:id/checklist` | can see the task — `{ title, owner_user_id?, planned_on?, planned_time? }` (a step; see "To-dos") |
| PATCH | `/tasks/:taskId/checklist/:itemId` | can see the task — `{ title?, is_done?, owner_user_id?, planned_on?, planned_time? }`. Renaming needs edit access; ticking records `done_by` and `done_at`. The reply's `ask_complete` is set when every step is done |
| DELETE | `/tasks/:taskId/checklist/:itemId` | edit access |
| POST | `/tasks/:id/attachments/link` | task access — `{ url, title }` |
| POST | `/tasks/:id/attachments/upload` | task access — multipart `file` |
| GET | `/tasks/:taskId/attachments/:id/raw` | task access — streams the file |
| DELETE | `/tasks/:taskId/attachments/:id` | uploader, or `task.edit.any` |
| POST | `/tasks/:id/collaborators` | task access — `{ user_id }` |
| DELETE | `/tasks/:taskId/collaborators/:userId` | task access |

**Visibility.** Holders of `task.view.all` see everything. Otherwise a caller sees
tasks where they are the **owner** (`assignee_id`), the **follower**
(`follower_id`), the reporter or the creator, plus everything in their own
department — **and any card they have been tagged on**, whatever department it
belongs to. Tagging is what lets someone from another team follow a task.

**Two people on a task.** `assignee_id` is the accountable owner and is who a
missed-deadline black mark is recorded against. `follower_id` is a second person
who can see and edit the card but carries no deadline accountability.

**Sub tasks.** Set `parent_task_id` to make a card a sub task of another. The
parent's `effective_progress` becomes the average of its children (a child in a
`done` stage counts as 100), so a parent can never report more progress than its
children justify. `subtask_total` and `subtask_done` come back on every task row.

**Attachments.** Links are validated: only `http` and `https` are accepted, and
the provider (`google-docs`, `google-sheets`, `google-slides`, `google-drive`, …)
is detected from the URL. Uploads are written to `UPLOAD_DIR` on disk, never into
the database, with a random stored filename; the original name is kept only as a
label. Files are streamed back through the API so the same task permissions apply
— they are not publicly served.

**List filters** (query string, all optional):

`department_id`, `status_id`, `stage`, `priority` (comma separated),
`assignee_id` (or `none`), `project_id` (or `none`), `milestone_id` (or `none`),
`task_type`, `tag`, `search`, `overdue=true`,
`due_within_days`, `open=true`, `archived=true`,
`sort` (`position` | `due_date` | `priority` | `created` | `updated`), `limit`.

**Create / update body:**

```json
{
  "title": "Raise PO for enclosure batch",
  "description": "500 units, compare three vendors",
  "department_id": 13,
  "status_id": 2,
  "priority": "high",
  "task_type": "procurement",
  "assignee_id": 7,
  "due_date": "2026-08-14T17:00:00.000Z",
  "estimate_hours": 6,
  "progress": 0,
  "tags": ["vendor", "q3"]
}
```

Moving a card into a `done` stage stamps `completed_at` and sets progress to 100;
moving it back out clears both and records a `reopened` activity entry, which is
what a `task_reopened` black mark rule keys off. Changing `due_date` increments
`due_date_changes` and preserves `original_due_date`, so repeatedly pushing a
deadline is visible at review time.

---

## People

| Method | Route | Permission |
|---|---|---|
| GET | `/users` | `user.view` |
| GET | `/users/:id` | `user.view` |
| POST | `/users` | `user.create`; a role, or extra permissions, needs `user.permissions` and a role below the actor's (any, for a super admin). `email_details: true` emails the sign-in details (docs/ACCOUNT_EMAILS.md). The reply: `user`; `temporary_password` only when TaskFlow issued one and it was not emailed; `temporary_password_expires_at`; `email: { sent, status: SENT/FAILED/NOT_SET_UP, reason, to }` when asked. A password typed in `password` is never emailed |
| GET | `/users/account-email-status` | `user.create` or `user.edit` — `{ ready, reason, expiry_hours }` for the tick boxes |
| GET | `/users/employee-details?inactive=1` | `user.edit`, `attendance.policy`, `attendance.all` or `payroll.view` — everyone's employee ID, birthday (day and month; the year only for people you may edit), birthday choice and, with attendance policy, everyone's attendance or payroll, the joining date; `can_edit` per person. See `EMPLOYEE_DETAILS.md` |
| PUT | `/users/:id/employee-details` | `user.edit`, for someone below you (never yourself) — `{ employee_code?, birthday?: { month, day, year? } }`. 409 when the employee ID is someone else's (case does not matter); 400 for a date that does not exist. While IDs are automatic, an ID can be changed but not emptied (400). Audited without the year. The joining date is `PUT /attendance/profiles/:userId` |
| POST | `/users/employee-codes/fill` | `user.edit` — `{ prefix, digits, start, order: JOINING/NAME, apply? }`: employee IDs for everyone without one, never reusing one. Without `apply` a preview; with it, filled and audited |
| GET | `/users/employee-codes/format?joining=&department_id=&template=` | `user.view` — `{ format: { auto, template, choices, uses_joining, uses_department, next, next_for, next_department, missing, waiting, waiting_joining, waiting_department, not_in_pattern } }`: whether IDs are given automatically, the pattern (default `EKO{DEPT}{YY}{MM}{NNN}`), and the next ID for someone joining on `joining` (default this month) in `department_id` (default the first department). `template` previews a pattern not saved yet |
| PUT | `/users/employee-codes/format` | `settings.manage` — `{ auto?, template? }` (`{DEPT}`, `{YYYY}`, `{YY}`, `{MM}`, one `{N…}`). Switching on gives everyone missing an ID one at once → `{ format, assigned }`. Audited. IDs already given do not change |
| POST | `/users/employee-codes/renumber` | `settings.manage` — `{ apply?, ids? }`: brings existing IDs into the pattern, in joining-date order. → `{ candidates: [{ id, full_name, department, joining_date, from }], changes: [{ id, from, to, … }], unchanged, waiting }`. `ids` limits the change to some candidates (the others keep their IDs; numbers are worked out around them). Without `apply` a preview; with it, applied and audited with the old IDs |
| POST | `/users/employee-codes/assign` | `user.edit` — gives everyone active without an ID the next one now, in joining-date order (the worker and the server start do the same; saving a joining date or department does it for that person) → `{ assigned, waiting: [{ id, full_name, needs }], format }` |
| GET | `/users/:id/reminder-reach` | `user.edit` — how reminders reach the person: `chat { connected, why }`, `email { ready, why, bounced, bounced_at, bounced_reason, soft_bounces }`, their choices |
| POST | `/users/:id/clear-email-bounce` | `user.edit`, yourself or someone below you — "Clear the bounce" once the address is fixed: reminder emails resume. Audited (`EMAIL_BOUNCE_CLEARED`) |
| POST | `/users/:id/resend-sign-in` | `user.edit`, the person below the actor, active, and not yet chosen their own password — a new temporary password, emailed; the earlier one stops working. 400 when email is not set up (nothing changes). The reply as for a reset |
| GET | `/users/:id/account-emails` | `user.edit` — `{ emails: [{ kind, to_address, status, error, created_at, triggered_by_name }] }`; never a password |
| PATCH | `/users/:id` | `user.edit`; role, permissions, email, password or active status only for someone below the actor (a super admin: anyone); never one's own role or permissions; a super admin's record only by a super admin |
| POST | `/users/:id/reset-password` | `user.edit`, and the person is below the actor (a super admin: anyone). `{ email_details?: true }`. Signs them out everywhere and ends open "Forgot password?" requests. The reply: `temporary_password` only when not emailed, `temporary_password_expires_at`, and `email` when asked |
| DELETE | `/users/:id` | `user.delete`, and the person is below the actor (deactivates, never deletes) |
| GET | `/users/permissions/catalogue` | signed in — also the roles and permissions this person may hand out (`assignableRoles`, `grantable`), `superAdminOnly`, and `groups`: the permissions grouped by area of work (`[{ key, label, hint, permissions }]`, every permission in exactly one group) |
| GET | `/users/access/status` | signed in — `{ super_admins, can_claim }` |
| POST | `/users/access/claim-super-admin` | an active admin, only while no active super admin exists — `{ password }`; audited, other admins notified |

Roles, highest first: `super_admin`, `admin`, `manager`, `member`, `viewer`. A
super admin has every permission, which cannot be revoked, and is outside
attendance tracking (`/attendance/today` returns `tracked: false`; check-in and
check-out answer 409 `NOT_TRACKED`). `payroll.approve`, `payroll.reopen` and
`payroll.salary.edit` are kept for super admins; only a super admin can grant
them. See `ACCESS.md`.

Creating a member without a password returns `temporary_password` once — it is
never retrievable again. Assigning the `admin` role, or any permission override,
additionally requires `user.permissions`. The last active admin cannot be demoted
or deactivated.

Both user routes now also return `away_today` — today's leave entry, or `null`.

---

## Availability (leave)

| Method | Route | Permission |
|---|---|---|
| GET | `/availability?from=&to=&user_id=&department_id=` | signed in — everyone's, so work can be planned |
| GET | `/availability/summary?days=14` | signed in — away today, upcoming, and your own |
| GET | `/availability/on?date=YYYY-MM-DD` or `?at=<ISO instant>` | signed in — `{ away: { userId: entry } }` |
| GET | `/availability/check?user_id=&due=<ISO instant>&task_id=` | signed in — the warning before assigning |
| POST | `/availability` | yourself; `user.edit` to record it for someone else — `UNAVAILABLE` only |
| PATCH | `/availability/:id` | the person, or `user.edit` — planning entries only |
| DELETE | `/availability/:id` | the person, or `user.edit` (cancels; the row is kept) — not for a leave request's copy |

Statuses are `ON_LEAVE`, `HALF_DAY` (one date, with `day_part` `MORNING` or
`AFTERNOON`) and `UNAVAILABLE`. "Available" is never stored — it is any day with
no entry.

**Leave has one lifecycle (November 2026).** `ON_LEAVE` and `HALF_DAY` entries
are written only by approving a leave request (`POST /leave`, then
`/leave/:id/decide`), which checks approval rights and payroll locks. Each entry
says where it came from in `source`:

- `LEAVE_REQUEST` — the calendar copy of an approved request (`leave_request_id`).
  `PATCH`/`DELETE` answer 409 `MANAGED_BY_LEAVE_REQUEST`; change or cancel the request.
- `LEGACY_LEAVE` — leave marked on the calendar before requests existed. It never
  reached attendance or pay. It cannot be edited (409 `USE_LEAVE_REQUEST`); it can
  be cancelled (audited as `LEGACY_LEAVE_CANCELLED`) unless that month's payroll is
  approved or locked for the person (409 `PAYROLL_LOCKED`).
- `PLANNING` — `UNAVAILABLE`: away but not on leave (travel, training, field work).

`POST /availability` with `ON_LEAVE` or `HALF_DAY`, or a `PATCH` turning an entry
into one, answers 409 `USE_LEAVE_REQUEST`. `npm run leave:reconcile` (server)
prints a read-only dry run of `LEGACY_LEAVE` rows for review. Dates are calendar days in `settings.organisation.timezone`
(default `Asia/Kolkata`), so a deadline is checked against the date it falls on in
India, not on the server's clock. Entries for one person may not overlap.

There is no reason field on purpose: the team can read every entry, and a reason
is often private. `note` is what the person chooses to share.

`POST /tasks` and `PATCH /tasks/:id` return `availability_warning` when the owner
is away on the deadline or for part of the run-up to it. It never blocks the
save. Creating an `UNAVAILABLE` entry, and approving a leave request
(`/leave/:id/decide`), return `tasks_due_during`, and whoever assigned those tasks
is notified once.

## Attendance

Check In / Start Work and Check Out / End Work. Separate from signing in: login,
refresh, a second device or logout never creates, closes or moves a record.
Times are the **server's** clock, stored in UTC; work dates are calendar dates in
the policy timezone (default `Asia/Kolkata`). Durations are integer seconds.

| Method | Route | Permission |
|---|---|---|
| GET | `/attendance/privacy` | signed in — the location notice text |
| GET | `/attendance/today` | own — policy summary, gate, session, open/overnight session, today's computed day, missing check-outs |
| POST | `/attendance/check-in` | own — `{ request_id, location: { latitude, longitude, accuracy, timestamp }, field?, field_note?, move_tasks? }`; `field: true` makes today a field day (see below) and the answer carries `field: { moved, moved_to }` |
| POST | `/attendance/field-day` | own, today, after checking in — `{ note?, move_tasks? }` |
| GET | `/attendance/field-day/preview` | own — today's open tasks a field day would move, and the next working day |
| POST | `/attendance/check-out` | own — same body; completes the open session, even after midnight before the cutoff |
| GET | `/attendance/me?month=YYYY-MM` | own — day-by-day ledger, totals, allocations, sessions with coordinates |
| GET | `/attendance/people/:id?month=` | that person's authorised viewer |
| GET | `/attendance/sessions/:id/location` | own, or `attendance.location` + authorised for the person (logged as `LOCATION_VIEWED`) |
| GET | `/attendance/team/today?date=&department_id=` | `attendance.team` or `attendance.all`, scoped |
| GET | `/attendance/team/month?month=` | as above |
| GET | `/attendance/export.csv?from=&to=&user_id=&department_id=&include_location=1` | own; team/all scoped; coordinates only with `attendance.location` |
| GET/POST | `/attendance/corrections` (`?scope=team&status=PENDING`) | own requests; `attendance.approve` for the team queue |
| POST | `/attendance/corrections/:id/decide` | `attendance.approve`, authorised, never one's own — `{ decision: APPROVED|REJECTED, note }` |
| POST | `/attendance/corrections/:id/cancel` | the requester, while pending |
| POST | `/attendance/reviews/day` | `attendance.approve` — `{ user_id, work_date, decision: UNAPPROVED_ABSENCE|CLEAR, note }` |
| POST | `/attendance/reviews/extra` | `attendance.extra.review` — one item or `{ items: [...] }`; an item is `{ user_id, work_date, status: ELIGIBLE|REJECTED, eligible_seconds?, reason?, part?: ALL|BEFORE_START }` |
| GET | `/attendance/review-queue?month=` | `attendance.approve` or `attendance.extra.review` |
| GET | `/attendance/policy` | signed in (payroll part only for `attendance.policy`) |
| POST / PATCH | `/attendance/policy`, `/attendance/policy/:id` | `attendance.policy` — new version from a date / edit an unused version (clears acceptance) |
| POST | `/attendance/policy/:id/accept` | `attendance.policy` |
| GET | `/attendance/holidays?year=` | signed in — the holidays in force (approved) |
| GET | `/attendance/holidays/manage?year=` or `?from=&to=` | `attendance.policy` or `holiday.approve` — every entry whatever its status, with requests and open corrections |
| GET | `/attendance/holidays/:id/history` | as above — the requests that made and ended it, and its audit trail |
| POST | `/attendance/holiday-requests` | `attendance.policy` — propose a change (below). Nothing is in force until approved |
| GET | `/attendance/holiday-requests/:id` | `attendance.policy` or `holiday.approve` — the request, its impact (live while waiting; as the approver saw it once decided), corrections, audit |
| POST | `/attendance/holiday-requests/:id/approve` | `holiday.approve`, not one's own (an `admin` may, with `{ note }`) — `{ note? }` |
| POST | `/attendance/holiday-requests/:id/reject` | `holiday.approve` — `{ note }` |
| POST | `/attendance/holiday-requests/:id/withdraw` | whoever proposed it, or `holiday.approve` |
| GET | `/attendance/holiday-corrections?request_id=&status=` | a reviewer: `holiday.approve`, `attendance.policy`, `blackmark.waive`, `blackmark.create`, `standup.review` or `leave.approve` |
| POST | `/attendance/holiday-corrections/:id/apply` · `/reject` · `/reverse` | the permission for the record it touches (below), never about oneself — `{ note? }` / `{ note }` / `{ reason }` |
| POST / DELETE | `/attendance/holidays`, `/attendance/holidays/:id` | kept for older screens: they *propose* an addition or a cancellation (202), they do not change the calendar |
| GET / PUT | `/attendance/profiles`, `/attendance/profiles/:userId` | `attendance.policy` (read also `attendance.all`, `payroll.view`) |

**Holiday changes.** A request is one of:

```json
{ "action": "ADD", "name": "Diwali", "kind": "HOLIDAY", "start_date": "2026-11-09", "end_date": "2026-11-10",
  "coverage": "FULL", "scope": "COMPANY", "reason": "Announced by the owner" }
{ "action": "AMEND", "target_ids": [41], "coverage": "SECOND_HALF", "reason": "Only the afternoon" }
{ "action": "CANCEL", "target_ids": [41, 42], "reason": "Entered for the wrong team" }
```

`kind` is `HOLIDAY` or `CLOSURE`; `coverage` is `FULL`, `FIRST_HALF` (morning
off) or `SECOND_HALF` (afternoon off), split at the policy's `halfDaySplit`;
`scope` is `COMPANY`, `DEPARTMENT` (+ `department_id`) or `PERSON` (+ `user_id`).
At most 62 days per change; dates in an approved or locked payroll month are
refused. An amendment ends its targets and adds the new entries; fields left
out carry over. Nothing is deleted: a cancelled entry keeps who cancelled it,
when and why.

**Corrections** an approved change leaves for review, with the permission each
needs: `MARK_WAIVE`, `MARK_RESTORE` (`blackmark.waive`), `MARK_CREATE`
(`blackmark.create`), `STANDUP_EXCUSE`, `STANDUP_UNEXCUSE` (`standup.review`),
`LEAVE_DAY_RELEASE`, `LEAVE_DAY_RESTORE` (`leave.approve`, for a person the
reviewer is authorised for). Applying records the record's state before and
after; a record that changed meanwhile makes the correction `STALE` instead of
being overwritten; reversing puts the record back exactly, or is refused if it
has changed since. Proposals that relied on an entry a later change ends become
`STALE`.
| GET / PUT | `/attendance/team-access`, `/attendance/team-access/:managerId` | `attendance.policy` |
| GET | `/attendance/audit?user_id=&entity_type=` | `attendance.all`, `payroll.view` or `attendance.policy` |

**Field days.** Someone working in the field checks in as usual with
`field: true` (or marks the day later with `/attendance/field-day`). The
session gets `field_day` and `field_note`, and team views count `in_field`.

Unless `move_tasks: false`, their open tasks due today move to the next working
day, at the same time of day. Tasks are moved, never marked done. Each move:

- is stored in `task_deadline_moves` and in the task's history;
- is not counted in `due_date_changes`;
- is told once to whoever assigned the work;
- happens only once per deadline.

The black-mark scan then judges the new deadline. For a day already gone, the
person asks for a `FIELD_DUTY` correction. Approving it marks the field day,
moves that day's open deadlines, and waives their deadline marks if the reviewer
holds `blackmark.waive`. The response carries `moved_tasks`, `marks_waived` and
`marks_waiting`.

**Idempotency.** Every check-in/out carries a `request_id`. The same id returns
the first result unchanged (`replayed: true`); another device finds the open
session (`already: true`). The database allows one session per person per work
date and one open session per person, so simultaneous requests cannot create two.

**Location.** The body carries `{ latitude, longitude, accuracy, timestamp,
age_ms, method }`. Ranges are validated and an all-zero point is refused;
everything else is accepted and, where doubtful, flagged for a reviewer rather
than turned away: `LOW_ACCURACY` (worse than `lowAccuracyMeters`),
`ACCURACY_UNKNOWN`, `STALE_READING` (the device-measured `age_ms` is over
`locationMaxAgeSeconds`) and `NETWORK_LOCATION` (a Wi-Fi/cell fix after GPS gave
nothing). Freshness is judged by `age_ms`, measured on the device against its own
clock, so a phone whose clock is wrong is not refused; the device `timestamp` is
never compared with the server clock. `check_in_location_at` is the server time
less that age. No location is ever invented; there is no geofence and no address
lookup.

The client reads the position progressively: it watches high-accuracy (GPS)
readings for `locationTimeoutSeconds`, takes the first fix within 50 m at once,
otherwise uses the best fix seen by the deadline, and only if GPS produced nothing
asks for a network fix for a further 10 s.

**Missing check-out.** An open session becomes `MISSING_CHECKOUT` once the next
day's cutoff (default 04:00) passes. No time is guessed — a correction supplies it.

**Time outside office hours.** Every day carries `early_arrival` (seconds checked
in before office hours began, flagged `EARLY_ARRIVAL`) whatever the policy says.
Extra time `E_recorded` is `E_after` (after office hours) plus `E_before` (the early
arrival, only where the day's policy has `creditBeforeStart`; the day says so in
`counts_before_start`). Both are treated alike: counted automatically when the
policy's `extraRequiresReview` is false (the default since 12 October 2026), or
held for a reviewer when it is true. A session longer than `maxSessionHours` is
always held. `/attendance/review-queue` returns `policy: { extra_requires_review,
max_session_hours }` so a screen can say which applies. `/attendance/reviews/extra`
can be posted for any day at any time, including to mark time that counted
automatically as not counted (`REJECTED` needs a reason). A review records whether
it covered time before office hours (`extra_review.covers_before_start`); one
made before early time counted decided only `E_after`, and the early part waits
for its own decision. The review queue marks such a day `pending_part:
"BEFORE_START"` with the `earlier_review`, and posting `part: "BEFORE_START"`
decides only that part: the stored decision is rebuilt so the earlier one keeps
exactly what it counted or refused. Queue items also carry `extra_pending`,
`extra_before`, `extra_after` and `early_arrival`.

Month responses (`/attendance/me`, `/people/:id`, `/team/month`, and the payroll
person view) add `outside_hours: { early_arrival, early_days, extra_before,
extra_after }`, kept outside `totals` so a month already submitted reads exactly
as before. `/team/today` counts add `early`. The day CSV's *Extra after hours*
column is time after office hours only, and two columns are added at the end:
*Arrived early by* and *Extra before hours*. The payroll CSV adds *Days arrived
before office hours*, *Extra before office hours* and *Extra after office hours*
at the end (blank for months locked before they were recorded).

**The check-in requirement.** Off until the policy has a `startDate`. After it,
on a scheduled working day, a person who must record attendance and has no
session and no approved full-day leave gets `403 { details: { code:
"ATTENDANCE_REQUIRED" } }` on any write to `/tasks`, `/threads`, `/objectives`,
`/key-results`, `/accounts`, `/opportunities`, `/meetings`, `/engagements` and
`/resources`. Reads stay open, and `/attendance`, `/leave`, `/auth` and settings
are never blocked.

## Leave requests

| Method | Route | Permission |
|---|---|---|
| GET | `/leave/meta` | signed in — categories, notice hours, allowance mode, email note |
| GET | `/leave/mine` | own |
| GET | `/leave/balance?month=&user_id=` | own, or authorised viewer |
| GET | `/leave/preview?start=&end=&day_part=&user_id=` | own, or an authorised viewer — scheduled working days the range uses, `tasks_due` in the range, `followups_due` and `back_on` (the first working day after) |
| GET | `/leave/team?status=pending` | `leave.approve`, `attendance.team` or `attendance.all`, scoped |
| POST | `/leave` | own; `leave.approve` to record for a team member — `{ category, start_date, end_date, day_part, reason, is_emergency, emergency_explanation, notified_user_id, email_reference, claimed_notified_at, draft }` |
| POST | `/leave/:id/submit` | the requester, from `DRAFT` |
| POST | `/leave/:id/decide` | `leave.approve`, authorised, never one's own — `{ decision: APPROVED_PAID|APPROVED_UNPAID|REJECTED, note }` |
| POST | `/leave/:id/cancel` | the requester before it starts; an approver with a reason |

Notice is measured from when TaskFlow received the request; less than
`leave.noticeHours` (48) makes it `NOTICE_EXCEPTION`, and emergencies go to
`EMERGENCY_REVIEW`. A claimed earlier email is shown to the reviewer as a claim
and never backdates the record. Approving as paid draws on each month's
allowance day by day (half-day steps); anything beyond it is unpaid and the
response says so. Approval adds an entry to the shared team calendar
(`/availability`); cancelling removes it. TaskFlow sends no email
(`email.sent: false`).

Emergency leave and moving work: `is_emergency` needs no notice and may be dated
up to 31 days back. For whole days of leave, the person's open tasks due during
it always move to the first working day after it:

- **emergency leave:** when it is sent;
- **planned leave:** when it is approved;
- **a task given or re-dated onto the leave afterwards:** at the next scan
  (`SCANNER_INTERVAL_MINUTES`, 15 by default), while the leave has not ended.

Lead follow-ups keep their date, so someone else can see the customer is
waiting. A deadline moves once: put back on purpose, it stays. Cancelling the
leave does not move anything back. `/leave/preview` gives `tasks_due` (what will
move), `followups_due` (a count of what stays) and `back_on`.

The response carries `moved_tasks` and `moved_to`. Approving such leave waives
the black marks recorded for those moved deadlines, if the reviewer holds
`blackmark.waive`. Otherwise `marks_waiting` counts them for someone who does.
Rejecting emergency leave does not move the deadlines back.

Eligibility (November 2026): when the policy starts the allowance after joining
(`leave.eligibility: JOINED_BEFORE_MONTH`) and no joining date is recorded,
`/leave/balance` returns `eligibility: "UNKNOWN"`, `provisional: true` and
`allowance`/`left` as `null` — never a definite number. Approving such leave as
paid answers 409 `ELIGIBILITY_UNKNOWN` until the date is recorded; approving it
as unpaid, rejecting it and statutory leave are unaffected. Each month's
allowance follows the policy in force on that month's first day.

## Payroll estimate

All routes need `payroll.view`. An estimate for payroll — TaskFlow pays nobody
and calculates no tax, PF or ESI.

| Method | Route | Permission |
|---|---|---|
| GET | `/payroll/:month` | everyone's month: stage, setup gaps, blockers, totals, money; `excluded` lists who is not in the month and why |
| GET | `/payroll/:month/readiness` | what stands between the month and a reliable payroll: each gap, its count, who, and where it is fixed. Reads only |
| GET | `/payroll/:month/people/:userId` | one person: every day, allocations, segments, versions |
| POST | `/payroll/:month/people/:userId/submit` · `/return` | `payroll.manage` |
| POST | `/payroll/:month/people/:userId/approve` · `/lock` | `payroll.approve`, never one's own pay |
| POST | `/payroll/:month/people/:userId/reopen` | `payroll.reopen`, with a reason; the locked version is kept as `SUPERSEDED` |
| POST | `/payroll/:month/bulk` | as the action — `{ action, user_ids, reason }` |

Who is in a month: everyone whose employment (work-profile joining and exit
dates) overlaps it, plus anyone with a saved result for it — not "active today".
A deactivated leaver stays in the months they worked; a future joiner is not in
earlier months. Missing dates are setup exceptions, never guesses.

Each transition body may carry `expected: { status, version }` — what the caller
was looking at. If the month has moved on, the answer is 409 `STALE_STATE`;
repeating a call that already took effect, by the same person, returns
`replayed: true` instead of acting twice. Transitions for one person-month run one
at a time. Approve and lock re-run every readiness check (setup, policy
acceptance, blockers), not only the figures: 409 `NOT_READY` when anything is
missing, 409 `CHANGED_SINCE_SUBMIT` when the figures or the applying policy
version changed.
| GET | `/payroll/:month/export.csv` | `payroll.manage` — locked snapshots only; no coordinates, no leave reasons |
| GET / POST | `/payroll/salary/:userId` | read `payroll.view`; add `payroll.salary.edit` (effective-dated, never overwritten) |

A month can be submitted only when it is `READY`: the policy versions it used
are accepted, breaks and the salary method are confirmed, the start date is set
and the month began on or after it, the joining date and salary are recorded,
the month has ended, and no day is unresolved. Approve and lock re-run the
calculation and refuse (`CHANGED_SINCE_SUBMIT`) if anything changed after
submission. Approved or locked months refuse new corrections, reviews, leave
decisions and salary amounts until reopened.

CSV text cells starting with `= + - @`, tab or carriage return are prefixed with
`'` so spreadsheets show them as text.

## B2B pipeline — progress tracking

The rules behind these are in `docs/PIPELINE_PROGRESS.md`.

| Method | Route | Permission | Notes |
|---|---|---|---|
| GET | `/opportunities/board` | signed in | One card per live deal, any kind of organization. Filters: `owner_id`, `next_owner_id`, `department_id`, `segment_id`, `account_type`, `state`, `search`, `mine=true` |
| GET | `/opportunities/stage-rules` | signed in | The evidence rules a stage can carry, with their wording |
| POST | `/opportunities/:id/next-action` | works on the deal | `{ next_step, next_step_owner_id, next_step_due, reason? }` — all three required, date not past |
| POST | `/opportunities/:id/stage` | `crm.activity.log` + works on the deal | Also takes `next_step`, `next_step_owner_id`, `next_step_due`, `proposal {sent_on, amount?, title?, link?}`, `order {kind, reference?, received_on, amount?, link?}`, `override_reason` (pipeline managers) |
| POST | `/opportunities/:id/collaborators` | works on the deal | `{ user_id, role? }` |
| DELETE | `/opportunities/:id/collaborators/:userId` | works on the deal | |
| GET | `/opportunities/:id/handovers` | signed in | |
| GET | `/opportunities/handovers/mine` | signed in | Handovers waiting for the caller to confirm |
| POST | `/opportunities/handovers/:id/acknowledge` | the person handed to, or `crm.manage.any` | |
| GET | `/opportunities/:id/commercial` | signed in | Proposals, orders, invoices, payments and totals |
| POST | `/opportunities/:id/proposals` | `crm.activity.log` + works on the deal | Sets the proposed value when it has an amount |
| POST | `/opportunities/:id/proposals/:proposalId/status` | as above | `{ status: SENT\|ACCEPTED\|DECLINED\|SUPERSEDED\|WITHDRAWN }` |
| POST | `/opportunities/:id/orders` | as above | Needs `reference` or `link`; fills a blank agreed value |
| POST | `/opportunities/:id/orders/:orderId/cancel` | as above | `{ reason }` — kept, not deleted |
| POST | `/opportunities/:id/invoices` | as above | `amount` required |
| POST | `/opportunities/:id/invoices/:invoiceId/cancel` | as above | `{ reason }` |
| POST | `/opportunities/:id/payments` | as above | `amount` > 0, `received_on` not in the future |
| POST | `/opportunities/:id/payments/:paymentId/void` | as above | `{ reason }` |
| GET | `/tasks/:id/completion-context` | view scope | What finishing this task should ask: `deal_task`, `deals`, `requires_next_step` |
| POST | `/tasks/:id/progress` | edit access | `{ note, evidence_url? }` — the task stays open |

"Works on the deal" means: its owner, the relationship owner, its creator, whoever
owes its next action, its escalation point, someone named as helping, or
`crm.manage.any`. Changing who **owns** a deal, or archiving it, is limited to the
owner, the relationship owner, the creator and `crm.manage.any`.

**Changes that need a reason** (`reason` in the body, kept on the history): the
owner of a deal that already had one; an estimated, proposed or agreed value that
was already set (on the deal, or the organization's "expected value").

**Finishing deal work.** Moving a task linked to an organization or deal into a
done stage (`PATCH /tasks/:id` with `status_id`, or `POST /tasks/:id/move`) also
takes `outcome_status` (`ACHIEVED` | `NOT_ACHIEVED`), `outcome_evidence_url`,
`confirm_intent`, and `next_step { opportunity_id?, text, owner_id, due }`. A task
can name its deal with `opportunity_id` (its organization is filled in).

**Activities** take `direction` `OUTBOUND` | `INBOUND` | `INTERNAL`; a next step
logged with an activity needs `next_step_due` and sets the deal's next action
(owner: `next_step_owner_id`, else whoever owes it now, else the deal owner).
`opportunity_id: null` logs it against the organization with no deal.

**Error codes** (in `details.code` of a 400):

| Code | Meaning | Also in `details` |
|---|---|---|
| `NEXT_ACTION_REQUIRED` | A live stage, or finishing this task, needs a complete next action | `gaps`, or `opportunity_id` |
| `NEXT_ACTION_INVALID` | The next action given is missing a part, dated in the past, or clears a live deal's | |
| `STAGE_EVIDENCE_REQUIRED` | The move lacks evidence the stage asks for | `missing [{rule, label, hint, phase, stage}]`, `can_override` |
| `OUTCOME_REQUIRED` | Deal work finished without an outcome, or without saying whether it achieved what was asked | `field` |
| `OUTCOME_READS_AS_PLAN` | The outcome reads like a plan; record progress or send `confirm_intent: true` | `field` |
| `REASON_REQUIRED` | An owner or value change that needs a reason | `field` |
| `REVISIT_REQUIRED` | On hold or Nurture needs `revisit_on` — not past, within 180 days | |
| `REVIEW_INCOMPLETE` | A weekly review was sent without an answer for every live deal | `missing [{opportunity_id, name, missing}]` |
| `MEETING_OUTCOME_REQUIRED` | A past calendar event was confirmed without `took_place: true` and an `outcome` | |

---

## B2B pipeline — the week

The rules are in `docs/PIPELINE_PROGRESS.md` (phase 2). Every route here needs
`crm.view` and the B2B module switched on.

| Method | Route | Permission | Notes |
|---|---|---|---|
| POST | `/opportunities/:id/waiting` | `crm.activity.log` + works on the deal | `{ waiting_on: CUSTOMER\|THIRD_PARTY\|INTERNAL, reason, until, owner_id? }` — live deals only; `until` not past, within 180 days. The next action becomes "Check back: …" due `until` |
| DELETE | `/opportunities/:id/waiting?reason=` | as above | Ends the wait (also ends by itself when the customer responds) |
| POST | `/opportunities/:id/status` | as above | `ON_HOLD` / `NURTURE` now need `reason` and `revisit_on` |
| GET | `/opportunities/:id/commitments` | signed in | What the customer committed to on this deal |
| POST | `/opportunities/:id/commitments` | `crm.activity.log` + works on the deal | `{ what, due_on?, contact_id? }` |
| POST | `/opportunities/commitments/:id/resolve` | as above | `{ status: KEPT\|MISSED\|WITHDRAWN, note? }` — once; never deleted |
| PATCH | `/accounts/stages/:id` | `crm.stages.manage` | Also `quiet_after_days` (1–365, or `null` for the default) |
| PATCH | `/threads/:id/blocker` | whoever may close the blocker | `{ blocked_item?, dependency?, external_party?, responsible_user_id?, expected_resolution?, note? }` — the change is noted in the thread; a new responsible person is told |
| GET | `/crm/week?start=` | signed in | The week containing `start` (Monday–Sunday, India). `stored: true` once written down; `running: true` while in progress |
| GET | `/crm/weeks` | signed in | Weeks on the record, newest first, with their summaries |
| POST | `/crm/weeks/snapshot` | `crm.manage.any` | `{ start }` — writes down an ended week now; never overwrites one already written |
| GET | `/crm/reviews/mine?start=` | signed in | My deals for the week: the record's outcomes, my logged activity, my answers |
| PUT | `/crm/reviews/mine/items/:opportunityId?start=` | `crm.activity.log` | `{ what_changed?, no_change?, evidence_url?, next_milestone?, next_milestone_due?, help_needed?, help_from_user_id? }` |
| POST | `/crm/reviews/mine/submit?start=` | `crm.activity.log` | `{ summary? }` — needs every live deal answered; tells anyone asked for help |
| GET | `/crm/reviews/team?start=&department_id=` | `crm.manage.any` or `report.view` | Everyone's reviews; unsent answers are withheld |
| POST | `/crm/import/email` | `crm.activity.log` | `{ raw, account_id? }` — a raw email (`.eml` or "show original"); returns a suggestion or `skipped` (`already_logged`, `already_suggested`) |
| POST | `/crm/import/calendar` | `crm.activity.log` | `{ raw, account_id? }` — an `.ics` file; returns counts |
| GET | `/crm/suggestions` | signed in | My pending suggestions |
| POST | `/crm/suggestions/:id/confirm` | `crm.activity.log`, mine only | `{ account_id?, opportunity_id?, direction?, took_place?, outcome?, commitment?, next_step?, next_step_owner_id?, next_step_due? }` |
| POST | `/crm/suggestions/:id/dismiss` | mine only | |
| GET / PUT | `/crm/mailbox-sync` | signed in | `{ gmail_enabled?, calendar_enabled? }` — only once an admin allows it (`crm.mailboxSync.enabled`) |
| POST | `/crm/mailbox-sync/run` | `crm.activity.log` | Reads my Gmail / Calendar now |

**Blockers** (`POST /threads` with `kind: "blocker"`) also need `blocked_item`,
`dependency` (`INTERNAL` | `EXTERNAL`), `external_party` (when external),
`responsible_user_id` and `expected_resolution`. Categories now include
`SAMPLE_VALIDATION`, `PRICING_APPROVAL`, `FUNDING` and `PROCUREMENT`.

**Activities** also take `commitment { what, due_on? }`: something the customer
said they would do, recorded with the activity.

---

## B2B pipeline — reporting and controls

The rules are in `docs/PIPELINE_PROGRESS.md` (phase 3). Every route here needs
`crm.view` and the B2B module switched on.

| Method | Route | Permission | Notes |
|---|---|---|---|
| GET | `/crm/data-quality?mine=&owner_id=&department_id=&task_days=` | signed in | Every check with its count and items (`entity_type`, `entity_id`, `account_id`, `opportunity_id`, `title`, `detail`, `owner_name`) and `summary.clean_percent` |
| POST | `/crm/data-quality/duplicates/dismiss` | `crm.manage.any` | `{ account_ids: [a, b], reason }` — kept apart from then on; audited. Nothing is merged |
| GET | `/crm/workload?department_id=` | signed in | Per person: `due {overdue, today, this_week, later, undated}`, `blocked`, `away_today`, `leave_ahead`, `capacity`, `moved_forward_this_week`; and `escalations` |
| POST | `/opportunities/:id/escalate` | `crm.activity.log` + works on the deal, or `crm.manage.any` | `{ reason, to_user_id? }` — to the deal's escalation point unless someone is named; once a day per person; on the history |
| GET | `/crm/investor-summary?from=&to=&anonymise=true` | `crm.manage.any` or `report.view` | Verified figures, open pipeline by supported stage (proposed and estimate apart), customers, exclusions, definitions. No contact details or staff names |
| GET | `/crm/investor-summary.csv` | as above | The same as rows; the download is recorded on the audit trail |
| POST | `/crm/investor-summary/printed` | as above | `{ from, to, anonymise }` — records a print on the audit trail |
| GET | `/crm/audit?group=&actor_id=&account_id=&opportunity_id=&from=&to=&search=&limit=&offset=` | `crm.manage.any` or `report.view` | `group`: `stage`, `status`, `owner`, `value`, `close_date`, `next_action`, `escalation`, `other`. Entries carry `no_reason`, `without_evidence`, `moved_back` |
| GET | `/crm/audit.csv` | as above | Up to 1000 rows |
| GET / PUT | `/crm/reminders/mine` | signed in | `{ digest_time: "HH:MM", digest_days: [1..7], paused_until?, pause_reason?, cover_while_away? }` — a pause is at most 30 days and needs a reason; GET also returns the defaults and recent reminders |

**Archiving** — `DELETE /opportunities/:id` and `DELETE /accounts/:id` take an
optional `reason` (body or `?reason=`); both are recorded.

**Workload status** (`/reports/workload`, `/reports/dashboard`) can now be
`unknown`: open work not all estimated, with nothing measured showing the person
busy. `load_basis` can be `hours_partial` (only the estimated part counted, as a
floor); rows carry `unestimated_tasks`.

**History tables are append-only:** `opportunity_history`,
`crm_ownership_history`, `crm_audit_events` and `pipeline_snapshots` refuse
`UPDATE` and `DELETE`.

---

## Google Chat

| Method | Route | Permission |
|---|---|---|
| POST | `/integrations/google-chat/events` | **Google only** — no TaskFlow login; every request must carry a bearer token Google signed for this endpoint (401 otherwise) |
| GET | `/chat/me` | signed in — `{ configured, linked, preferences: { instant, morning_summary } }` |
| PUT | `/chat/me/preferences` | signed in — `{ instant?, morning_summary? }` |
| POST | `/chat/me/test` | signed in — sends a test message to your own Chat |
| GET | `/chat/admin` | `settings.manage` — service account email (never the key), endpoint URL, spaces, who is connected, last 7 days, failures |
| PATCH | `/chat/admin/spaces/:id` | `settings.manage` — `{ department_id, team_summary }` |
| POST | `/chat/admin/retry` | `settings.manage` — retries failed messages from the last two days |
| POST | `/chat/admin/sync` | `settings.manage` — finds chats an admin install opened and connects them now (also runs at start-up and hourly) |

Settings key `googleChat`: `{ enabled, morningSummaryTime, teamSummaryTime, alertTypes }`.
Off until an admin enables it. New notifications of the chosen types become direct
messages to people who have added the app. The first run starts from the newest
notification, so history is never replayed. Messages go through `chat_outbox` and
are retried after 1, 5, 30 and 120 minutes. A space Google reports as gone stops
being used. Leave reasons, coordinates and pay are never sent.

---

## Email marketing

Staff routes are under `/marketing`, behind sign-in, the attendance check,
`settings.marketing.enabled` and `marketing.view`; changes ask their own
permission. See `docs/EMAIL_MARKETING.md` for how the module works.

| Method | Route | Permission |
|---|---|---|
| GET | `/marketing/overview` | view — last 30 days, approvals waiting, deadlines, health |
| GET | `/marketing/meta` | view — field catalogue, operators, triggers, block types, audiences, topics, what the caller can do |
| GET | `/marketing/contacts` | view — `?search&audience_id&tag&status&segment_id&limit&offset` |
| POST | `/marketing/contacts` | manage — `{ email, first_name, …, tags, custom, audience_ids, basis }`; `basis` required with audiences; an existing address is updated, never duplicated (200 vs 201) |
| GET | `/marketing/contacts/:id` | view — contact, memberships, topics, consent record, emails, events, follow-ups, suppression |
| PATCH | `/marketing/contacts/:id` | manage — refuses an address another contact has |
| POST | `/marketing/contacts/:id/archive` | manage — `{ archived }` |
| POST | `/marketing/contacts/:id/audiences` | manage — `{ audience_id, basis }`; returns `SUPPRESSED` / `KEPT_UNSUBSCRIBED` for people who said stop |
| DELETE | `/marketing/contacts/:id/audiences/:audienceId` | manage — removes (archives) without recording an unsubscribe |
| POST | `/marketing/contacts/:id/unsubscribe` | manage — `{ audience_id \| all, reason }`: the person asked a colleague |
| PUT | `/marketing/contacts/:id/topics` | manage — `{ choices: { topicId: bool } }` |
| POST | `/marketing/contacts/:id/notes` | manage |
| POST | `/marketing/contacts/tags` | manage — `{ ids, add, remove }` |
| POST | `/marketing/contacts/import/preview` | manage — body is the CSV (`text/csv`, ≤15 MB): header, suggested mapping, sample |
| POST | `/marketing/contacts/import` | manage — CSV body; `?audience_id&status&basis&tags&mode&filename&mapping` |
| GET | `/marketing/contacts/export.csv` | export |
| GET | `/marketing/imports`, `/marketing/tags`, `/marketing/fields` | view |
| POST, PATCH | `/marketing/fields[/:id]` | manage — a field's key never changes |
| GET, POST, PATCH | `/marketing/audiences[/:id]` | view / manage — a CRM sync rule (`crm_sync`) needs settings |
| GET | `/marketing/audiences/:id/members` | view |
| GET, POST, PATCH | `/marketing/topics[/:id]`, `/marketing/segments[/:id]` | view / manage |
| POST | `/marketing/segments/preview` | view — `{ rules, audience_id }` → count and sample |
| GET, POST, PATCH | `/marketing/forms[/:id]`; GET `/marketing/forms/:id/embed` | view / manage |
| GET, POST, PATCH | `/marketing/templates[/:id]` | view / manage — `{ name, category, description, subject: {en,hi}, preheader: {en,hi}, design, is_archived }`; starters are read-only. The list returns `{ starters, saved, categories }` |
| GET | `/marketing/templates/:id/preview?lang=`, `/marketing/templates/starters/:key/preview?lang=` | view — `{ html, text }` for a sample reader |
| GET | `/marketing/templates/:id/export`, `/marketing/templates/starters/:key/export` | view — a `taskflow.email-template` JSON file |
| POST | `/marketing/templates/starters/:key/copy` | manage — `{ name? }` → the copy |
| POST | `/marketing/templates/upload?filename=&name=&category=` | manage — body is the file (`application/octet-stream`, ≤8 MB): HTML or a TaskFlow export → `{ template, report: { notes: [{ tone, text }], … } }` |
| POST | `/marketing/design-check` | view — `{ design, subject?, subject_hi?, languages? }` → `{ problems, warnings }`, the brand and sending checks |
| GET, POST | `/marketing/assets` | view / manage — POST body is the image (`image/*`, ≤2 MB, `?filename`) |
| POST | `/marketing/preview` | view — `{ design, subject, preheader, lang, contact_id }` → `{ html, text }` |
| POST | `/marketing/plain-preview` | view — a normal email's words, unsaved: `{ body, subject, preheader, lang, contact_id }` → `{ html, text }` |
| POST | `/marketing/test` | manage — a test of any design to ≤10 addresses |
| GET, POST | `/marketing/campaigns` | view / manage — `states: []` limits it to people in those states (standard names; empty = every state), `include_no_state` adds people with none recorded |
| GET | `/marketing/recipient-states?audience_id&segment_id&topic_id` | view — `{ total, not_recorded, states: [{ state, contacts }] }`: people who can be emailed, by state |
| GET, PATCH | `/marketing/campaigns/:id` | view / manage — content can't change once sending; a change after review returns it to draft |
| | | Campaign fields include `format` (`DESIGNED` \| `PLAIN`), `plain_body`, `plain_body_hi`; the campaign returns `attachments` (`id, filename, mime, size, sha256`) |
| POST | `/marketing/campaigns/:id/attachments?filename=` | manage — the body is the file itself (≤5 files, 5 MB together; PDF, Word, Excel, .pptx, CSV, text, JPG/PNG/GIF, checked from its content). → `{ attachment, campaign }`. Returns an approved or waiting campaign to draft; 409 once sending started |
| DELETE | `/marketing/campaigns/:id/attachments/:attachmentId` | manage — → `{ campaign }`; returns it to draft as above; 409 once sending started |
| GET | `/marketing/campaigns/:id/attachments/:attachmentId` | view — the file, as a download |
| GET | `/marketing/campaigns/:id/checks` | view — problems, warnings, recipients now, sender |
| POST | `/marketing/campaigns/:id/preview`, `/test` | view / manage |
| POST | `/marketing/campaigns/:id/submit` | manage |
| POST | `/marketing/campaigns/:id/approve`, `/request-changes` | approve — not the person who submitted it (unless Settings allow) |
| POST | `/marketing/campaigns/:id/schedule` | send — `{ at, strategy: NOW \| SCHEDULED \| OPTIMIZED }`; approved, unchanged campaigns only |
| POST | `/marketing/campaigns/:id/unschedule`, `/pause`, `/resume`, `/cancel`, `/finish-test`, `/retry-failed` | send |
| POST | `/marketing/campaigns/:id/duplicate`, `/archive` | manage |
| GET | `/marketing/campaigns/:id/report` | view |
| GET | `/marketing/campaigns/:id/recipients.csv`, `/events.csv` | export |
| GET | `/marketing/calendar` | view — `?from&to` (dates) |
| GET, POST, PATCH | `/marketing/automations[/:id]` | view / manage — an active automation's path can't change |
| POST | `/marketing/automations/:id/submit` | manage |
| POST | `/marketing/automations/:id/approve` | approve |
| POST | `/marketing/automations/:id/status` | send — `{ status: ACTIVE \| PAUSED \| ARCHIVED \| DRAFT }`; ACTIVE needs the approved version |
| POST | `/marketing/automations/:id/enroll` | send — `{ contact_ids }` |
| GET | `/marketing/automations/:id/enrollments` | view |
| GET | `/marketing/festivals`; POST, PATCH `/marketing/festivals[/:id]` | view; settings to add, move or confirm dates |
| GET | `/marketing/followups`, `/marketing/reports/audiences` | view |
| POST | `/marketing/messages/:id/events` | manage — `{ type: REPLY \| CONVERSION, value, note }` recorded by hand, once |
| POST | `/marketing/ai` | manage — `{ task, text, context, language }`; 30 a person per 10 minutes; 400 when `ANTHROPIC_API_KEY` is not set |
| GET | `/marketing/settings` | view — settings, provider status (never a credential), webhook addresses |
| PUT | `/marketing/settings` | settings — partial; nested groups are merged |
| POST | `/marketing/settings/dns-check`, `/sync-crm`, `/sync-replies`; `/marketing/worker/run` | settings |
| GET | `/marketing/suppressions`; `/suppressions.csv`, `/consents.csv` | view; export |
| POST | `/marketing/suppressions` | settings — block an address |
| DELETE | `/marketing/suppressions/:email?note=` | settings — only blocks added by staff or for repeated soft bounces; never unsubscribes, hard bounces or complaints (403) |
| GET, DELETE | `/marketing/dev/outbox`; POST `/marketing/dev/simulate` | settings — only outside production with no provider set (404 otherwise) |

### Public addresses (no sign-in), under `/m`

| Method | Route | What |
|---|---|---|
| GET | `/m/o/:token.gif` | open tracking image |
| GET | `/m/c/:token/:linkId` | click redirect — only to a link in that email; adds UTM tags and `tf_ref` |
| GET | `/m/u/:token` | preference page (lists, topics, language, unsubscribe) |
| POST | `/m/u/:token` | `action=save \| unsubscribe_audience \| unsubscribe_all` (form post) |
| POST | `/m/u/:token/one-click` | RFC 8058 one-click unsubscribe; a GET only redirects to the page |
| GET | `/m/confirm/:token` | double opt-in confirmation |
| GET, POST | `/m/f/:publicId` | hosted signup form / submission (form post or JSON) |
| GET | `/m/a/:publicId/:name` | an image used in emails |
| GET | `/m/brand/:file` | the Soil Doctor images every email loads: `lockup-ink.png`, `lockup-paper.png`, `mark-96.png`, `mark-192.png`, `dot.png`, `pulse.png`, `watermark.png` |
| POST | `/m/webhooks/ses` | SNS notifications; signature verified; only `AWS_SES_SNS_TOPIC_ARN` |
| POST | `/m/webhooks/brevo/:secret` | Brevo events; secret must equal `EMAIL_WEBHOOK_SECRET` |
| POST | `/m/inbound/:key` | replies from an inbound mail service; key must equal `MARKETING_INBOUND_KEY` |
| POST | `/m/conversions` | website conversions; header `X-TaskFlow-Key: <MARKETING_CONVERSION_KEY>` |

Settings key `marketing`: `{ enabled, company, postalAddress, defaultFromName,
defaultFromEmail, defaultReplyTo, replyPlusAddressing, senders, sendingDomain,
dkimSelectors, approvals: { required, allowSelfApproval }, limits:
{ perContactPerDay, perContactPerWeek, ratePerMinute }, followUps: { dueDays,
departmentId }, crmSync: { enabled }, replies: { enabled, mailbox, lookbackDays },
softBounceLimit, sto: { defaultHour }, timezone }`.

---

## Structure

| Method | Route | Permission |
|---|---|---|
| GET | `/departments` | signed in |
| POST | `/departments` | `department.manage` |
| PATCH | `/departments/:id` | `department.manage` |
| DELETE | `/departments/:id` | `department.manage` (deactivates if it holds cards) |
| GET | `/statuses` | signed in |
| POST | `/statuses` | `workflow.manage` |
| PATCH | `/statuses/:id` | `workflow.manage` |
| POST | `/statuses/reorder` | `workflow.manage` — `{ order: [id, ...] }` |
| DELETE | `/statuses/:id?move_to=<id>` | `workflow.manage` |

Each status maps to one fixed **stage**: `backlog`, `todo`, `in_progress`,
`blocked`, `review`, `done`, `cancelled`. Name and colour are yours; the stage is
what the dashboard counts, so "Awaiting parts" on the `blocked` stage is counted
as blocked no matter what you call it.

---

## Black marks

| Method | Route | Permission |
|---|---|---|
| GET | `/blackmarks` | `blackmark.view` (own record only without `report.view` / `blackmark.waive`) |
| POST | `/blackmarks` | `blackmark.create` |
| POST | `/blackmarks/:id/waive` | `blackmark.waive` — written to the audit trail with the state before and after |
| POST | `/blackmarks/:id/restore` | `blackmark.waive` — likewise, so the waiver's reason and author are kept |
| GET | `/blackmarks/:id/history` | `blackmark.view` (own marks only without `blackmark.waive` / `report.view`) — the mark, its evidence, holiday corrections and audit trail |
| GET | `/blackmarks/recheck` | `blackmark.waive` — active marks the calendar in force no longer supports (leave or a holiday approved later); changes nothing |
| GET | `/blackmarks/review` | `blackmark.view` |
| GET | `/blackmarks/rules` | `blackmark.view` |
| POST | `/blackmarks/rules` | `blackmark.rules` |
| PATCH | `/blackmarks/rules/:id` | `blackmark.rules` |
| DELETE | `/blackmarks/rules/:id` | `blackmark.rules` |
| POST | `/blackmarks/scan` | `blackmark.rules` |

**Deadlines and days off.** The scan judges each deadline against the
assignee's own calendar: weekly days (their override or the company's),
approved holidays covering them (company, department or personal; a half day
covers its half) and approved leave. A deadline that falls while they are not
working is in force from the same time on their next working day; an
escalation counts their working days. The task's own due date never changes.
A holiday cancelled after its day had begun still protects deadlines from
*automatic* marks; any mark for them comes through a reviewed `MARK_CREATE`.
Each new mark stores `evidence`: the rule as it stood, the deadline and the
deadline in force with what it moved past, and the attendance policy version.
Months (`period_month`, the monthly review) run midnight to midnight in the
policy timezone. Marks never change attendance, leave or pay.

### Rule shape

```json
{
  "name": "Missed deadline on a critical task",
  "trigger_type": "deadline_missed",
  "points": 2,
  "grace_hours": 4,
  "priorities": ["critical", "high"],
  "department_ids": [1, 2],
  "repeat_every_days": null,
  "max_points_per_task": null,
  "severity": "high",
  "is_active": true
}
```

| Trigger | Fires when |
|---|---|
| `deadline_missed` | The due date plus grace passes and the task is not done |
| `completed_late` | The task is finished, but after the due date plus grace |
| `overdue_escalation` | Every `repeat_every_days` while the task stays overdue, up to `max_points_per_task` |
| `task_reopened` | A task marked done is moved back out of a done status |
| `manual` | Never automatically — raised by hand |

Empty `priorities` or `department_ids` means "applies to everything".

Marks are de-duplicated by an occurrence key, so scanning repeatedly never double
counts. `POST /blackmarks/scan` is therefore safe to call at any time; it also
runs automatically every `SCANNER_INTERVAL_MINUTES` and whenever a card is
completed.

### Review response

`GET /blackmarks/review?month=2026-07&department_id=3`

```json
{
  "period": { "start": "...", "end": "...", "months": 1 },
  "thresholds": { "missedDeadlineLimit": 3, "warningPoints": 3, "criticalPoints": 6 },
  "members": [
    {
      "user_id": 4,
      "full_name": "Priya Nair",
      "department": "Marketing",
      "missed_deadlines": 4,
      "mark_count": 5,
      "waived_count": 1,
      "total_points": 6,
      "over_limit": true,
      "severity": "critical"
    }
  ],
  "flagged": [ "…members over the limit or at critical severity…" ]
}
```

---

## Reporting

| Method | Route | Notes |
|---|---|---|
| GET | `/reports/dashboard` | Everything the dashboard needs in one call |
| GET | `/reports/workload` | Per-person load, capacity and state |
| GET | `/reports/throughput` | Created vs completed per day |

Callers without `report.view` are scoped to their own tasks automatically, and the
team workload block comes back empty.

`workload` states: `idle` (no open work), `available`, `busy` (≥70% of capacity),
`overloaded` (at or above the configured percentage), `stalled` (holds open work
but nothing has moved for `idleDays`).

`GET /reports/workload` also serves Team work: the service takes an optional
`userIds` list (not a query parameter), so a page asks only for its people.

---

## Team work

My tasks → Team tasks and Managers (`docs/TEAM_WORK_PLAN.md`). All `GET`, under
`/team-work`, with no check-in gate. No write route: handing over, moving and
giving a card use `PATCH /tasks/:id`, `POST /tasks/:id/move` and `POST /tasks`
with their own checks. Active people only. Each request runs a fixed number of
set-based queries, never one per person.

| Method | Route | Permission |
|---|---|---|
| GET | `/team-work/access` | `user.view` — `{ can_use, everyone, figures, managers, hr, partial, can_create, can_assign, can_set_manager, modules{projects, okr}, manages{reports, projects, goals, departments}, scopes[], scope_counts{}, default_scope, people_ids }` |
| GET | `/team-work/people` | `user.view`, and `can_use` — `?scope=&department_id=&project_id=&objective_id=&search=&sort=overdue/load/name`. Replies `{ people[], scope, sort, partial, figures, total, inactive_open, filter, calendar }` |
| GET | `/team-work/board` | `user.view`, and `can_use` — the same filters, plus `&offset=0&limit=12` (at most 30 people) `&per_person=25` (at most 50 cards); or `&exclude_ids=a,b` (at most 600) in place of `offset` for "Show more people"; or `&user_ids=a,b` to refresh some columns. Replies `{ people[{ id, full_name, avatar_color, job_title, department_id, department_name, counts{open, overdue}, tasks[], more }], unowned, scope, total, offset, limit, remaining, has_more, gone, per_person, partial, filter, calendar }` |
| GET | `/team-work/people/:id` | `user.view`, and the person is in one of the caller's options, is the caller, or is on the caller's Managers tab — `{ person{…, is_self, via, counts}, reports_to, reports_to_visible, direct_reports, tasks[], projects[], goals{objectives[], key_results[]}, works_with[], figures, load, review, managing{reports, projects[], goals[], departments[]}, can{create, assign, set_manager, see_review}, partial, calendar }` |
| GET | `/team-work/managers` | `user.view` and `report.view` — `?kind=people/departments/projects/goals`. Replies `{ managers[], kind, kinds[], hr, stale_days }` |

**Options (`scope`).** `everyone` (every active person; needs `task.view.all`),
`mine` (all of the next four), `reports` (direct reports), `projects` (lead and
members of the open projects the caller leads; Projects on), `goals` (owners of
key results under the caller's open objectives, and owners of linked cards the
caller can open; Goals on and `okr.view`), `departments` (people in the
departments the caller manages: the manager role in their own department, or
their own "Who sees whom" grants). The caller is never among their own people,
except in `everyone`. The default is `everyone` with `task.view.all`, else
`mine`. `scopes` lists only options with people in them.

**Whose page opens (`people_ids`).** Without `everyone`, `/access` lists the
ids of the people whose page (`/people/:id`) opens for the caller, by the same
rule as that page: the people in their options, the caller themselves when
`can_use` is true, and the people on their Managers tab. Active people only,
sorted, `[]` when there is nobody. With `everyone` it is null, because every
active person's page opens, so the list is never the whole company. Links from
other screens (Team, Goals' "Who is behind", a project's People tab) go to a
person's page only for those people, and keep their Board link otherwise.

**Answers.** A viewer with nobody (`can_use` false): 403 on `/people`, `/board`
and `/people/:id`, with `details.scopes: []`. A scope the caller lacks: 403
`{ error, details: { scopes } }`; an unknown one: 400. A `project_id` the caller
cannot see, or any `project_id` while Projects is off: 404. An `objective_id`
while Goals is off or without `okr.view`: 404. A person outside the caller's
options, switched off or missing: 404 with the message "You can't open this
person's page. See the cards you can open on the Board." A person id that is
not a whole number above 0: 400 (the screen shows the same plain message). A `user_ids` entry
that is no longer in the list is not an error (see `gone` under Board). An `exclude_ids` or `user_ids` entry that is not a whole number
above 0, or more than 600 `exclude_ids`: 400. A Managers `kind` the caller may
not pick: 403 "You can't list managers this way. Pick another option." with
`details.kinds`.

**A person (on `/people`).** `{ id, full_name, job_title, avatar_color, role,
department_id, department_name, department_color, via[{ kind, id?, name? }],
reports_to, reports_to_visible, manages{ reports, projects, goals }, counts{
open, supporting, groups{ <MY_GROUPS key>: n } }, figures, load, projects[≤3]{
id, name, color, is_lead }, projects_total, goals[≤3]{ id, title, kind:
objective/key_result, objective_id }, goals_total, works_with[≤3]{ id,
full_name, avatar_color, shared } }`. A goal chip's `objective_id` is the
objective a key result sits under (an objective's own id for an objective),
so a key-result chip can link to its goal.

- `counts` are worked out from light rows with `groupOf()` and one
  `deadlineClock()`, as `GET /tasks/mine` does, over cards the caller can
  open. Each equals `GET /tasks` with `countQuery(key, id, { projectId })`
  from `shared/teamWork.js` (`open`, `supporting`, `overdue`, `next7`,
  `blocked`, or any `MY_GROUPS` key) for the same caller. A blocked card counts
  as Blocked, never Overdue. With `project_id`, the counts are that project's.
- `load` is the person's `workload()` row, already open to everyone: `{ status,
  load_percent, load_basis, capacity_hours, committed_hours, unestimated_tasks,
  max_concurrent_tasks, away_today, open_tasks }`. `open_tasks` counts all their
  cards (the M in "N of M open cards are ones you can open").
- `figures` (`report.view`, or your own; otherwise null): `{ done_30d,
  on_time_30d, late_30d, on_time_rate, prev_done_30d, prev_on_time_rate }`,
  with Performance's rules over all the person's cards, archived included, in
  the last 30 days and the 30 before.
- `reports_to` (`{ id, full_name, avatar_color, is_active }`) and
  `manages.reports` are reporting lines: everyone's for holders of
  `attendance.policy`, `attendance.all` or `payroll.view` (`hr` true);
  otherwise only the caller's own. Outside the gate they are null, and
  `reports_to_visible` is false, which means "not yours to see", not "nobody".
  A switched-off manager comes back with `is_active: false`.
- `works_with` counts cards the caller can open, open or done in the last 90
  days, shared as owner, follower or tagged person.
- `inactive_open` (with `everyone` only, else null): open cards the caller can
  open whose owner is switched off.
- `filter` echoes `{ project{ id, name, color }, objective{ id, title },
  department_id, search }`.

**Board.** Columns hold each person's owned open cards the caller can open,
sorted with `sortRows(…, 'overdue_age')` (overdue first, then by deadline), in
the People order. Task rows are `fullRows` plus `maskProjects` (a project the
caller cannot see comes back as `project_hidden: true` with no names) plus
`can_edit` (`canEditTask`). `unowned` (`{ tasks[], more, total, department_id,
project_id, narrowed }`) is the No owner column: open cards the caller can open
with no owner or a switched-off owner, for `everyone`, `departments` (the
caller's departments), `projects`
(the caller's projects), or a `department_id` or `project_id` filter (the
card's department or project); null otherwise.

- Paging. `offset` and `limit` page the list in the People order, as before.
  A hand-over changes that order, so the next page by `offset` can skip or
  repeat people. `exclude_ids` (the people already on screen, at most 600)
  answers the next `limit` people of the list who are not among them instead;
  `offset` is ignored then and comes back null. Ids not in the list are just
  left out. `remaining` is how many people of the list come after this page
  (for `exclude_ids`, the ones not excluded and not on it), and `has_more` is
  `remaining > 0`. `total` is the whole list.
- Refreshing. With `user_ids`, `people` holds the columns of those people who
  are still in the list, in its order. `gone` lists every asked-for id that
  is not: the filters no longer keep them (a card they were in the list
  through was handed over, say), they left the scope (a goal-linked card
  changed hands), they were switched off, or they were never among the
  caller's people. The answer is the same for all of these, so it tells
  nothing about people the caller cannot see. Drop those columns. `remaining` and `has_more` are null, and `gone` is null without
  `user_ids`.
- No owner, narrowed. `unowned` adds `department_id` and `project_id` (the one
  department or project the column is narrowed to, by the scope or a filter;
  else null) and `narrowed` (true when the column is held to several
  departments or projects, as `departments` with two of them, which one Board
  filter cannot repeat; also when a filter leaves none of them). A link to the
  Board for the rest of the column can carry `department_id` and `project_id`;
  with `narrowed`, it opens more than the column holds and should say so.

**A person's page.** `tasks[]` are open cards and cards done in the last 14
days that they own or support (`relation`: `OWNER` or `SUPPORTING`), each with
`can_edit`. `projects[]`: open projects they lead or are in that the caller can
see, `{ id, name, color, status, is_lead, health, lead_update, update_age_days,
progress, open, overdue, person_open, person_overdue }`. `goals.objectives[]`
they own and `goals.key_results[]` they own or that their cards (ones the
caller can open) count towards, with `health`, `progress_percent`, `owns` and
`cards`. `works_with[]` adds shared projects and goals: `{ id, full_name,
avatar_color, shared, via{ cards, projects, goals }, can_open }`.
`direct_reports[]` (behind the reporting-lines gate, or your own) and
`reports_to` carry `can_open`. `review` (`report.view` or yourself): this
month's `{ month, standing, top_concern }` from the monthly review.
`managing.departments`: the manager role in their own department; grants
only for `attendance.policy` (or your own).

**Managers.** `kinds`: `people` (only with the reporting-lines gate, and its
default), `departments` (the default otherwise), `projects` (Projects on),
`goals` (Goals on). `stale_days` is the Goals setting
`okr.attention.staleKeyResultDays` (7 by default), sent even when nobody is
listed. Each manager: `{ id, full_name, avatar_color, job_title,
department_name, kinds[], people, departments[], decisions{ changes, blocks,
oldest_days }, projects[], projects_summary, goals[], goals_summary, own{ open,
overdue }, attention[{ tone, text }], is_self }`.

- `people` (direct reports; null outside the gate, except your own): `{ count,
  open, overdue, done_30d, on_time_rate, overloaded, stalled, idle }`.
- `departments[]`: `{ id, name, color, people, open, overdue, unowned }`, over
  cards in that department the caller can open.
- `decisions`: pending deadline changes and blocks the caller can open where
  the manager is a named approver (`pendingDecisionsByApprover` in
  services/taskPeople.js): the card's reporter (not the owner), the owner's
  reporting manager (behind the gate), a "Who sees whom" manager of its
  department (only for `attendance.policy`), or the manager role in it. Not the
  blanket approval `task.edit.any` gives, and no appeals. Ages from
  `requested_at` and `recorded_at`.
- `projects[]`: open projects they lead that the caller can see, with `health`,
  `lead_health`, `open`, `overdue`, `unassigned`, `update_days`, `update_due`
  (the existing 14-day rule, `projectUpdateDue` in services/projects/workspace.js).
- `goals[]`: open objectives they own with `health`, `progress_percent` and
  `stale_key_results` (not checked in for `okr.attention.staleKeyResultDays`,
  from `COALESCE(last_check_in_at, created_at)`, as Goals counts them).
- `attention`: sentences, worst first, for example "2 of their 5 people are
  overloaded", "No update from the lead on Website relaunch for 21 days",
  "3 requests waiting for their answer, oldest 6 days".

---

## Account emails

Settings → Email (docs/ACCOUNT_EMAILS.md).

| Method | Route | Permission | Notes |
|---|---|---|---|
| GET | `/account-emails/status` | `settings.manage` | `{ ready, reason, provider, provider_label, delivers, missing, outbox_only }` |
| POST | `/account-emails/test` | `settings.manage` | A sample to the caller's own address, with no password → `{ email: { sent, status, reason, to } }` |
| GET | `/account-emails/dev/outbox?include=reminders` | `settings.manage` | Development and staging with no email provider only (404 otherwise): the account emails the outbox recorded, and with `include=reminders` the reminder emails too |
| PUT | `/settings/accountEmails` | `settings.manage` | `{ value: { senderName, senderEmail, replyTo, expiryHours (1–168), forgotPassword } }`, checked |

---

## Settings

| Method | Route | Permission |
|---|---|---|
| GET | `/settings` | signed in |
| PUT | `/settings/:key` | `settings.manage` — body `{ "value": { … } }` |

Keys: `blackmarks`, `workload`, `taskTypes`, `organisation`. Updates are merged
into the defaults, so you can send a single field.

---

## Notes (private)

| Method | Route | Permission |
|---|---|---|
| GET | `/notes` | `note.use` — only ever your own |
| POST | `/notes` | `note.use` |
| PATCH | `/notes/:id` | owner only |
| DELETE | `/notes/:id` | owner only |

Every query is scoped to the signed-in user. There is no route by which one person
can read another's notes, and an admin is not an exception.

---

## Feature requests

| Method | Route | Permission |
|---|---|---|
| GET | `/feature-requests` | signed in |
| POST | `/feature-requests` | `feature.request` |
| POST | `/feature-requests/:id/vote` | signed in — toggles |
| PATCH | `/feature-requests/:id` | `feature.manage` — status and admin reply |
| DELETE | `/feature-requests/:id` | author, or `feature.manage` |

Raising a request notifies every admin and manager; a status change notifies the
person who asked.

---

## Recognition

| Method | Route | Permission |
|---|---|---|
| GET | `/recognition/leaderboard` | signed in |
| GET | `/recognition/awards` | signed in |
| POST | `/recognition/awards` | `recognition.manage` |
| DELETE | `/recognition/awards/:id` | `recognition.manage` |
| GET | `/recognition/kudos` | signed in |
| POST | `/recognition/kudos` | `kudos.give` |

**Scoring**, per completed task in the month:

| | |
|---|---|
| each completed task | +1 |
| high priority | +0.5 |
| critical priority | +0.5 — the same as high |
| finished on or before the deadline | +0.5 |
| finished after the deadline | −0.5 |
| each active black mark point | −1 |
| kudos received | +0.25 each, capped at +2 |

Critical and high earn the same so that choosing a priority never changes what a
task pays; the label only says how urgent it is. Months before September 2026 are
still scored by the earlier rule (critical +1), so a month already ranked does not
re-order itself; `rule` in the response is `equal_priority` or `critical_double`
to say which applied. Awards keep the score they were given either way.

The weights come back in the response as `weights`, so the UI can explain the
number to the person being measured. Awarding the same person twice in a month
updates the citation instead of creating a duplicate.

---

## Notifications

| Method | Route |
|---|---|
| GET | `/notifications` — your 50 latest, without the ones you snoozed; `unread` leaves out resolved and cancelled ones; `snoozed` counts the hidden ones. A notification about a record you can no longer see comes back as `{ available: false, title: 'This item is not available to you', body: null }` |
| POST | `/notifications/read` — `{ ids: [...] }`, or empty to mark all read. Reading completes nothing |
| POST | `/notifications/:id/snooze` — your own — `{ until }` (within 90 days): leaves your bell until then; the record does not change |
| POST | `/notifications/:id/unsnooze` — your own |
| GET | `/notifications/:id/open` — your own — `{ available, url, label }`, with access checked now |

Notifications from My workspace reminders carry `entity_type`, `entity_id`,
`occurrence_id`, `reason` (why you got it), `resolved_at`, `snoozed_until` and
`cancelled_at`. Older notifications have none of these and work as before.

Generated on assignment, being made a follower, being tagged, new comments,
approaching deadlines, black marks, kudos, awards and feature request updates.
The client polls every 30 seconds and plays a chime plus a desktop notification
for anything new.


## Daily standup

Everyone posts their own plan here or in Google Chat (see `DAILY_STANDUP.md`).
Nothing here changes attendance, leave, pay or black marks.

| Method | Route | Permission |
|---|---|---|
| GET | `/standup/me` | signed in — today, who this login can post for, what is in |
| POST | `/standup/check` | signed in — the reviewer's checks on a draft, as guidance |
| POST | `/standup/me` | signed in — `{ member_id?, role?, items: [{ task, action, target, done_by }], blockers: [{ text, owner, needed_by }] }`. A shared login must send `member_id` (400 `CHOOSE_PERSON` otherwise). A second post the same day is a new version; the first time is kept. |
| GET | `/standup/days`, `/standup/days/:date` | `standup.review` — the day's evidence: reminder delivery, deadline in force, every Chat message's outbox status, reviews, versions, held messages, people not included |
| POST | `/standup/reviews/:id/resolve` | `standup.review` — `{ resolution: EXCUSED/FOLLOWED_UP/NO_ACTION/IDENTITY_FIXED, note }` |
| POST | `/standup/unmatched/:id/resolve` | `standup.manage` — `{ member_id }` to count a held message for someone, or `null` to dismiss it |
| GET / POST / PATCH | `/standup/members`, `/standup/members/:id` | read `standup.review`; change `standup.manage`. Changing a Chat identity makes it unverified again. Adding a person on a shared login takes the shared login itself off the list. |
| POST | `/standup/members/enrol-active` | `standup.manage` — every active user with their own login. Company-domain logins are verified; shared logins are skipped. |
| POST | `/standup/members/:id/verify` | `standup.manage` — `{ decision: VERIFIED/REJECTED, note }` |
| GET / PUT | `/standup/settings` | `standup.manage` — a new space switches the standup off; `enabled: true` needs a passing space check (409 `SPACE_NOT_CHECKED`) |
| POST | `/standup/settings/check-space` | `standup.manage` — asks Google whether the app is in the space and whether outsiders can join |
| POST | `/standup/run` | `standup.manage` — one pass of the schedule now; safe to repeat |

## Sales CRM — calls, locations, the work queue and follow-up reminders

Under `/sales`, behind `crm.view`. See `SALES_CRM_CALLS.md`.

**Request ids.** `POST /leads/:id/call-status` and `POST /calls` accept
`request_id` (8–80 letters, digits, `-` or `_`). The same person sending the
same id again gets the first answer with `duplicate: true`, and no second call
is recorded. Send a new id for each new call, and the same id when retrying.

| Method | Route | Permission |
|---|---|---|
| POST | `/leads/:id/call-status` | owner or assigner — `{ status_id, note?, lost_reason?, callback_at?, rating?, request_id? }` → `{ call: { id, started_at, outcome }, closed_followups, callback, attempts, exhausted, lead, duplicate? }` |
| GET | `/leads/:id/calls` | can see the lead — every call, newest first, with `counted` (false for a marked repeat) |
| GET | `/calls/:id` | can see what it is about — `{ call, edits, timeline, followups }` |
| PATCH | `/calls/:id` | `crm.activity.log`, and the person who made it or someone who assigns — `{ notes?, duration_sec?, reason? }`. Corrects that call; never adds one. `changed: false` when nothing differed |
| POST | `/calls/:id/void`, `/calls/:id/restore` | `crm.audit` or `crm.assign` — `{ reason }`. Marks a reviewed accidental repeat: kept, not counted; restore counts it again |
| GET | `/calls/review?lead_id=692,693&since=&window=` | `crm.audit` — calls close together, grouped with advice. Read only |
| GET / PUT | `/reminder-prefs` | signed in — `{ offsets: [30,15,10,5 any], channels: any of ['APP','CHAT','EMAIL'] }` (email is off unless chosen); the reply says whether Chat is allowed and whether email is ready (`email_ready`, `email_reason`) |
| GET | `/followups/:id/reminders` | can see the follow-up — each planned reminder, its status, error and Chat delivery |
| POST | `/followups/:id/acknowledge` | can see the follow-up — marks your sent reminders as seen |
| POST | `/followups`, `/followups/:id/reschedule` | as before, plus `reminder_offsets` and `reminder_channels` (omit for the person's defaults; `[]` for none) |
| GET / PUT | `/followup-digest/settings` | `crm.settings` — `{ enabled, testMode, time, lastSendTime, days, skipHolidays, chatReminders }` |
| GET | `/followup-digest/preview?user_id=` | your own; anyone's with `crm.settings` |
| POST | `/followup-digest/test` | `crm.settings` — `{ user_id? }`; sent to your own Chat only, labelled TEST |
| GET | `/followup-digest/log?date=` | `crm.settings` — the day's record per person |
| PUT | `/followup-digest/exceptions/:userId` | `crm.settings` — `{ mode: SKIP/INCLUDE/null, until?, reason? }` |
| GET | `/work-queue?bucket=&page=&page_size=&user_id=` | your own; someone else's with team access — each group's count and `filters` (the same filters on `GET /leads` give the same total), one page of one group |
| GET | `/leads` | adds views `retry` (due now), `retry_later`, `fu_overdue`, `fu_today`, `new_uncalled`, `no_next_action`, `location_missing`, and filters `district` (or `none`), `block`, `pincode` (prefix), `state=none`, `for_user` |
| POST / PATCH | `/leads`, `/leads/:id` | adds `district`, `block`, `address_line1`, `address_line2`, `pincode`. A PIN that is not six digits → 400 `BAD_PINCODE`; a state that is not a state or union territory → 400 `BAD_STATE` |
| GET | `/location/districts?state=&q=` | signed in — districts to offer for a state |
| GET | `/location-suggestions?status=` | the suggestions waiting on leads you can see |
| GET | `/leads/:id/location-suggestions` | can see the lead |
| POST | `/location-suggestions/:id/accept`, `/reject` | owner or assigner — accepting fills only an empty field |
| POST | `/location-suggestions/generate` | `crm.settings` — builds the review list; changes no lead |
| GET | `/reports/calling` | adds `funnel`: attempts, leads called, conversations, leads spoken to, qualified, orders, money received, plus inbound calls, marked repeats and imported attempts shown apart |

## Sales CRM — calls from company phones

See `SIM_CALLING.md`. People's routes are under `/sales`, behind `crm.view`;
the phone's own routes are under `/device`, with `Authorization: Device <token>`
(the token reaches nothing else). Refusals are 409 with `details.code`.

**Calls**

| Method | Route | Permission |
|---|---|---|
| POST | `/calls/start` | `crm.activity.log` — `{ lead_id \| account_id + contact_id \| opportunity_id, phone?, via: DIALLER\|ANDROID_APP, request_id?, override_reason?, dialled_at? }` → `{ call, callback_reason, hours_override_reason, recording: { on, objected, kept } }`. Refused: `OPTED_OUT`, `DAILY_CAP`, `OUTSIDE_HOURS` (send `override_reason`). `dialled_at` (last 12 hours) for a call made offline |
| GET | `/calls/hours` | whether calling is allowed now |
| GET | `/calls/pending` | your calls still waiting for "how did it go" |
| GET | `/calls/recent?hours=` | your calls of the last day (1–72 h), with `has_recording` and `do_not_record` |
| GET | `/calls/:id/live` | can see the call — `connected`, `talk_sec`, `duration_source`, recording |
| POST | `/leads/:id/call-status`, `/calls` | as before, plus `call_id` (fills in that call), `duration_source: TYPED\|ESTIMATED`; `call-status` also `opt_out: { calls: true, messages? }` |
| POST | `/calls/:id/no-recording` | the caller (or `crm.manage.any`) — this call is not recorded, and the lead or contact is marked "do not record" |
| POST | `/leads/:id/do-not-record`, `/contacts/:id/do-not-record` | owner or assigner / can see the organisation — `{ value, reason? }` |
| POST | `/calls/:id/recording` | `crm.activity.log`, your own call — multipart `file`, `source: ATTACHED\|SHARED`. Refused: `RECORDINGS_OFF`, `TYPE`, `EMPTY`, `TOO_LARGE`, `UNREADABLE`, `DO_NOT_RECORD`, `ALREADY_HAS_RECORDING`, `WRONG_FILE` |
| POST | `/calls/:id/recording/link` | your call, or `crm.recordings` — `{ download? }` (download needs `crm.recordings`) → a link valid 10 minutes, under `/s/recordings/` (ranges supported). Audited |
| POST | `/calls/:id/recording/hold`, `/release` | `crm.settings` — `{ reason }`: kept past the retention period, or not |
| POST | `/calls/complaint` | `crm.activity.log` — `{ lead_id \| contact_id \| call_id, what_they_said }`: opts the number out, tells administrators |
| GET | `/leads/:id` | adds `calling: { opted_out, no_messages, do_not_record }` |
| GET | `/reports/calling` | adds `talk_measured_seconds`, `talk_typed_seconds`, `talk_estimated_seconds` per person |
| GET | `/reports/calls` | Reports → Calls: totals, bars and people for `from`, `to`, `caller_id`, `category`, `source_id`, `currency`. The caller is who made the call |
| GET | `/reports/calls/breakdown` | the same calls grouped `by` status, lost, result, caller, owner, rating, source, category, state, created, made or `cf:<lead field>`; optional `split` = caller or result |
| GET | `/reports/calls/records` | the leads (`kind=leads`) or won deals (`kind=orders`) behind a selection: `bucket` (a bar's key), `by` + `value`, or `person_id` (+ `connected=1`); 20 at a time from `offset` |
| GET | `/exports/calls-report` | the same list in full, up to 10,000 rows (`crm.export`; phone numbers with `crm.export.sensitive`) |

**The policy, Settings → Calls from company phones**

| Method | Route | Permission |
|---|---|---|
| GET | `/calling/policy` | signed in — the opening sentence and staff policy for you, and whether you accepted its current version |
| POST | `/calling/policy/ack` | signed in — `{ version, device_id? }`; 409 `POLICY_CHANGED` for an old version |
| GET / PUT | `/calling/setup` | `crm.settings` — recordings, retention months, the phone's copy, calling hours, daily limit, sizes, the words, the notice's details. Switching recordings on is refused (`RECORDING_BLOCKED`) until the notice is complete and published |
| GET | `/calling/notice/preview` | `crm.settings` — the saved notice, in each language |
| POST | `/calling/notice/publish` | `crm.settings` — publishes the saved notice (`NOTICE_INCOMPLETE` when details are missing) |
| GET | `/calling/review?from=&to=` | `crm.settings` — opt-outs, complaints, calls outside hours, leads at the daily limit |
| GET | `/calling/optouts?all=1` | `crm.settings` — the call opt-outs, complaints, complaints in the last 10 days |
| POST | `/calling/optouts/lift` | `crm.settings` — `{ address, reason }` |
| POST | `/calling/optouts/import/preview`, `/apply` | `crm.settings` — `{ text }`, then `{ text, fingerprint }` exactly as previewed |
| POST | `/calling/devices/register` | `crm.activity.log` — `{ install_id, info, asset_label?, sim_number? }` → `{ device, token, recording_mode }` (the token is shown once) |
| GET | `/calling/devices` | `crm.settings` — every phone, its person, dialler, recording mode, permissions, sync, warnings |
| POST | `/calling/devices/:id/hand-over`, `/revoke`, `/allow`; PATCH `/calling/devices/:id` | `crm.settings` |
| PUT | `/calling/dialler-modes` | `crm.settings` — `{ package, mode: AUTOMATIC\|SHARE_BY_HAND\|NONE, folder_hint?, note? }` |
| POST | `/calling/app` | `crm.settings` — multipart `file` (.apk), `version`, `notes` |
| POST | `/calling/app/link` | `crm.activity.log` — a download link valid 30 minutes |

**The phone (`/device`, device token)**

| Method | Route | |
|---|---|---|
| GET | `/config` | settings for this phone: syncing, recordings, the phone's copy, recording mode, the policy |
| POST | `/heartbeat` | `{ info, permissions, folder_chosen, work_sim, setup, last_error }` → the config |
| GET | `/numbers` | the day's salt and the hashes of numbers it may send: `numbers`, `opted_out`, `no_record` |
| POST | `/call-log` | `{ entries: [{ log_id, number, type, started_at, duration_sec, sim?, call_id? }] }` (≤ 200) → per entry `ATTACHED`, `CREATED`, `DUPLICATE`, `REFUSED` (with a reason) or `FAILED` |
| POST | `/recordings` | multipart `file` with `call_id` or `log_key`, `source?: SHARED` → `{ recording, duplicate, sha256 }` |
| POST | `/policy/ack` | `{ version }` |
| POST | `/sign-out` | ends this phone's sign-in |
| GET | `/app` | the newest app version and a download link |

**Public (`/s`)**: `GET /privacy?lang=en|hi` (404 until published),
`GET /recordings/:token`, `GET /app/:token`.

## Profile photos

Under `/photos`, signed in. See `BRANDING_PHOTOS.md`. Uploads are
`multipart/form-data` with `photo` (the framed square), an optional `original`
and `edit` (JSON: the editor's framing and fixes, kept for re-framing). Each is
at most 10 MB, JPEG, PNG or WebP. HEIC → 400 `HEIC`; a picture under 32 px →
400 `TOO_SMALL`. The server re-encodes everything, so no EXIF or GPS is kept.

| Method | Route | Permission |
|---|---|---|
| GET | `/photos/versions` | signed in — `{ versions: [{ id, v }], colours: [{ id, c }] }`: who has a photo and its version, and everyone's avatar colour (id and colour only) |
| GET | `/photos/:userId/:size?v=` | signed in — WebP at 64, 128, 256 or 512. With `v` it is cached privately for a year |
| GET | `/photos/me` | signed in — `{ photo, last, proposals, notice, sizes, max_mb }`; `last` carries a removal reason |
| POST | `/photos/me` | signed in — your own photo; withdraws pending suggestions for you |
| DELETE | `/photos/me` | signed in — removes every size and the original |
| GET | `/photos/me/original` | signed in — your own kept original, never cached |
| POST | `/photos/me/suggestions/:id/accept`, `/decline` | the person it was suggested for — accepting makes it their photo and records their agreement |
| POST | `/photos/:userId/suggest` | administrator, not for yourself — the same upload plus `note`; the person is notified |
| GET | `/photos/suggestions` | administrator — pending suggestions |
| GET | `/photos/suggestions/:id/picture` | the person it is for, or an administrator |
| DELETE | `/photos/suggestions/:id` | administrator — withdraws it |
| DELETE | `/photos/:userId` | administrator — `{ reason }` (3–300 characters); removes every file, audits it and tells the person |

## Branding

| Method | Route | Permission |
|---|---|---|
| GET | `/branding` | none (the sign-in page needs it) — name, colours, the light and dark palettes, logo addresses, icons and `accentPresets` |
| GET | `/branding/assets/:kind` | none — `mark`, `markDark`, `wordmark`, `wordmarkDark`. SVGs are served under a sandboxing security policy |
| GET | `/branding/icons/:name` | none — `favicon-32.png`, `favicon-48.png`, `apple-touch-180.png`, `icon-192.png`, `icon-512.png`, `maskable-512.png`, made from the mark |
| POST | `/branding/check` | `settings.manage` — `{ primary, accent }` → `{ ok, primary: { value, problems, suggestion }, accent, palette }` |
| PUT | `/branding` | `settings.manage` — `{ appName, byline, primary, accent }`. Colours that fail → 400 `COLOUR_CHECK`, with the suggestions |
| POST | `/branding/reset`, `/branding/undo` | `settings.manage` — back to the defaults, or to the value before the last change |
| GET | `/branding/history` | `settings.manage` — every change, who and when |
| POST / DELETE | `/branding/assets/:kind` | `settings.manage` — upload (`file`: SVG, PNG, JPEG or WebP) or go back to the bundled file. An SVG with scripts, handlers, links or external references → 400 `UNSAFE_SVG` |

Outside the API prefix: `GET /manifest.webmanifest` follows the branding name,
colour and icons. The face-detection engine is served from
`/vendor/mediapipe/`, pre-compressed.

## Deadline health and saved views

See `DEADLINES_REMINDERS.md`. Deadline health comes from `shared/deadlineHealth.js`, in the organisation's time zone.

| Method | Route | Permission |
|---|---|---|
| GET | `/tasks` | as before, plus `due=` `overdue`, `today`, `tomorrow`, `soon`, `next7`, `next30`, `upcoming`, `later`, `none`, `review`, `review_later` or `range` (with `due_from`, `due_to` as YYYY-MM-DD); `supporter_id`; `exclude_stage` (comma list); `stage` (comma list); `assignee_id=inactive`; `sort=overdue_age`; `hide_done=true`. Replies `{ tasks, total, shown, truncated, counts: { by_status, by_stage, by_health }, calendar }`; each task carries `health { code, text, tone }` and `group`. `due_within_days` no longer includes overdue work |
| GET | `/tasks/mine` | signed in — owned, followed and tagged open tasks, each with `relation` (OWNER or SUPPORTING) and one `group`; `counts[relation][group]` equal the board's with that group's filter |
| PATCH | `/tasks/:id` | as before; a changed `due_date` needs `deadline_reason` and follows D1. The reply's `deadline_request` says APPROVED or PENDING (with why). An unchanged deadline is not a move |
| GET / POST / DELETE | `/task-views`, `/task-views/:id` | signed in — `{ name, query, department_id? }`; sharing with a department needs to manage it |

## Deadline changes, deferrals, blocks and the overdue review

Under `/task-review`. `project_id` filters by a real project (see
"Projects"), counting only projects the caller can see. The older grouping of
a parent task with its subtasks is the `parent_id` facet ("Parent task"),
which shows the task itself and its subtasks. Goals are objectives reached
through the key results a task is linked to; archived goals are left out.

| Method | Route | Permission |
|---|---|---|
| GET | `/overdue` | signed in — your overdue tasks and those you can approve (`mine` per task). Filters, each narrowing; a comma list within one is "any of": `project_id`, `parent_id`, `goal_id`, `department_id`, `assignee_id` (or `none`), `supporter_id`, `reporter_id`, `account_id`, `opportunity_id`, `tag`, `priority`, `stage`, `task_type`, `overdue_days` (at least N days late), `waiting=1`, `search`, `scope=mine/team/all` (default all), `sort=newest/priority` (default oldest first). Replies `{ tasks (up to 500), total, matching, mine, team, all_mine, all_team, capped, facets }`; `facets` has, per filter, every `{ value, label, count }`, where `count` is how many the choice would show with the other filters and the scope applied. Filters never widen what you can see |
| GET | `/waiting` | signed in — deadline changes, deferrals and blocks waiting for your decision, and your own waiting requests |
| POST | `/preview` | signed in — `{ items: [{ task_id, action: NEW_DATE/BLOCKED/DONE/DEFER, due?, reason?, review_date?, next_action?, dependency_text?, evidence?, evidence_url? }] }` → what each would do; writes nothing |
| POST | `/apply` | the same body; each item applied or asked for, with its result |
| GET | `/task/:id` | can see the task — `{ changes, blocks, can_approve }` |
| POST | `/task/:id/defer` | `{ reason, next_action, review_date, dependency_text?, dependency_task_id? }` |
| POST | `/task/:id/resume` | `{ due, reason }` — a new deadline, approved under D1; ends the deferral when approved |
| POST | `/task/:id/block` | `{ reason, dependency_text? }` |
| POST | `/changes/:id/approve`, `/decline`, `/withdraw` | an approver (never the owner); decline needs `note`; withdraw is the requester's |
| POST | `/blocks/:id/accept`, `/decline`, `/clear` | an approver; clear also the owner, follower or reporter |

## Task reminders

Under `/reminders`. Mode, timing and records: `settings.manage`, except where marked.

| Method | Route | Permission |
|---|---|---|
| GET / PUT | `/settings` | `{ mode: OFF/TEST/LIVE, beforeDueHours, atDue, managerNotice, quietStart, quietEnd, catchUpUntil, weeklyBacklog, coverageTime, email? }`. `email`: the Channels defaults `{ enabled, taskReminders, summaries, managerNotices, teamSummary, dailyCap (1–50) }`, each choice one of `BOTH`, `CHAT_ELSE_EMAIL`, `EMAIL`, `CHAT`, `BELL`. The reply's `reminders.email` also says whether email is `ready`, and if not the `reason`. TEST sends only to the administrator who set it; LIVE retires the old due-soon notice. Audited |
| GET | `/go-live` | the checks before Live: `{ checks: [{ key, label, ok, detail, fix }], mode, people: { total, connected, bounced } }` — Chat on, a test message delivered, people connected, email set up, the mode |
| GET / PUT | `/channels` | signed in, yourself only — how you hear: `{ task_reminders, summaries, summary_all_clear }` (PUT), and on GET also `choices`, `defaults`, `mode`, `chat { connected, why, enabled }`, `email { address, ready, why, bounced, bounced_at, bounced_reason }`, `now.task_reminders` (in words). PUT re-plans your open tasks; audited |
| POST | `/sample-email` | signed in — a sample reminder email to your own address only, marked SAMPLE (at most 3 in 10 minutes). `{ sent, to, subject }` or `{ sent: false, reason }` |
| POST | `/chat-steps` | `{ user_ids }` — "Send them the steps by email": how to connect Google Chat, one account email each (`CHAT_STEPS`), no password; skips anyone already connected, switched off or bounced. 400 when email is not set up. `{ results: [{ id, sent, reason }], sent }` |
| GET | `/preview?date=` | who would get what (default tomorrow), and whether it would go |
| GET | `/preview/summary/:userId` | a person's summary as it would be now, sent to nobody |
| GET | `/log?user_id=&days=` | your own; anyone's with `settings.manage` — summaries and reminders with their state and reason. Each row has its `channel` (`APP`, `CHAT`, `EMAIL`); an email is SENT once the email service took it, FAILED after its last retry, CANCELLED when every task in it closed first |
| POST | `/ack` | signed in — `{ task_id }`: "Got it" (opening the task does the same) |
| GET | `/task/:id` | can see the task — its reminders |
| GET | `/connections` | who is connected to Chat, who is not, last message status, departments without a summary space; and per person `email_ok`, `email_bounced`, `task_reminders`, `summaries`, `reached_by` (`Chat`, `email`); `email_ready`, `email_reason` |
| GET | `/coverage?refresh=1` | today's coverage check (stored; `refresh` recomputes); `/coverage/history` the last 30. A summary delivered by email counts; new reasons `EMAIL_BOUNCED`, `REACHES_NOBODY`; `email_ready`, `email_reason` |
| GET | `/audit?days=14` | read only — per person: summaries sent, emailed, bell only, skipped, failed (old skipped-as-sent rows read as skipped), reminders sent, by email, seen, failed, would send |
| POST | `/test` | `{ task_id, kind }` — a sample reminder to yourself, labelled TEST |

## Celebrations (birthdays)

See `EMPLOYEE_DETAILS.md`.

| Method | Route | Permission |
|---|---|---|
| GET | `/celebrations` | signed in — `{ today, birthdays_today: [{ id, full_name, department_name, month, day, mine, can_wish, wished }], upcoming: [{ …, date, in_days, words }], is_my_birthday, my_wishes, anniversaries_today: [{ id, full_name, department_name, years, mine, can_wish, wished }], anniversaries_upcoming: [{ …, date, in_days, years, words }], is_my_anniversary, my_years, my_anniversary_wishes }`: people who let everyone celebrate (and yourself), next 7 days; never a year of birth or a joining date. Anniversaries only while switched on |
| POST | `/celebrations/:userId/wish` | signed in — `{ message, kind?: BIRTHDAY (default) / ANNIVERSARY }` (≤ 280): on the day, to someone who lets everyone celebrate; one a year each, sending again changes it; the first notifies them |
| GET / PUT | `/celebrations/me` | signed in, yourself — `{ birthday: { month, day, year? } \| null, visibility, anniversary_visibility }` (each EVERYONE / ME_ONLY / NONE); GET also `choices` and `anniversary: { joining_date, visibility, celebrated }` (your own joining date, to you only) |
| GET / PUT | `/celebrations/settings` | `settings.manage` — `{ enabled, time, until, email, chat, announce, message, anniversaries, anniversaryMessage }`; `enabled` and `anniversaries` are true by default (greetings are automatic). GET also whether email and Chat are ready. Audited |
| POST | `/celebrations/test` | `settings.manage` — `{ kind?: BIRTHDAY / ANNIVERSARY }`: your own greeting now, labelled TEST: `{ bell, email, chat, skipped }` |
| GET | `/celebrations/log?limit=` | `settings.manage` — what went out, by person, kind (BIRTHDAY / ANNIVERSARY) and channel, with delivery |

`POST /users` also takes `employee_code`. `GET /users` includes `employee_code` (never a birthday).

## Black marks: fairness

| Method | Route | Permission |
|---|---|---|
| GET | `/blackmarks/rules` | as before, plus `repeat_unit: 'working days'` and `effective_from` |
| POST / PATCH | `/blackmarks/rules`, `/blackmarks/rules/:id` | as before; a new rule, new terms or switching a rule back on applies from now (`restarted` says so) |
| GET | `/blackmarks/rules/report` | `blackmark.view` — the live rules, overlaps, and what one late task costs before and now |
| POST | `/blackmarks/rules/:id/backfill/preview` | `blackmark.rules` — marks the rule would give earlier work; writes nothing but the preview record |
| POST | `/blackmarks/backfills/:id/apply` | `blackmark.rules` — `{ fingerprint, note }`; applies exactly the preview, or 409 if anything changed |
| GET | `/blackmarks/backfills` | `blackmark.rules` — previews and approvals |
| POST | `/blackmarks/:id/appeal` | the mark's own person — `{ reason, evidence_url? }`; one open appeal per mark |
| GET | `/blackmarks/appeals?status=` | yours; everyone's with `blackmark.waive` |
| POST | `/blackmarks/appeals/:id/decide` | `blackmark.waive`, not your own — `{ decision: WAIVE/UPHOLD, reason }` |
| POST | `/blackmarks/appeals/:id/withdraw` | the person who appealed |
| GET | `/blackmarks/recheck` | as before; each mark now carries `reasons` and `reason_words` |
| GET | `/blackmarks/review` | as before, plus `tasks_missed` and `mark_events` per member |

## My workspace

The caller's own home. Every personal route works on the signed-in person:
none takes a user id, so nobody can read another person's layout, snoozes,
reminders or preferences. See `docs/MY_WORKSPACE.md`.

| Method | Route | Permission |
|---|---|---|
| GET | `/workspace` | signed in — `{ version, source: TEMPLATE/CUSTOM, template, widgets (each with available, why, retired), home, home_choice, catalogue, scope_label, timezone, offers }`. `offers` lists one-time questions still unanswered, such as `todos` ("Add Today's plan to your workspace?") for people with their own saved layout |
| POST | `/workspace/offers/:key` | signed in — `{ answer: ADD / NO }`. ADD puts the widget at the top of your saved layout; either answer is remembered and the offer is not shown again |
| PUT | `/workspace/layout` | signed in — `{ version, widgets, force? }`. A newer saved version answers 409 `LAYOUT_CONFLICT` unless `force` (the person confirmed "Keep mine"). A widget you may not use cannot be added (400 `WIDGET_NOT_AVAILABLE`); one already there stays, shown as not available |
| POST | `/workspace/layout/reset` | signed in — back to your team's template; nothing else changes |
| PUT | `/workspace/home` | signed in — `{ home: WORKSPACE / OVERVIEW / null }` (null follows the rollout) |
| GET | `/workspace/attention?view=&snoozed=1&limit=&offset=` | signed in — `{ items, total, counts (one per view), snoozed, tiers, timezone }`. Views: today, coming, overdue, due_today, decisions, all |
| POST | `/workspace/attention/snooze` | signed in — `{ key, until }`; only an item in your own list, within 90 days |
| POST | `/workspace/attention/unsnooze` | signed in — `{ key }` |
| GET | `/workspace/decisions` | signed in — approvals waiting on you, each by its module's own rule |
| GET | `/workspace/waiting` | signed in — what you are waiting for: `{ what, from, since, promised, next_check, specific, overdue }` |
| GET | `/workspace/widgets/summary` | signed in — tiles, each `{ count, url }`; the count is the length of the list at `url` |
| GET | `/workspace/widgets/deals?scope=mine/team` | CRM — your open deals (team: for people whose CRM access shows team records) |
| GET | `/workspace/widgets/key_results` | Goals — your key results due a check-in or behind |
| GET | `/workspace/meetings` | signed in — `{ upcoming, to_arrange, awaiting_outcome }` |
| GET | `/workspace/meetings/:id` | someone who can see it |
| POST | `/workspace/meetings` | signed in — `{ title, status: SCHEDULED/TO_ARRANGE/TIME_PROPOSED, scheduled_at?, arrange_by?, proposed_at?, timezone?, location?, meeting_url?, participant_user_ids?, account_id? / opportunity_id? / lead_id? }`. Links to CRM records need `crm.activity.log` and access to them. Sends no invitation |
| POST | `/workspace/meetings/:id/propose`, `/confirm`, `/reschedule`, `/cancel`, `/outcome` | the meeting's owner, its creator, the person arranging it, or `crm.manage.any` |
| GET / PUT | `/workspace/origin/:kind/:id` | kind lead, deal or application — read: anyone who can see it; change "introduced by": the people working on it. Audited |
| GET | `/workspace/handover-check?opportunity_id=&to_user_id=` | can see the deal — open tasks and meetings on it held by someone else |
| POST | `/workspace/handover-reassign` | `task.assign` and a part in the deal — `{ opportunity_id, to_user_id, task_ids, meeting_ids }`; only the chosen ones, only on that deal |
| GET | `/workspace/reminders` | signed in — every rule that can reach you (new and older), your choices (each rule's `email`), channels (`email`: whether email can reach you; push: false), `email_why`, your own reminders, timezone. The Library's rules (group `Library`) are listed only while the Library is on and you can use it, with `library_mode` (OFF/TEST/LIVE) |
| PUT | `/workspace/reminders/rules/:key` | signed in — `{ enabled, at_time?, chat?, email? }`; off cancels only your pending reminders of that rule. `email` left out keeps your earlier choice. `PERSONAL` takes only `chat` and `email` (where your own reminders arrive) |
| GET / POST | `/workspace/reminders/personal` | signed in — your own "remind me" reminders; POST `{ entity_type, entity_id, remind_at, note? }` on a record you can see (404 "Not available" otherwise). `entity_type` `TODO` is your own to-do only; ticking or removing it cancels the reminder. `LIBRARY_ITEM` is a library document you can see; for one in a limited place, Chat and email say "Your reminder about a document in …" without its title or your note (the bell shows both) |
| PUT | `/workspace/reminders/personal/:id` | yours only (someone else's is 404) — "Change my reminder" |
| POST | `/workspace/reminders/personal/:id/cancel` | yours only |
| GET | `/workspace/reminders/log?days=` | signed in — your workspace reminders and what happened to each |
| GET | `/workspace/timezones` | signed in |
| PUT | `/workspace/me/timezone` | signed in — `{ timezone | null }` (null: the company calendar's) |
| GET | `/workspace/templates` | `settings.manage` — templates, how many people follow or customised each, the whole catalogue |
| PUT | `/workspace/templates/:key` | `settings.manage` — `{ name, layout, applies_departments, applies_roles }`; presentation only |
| GET | `/workspace/templates/for/:userId` | `settings.manage` and `user.view` — which template applies to a person (never their layout) |
| GET / PUT | `/workspace/settings` | `settings.manage` — `{ rollout: { mode: PILOT/EVERYONE/OFF, departmentIds }, reminderMode: OFF/TEST/LIVE, libraryReminderMode: OFF/TEST/LIVE }`. `libraryReminderMode` is the Library's date reminders' own switch: it starts in `TEST` with nobody to receive them (`libraryTestRecipientId: null`), so nothing is sent until an administrator chooses; choosing `TEST` makes the caller the one test recipient (see "Library", phase 3) |

`GET /auth/me` and the sign-in response now include `timezone` and
`workspace_home` (whether My workspace is the person's home). `GET /tasks`
accepts `assigned_by` (work a person created for someone else).

## Projects

Under `/projects`, behind the Projects switch (off: every route answers 404).
See `docs/PROJECTS.md`. A project nobody may see answers 404, never 403.
**Manage** means the project's lead, a manager with `project.create` in the
project's department, or `project.manage.any`. Every page-changing route
replies with the whole page, as `GET /projects/:id` does.

| Method | Route | Permission |
|---|---|---|
| GET | `/projects` | signed in — `?mine=true&status=open/PLANNED/ACTIVE/ON_HOLD/COMPLETED/CANCELLED&department_id=&lead_id=&search=`. Replies `{ projects (each with numbers), can_create, labels }`. Numbers count the tasks the caller can see |
| GET | `/projects/options` | signed in — open projects the caller can see, with their milestones and (with goal linking) key results, for pickers |
| POST | `/projects` | `project.create` (own department) or `project.manage.any` — `{ name, done_looks_like?, department_id, lead_user_id, status?, visibility?: DEPARTMENT/EVERYONE, start_date?, target_date?, member_ids?, opportunity_id? (a won deal or selected application), color? (#RRGGBB, the notebook stamp; none uses the department's) }` |
| GET | `/projects/:id` | can see it — `{ project, links (key results, origin deal, delivery record, meetings: each only if the caller may see it), numbers, members, contributors, updates, can_manage, can_add_tasks }` |
| GET | `/projects/:id/activity` | can see it — a task line names the task only for people who can see the task |
| PATCH | `/projects/:id` | manage — any field above, plus `engagement_id` (null unlinks). Completing or cancelling with open tasks answers 409 `OPEN_TASKS` with the list, until `open_task_actions: [{ task_id, action: KEEP/MOVE/REMOVE, to_project_id? }]` says what happens to each |
| GET | `/projects/:id/open-tasks` | can see it — open tasks with their deadline health (for a project on hold) |
| GET | `/projects/:id/member-check?user_id=` | can see it — `{ ask, … }`: whether giving a task to that person should ask "Add them to the project?" |
| POST / DELETE | `/projects/:id/members`, `/projects/:id/members/:userId` | manage — `{ user_id }`. The lead cannot be removed |
| POST / PATCH / DELETE | `/projects/:id/milestones`, `/projects/:id/milestones/:mid` | manage — `{ name, description?, target_date?, position?, reached? }`. "Reached" is set by a person. Deleting a milestone leaves its tasks with none |
| POST | `/projects/:id/updates` | the lead (or `project.manage.any`) — `{ health: ON_TRACK/AT_RISK/OFF_TRACK, note }` |
| POST | `/projects/:id/tasks` | can see it, and edit each task — `{ task_ids, milestone_id? }`. Subtasks come with their parent |
| POST | `/projects/:id/tasks/remove` | can see it, and edit each task — `{ task_ids }`: out of the project (the undo of the two tools below) |
| GET | `/projects/from-task/:taskId/preview` | can see the task — the project a top-level task and its subtasks would make. Writes nothing |
| POST | `/projects/from-task/:taskId` | may create in the task's department, and edit the task — `{ name?, lead_user_id? }` |
| GET | `/projects/from-tag/preview?tag=` | signed in — open tasks the caller can see with the tag, each with `can_move` and `why_not`. Writes nothing |
| POST | `/projects/from-tag` | `{ tag, task_ids, project_id? or project: { name, department_id?, lead_user_id?, status? } }`. A new project needs the create permission |
| GET | `/projects/from-deal/:oppId/preview` | CRM, can see the deal — the form filled in for "Start a project" on a won deal or selected application. Writes nothing |
| GET | `/projects/for-deal/:oppId`, `/projects/for-engagement/:engId` | the projects a deal started, or the one linked to a delivery record, that the caller can see |
| POST / DELETE | `/projects/:id/key-results`, `/projects/:id/key-results/:krId` | Goals, manage — `{ key_result_id }`: context only, never `TASK_ROLLUP` |
| GET / POST | `/projects/:id/key-results/:krId/link-tasks` | Goals; POST also `okr.link.task` — the preview shows the key result's progress before and after; POST `{ task_ids }` links exactly those |

`GET /tasks` takes `project_id` and `milestone_id` (each also `none`), and each
task row carries `project_id`, `project_name` (or `project_hidden` when the
caller cannot see the project), `milestone_id` and `milestone_name`.
`POST` and `PATCH /tasks` take `project_id` and `milestone_id`; a subtask
always follows its parent.

## To-dos

Under `/todos`, behind the To-dos switch (off: every route answers 404; the
data is kept). See `docs/TODOS.md`. **Every route acts for the signed-in
person only.** Another person's to-do, list, routine, pin, note or step
answers 404, whatever the caller's role. The one shared view is
`/record/:type/:id`, for people who can see that record.

A day is `YYYY-MM-DD` in the person's timezone (else the company's);
`planned_on` also takes `TODAY` and `TOMORROW`, and `null` means Someday. A
time is `HH:MM`. Links are `{ type, id }` with type `TASK`, `PROJECT`,
`KEY_RESULT`, `OBJECTIVE`, `DEAL`, `APPLICATION` or `MEETING`; a record the
caller cannot see answers 404 "That record is not available".

Every item in a reply has one shape, whether it is a to-do, a step or a pin:
`{ source: TODO/STEP/PIN, key, id, title, done, done_at, planned_on,
planned_time, position, link, shared, carried_from, starred, stamp,
updated_at, … }`. With `what_i_did`, done items also carry `chain` (the
record's project, tasks, key results, objectives and departments), worked
out when read.

| Method | Route | Notes |
|---|---|---|
| GET | `/todos/today` | Today's plan: `{ day, timezone, carried, items, meetings, left, done_count, carried_count, … }`. `left` is the header's count |
| GET | `/todos/count` | `{ left, day }`: the same function as `/today` |
| GET | `/todos/day/:day`, `/todos/week/:day` | a notebook page (`today` accepted). Today adds the day's notes, the lines moved away and the person's switches; another day shows what was planned on it, open or done |
| GET | `/todos/month/:month` | `YYYY-MM`: per day, how many lines and how many open |
| GET / PUT | `/todos/notes/:day` | the day's private notes; PUT `{ body }` (up to 10,000 characters) |
| POST | `/todos/notes/:day/to-todo` | `{ line, client_key? }` — one line of the notes becomes a to-do for that day; the note keeps it |
| GET | `/todos/upcoming`, `/todos/anytime` | the next 14 days; Someday |
| GET | `/todos/done?q=&limit=&what_i_did=1` | done lines, newest first; `what_i_did` groups them by project, task, goal, department and record |
| GET | `/todos/plan-suggestions` | Plan my day: due and overdue tasks, steps planned for other days, this week's milestones, today's meetings. Adds nothing |
| GET | `/todos/parse?text=` | the task reference in a line, if the caller can see it (a removable chip) |
| GET | `/todos/link-search?q=&type=` | records the caller can link to |
| PUT | `/todos/prefs` | `{ hide_done?, handwriting?, haptics? }` |
| POST | `/todos/order` | `{ keys }`: the caller's items in their new order |
| POST / DELETE | `/todos/pins`, `/todos/pins/:id` | `{ task_id, day? }` — a task the caller can see, pinned to a day (default today). A pin is not a copy; removing it changes nothing on the task |
| PATCH | `/todos/steps/:id` | a step the caller owns — `{ planned_on?, planned_time?, done? }` |
| POST | `/todos/steps/:id/unshare` | the person who added the step, or its owner — back to a private to-do; the task's activity keeps "removed a step" |
| GET / POST | `/todos/lists` | the caller's lists; POST `{ name, link_type?, link_id? }` |
| GET / PATCH / DELETE | `/todos/lists/:id` | PATCH `{ name?, link? }`; DELETE archives the list |
| POST | `/todos/lists/:id/use-again` | a copy with every item unticked |
| GET / POST | `/todos/routines` | POST `{ title, repeat_kind: WORKING_DAYS/WEEKLY/MONTHLY, weekdays? (1–7, Monday first), month_day? (1–31), planned_time?, note?, link_type?, link_id? }` |
| PATCH | `/todos/routines/:id` | the same fields; future items only |
| POST | `/todos/routines/:id/stop` | stops it; the items it made stay |
| GET | `/todos/record/:type/:id` | can see the record — its shared steps (title, who, when; never the note), and `mine` / `mine_count`: the caller's own private to-dos linked to it |
| POST | `/todos` | `{ title, planned_on?, planned_time?, note?, list_id?, link_type?, link_id?, shared?, client_key?, read_ref? }`. 201, or 200 with `duplicate: true` when `client_key` was already used. `shared` with a link shares it on that record (on a task it becomes a step). Without a link, a task reference the caller can see links it privately |
| POST | `/todos/batch` | `{ lines (up to 50), client_key?, … }` — pasted lines, one to-do each, after "Add 6 to-dos?" |
| PATCH | `/todos/:id` | `{ title?, note?, planned_on?, planned_time?, position?, list_id?, link?, done?, starred?, still_want?, changed_at? }`. Moving to another day is recorded, so the old page shows "→ Mon 16 Nov". A `changed_at` older than the last change keeps the newer words and says `stale` |
| DELETE | `/todos/:id` | removes it and cancels its reminder |
| POST | `/todos/:id/became-task` | `{ task_id }`, after "Make it a task" saved the task: the line shows "Became WS-40" |
| GET | `/todos/:id/share-preview` | who would see it if shared, in words. Writes nothing |
| POST | `/todos/:id/share`, `/todos/:id/unshare` | onto its linked record, or back to private |

Steps are task checklist items (see "Tasks"). The worker makes each routine's
item once a day at the start of the person's day, and never backfills.

## Applications

Deals in the "Applications & programmes" pipeline. Behind the CRM switch and
`crm.view`; changes need `crm.activity.log` and a part in the application,
as for deals.

| Method | Route | Notes |
|---|---|---|
| GET | `/applications?scope=mine/team&group=PREPARING/SUBMITTED/DECIDED` | with `counts` per group, decorated deadlines and status checks |
| GET | `/applications/:id` | the application, rounds, updates, its tasks (the same task ids as everywhere), meetings, history |
| POST | `/applications` | `crm.create` — `{ name, account_id or organiser_name, application_type, opportunity_url?, deadline_date | deadline_at_local + deadline_timezone }` |
| PATCH | `/applications/:id` | type, link, reference, expected response date, next check date, deadline (recorded in the history), introduced by |
| POST | `/applications/:id/submitted` | `{ submitted_on, submitted_link?, reference?, correction_reason? }` — the only way it becomes submitted; a second time needs a reason (409 `ALREADY_SUBMITTED` otherwise) |
| POST | `/applications/:id/updates` | `{ kind: ACKNOWLEDGEMENT / FOLLOW_UP_SENT / RESPONSE / OUTCOME, happened_on, summary?, reference?, next_check_on?, result?, onboarding_task_title? }` |
| POST | `/applications/:id/tasks` | `{ title, due_date?, assignee_id? }` — an ordinary task linked to the application |
| POST / PATCH | `/applications/:id/rounds`, `/applications/:id/rounds/:roundId` | each round keeps its own deadline |

## WhatsApp broadcasts

Under `/sales` (CRM on, `crm.view`). See `docs/WHATSAPP_BROADCASTS.md`. Seeing
broadcasts needs `marketing.view`. Each change checks its own email-marketing
permission, and approval follows the email-marketing approval setting.
Switched off (Settings → Integrations), the broadcast routes answer 404.

**Opt-ins, on a lead** (`GET /sales/leads/:id` now includes `whatsapp`:
`{ phone, optin, wrote_first_at, opted_out, agreed, can_broadcast, why }`):

| Method | Route | Notes |
|---|---|---|
| POST | `/sales/leads/:id/whatsapp-optin` | `crm.activity.log`, can see the lead — `{ how: ON_CALL / IN_PERSON / OTHER, note? }` (a note is needed for OTHER). 201, or 200 with `already: true` when the number already agreed. 409 when the number opted out |
| POST | `/sales/leads/:id/whatsapp-optin/remove` | `crm.activity.log` — `{ reason }` |

`GET /sales/leads` also takes `wa_optin=yes/no` (agreed and not opted out, or
not). Enquiry forms (`POST/PATCH /sales/capture/forms`) take
`whatsapp_optin_text`: the form then shows an optional tick box, and ticking
it records an opt-in. Lead imports map a **WhatsApp opt-in** column (`yes`
records one).

**Broadcasts:**

| Method | Route | Permission and notes |
|---|---|---|
| GET | `/sales/broadcasts` | `marketing.view` — `{ broadcasts (each with can and, once sending has started, progress), room: { in_hours, sent_last_24h, left_today, dailyLimit, sendFrom, sendUntil, … }, whatsapp: { configured, missing } }` |
| GET | `/sales/broadcasts/options` | `{ templates (each with usable, why_not, body), sources, views, skip_words }` |
| POST | `/sales/broadcasts` | `marketing.manage` — `{ name, filters, template_name?, template_language?, variables? }`. `filters` keeps only the lead list's own filters and a broadcast view; `variables` is one `{ source, text?, fallback? }` per blank |
| GET | `/sales/broadcasts/:id?people=1&reason=&offset=&limit=` | Before sending: `list: { matched, will_send, skipped: [{ code, n, words }] }` and `sample`. After: `progress: { pending, sent, failed, skipped, delivered, read, replied, opted_out_after, reasons }`. With `people=1`, the people, filtered by a skip code (`SEND` for those who get it) or a status |
| PATCH | `/sales/broadcasts/:id` | `marketing.manage`, before sending starts. A change to the list, template or blanks sends an approved or waiting broadcast back to DRAFT |
| POST | `/sales/broadcasts/:id/submit` | `marketing.manage` — DRAFT → IN_REVIEW (or APPROVED when approval is switched off). 400 with `problems` when it cannot go |
| POST | `/sales/broadcasts/:id/approve` | `marketing.approve`, not the submitter (unless self-approval is allowed) — `{ note? }`. Stores the fingerprint and `approved_count` |
| POST | `/sales/broadcasts/:id/request-changes` | `marketing.approve` — `{ note }` → DRAFT |
| POST | `/sales/broadcasts/:id/send` | `marketing.send` — `{ send_at? }`. Only exactly what was approved, and only with WhatsApp connected (409 otherwise). A future `send_at` (up to 60 days) schedules it |
| POST | `/sales/broadcasts/:id/pause`, `/resume` | `marketing.send` |
| POST | `/sales/broadcasts/:id/cancel` | `marketing.manage` or `marketing.send` — `{ reason? }`; what has not gone is skipped |
| POST | `/sales/broadcasts/:id/retry-failed` | `marketing.send` — puts back messages WhatsApp did not accept (fewer than 5 tries); `retrying` says how many |
| POST | `/sales/broadcasts/:id/test` | `marketing.manage` or `marketing.approve` — the template to the caller's own phone (profile), with the first person's values |

`PUT /sales/settings` takes `whatsapp.broadcasts: { enabled, dailyLimit,
sendFrom, sendUntil, minDaysBetween, batchSize }` (`crm.settings`). The sales
worker sends a batch per pass. Each message carries `broadcast_id` and the
key `wa-broadcast:<broadcast>:<recipient>`.

## WhatsApp chat sync

See `docs/WHATSAPP_CHAT_SYNC.md`. Switched off (the default), the reads answer
`{ enabled: false }` and the changes that need it answer 409 `CHAT_SYNC_OFF`.
Personal numbers show as `…1234` except to their holder and the admin role.
Message words come back only for those the reading rule lets in (`readable`).

`PUT /sales/settings` takes `whatsapp.chatSync: { enabled, keepMonths (1–120),
allowPersonal, staffPolicy: { en, hi }, waitingHours }` (`crm.settings`).
New policy words make a new version. Switching on answers 409
`CHAT_SYNC_BLOCKED` with `blockers` until the policy, the published customer
paragraph (`calls.privacyNotice.whatsapp: { en, hi }`) and the keep-for time
are set. `GET /sales/leads` takes `wa_chat_user`, `wa_chat_number`,
`wa_chat_state` (`any`, `none`, `they_last`, `we_last`) and `wa_chat_days`, and
each lead carries `wa_chat_chips`. Leads take `whatsapp_phone`; organization
contacts take `whatsapp`.

**My WhatsApp** (`/sales/my-whatsapp`, `crm.view`, no check-in needed):

| Method | Route | Notes |
|---|---|---|
| GET | `/sales/my-whatsapp` | `{ enabled, policy: { version, en, hi, acknowledged }, numbers, attributed, chats_to_link, do_not_sync }` |
| POST | `/sales/my-whatsapp/numbers/:id/on` | `{ version }`: the policy version read and ticked |
| POST | `/sales/my-whatsapp/numbers/:id/pause` | |
| POST | `/sales/my-whatsapp/numbers/:id/withdraw` | `{ choice: KEEP / REMOVE }` |
| GET, POST | `/sales/my-whatsapp/do-not-sync` | POST `{ number, note?, remove_existing? }` → 201 |
| POST | `/sales/my-whatsapp/do-not-sync/:id/remove` | |
| POST | `/sales/my-whatsapp/links/:id/not-a-lead`, `/undo` | A chat with no number: its name and time go at once; undo offers it again |
| POST | `/sales/my-whatsapp/remove` | `{ lead_id? , contact_id?, message_ids? }`: chats attributed to the caller |
| POST | `/sales/my-whatsapp/numbers/:id/extension-code` | `crm.activity.log`: a one-time code (`KEY-XXXX-XXXX`, 10 minutes) to pair the WhatsApp Web extension with one of the caller's switched-on numbers. 201; 429 after five an hour |
| GET | `/sales/my-whatsapp/extension-sessions` | The caller's open extension sign-ins |
| POST | `/sales/my-whatsapp/extension-sessions/:id/end` | Signs that browser out |
| GET | `/sales/my-whatsapp/extension.zip` | `crm.activity.log`: the extension, built for this server's address (409 while the extension is not allowed) |

**Settings and numbers** (`/sales`, behind the CRM's check-in guard):

| Method | Route | Permission and notes |
|---|---|---|
| GET | `/sales/wa-chat/settings` | `crm.settings` — `{ settings, blockers, notice: { draft_paragraph, published_paragraph, published, missing }, suggested }` |
| GET | `/sales/wa-chat/numbers?removed=1` | `crm.settings` — `{ numbers (state, state_label, holder, route, official, still_connected, meta_disconnected, …), unknown_business_numbers }` |
| GET | `/sales/wa-chat/numbers/suggestions?user_id=` | `crm.settings` — the person's profile phone and SIM numbers |
| POST | `/sales/wa-chat/numbers` | `crm.settings` — `{ number, label?, kind: COMPANY / PERSONAL, business_app?, user_id, from_date? }` → 201 |
| PATCH | `/sales/wa-chat/numbers/:id` | `crm.settings` — `{ label?, business_app? }` |
| POST | `/sales/wa-chat/numbers/:id/hand-over` | `crm.settings` — `{ user_id, from_date? }` |
| POST | `/sales/wa-chat/numbers/:id/pause`, `/remove` | `crm.settings` |
| POST | `/sales/wa-chat/numbers/:id/official` | `crm.settings` — `{ phone_number_id, waba_id, token_env? (the name of a server setting, never a token), connected_at, history_by_partner? }` |
| POST | `/sales/wa-chat/numbers/:id/history` | `crm.settings` — the one history import, within 24 hours of connecting, where TaskFlow holds the token. 409 with a `code` when it cannot be asked |
| POST | `/sales/wa-chat/links/:id/link` | `crm.activity.log` — `{ lead_id }` or `{ contact_id }`, `number_choice?` |
| GET, POST | `/sales/wa-chat/do-not-sync?scope=COMPANY` | POST `crm.settings` — `{ number, note?, reason?, remove_existing? }` |
| POST | `/sales/wa-chat/do-not-sync/:id/remove` | `crm.settings` |
| GET | `/sales/wa-chat/report?from=&to=&waiting_hours=` | Per person and number: leads, sent, received, waiting; only the people the caller may see in the agents report |
| GET | `/sales/wa-chat/number-picker?q=` | Staff numbers for the lead list's filter |
| GET | `/sales/wa-chat/extension-sessions` | `crm.settings`: every open WhatsApp Web extension sign-in |
| POST | `/sales/wa-chat/extension-sessions/:id/end` | `crm.settings`: signs it out at once |

**The WhatsApp Web extension** (`/wa-extension`, before the sign-in; `Authorization: Extension <token>`, `X-Extension-Version`; nothing else in TaskFlow takes this token):

| Method | Route | Notes |
|---|---|---|
| POST | `/wa-extension/pair` | `{ code, label? }` → 201 `{ token, expires_at, number, user }`. 401 for a wrong, used or expired code (five wrong tries end a code); 429 after 20 failures an hour from one address |
| GET | `/wa-extension/config` | `{ min_version, latest_version, batch_max, grant_minutes, number, user, expires_at }` |
| POST | `/wa-extension/check` | `{ number }` → `{ store: false, reason: NOT_A_LEAD / DO_NOT_SYNC / OWN_NUMBER }` or `{ store: true, reason: LEAD, grant, grant_minutes }`. Never says who the lead is |
| POST | `/wa-extension/messages` | `{ number, grant, items[≤200]: { providerId (the message's data-id), chatNumber, direction?, kind?, body?, fileName?, sentAt, live?, deleted?, edited? } }` → `{ counts, settled, rejected, stop? }` after the commit. 409 `CHAT_MISMATCH` (nothing stored) unless the grant, `number`, and every item's `chatNumber` and id name the same chat; 409 `GRANT_INVALID`; 429 over 600 a minute |
| POST | `/wa-extension/sign-out` | |

Every call answers 401 (`details.reason`) once the sign-in has ended: expired (30 days), idle (7 days), the number paused, handed over or removed, the person deactivated, or chat sync or the extension switched off. 426 for an extension older than `WA_EXTENSION_MIN_VERSION`.

**On the lead and the organization:**

| Method | Route | Notes |
|---|---|---|
| GET | `/sales/leads/:id/wa-chats?before=` | 100 at a time, newest first: `{ messages, numbers, next_before, chips, elsewhere, whatsapp_link, whatsapp_opted_out, privacy_notice_sent_at, stop_prompt, my_numbers, time_zone }`. A read of someone else's chats is recorded |
| POST | `/sales/leads/:id/wa-chats/preview?number_id=&own_name=&number_choice=&name_ticked=&file_name=` | `crm.activity.log`, can work the lead — the chat text as `text/plain` (at most 5 MB; a `.zip` is refused with 415 `ZIP`: the browser opens it). Saves nothing. `needs` lists what to answer |
| POST | `/sales/leads/:id/wa-chats/import?…` | The same, saved → 201 with `counts` |
| POST | `/sales/leads/:id/wa-chats/erase` | The admin role — `{ reason, never_again? }` |
| POST | `/sales/leads/:id/wa-chats/opened` | `crm.activity.log` — "Message on WhatsApp" was used (an internal timeline entry) |
| POST | `/sales/leads/:id/privacy-notice-sent` | `crm.activity.log` — the privacy notice was shared |
| GET | `/sales/accounts/:id/wa-chats` | The organization's contacts' chats |
| POST | `/sales/contacts/:id/wa-chats/erase` | The admin role — `{ reason, never_again? }` |

**Webhooks (public, under `/s`):** `POST /s/whatsapp` (the company's, signed
with the app secret) also takes staff numbers' `messages`,
`smb_message_echoes`, `history` and `account_update` deliveries, routed by
phone number id, with bodies up to 3 MB. `POST /s/whatsapp/partner/:secret`
takes the same from a partner; 404 unless `WHATSAPP_CHAT_SYNC_PARTNER_SECRET`
is set and matches.

**Google Sheets (`docs/CRM_GUIDE.md`):**

| Method | Path | Who, and what |
|---|---|---|
| GET | `/sales/capture/sheets` | `crm.settings` — the linked sheets, never a key |
| POST | `/sales/capture/sheets` | `crm.settings` — `{ name, campaign_id? }` → 201 `{ sheet, script }`; the script holds the key and is returned once |
| POST | `/sales/capture/keys/:id/revoke` | `crm.settings` — stops a sheet's link, as for any key |
| POST | `/s/sheet/check` | The sheet's key — `{ header }` → `{ recognised, ignored, name, phone, timestamp }`; 400 without a name and a number column |
| POST | `/s/sheet` | The sheet's key — `{ header, rows: [{ row, values }], old? }`, at most 50 rows → `{ results: [{ row, result, ref?, message? }] }` |

`result` is `added`, `already` (a lead has the number), `check` (with the
reason) or `retry` (not stored; send it again). `old: true` adds no note to a
known lead and runs no automation. A row sent twice is stored once. 30 requests
a minute per sheet, then 429. A sheet's key works at no other address, and no
other key works here.

## Library

Under `/library`, behind the Library switch (Settings → Workspace,
`PUT /workspace/settings { modules: { library: true } }`, `settings.manage`;
off by default; `GET /workspace/settings` also says `library_has_spaces`,
whether any space exists, so the switch reads "Turn on and set up" only
before the first ones). See `docs/LIBRARY_PLAN.md`. The mount is
`requireAttendance`, then the switch, then `library.view`:

- switched off: every route answers 404 "The Library is switched off". The
  data is kept. `GET /settings` carries only `library: { enabled }`, never a
  name;
- without `library.view`: 403;
- before the day's check-in: reads work, changes answer as every work page
  does (super admins are never asked to check in).

**One rule for what a person sees.** A space open to everyone is seen by
everyone who can use the Library, viewers included. A limited space, its name,
its count and everything in it, only by the people on its list (by name or
through their department) and super admins. Admins are treated like anyone
else. Archived spaces and folders, and more private folders, are seen only by
the space's managers and super admins (and, for a more private folder, the
people on its list). A hidden id and an id never used answer the same
`404 { "error": "Not found" }`. Seen but not allowed answers 403.

A change that lets more people see something answers 409 until it is sent
again with `confirm_widen: true`. The body follows the usual error shape:
`{ "error": "2 more people will be able to see everything in this space: Priya Example, Sam Example. Confirm to save.", "details": { "code": "WIDENS_ACCESS", "adds": 2, "sample": [names], "documents": 1 } }`.
`documents` counts only what the caller can see.

Roles in a space: `VIEW` (Can view), `ADD` (Can add), `MANAGE` (Manages).
Audiences: `EVERYONE`, `LIMITED`. Expected sharing: `RESTRICTED`, `DOMAIN`,
`ANYONE_WITH_LINK`.

**Overview**

| Method | Route | Permission and notes |
|---|---|---|
| GET | `/library/access` | `{ has_spaces, can_make_space, can_set_up, starters_left[{ key, name }] }`. `can_make_space` is `library.manage`; `can_set_up` and `starters_left` are for super admins only (others get `false` and `[]`) |
| POST | `/library/ask` | Can use the Library — Ask for it ("Nothing called … that you can see"): `{ words }` (2 to 300 characters) → 204. One in-app notice, type `library_ask` ("Ana Example is looking for a document", the words as typed), to every active person who holds `library.manage` and can use the Library (role defaults, plus extras, minus what was taken away), and every super admin, apart from the asker. It names no space and says nothing about what the asker searched or cannot see. Five an hour per person: then 429 "You have asked 5 times in the last hour. Try again in 12 minutes." The words may hold a web address: they go into the notice only, never into the Library's history. `library_` notices are never relayed to Google Chat, even if a setting lists them, and no email reads them |
| GET | `/library/home` | `{ spaces[], owners[{ id, full_name }], starred[], recent[], new_in_spaces[], featured[], coming_up[] }`. `owners`: the owners of every document the caller can see, for the Owner filter. A space is `{ id, name, description, icon, color, position, audience, my_role, people_count (limited spaces only, else null), item_count, updated_at, archived }`; counts are of what the caller can see. `starred`: the caller's stars, up to 50. `recent`: the caller's own opens in the last 30 days, up to 20, each with `last_used_at` (nobody else ever sees them; rows go after 90 days). (1b) `new_in_spaces`: up to 10 Current documents whose current version was added in the last 14 days, newest first, each adding `news{ what: "ADDED"\|"NEW_VERSION", label ("Added", "New version (v2)"), at, by{ id, full_name }\|null, version_no }`; what the caller added themselves (the document, or that version) is left out, and so are drafts. `featured`: up to 8 Featured documents, by position (lowest first, across spaces), then the most recently changed. `coming_up` (the screen shows it only when it is not empty): up to 10 Current documents the caller owns or that sit in a space they manage, whose next date falls from today to 60 days ahead, nearest first, each adding `coming{ date, label, in_days }` (`in_days` 0 is today). All three hold only documents the caller can see, never archived ones or ones in an archived space or folder |

A document row, wherever one appears, is `{ id, title, kind, status,
space{ id, name }, folder{ id, name }|null, path[{ id, name }], version{ id,
no, label, link_type, url, added_at }|null, owner{ id, full_name, avatar_color
}|null, sharing{ value, how, by_name, at, wider, narrower }, next_date|null,
next_date_label|null, notice_on|null, tags[], starred, featured, archived,
limited, created_at, can{ edit, move, archive } }`.
`limited` is the limited-place test the server applies everywhere (a limited or
archived space, or a more private or archived folder above it).
`version` is the current one only; `url` is its clean address. `path` lists
the folders from the space down. `wider` and `narrower` compare the sharing
with what the space expects.

**The next date (1b).** `next_date` is the nearest date that matters for the
document's kind, today or later in the company's time zone, as `YYYY-MM-DD`;
`next_date_label` names it in the kind's words. The rule is `nextDate()` in
`shared/libraryKinds.js`, and the server builds its SQL from the same map
(`DATE_SOURCE_KINDS`), so rows, Coming up, `has_date_within` and `sort=date`
agree:

| Date | `next_date_label` | Counts for |
|---|---|---|
| Ends on minus the notice period | Renew or give notice by | MOU, NDA, Contract, Term sheet, Letter of intent, Lease, Other |
| `expires_on` | Ends on (Valid until for Company and IP kinds) | the agreements, every Company and IP kind, Other |
| `review_on` | Review by | Policy, Procedure (SOP), Other |
| `details.next_fee_due` | Next fee due | Patent |

Decks and documents have none, so a date sent for one never makes a next
date. On the same day the notice date comes before the end date. `notice_on`
is "Renew or give notice by" itself (`expires_on` minus `notice_days`), worked
out, never typed, and given whether or not it has passed (null when either is
missing).

**Spaces**

| Method | Route | Permission and notes |
|---|---|---|
| POST | `/library/spaces/starter` | Super admins — `{ spaces?[{ key, name? }] }`; without `spaces`, all 13. A new name holding a web address → 400 before anything is made, as for `POST /spaces`. Makes the starters not yet made, with their folders (a folder the starter marks private is made more private: only managers see it until it has a list), adds the caller as Manages, and skips the rest without a word → 201 `{ spaces[] }` (200 with `[]` when none were left) |
| POST | `/library/spaces` | `library.manage` — `{ name, description?, icon?, color?, audience, everyone_can_add?, expected_sharing?, people?[{ user_id, role }], departments?[{ department_id, role }], folders_from_starter? }` → 201, the same answer as `GET /spaces/:id` without `folders`. The maker is added as Manages. `expected_sharing` defaults to `RESTRICTED` for a limited space and `DOMAIN` for an open one. A starter's folders can be copied; the space gets no starter mark |
| GET | `/library/spaces/:id` | Can see it — `{ space{ …the space above, everyone_can_add, expected_sharing, source_url, archived_at, created_at }, my_role, needs_look (open items, managers only, else null), needs_look_reasons (how many reasons Needs a look works out now, managers only, else null), can{ add, manage }, folders[], owners[{ id, full_name }] }`. `owners`: the owners of the documents in the space the caller can see, for the Owner filter. A folder is `{ id, parent_id, name, description, source_url, position, depth, is_private, people_count, archived, item_count, folder_count, can{ rename, manage, add } }` (`source_url`, 1b: "Also in Drive", its clean form, or null). `folders` lists only the folders the caller can see, so a more private folder they are not on, and everything below it, is not there and is in no count. `people_count` ("More private · 4 people") is for a more private folder: the people who can see it, its space's managers included and super admins apart; null for the others |
| PATCH | `/library/spaces/:id` | The space's managers — `{ name?, description?, icon?, color?, position?, audience?, everyone_can_add?, expected_sharing?, source_url?, confirm_widen?, convert_departments? }` → the space, with `change{ adds, removes }`. Limited to Everyone answers 409 `WIDENS_ACCESS` without `confirm_widen` when anyone would gain access ("Everyone can add" changes who may add, not who may see). Restricted while departments are on the list → 409 `{ error, details: { code: "NAMED_PEOPLE_ONLY", departments[{ id, name, role, people }] } }` unless `convert_departments: true`: the department grants end and their people are added by name, so nobody's access changes. (1b) `source_url` ("Also in Drive"): the space's own Google Drive folder. It passes the same address check as a document's link and must be a Drive folder with its id (`DRIVE_FOLDER`, `drive.google.com/drive/folders/<id>`); anything else → 400 "Also in Drive takes the link of a Google Drive folder, and this is a Google Doc. Open the folder in Drive and copy its address." `null` or `""` clears it. TaskFlow never fetches it. `GET /spaces/:id` gives its clean form (no `/u/N/`, no `authuser=`) to anyone who can see the space. The history records `drive_folder: "SET"\|"CHANGED"\|"CLEARED"`, never the address |
| GET | `/library/spaces/:id/people` | Can see it — `{ audience, people[{ id, full_name, avatar_color, role, uses_library, super_admin }], departments[{ id, name, role, switched_off, people[] }], super_admins: n }`. Only unended grants. A super admin named on the space is listed with `super_admin: true`; like `people_count`, the screens leave them out of the count (they see every space) |
| POST | `/library/spaces/:id/people/preview` | The space's managers — the body of `PUT /people`, plus `audience?` and `everyone_can_add?` → `{ adds, removes, sample_adds[], sample_removes[], documents, folders_for[{ user_id, full_name, folders[{ id, name, archived? }] }], can_be_reset_by: n, can_move_people_in: n }`. Saves nothing; worked out exactly as the change is. `adds`, `documents` and `folders_for` also count people who gain only more private or archived folders (someone raised to Manages, for example); someone added as Manages is told every top folder, archived ones too (`archived: true`) |
| PUT | `/library/spaces/:id/people` | The space's managers — `{ people[{ user_id, role }], departments?[{ department_id, role }], confirm_widen? }`, the whole list → the people list, with `change{ adds, removes }`. Grants left out end and keep their rows; a changed role ends the old grant and starts a new one. 400 for a department on a space that expects Restricted (`NAMED_PEOPLE_ONLY`), a department as Manages, a switched-off person ("… is switched off. Switch them on from the Team page first."), and a manager taking away their own Manages (super admins may) |
| POST | `/library/spaces/:id/archive` | The space's managers — hidden from everyone but its managers and super admins; nothing is removed |
| POST | `/library/spaces/:id/restore` | The space's managers — `{ confirm_widen? }`; 409 `WIDENS_ACCESS` when people would see it again |
| GET | `/library/spaces/:id/activity?cursor=&limit=` | The space's managers (super admins manage every space) — `{ entries[{ id, at, action, actor{ id, full_name }|null, space, folder, item, version_id, detail, people{ id: full_name } }], next_cursor }`, newest first, up to 100 (default 50). Places are stored as ids and named when read: one the caller cannot see shows as `{ id: null, name: "a place you can't see" }`, and an entry about a document the caller cannot see is left out. A resolved Needs a look item (`FLAG_RESOLVED`) shows only when the reader could see that item in Needs a look now (they manage its space and can see the documents and folder it names). A `cursor` TaskFlow did not give → 400 |
| GET | `/library/spaces/:id/needs-look?resolved=1` | The space's managers — `{ flags[{ id, kind, text, tone, actions[], raised_at, raised_by, subject{ id, full_name, avatar_color, active }, folder, item, other_item, facts, report{ reason, label, note }\|null, resolved_at, resolved_by, resolution, cleared }], reasons[{ code, text, tone, item{ id, title }\|null, facts, actions[] }] }`. Flag kinds: `ACCESS_GAINED_BY_DEPARTMENT` (actions `REMOVE_FROM_SPACE`, `KEEP`), `ACCESS_LOST_BY_DEPARTMENT` and `MEMBER_SWITCHED_OFF` (`ADD_BACK`), `MEMBER_ACCOUNT_RESET` and `SAME_FILE_WIDER` (no actions), and `REPORTED` (Report a problem: `FIX_LINK`, `NEW_VERSION`; text "Ana Example reported "Out of date" on 18 Dec"; `report` gives the choice, its label and the reporter's note; `folder` is null, and an open report moves with its document to another space). `cleared` on a resolved flag is `RESOLVED` (a manager pressed Resolved; `resolution` is their note), `NEW_VERSION` or `LINK_FIXED` (a report that cleared itself; `resolution` is null). `facts` is `{ role, what: PASSWORD\|EMAIL\|null, cause: MOVED\|SWITCHED_ON\|NEW_PERSON\|PERMISSIONS\|null, from_department{ id, name }\|null, to_department{ id, name }\|null, via: NAMED\|null, uses_library: false\|null }`: `cause` PERMISSIONS when only `library.view` given or taken away explains the change (even in a save that also moves the person), `via` NAMED when the person is named on the space rather than in through a department, `uses_library` false when the person cannot use the Library now and sees the space once `library.view` is given back. A gain is folded into an open gain item for the same person only when it is `library.view` given back after that item was raised while it was taken away, with nothing lost there since. An item naming a document or folder the caller cannot see is left out. `reasons` are worked out from the data each time the list is read (none are stored, so they have no Resolved and go away as soon as the data changes; `?resolved=1` gives `reasons: []`), only for documents the caller can see that are not archived: `WIDER_AT_GOOGLE` (the recorded sharing is wider than the space expects; facts `{ sharing, expected }`; actions `CHANGE_SHARING`, `MOVE`), `PAST_END_DATE` (`expires_on` has passed and no version was added after it, the link the document was saved with not counting, so one saved after it ended is listed too; facts `{ expires_on, label, days_past }`, `label` the kind's own word such as "Valid until"; `NEW_VERSION`, `EDIT`, `ARCHIVE`), `OWNER_SWITCHED_OFF` and `OWNER_CANNOT_SEE` (facts `{ owner{ id, full_name } }`; `GIVE_TO`, which is `PATCH /items/:id { owner_user_id }`), `OLD_DRAFT` (a Draft with no version added for more than 60 days; facts `{ since, days }`; `MARK_CURRENT`, `ARCHIVE`) and `DEPARTMENT_SWITCHED_OFF` (a grant to a switched-off department, which still works for the people in it; `item` null, facts `{ department{ id, name }, role, people }`; `REMOVE_FROM_SPACE`). A few queries for the whole space, whatever its size; up to 300 reasons |
| POST | `/library/flags/:id/resolve` | The space's managers — `{ note? }` (up to 500 characters, no web addresses) → `{ flag }` (`cleared: "RESOLVED"`). Resolving again changes nothing. A flag the caller cannot see → 404 |

**Folders**

| Method | Route | Permission and notes |
|---|---|---|
| POST | `/library/folders` | Can add in the space (or everyone, when "Everyone can add" is on) — `{ space_id, parent_id?, name, description? }` → 201 `{ folder }`. Three levels at most. 403 "You can see this space but not add to it. Ask one of its managers." |
| PATCH | `/library/folders/:id` | `{ name?, description? }`: the space's managers and the folder's maker. `{ position?, parent_id?, confirm_widen? }`: the space's managers, within the same space, never inside itself or a folder within it, and three levels at most → `{ folder, change{ adds, removes } }`. A move that lets more people see it → 409 `WIDENS_ACCESS`. (1b) `{ source_url }` ("Also in Drive", `null` or `""` to clear): the space's managers only (anyone else who can see the folder → 403 "Only the space's managers can set its Drive folder"), checked as for a space. The folder rows of `GET /spaces/:id` carry `source_url` (its clean form, or null), so only people who can see the folder ever get it; the history records `drive_folder` only |
| POST | `/library/folders/:id/archive` | The space's managers — `{ with_documents? }`. A folder that still holds documents → 409 `{ details: { code: "FOLDER_HAS_DOCUMENTS", documents: n } }` unless `with_documents: true` |
| POST | `/library/folders/:id/restore` | The space's managers — `{ confirm_widen? }` |
| GET | `/library/folders/:id/people` | Can see the folder — `{ folder{ id, name, is_private, archived }, is_private, effective[{ id, full_name, avatar_color, role }], managers[{ id, full_name }], private_above[{ id, name }], count, super_admins, people }`. `effective` is everyone who can see the folder now, by name (its space's managers included, super admins counted apart in `super_admins`); `managers` gives "Also visible to the space's managers: …"; `private_above` the more private folders above it. `people` is the folder's own list, `[{ id, full_name, avatar_color, can_see }]`, for the space's managers only (`null` for anyone else, `[]` for a folder that is not more private); `can_see` is false for someone on the list who cannot see the folder now (taken off a more private folder above, say) |
| POST | `/library/folders/:id/people/preview` | The space's managers and super admins — the body of `PUT` → `{ is_private, adds, removes, sample_adds[], sample_removes[], documents, effective[], managers[], super_admins }`. Saves nothing; worked out exactly as `PUT` works it out, folder by folder for it and every folder below it. `effective` and `managers` are the list after the change. `documents` counts what the caller can see that anyone newly reaches. The same 400s as `PUT` |
| PUT | `/library/folders/:id/people` | The space's managers and super admins — `{ is_private, people[] (user ids, or { user_id }), confirm_widen? }`, the whole list → `{ folder (as GET /spaces/:id lists it), people (as GET /folders/:id/people), change{ adds, removes, sample_removes[] } }`. Named people only: `departments` (anything but an empty list) → 400 `{ details: { code: "NAMED_PEOPLE_ONLY" } }`. Each new name must be on the team (400 "Choose people who are on the team"), switched on (400 "… is switched off. Switch them on from the Team page first."), in the space (400 "… isn't in this space. Add them to the space first, then to this folder.") and on the list of every more private folder above (400 "… isn't on the list of …, the more private folder above this one. Add them there first."); the space's managers and super admins need no row and are skipped. People already on the list stay on it as they are, so the list can always be sent back unchanged. `is_private: false` takes an empty list (400 otherwise) and ends every row. Making it more private or taking names off only narrows and saves at once; turning it off or adding names widens: 409 `WIDENS_ACCESS` until `confirm_widen: true`. Names left off end (`BY_MANAGER`) and keep their rows. The history (`FOLDER_PEOPLE_CHANGED`) keeps ids only: `{ private?{ from, to }, added?[{ user_id }], removed?[{ user_id }], gained, lost, widened }`. Anyone else who can see the folder → 403 "Only the space's managers can make a folder more private or change its list" |

**Search**

| Method | Route | Permission and notes |
|---|---|---|
| GET | `/library/search?q=&space_id=&folder_id=&kind=&type=&status=&sharing=&owner_id=&tag=&starred=1&has_date_within=&archived=1&sort=&cursor=&limit=` | Can use the Library — `{ words[], folders[{ id, name, space{ id, name }, path[] }], items[document rows], total, archived_hidden, next_cursor }`. Titles, kinds (their labels and search words), tags, the space's name, the folder path, the other party, the reference no. and the description; never the words inside a document. Filler words ("latest", "the", "v8") are dropped and plurals folded (`words` shows what was searched for), and **every word must match**. `%` and `_` are taken literally. Rank: a word in the title before one in the kind, place or tags, before one elsewhere; the caller's own star, their own open in the last 30 days and Featured lift a row. `folders` ("Go to folder") lists visible folders whose path holds every word, on the first page only, and is empty when a document filter is set. `folder_id` includes the folders below it. `type` is a link type (`GOOGLE_SLIDES`, `CANVA_DESIGN`, …); `sharing` is a recorded answer; `has_date_within` is 1 to 3650 days: the document's next date (see above) falls from today to that many days ahead. Archived documents are left out and counted in `archived_hidden` unless `archived=1`. `sort`: `relevance` (default), `updated`, `title`, (1b) `date` (the nearest next date first, documents without one last, then by title, then id; the page marker carries the date, so pages neither repeat nor skip). `limit` up to 50 (default 30). A hidden or never-used `space_id`/`folder_id` → 404; an unknown filter value or a `cursor` TaskFlow did not give → 400. Only documents and folders the caller can see are searched, in one query: a hidden folder's name never makes a result |

**Documents**

| Method | Route | Permission and notes |
|---|---|---|
| GET | `/library/items?space_id=&folder_id=&within=1&kind=&type=&status=&sharing=&owner_id=&tag=&starred=1&has_date_within=&archived=1&sort=&cursor=&limit=` | Can see the place — `{ items[document rows], total, archived_hidden, next_cursor }`. With `folder_id`, that folder's documents; with `space_id` alone, the documents at the top of the space (in no folder), or with `within=1` every document in the space the caller can see, folders included (the space page sends it when a filter is set); with neither, every document the caller can see. `sort`: `newest` (default; (1b) in a space's or folder's list the Featured documents come first, lowest position first, then the rest newest first), `title`, (1b) `date` (as for search). (1b) `has_date_within` as for search. `limit` up to 100 (default 50). A page marker from 1a's `newest` sort is refused (400): start again from the first page |
| POST | `/library/items/check-url` | Can use the Library — `{ url, title?, space_id?, folder_id?, kind? }` → `{ link_type, label, clean_url, published, canva_edit, site, suggested_kind, matches[], same_title[] }`. A POST so pasted addresses stay out of logs. TaskFlow never fetches the address. `matches` ("Already in the library?") are the documents in places the caller can see that hold the same file, never a withdrawn version: `{ id, title, version_no, version_id, current, archived, can_add_version, space, path, place }`. `same_title` (with a place and a title) lists up to 5 Current documents in that folder whose title starts the same way ("Add as a new version of …?"), each `{ id, title, kind, version, can_add_version, space, path, place }`. `can_add_version` says whether the caller may add a version to it (its owner, the person who added it, the space's managers), so the screen offers "Add as a new version" only then. An address that cannot be saved → 400 with the reason (only http and https; not localhost or a private address; no user name or password) |
| POST | `/library/items` | Can add in the place — `{ space_id, folder_id?, url, title, kind?, status?, owner_user_id?, source_sharing?, description?, tags?[], counterparty?, reference_no?, jurisdiction?, signed_on?, filed_on?, effective_on?, granted_on?, expires_on?, review_on?, notice_days?, details?{ class?, next_fee_due? }, version_label?, version_note?, confirm_duplicate? }` → 201 `{ item }` (the `item` of `GET /items/:id`). The document and its first version in one transaction. `kind` is suggested from the link, title and folder when left out. (1b) The kind's fields (`kindFields()` in `shared/libraryKinds.js`): dates are `YYYY-MM-DD` and real ("Write dates as 2027-03-31", "That date does not exist"); `notice_days` is 0 to 3650; `counterparty` up to 200 characters, `reference_no` and `jurisdiction` up to 120, `details.class` up to 40. `details` holds only the kind's own keys: `class` for a Trademark, `next_fee_due` (a date) for a Patent; another kind's key → 400 "Class is kept only for the kind Trademark", an unknown key → 400 "colour is not a detail TaskFlow keeps"; empty values are dropped. It cannot end before it starts → 400 "Ends on can't be before Starts on" (in the kind's words: "Valid until can't be before Starts on"). Columns the kind's form does not show are still accepted, but never make a next date The owner defaults to the caller and must be someone who can see the place (400 otherwise). The same file in a place the caller can see → 409 `{ error: "Already here: … Open it, add this as a new version, or save anyway.", details: { code: "ALREADY_HERE", matches[] } }` unless `confirm_duplicate: true` (a copy the caller cannot see is never mentioned). A Google link published on the web is recorded as Published from its own address; otherwise `source_sharing` is recorded with who gave it and when, and left out it reads Not checked. No web addresses in the title, tags or version label (400). `file_id` is never accepted |
| POST | `/library/items/bulk` | Can see the place — `{ space_id, folder_id?, source_sharing?, rows[{ title, url, kind?, folder_id?, confirm_duplicate?, counterparty?, reference_no?, jurisdiction?, signed_on?, filed_on?, effective_on?, granted_on?, expires_on?, review_on?, notice_days?, details? }] }` (the kind's fields from 1b, checked as in `POST /items`; a row that breaks a rule is refused with the reason and the rest are saved), 1 to 100 rows (more → 400 "Save up to 100 at a time") → `{ batch, saved[{ row, item }], refused[{ row, error, code?, matches? }] }`. Each row is checked as `POST /items` is, earlier rows of the same request included; `row` is its place in the request, from 0. A row whose folder is hidden or never used is refused as "Not found"; a row where the caller cannot add is refused in plain words. Each saved document gets its own history entry carrying the shared `batch` number. A hidden space → 404 for the whole request |
| GET | `/library/items/:id` | Can see it — `{ item{ …a document row, kind_label, place, description, counterparty, reference_no, jurisdiction, signed_on, filed_on, effective_on, granted_on, expires_on, review_on, notice_days, notice_on, details, created_by, updated_at, archived_at, archived_by }, versions[{ id, no, label, note, link_type, type_label, url, added_at, added_by, current, superseded_at, superseded_by }], claims[] (the newest 50 "Sent (recorded)" entries, as `GET /items/:id/claims` gives them to the caller), people_summary{ audience, limited, private, count, super_admins }, can{ edit, add_version, fix, withdraw, move, archive, restore, feature, history } }`. `can.feature` is true for the space's managers and super admins. `url` is the clean address. Withdrawn versions are listed only for the space's managers and super admins, with `withdrawn, withdrawn_at, withdrawn_by, withdrawn_reason`; nobody else learns they exist. `notice_on` is worked out from `expires_on` and `notice_days`. `people_summary.private`: the space is archived or a folder above the document is more private or archived, so only the space's managers can be named its owner |
| PATCH | `/library/items/:id` | The document's owner, the person who added it and the space's managers — any field of `POST /items` except the place, the link and the version → the answer of `GET /items/:id`. The history keeps before and after for status, owner, kind and dates (from 1b also `details.next_fee_due`), and names the other fields changed without copying them (Class is free text: named, never copied). (1b) The kind's rules of `POST /items` are checked against the kind and the dates the document will have after the change (sending `details` replaces them). The place changes only through `move` |
| PUT | `/library/items/:id/sharing` | The document's editors — `{ source_sharing }` (`UNKNOWN`, `RESTRICTED`, `DOMAIN`, `ANYONE_WITH_LINK`, `PUBLIC`): how it is shared at Google or Canva, as the caller says, recorded with who and when → the answer of `GET /items/:id`. `sharing.wider`/`narrower` compare it with what the space expects |
| POST | `/library/items/:id/versions` | The document's editors — `{ url, label?, note?, expires_on?, source_sharing? }` → 201, the answer of `GET /items/:id`. One transaction: the current version is superseded and the new one, numbered after the highest, is current. Stars, the place, the history and the TaskFlow link stay with the document. The recorded sharing was about the old file, so it reads Not checked again when the new link is another file, unless `source_sharing` is given |
| PATCH | `/library/items/:id/versions/:versionId` | The document's editors — Fix this link: `{ url?, label?, note?, confirm_duplicate? }` → the answer of `GET /items/:id`, with no new version number. The address is checked and compared again (409 `ALREADY_HERE` for the same file in another document the caller can see). The history keeps the old and new link type and host, never the address. A withdrawn version → 400 "Restore this version before fixing its link" (404 to anyone but managers) |
| POST | `/library/items/:id/versions/:versionId/withdraw` | The space's managers and super admins — `{ reason }` (up to 300 characters, no web addresses) → the answer of `GET /items/:id`. The version and its address are hidden from everyone else, in every answer. Withdrawing the current one makes the latest version that is not withdrawn current again; with none left the document has no link (`version: null`) |
| POST | `/library/items/:id/versions/:versionId/restore` | The space's managers and super admins → the answer of `GET /items/:id`. It comes back as an older version, so the current link does not change under anyone; only when no version is current does it become the current one |
| POST | `/library/items/move/preview` | The document's editors, who can add where they go — the body of `move` → `{ documents, adds, removes, sample_adds[], sample_removes[], widening, narrowing, needs_manager, needs_manager_spaces[{ id, name }], managers[], from[{ space, documents }], to{ space, path, place } }`. `needs_manager_spaces` are the spaces whose documents' move widens and that the caller does not manage. Saves nothing; worked out exactly as the move is. `adds` and `removes` count each person once, however many documents they gain or lose |
| POST | `/library/items/move` | The same — `{ item_ids[] (1 to 100), space_id, folder_id?, confirm_widen? }` → `{ moved, items[document rows], change{ adds, removes, sample_removes[] } }`. A move that lets more people see a document needs Manages on the space it leaves (or a super admin): anyone else gets 403 `{ error: "Moving to … would let 7 more people see it. Ask a manager of … to move it (names).", details: { code: "NEEDS_MANAGER", managers[] } }`, whatever `confirm_widen` says. A manager gets 409 `WIDENS_ACCESS` until `confirm_widen: true`. A move that narrows access needs no confirmation; the answer says who loses it. Any hidden document or destination → 404 for the whole request, and nothing moves. An open report goes with its document to the new space's Needs a look |
| POST | `/library/items/archive` | The document's editors — `{ item_ids[] }` (1 to 100) → `{ archived, items[document rows] }`. Archived documents stay where they are and visible to the same people; lists and search leave them out unless `archived=1` and count them in `archived_hidden`. Any hidden document → 404, and nothing is archived |
| POST | `/library/items/:id/restore` | The document's editors → the answer of `GET /items/:id` |
| PUT | `/library/items/:id/star` | Can see it — the caller's own star → `{ starred: true }` |
| DELETE | `/library/items/:id/star` | Can see it → `{ starred: false }` |
| POST | `/library/items/:id/used` | Can see it — `{ action }` (`OPEN`, `COPY`, `EMAIL`, `SHARE`) → 204. For the caller's own Recent: one row per person, document and day, read by nobody else, removed after 90 days |
| GET | `/library/items/:id/activity?cursor=&limit=` | The document's owner, the space's managers and super admins (anyone else who can see it: 403) — `{ entries[{ id, at, action, actor, space, folder, item, version_id, detail, text }], next_cursor }`, newest first, up to 100 (default 50). As for a space's history, places are named when read and a place the caller cannot see shows as `{ id: null, name: "a place you can't see" }`. `text` is the entry in plain words ("Moved from a place you can't see to Sample Marketing, which let more people see it"). Each entry also has `people{ id: full_name }`, naming the people its `detail` mentions. Actions: `ITEM_ADDED`, `ITEM_EDITED`, `SHARING_RECORDED`, `ITEM_MOVED`, `VERSION_ADDED`, `LINK_FIXED`, `VERSION_EDITED`, `VERSION_WITHDRAWN`, `VERSION_RESTORED`, `ITEM_ARCHIVED`, `ITEM_RESTORED`, `ITEM_FEATURED` (`{ position, from_position? }`), `ITEM_UNFEATURED`, `CLAIM_RECORDED` (`{ claim_id, channel }`: the channel only, never the recipient or the note), and, for the space's managers and super admins only (never shown to the owner), `PROBLEM_REPORTED` (`{ flag_id, kind, reason, again? }`, never the note), `FLAG_CLEARED` (`{ flag_id, kind, reason, how: NEW_VERSION\|LINK_FIXED }`) and `FLAG_RESOLVED` (a Needs a look item about it resolved) |
| PUT | `/library/items/:id/feature` | The space's managers and super admins — `{ featured, position? }` (0 to 10000) → the answer of `GET /items/:id`. A newly Featured document goes after the space's other Featured documents unless `position` is given; `featured: false` clears the position. The same again records nothing. Not an edit of the document (`updated_at` stays). An archived document → 400 "Restore this document before featuring it". Anyone else who can see it → 403 "Only the space's managers can feature a document" |
| POST | `/library/items/:id/report` | Can see it — `{ reason, note? }` → 204. `reason`: `DOESNT_OPEN`, `ASKS_FOR_ACCESS`, `OUT_OF_DATE`, `WRONG_PLACE` ("Doesn't open", "Asks for access", "Out of date", "Wrong place"); `note` up to 500 characters, and a note holding a web address is refused (400 "Leave web addresses out of the note"). Stored as a `REPORTED` item under the space's Needs a look, with who reported it and the note. One open report per person and document: a repeat changes its choice, note and date. It clears itself when an editor adds a version (`NEW_VERSION`) or fixes the current version's link (`LINK_FIXED`), or when a manager presses Resolved; how is kept on the item (`cleared`). The history keeps the choice, never the note |
| GET | `/library/items/:id/claims?cursor=&limit=` | Can see it — `{ claims[{ id, channel, channel_label, shared_by{ id, full_name }, shared_at, version{ id, no, label }\|null, recipient, note, details_shown, mine }], next_cursor }`, newest first, up to 100 (default 50). `recipient` and `note` are given only to the person who recorded it, the document's owner and the space's managers (super admins manage every space); for anyone else both are null and `details_shown` is false, and nothing says whether there was one. A withdrawn version reads `version: null` to anyone but the managers. A `cursor` TaskFlow did not give → 400 |
| POST | `/library/items/:id/claims` | Can see it — "Did you send it? Record it": `{ channel, recipient? (up to 200), note? (up to 500), version_id? }` → 201 `{ claim, message: "Recorded as sent by you. TaskFlow did not send anything." }`. TaskFlow sends nothing and checks nothing. `channel`: `EMAIL`, `WHATSAPP`, `LINKEDIN`, `IN_PERSON`, `CALL`, `OTHER`. `version_id` defaults to the current version; another document's version, or a withdrawn one for anyone but the managers → 404. No web addresses in the recipient or the note (400). The time is when it is recorded |

Every route with `:id` resolves what the caller can see before what they may
do: a hidden document, a version of another document, and an id never used
all answer `404 { "error": "Not found" }`; a document the caller can see but
not change answers 403 ("Only the document's owner, the person who added it
and the space's managers can change it"). When the same file is saved in two
places and one lets people see it who cannot see the other, the narrower
space's Needs a look gets `SAME_FILE_WIDER` ("This file is also saved in …,
where more people can see it"), shown only to readers who can see both copies
and always to super admins. The person saving is never told.

**The library where the work is (phase 3).** Key dates, reminders for
dates, the Dates view, links to records, Send to a colleague and Check-ups.
Every route starts from what the caller can see: a hidden document, record,
key date or link answers exactly like one never used,
`404 { "error": "Not found" }`. Seen but not allowed answers 403 with
`details.code`. The history keeps ids and codes only, never a note, an
address or a place's name. TaskFlow keeps no files; outside links (phase 2)
and "Who opened it" were not built.

| Method | Route | Permission and notes |
|---|---|---|
| GET | `/library/dates?within=90&space_id=&mine=1` | Can use the Library — `{ today, within, dates[{ key, source, label, date, in_days, overdue, key_date\|null, item (document row), work_title }] }`, nearest first, at most 300. `source`: `expires_on`, `notice_on`, `review_on`, `next_fee_due` or `key`. Only documents the caller can see, not archived, in places that are not archived; Draft and Current. `within` 1 to 365 (else 400 `BAD_WITHIN`). Key dates not marked done stay 60 days after they pass (`overdue`). `mine=1`: documents the caller owns or follows. A hidden `space_id` → 404. `work_title` is what Make a task and Add to my to-dos suggest: in a limited place a general title such as "Renewal due: see Library", because everyone who can see a task reads its title |
| GET | `/library/items/:id/work` | Can see it — `{ key_dates[], watching, links[], can{ add_dates, edit_dates, link, follow } }` |
| POST | `/library/items/:id/dates` | The document's editors — `{ kind, due_on, remind_days? (0 to 365, default 14), note? (up to 300) }` → 201 `{ key_date, key_dates }`. Patents and trademarks only (another kind: 400 `KEY_DATES_KIND`). `kind`: `FILING`, `EXAMINATION`, `REPLY_DUE`, `HEARING`, `RENEWAL`, `FEE_DUE`, `OTHER`. A note holding a web address: 400 `HOLDS_ADDRESS`. Someone who can see it but not change it: 403 `NOT_EDITOR`. Each key date has its own reminder (`LIBRARY_KEY_DATE`), planned at once |
| PATCH | `/library/items/:id/dates/:dateId` | The document's editors — any of `{ kind, due_on, remind_days, note, done }` → `{ key_date, key_dates }`. `done: true` marks it dealt with (its reminder stops); `false` opens it again |
| POST | `/library/items/:id/dates/:dateId/end` | The document's editors → `{ key_dates }`. Taken off the document; the row is kept, ended |
| PUT / DELETE | `/library/items/:id/watch` | Can see it — follow (or stop following) its date reminders, for yourself only → `{ watching }`. Following never lets anyone see anything: every reminder is checked against where the document sits before it is sent |
| GET | `/library/items/:id/links` | Can see it — Where it's used: `{ links[{ id, entity_type, entity_id, word, label, url, added_by, added_at, can_end }] }`. Only records the caller can see, each by its own module's rule; the others are left out, never counted |
| POST | `/library/items/:id/links` | Can see it and the record — `{ entity_type, entity_id }` → 201 `{ links }` (200 when it was linked already). `entity_type`: `ACCOUNT`, `LEAD`, `DEAL`, `APPLICATION`, `PROJECT`, `OBJECTIVE`, `KEY_RESULT`, `TASK`, `MEETING`. A record the caller cannot see → 404 |
| POST | `/library/items/:id/links/:linkId/end` | The person who linked it, or the document's editors (else 403 `NOT_EDITOR`) → `{ links }`. Ended, never removed |
| GET | `/library/records/search?q=&type=` | Can use the Library — `{ results[{ type, id, label, word }] }`: records the caller can see whose name matches, for the link picker. An unknown `type` → 400 `BAD_TYPE` |
| GET | `/library/records/:type/:id/documents` | Can see the record — the Documents card: `{ record{ type, id, label }, documents[document row + { link_id, linked_at, can_end }] }`, only the documents the caller can see. A record they cannot see, or a kind that cannot be linked → 404 |
| POST | `/library/records/:type/:id/documents` | Can see both — `{ item_id }` → 201 `{ documents }` (the same link, made from the record's side) |
| POST | `/library/records/:type/:id/documents/:linkId/end` | The person who linked it, or the document's editors → `{ documents }` |
| GET | `/library/items/:id/send/people?q=` | Can see it — Send to a colleague: `{ people[{ id, full_name, avatar_color, department }] }`, at most 50: the people who can see the document now (its place's people and the super admins), never the caller |
| POST | `/library/items/:id/send` | Can see it — `{ user_ids[1..20], note? (up to 300, no web address) }` → `{ sent, message }`. One bell notice to each (type `library_sent`, with the document as its record, so the bell checks again when it is read): "Ana Example sent you a document: …". Never relayed to Google Chat, never emailed, nothing shared at Google or Canva. Anyone picked who cannot see it → 400 `CANNOT_SEE` (naming nobody); yourself → 400 `SELF`; more than 30 sends in an hour → 429 `TOO_MANY`. The history keeps who (`ITEM_SENT { people[{ user_id }] }`), never the note |
| GET | `/library/checkups` | Can use the Library — `{ spaces[{ space{ id, name }, needs_look, flags, reasons, by_code{}, dates_soon, no_link }], reasons[{ code, text, tone, item, space }], totals{ needs_look, dates_soon, no_link } }` across the spaces the caller manages (not archived), most to look at first; anyone else gets empty lists |

New history actions: `KEY_DATE_ADDED` (`{ key_date_id, kind, due_on, remind_days }`), `KEY_DATE_CHANGED` (`{ key_date_id, changes, note_changed? }`), `KEY_DATE_DONE`, `KEY_DATE_REOPENED`, `KEY_DATE_ENDED`, `RECORD_LINKED` / `RECORD_UNLINKED` (`{ link_id, entity_type, entity_id }`) and `ITEM_SENT`.

**Reminders for dates.** Five rules in a `Library` group of the reminder
engine (`services/library/reminders.js`), built like the application
deadlines: `LIBRARY_ENDS_30` and `LIBRARY_ENDS_7` (Ends on / Valid until; the
30-day one is left out once fewer than 7 days remain), `LIBRARY_NOTICE`
("Renew or give notice by", 14 days before), `LIBRARY_REVIEW` (7 days before)
and `LIBRARY_KEY_DATE` (each key date, as many days before as chosen; a
patent's Next fee due, 30 days before). At 09:00 company time unless the
person chose another time; quiet hours as for every rule. They go to the
document's owner and the people who follow its dates, each only while
`canSeeRecord(user, 'LIBRARY_ITEM', id)` says they can see it, asked when
planned and again just before each send; while the owner is away a manager
of the space covers. Archived documents, and documents in an archived space
or folder, have none. The bell shows the title. Chat and email, for a
document in a limited place, say "A document you look after in Sample
Agreements ends in 30 days" and "Open it in TaskFlow to see which document."
(no title, no key date note); bell notices about a library document are never
relayed to Chat by the alert relay. The rules follow `libraryReminderMode`
(above), which starts in TEST with nobody to receive them.

Example (`POST /library/items/3/dates`, a patent's reply date):

```json
{ "key_date": { "id": 1, "kind": "REPLY_DUE", "label": "Reply due", "due_on": "2027-01-27", "in_days": 40, "remind_days": 7,
    "note": "Sample examiner reply", "done": false, "done_at": null, "done_by": null, "created_by": { "id": 4, "full_name": "Ravi Example" } },
  "key_dates": [ { "id": 1, "kind": "REPLY_DUE", "…": "…" } ] }
```

Example (`GET /library/dates`, one row):

```json
{ "today": "2026-12-18", "within": 90, "dates": [ { "key": "expires_on:1", "source": "expires_on", "label": "Ends on", "date": "2027-01-27",
    "in_days": 40, "overdue": false, "key_date": null, "item": { "id": 1, "title": "Sample Example brand MOU", "limited": false, "…": "…" },
    "work_title": "Renewal due: Sample Example brand MOU" } ] }
```

**Collections and Also linked from (phase 4).** A collection is a named
group of documents inside one space ("Sample Investor pack"), in the order
its makers chose, so people can open, copy or share them together. It is not
an outside link: TaskFlow keeps no files and makes no link for anyone outside
the company. Also linked from lists where a document's address appears
elsewhere in TaskFlow, worked out when read and stored nowhere. No new
permission. Every route starts from what the caller can see: a hidden
space, collection, document or record answers exactly like one never used,
`404 { "error": "Not found" }`; seen but not allowed answers 403 with
`details.code`. The history keeps ids only, never a name, a description, a
place's name or an address.

| Method | Route | Permission and notes |
|---|---|---|
| GET | `/library/spaces/:id/collections?archived=1` | Can see the space — `{ collections[{ id, name, description, space{ id, name }, count, position, archived, can{ edit } }], can{ make } }`, in their order. `count` is the caller's own: documents they cannot see (in a more private folder, archived, or moved to another space since) are not counted, so nothing says they exist. `archived=1` adds the archived ones after them, for the space's managers and super admins only (anyone else gets the same list as without it). `can.make` is Can add in the space |
| POST | `/library/collections` | Can add in the space — `{ space_id, name (1 to 80), description? (up to 500), item_ids?[1..100] }` → 201, the answer of `GET /collections/:id`. It goes after the space's other collections. A web address in the name or description → 400 `HOLDS_ADDRESS`; someone who can see the space but not add in it → 403 `CANNOT_ADD`; a space already holding 50 collections that are not archived → 400 `TOO_MANY` ("Archive one first"). `item_ids` are checked as for `POST /collections/:id/items` |
| GET | `/library/collections/:id` | Can see the space — `{ collection{ id, name, description, space, count, position, archived, can{ edit }, created_by{ id, full_name }, created_at, updated_at, archived_at }, items[document rows], archived_hidden, can{ edit, add, archive, restore } }`. `items` are the documents the caller can see where they sit, in the collection's order; archived documents are left out and counted in `archived_hidden` (only those the caller could otherwise see), and a document moved to another space since it was added is left out. An archived collection is seen only by the space's managers and super admins |
| PATCH | `/library/collections/:id` | The space's managers and super admins, and the person who made it while they can still add in the space — `{ name?, description? }` → the answer of `GET`. Anyone else who can see it → 403 `NOT_EDITOR` ("Only the space's managers and the person who made this collection can change it"). The history (`COLLECTION_CHANGED { collection_id, fields[] }`) names the fields, never the words |
| POST | `/library/collections/:id/items` | Its editors — `{ item_ids[1..100] }` → 201 with `added` (200 and `added: 0` when all were in it already), the answer of `GET`. Each must be a document the caller can see (404 otherwise, for the whole request), in the collection's space (400 `OTHER_SPACE`) and not archived (400 `ITEM_ARCHIVED`). Added in the order given, after the ones there; one already in it stays where it is. More than 100 in it, counting only what the caller can see → 400 `TOO_MANY`. An archived collection → 400 `ARCHIVED` |
| POST | `/library/collections/:id/items/:itemId/end` | Its editors → the answer of `GET`. Taken out; the row is kept, ended. A document the caller cannot see, or one not in it → 404 |
| PUT | `/library/collections/:id/order` | Its editors — `{ item_ids[] }`, exactly the documents the caller sees in it, in the new order → the answer of `GET`. Documents the caller cannot see keep their places. A list that is not that set (a document added or taken out meanwhile, a repeat, or an id the caller cannot see) → 400 `ORDER_CHANGED` ("Load it again, then try again"), the same answer whichever it is |
| POST | `/library/collections/:id/archive` | Its editors → the answer of `GET` for the space's managers. Its maker who is not a manager no longer sees it and gets `{ archived: true, collection{ id, archived: true } }`. Nothing is removed |
| POST | `/library/collections/:id/restore` | The space's managers and super admins (the only people who see an archived collection) → the answer of `GET`. A full space → 400 `TOO_MANY` |
| GET | `/library/items/:id/also-linked` | Can see it — `{ hits[{ type, id, word, label, url, where[], where_words[], current }] }`, at most 30: the records whose link columns hold the same file as one of the document's versions (its current one and up to four older ones not withdrawn), matched by the shared match key of `shared/libraryLinks.js` (a Google file by its id, a Canva design by its id, a YouTube or Loom video by its id, else host, path and query), never by the raw address. Read from task attachments (`TASK_ATTACHMENT`), task outcome evidence (`TASK_EVIDENCE`), an account's links (`ORG_LINKS`, and a link from the CRM's shared library that the account uses, `ORG_SHARED_LINKS`), a deal's agreement, proposals, orders, invoices and payments (`AGREEMENT`, `PROPOSAL`, `ORDER`, `INVOICE`, `PAYMENT`), its requirement evidence (`REQUIREMENT`), an application's page and submitted link (`APPLICATION_PAGE`, `APPLICATION_SUBMITTED`) and a meeting's link (`MEETING`). Each record is shown only if `canSeeRecord` lets the caller see it, by that module's own rule (a restricted account link only for `crm.manage.any`); the others are left out and never counted. `current` is false when only an older version matched. Free-text notes and descriptions are not read. Nothing is stored |

New history actions (ids only): `COLLECTION_MADE`, `COLLECTION_CHANGED`
(`{ collection_id, fields }`), `COLLECTION_ITEM_ADDED` and
`COLLECTION_ITEM_REMOVED` (on the document, `{ collection_id }`),
`COLLECTION_REORDERED`, `COLLECTION_ARCHIVED`, `COLLECTION_RESTORED`
(`{ collection_id }`).

`GET /library/search` also answers `collections[{ id, name, description,
space, count, position, archived, can }]` ("Go to collection"): collections
that are not archived, in spaces the caller can see (within `space_id` when
given), whose name holds every word, on the first page only, and empty when a
document filter or a folder is set. `count` is the caller's own, as above.

Example (`GET /library/spaces/2/collections`, someone who can see the space
but not a private folder in it; the collection holds three documents, one in
that folder):

```json
{ "collections": [ { "id": 1, "name": "Sample Investor pack", "description": "For Example Capital",
    "space": { "id": 2, "name": "Example Capital papers" }, "count": 2, "position": 0, "archived": false,
    "can": { "edit": false } } ],
  "can": { "make": false } }
```

Example (`POST /library/collections`, the answer of `GET /collections/:id`; one document row shown):

```json
{ "collection": { "id": 1, "name": "Sample Investor pack", "description": "For Example Capital",
    "space": { "id": 2, "name": "Example Capital papers" }, "count": 3, "position": 0, "archived": false,
    "can": { "edit": true }, "created_by": { "id": 2, "full_name": "Priya Sample" },
    "created_at": "2026-12-18T08:53:07.257Z", "updated_at": "2026-12-18T08:53:07.257Z", "archived_at": null },
  "items": [ { "id": 1, "title": "Sample Example investor deck", "kind": "OTHER", "status": "CURRENT",
    "space": { "id": 2, "name": "Example Capital papers" }, "folder": null, "path": [],
    "version": { "id": 1, "no": 1, "label": "v1", "link_type": "GOOGLE_DOC",
      "url": "https://docs.google.com/document/d/1InvDeckAbCdEfGh/edit", "added_at": "2026-12-18T08:53:07.221Z" },
    "limited": true, "…": "…" } ],
  "archived_hidden": 0,
  "can": { "edit": true, "add": true, "archive": true, "restore": false } }
```

Example (`POST /library/collections/2/items`): the answer of `GET` and
`"added": 2`. Example (`PUT /library/collections/1/order`,
`{ "item_ids": [3, 1] }`): the answer of `GET`, with `items` in that order.
Example (`POST /library/collections/2/archive`, its maker who is not a
manager):

```json
{ "archived": true, "collection": { "id": 2, "archived": true } }
```

Example (`GET /library/items/1/also-linked`):

```json
{ "hits": [ { "type": "TASK", "id": 1, "word": "Task", "label": "Task LB-1 Sample investor follow-up", "url": "/?task=1",
    "where": ["TASK_ATTACHMENT"], "where_words": ["Attached link"], "current": true } ] }
```

**Outside the API.** `GET /manifest.webmanifest` adds a Library shortcut
(`/library`). The nightly worker removes Recent rows older than 90 days.
Changes on the Team page (a new person, a department move, switching someone
off or on, a role or permission change, a password reset or sign-in email
change by someone else) are recorded in the space's history and, where the
plan says so, under Needs a look. They never stop the Team page change.
