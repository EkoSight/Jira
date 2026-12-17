# Team work: plan

The owner's request (December 2026): on **My tasks**, admins and super
admins should see the whole team's work as well as their own:

- every person's cards;
- the projects and goals each person is in;
- who they work with;
- a card view of one person, where you can give them a task and move their cards;
- how the people who manage others (a person, a project or a goal) are
  managing, and how well.

This plan builds that from what TaskFlow already has. **It adds no
permission, changes no role and widens nobody's access.** Every card shown is
one the viewer could already open on the Board. Every figure is one they
could already read somewhere else.

The plan was reviewed from three sides (the people using it, access and data
safety, technical fit) before building, and their findings are folded in.

## What already exists (and is reused)

| Need | Already there |
|---|---|
| Who may see a card | `taskVisibilitySql` (services/taskAccess.js), the single rule |
| A card's rows | `TASK_SELECT`, `fullRows`, `sortRows` (moved unchanged from routes/tasks.js to services/taskRows.js, so both use them), then `maskProjects` |
| Deadline words and groups | `healthOf`, `DUE_FILTERS`, `MY_GROUPS` (shared/deadlineHealth.js) with one `deadlineClock()` per request, as `GET /tasks` does |
| A person's manager | `employee_work_profiles.reporting_manager_id` (HR data: see "Who may see what") |
| Department managers | the `manager` role in their own department, plus "Who sees whom" grants (`attendance_team_access`, HR data) |
| Project leads and members | `projects.lead_user_id`, `project_members`, `projectVisibilitySql`, `projectNumbers`, `healthFromTasks` |
| Goal owners | `objectives.owner_user_id`, `key_results.owner_user_id`, `task_key_result_links`, `OBJECTIVE_SELECT` / `KEY_RESULT_SELECT` plus `decorate*` (services/okr.js) |
| Load | `metrics.workload()`, already open to everyone at `GET /reports/workload` (it gains an optional `userIds` filter) |
| The monthly review | `performanceReview()`, readable for yourself or with `report.view` |
| Giving, handing over and moving a card | `POST /tasks`, `PATCH /tasks/:id`, `POST /tasks/:id/move`, `GET /projects/:id/member-check`, `GET /availability/check`, with all their existing checks |
| Card and dialogs | `TaskCard`, `TaskDialog defaults`, `CompleteTaskDialog` |

## The screens

My tasks gets three tabs: **Mine** (today's page, unchanged), **Team tasks**
and **Managers**. The last two show only to people who may use them. Each tab
has its own top-bar title.

### Team tasks (`/my-tasks/team`)

**Whose work** picks the people shown. Every option means the opener's own
people, so a shared link keeps its filters, but its people are always the
opener's.

| Option | People |
|---|---|
| **Everyone** | every active person. Needs `task.view.all` |
| **All my people** | everyone in the options below, together |
| **Report to me** | my direct reports |
| **In my projects** | members of the open projects I lead |
| **On my goals** | owners of key results under my open objectives, and owners of cards I can open that are linked to those key results |
| **In my departments** | everyone in the departments I manage (the manager role in my own department, or departments given to me under "Who sees whom") |

An option shows only when it has people in it. The default is Everyone when
the viewer has `task.view.all`, and All my people otherwise. Other filters:

- department, project and goal, under **More filters** on phones;
- search.

An option the viewer does not have is refused, and the screen falls back to
their default with a note. The viewer never appears among their own people.
Only active people appear. The last option chosen is remembered on that
device.

What the filters narrow:

| Filter | Narrows the people to | Narrows the cards and counts |
|---|---|---|
| Department | people in that department | no |
| Project | its lead, its members, and owners of cards in it that you can open | yes, to that project. The page says "in Website relaunch" |
| Goal | owners of its key results, and owners of linked cards you can open | no, and the page says so |
| Search | matching names | no |

**People** is a grid with one card per person. Each card shows:

- photo, name, job title, department;
- why they are here, for example "Reports to you" or "In your project
  Website relaunch";
- the load meter and status, using the existing words (Idle, Has capacity,
  Busy, Overloaded, Stalled, Capacity not known);
- four counts: **Open**, **Overdue**, **Next 7 days**, **Blocked**. They are
  the same groups as Mine (`MY_GROUPS`), so a blocked card counts as
  Blocked, not Overdue. Each count links to the Board with the filter that
  gives the same number. The load meter's own task figures are never shown
  beside them. When the viewer cannot open every card, the card says "N of M
  open cards are ones you can open", where M is the load's public total;
- how many cards they support;
- done and on time in the last 30 days, with an up or down arrow against
  the 30 days before. Shown for `report.view`, or on your own card;
- up to 3 project and goal chips;
- up to 3 "Shares cards with" faces (shared cards only; the person page's
  Works with also counts shared projects and goals);
- **Open** (their page) and **Give a task**.

Sort by most overdue (the default), most loaded, or name. With the Everyone
option, a line counts the open cards (ones you can open) whose owner is
switched off, linking to the Board.

**Board** (wide screens only; phones get People) has one column per person,
12 people to a page, with **Show more people**.

- Each column holds that person's **owned** open cards, most urgent first
  (overdue first, then by deadline). It shows the first 25, plus "N more",
  which opens their page.
- A first column, **No owner**, holds open cards you can open that have no
  owner or whose owner is switched off. It appears with Everyone, In my
  departments, In my projects, or a department or project filter, narrowed
  the same way.
- **Hand over** a card by dragging it to another person, or with its
  **Hand over…** button. Drag is off on touch screens. Both open the same
  dialog:
  - it shows the card and "From Ana to Sam";
  - it has a searchable people picker;
  - it says "Sam gets a notice; Ana is not told.";
  - it shows the leave warning, when the card has a date and the new owner
    is away;
  - when the server says to ask (`member-check` answers `ask: true`), it asks
    "Also add Sam to Website relaunch? Members see every card in it." The
    box starts unticked;
  - when Sam is the card's follower, it says Sam stops following, because
    they now own the card;
  - **Cancel** is focused.

  Hand-over controls appear only for viewers with `task.assign`. After a
  hand-over, an **Undo** shows for 10 seconds and hands the card back. Undo
  does not remove a project membership.
- The "+" on a column gives that person a new card.

### A person (`/my-tasks/team/:userId`)

- **Title:** "Priya's tasks".
- **Header:**
  - who they are;
  - who they report to and who reports to them (only where the viewer may
    see reporting lines);
  - what they lead (projects) and own (goals);
  - this month's standing badge and top concern from their review, with
    **Open review** (`report.view` or yourself);
  - **Give a task**;
  - **Their cards on the Board**.
- **Figures:** the same counts as on the People card, with load.
- **Sections** (tabs, kept in `?section=`): Cards, Projects and goals, Works
  with, Manages. Cards comes first.
- **Their cards:**
  - an **Owns / Supports** switch;
  - on wide screens, a board with a column per status. Done cards from the
    last 14 days sit in a collapsed Done column;
  - on phones, the same grouped list as Mine;
  - a card the viewer may edit can be dragged to another status, or moved
    with its **Move to…** (status) control. Dropping on Done opens the
    completion dialog;
  - a card they may not edit says so and does not move;
  - a column with a work-in-progress limit shows "Limit N for everyone",
    because the limit counts the whole company.
- **Projects:** each project with lead or member, the project's health, and
  this person's open and overdue cards in it.
- **Goals:** objectives and key results they own, with progress and health,
  and the key results their cards (ones you can open) count towards.
- **Works with:** people they share cards, projects or goals with, how they
  are connected, and how many items they share.
- **Reports to:** holders of `attendance.policy` can change it here. The
  confirm says: "Their manager sees and approves their attendance and
  leave, and decides their deadline changes and blocks. This is the same
  change as in Settings → Attendance & pay, and is recorded."

A person outside the viewer's options gets a plain message: "You can't open
this person's page. See the cards you can open on the Board."

### Managers (`/my-tasks/managers`, `report.view`)

There is one card per person who manages anyone. The **Managing:** filter
picks people, departments, projects or goals. People is offered only where
reporting lines may be seen, and is the default there; otherwise the default
is departments. A person is listed only through ties the viewer may see:

- reporting lines, behind their gate;
- departments, by the public rule;
- projects the viewer can see;
- goals, while Goals is on.

When nobody has people reporting to them, the page says so. Holders of
`attendance.policy` also see "Set Reports to on a person's page".

Each card shows:

- **Their people** (direct reports; only where reporting lines may be seen):
  - how many there are;
  - open, overdue, and done in 30 days;
  - their on-time rate;
  - how many are overloaded, stalled or idle.
- **Their departments** (manager role in their own department; "Who sees
  whom" grants only for `attendance.policy`): each department with its
  people, open and overdue cards, and cards with no owner.
- **Waiting for their answer:**
  - deadline changes and blocks where they are a named approver: the card's
    reporter, the owner's manager, a manager of the card's department;
  - the age of the oldest;
  - not counted: the blanket approval that `task.edit.any` gives, or appeals;
  - only cards the viewer can open.
- **Their projects:**
  - health;
  - overdue and unassigned cards;
  - days since the lead's last update. The existing 14-day rule applies:
    an update is due once 14 days pass.
- **Their goals:**
  - each objective's health and progress;
  - key results not checked in within the Goals setting
    (`okr.attention.staleKeyResultDays`, counted the same way as on the
    Goals page).
- **Their own cards:** open and overdue.
- **Needs attention:** short sentences, worst first. For example:
  - "2 of their 5 people are overloaded";
  - "No update from the lead on Website relaunch for 21 days";
  - "3 requests waiting for their answer, oldest 6 days".

The card opens the manager's own page. A person listed on the viewer's
Managers tab can always be opened, still showing only cards the viewer can
open.

## Who may see what

| | Needs |
|---|---|
| Every `/team-work` endpoint | `user.view` |
| Team tasks | `task.view.all`, or having people in an option |
| The Everyone option | `task.view.all` (by permission, never by role name) |
| A person's page | the person is in one of the viewer's options |
| Cards, counts, "works with", the On my goals card owners, key results reached through cards, "N more", hidden-owner counts | only cards the viewer can open (`taskVisibilitySql`). Without `task.view.all`, counts say "cards you can open" |
| Projects, project chips, `manages.projects`, project health | only projects the viewer can see (`projectVisibilitySql`, `projectNumbers`). Task rows go through `maskProjects`. Nothing at all while Projects is off |
| Goals | `okr.view`, and nothing at all while Goals is off |
| **Reporting lines** (reports to, direct reports, report counts, "Reports to you", Report to me, the Managers people section, the owner's-manager branch of "waiting") | holders of `attendance.policy`, `attendance.all` or `payroll.view` see everyone's. Everyone else sees only their own: who they report to, and who reports to them |
| "Who sees whom" grants | the viewer's own grants (in their My departments). Other people's grants only with `attendance.policy`. Otherwise "manages department D" means the manager role in their own department D, which `GET /users` already shows |
| Load meter and status | the person's `workload()` row, already open to everyone. Only the meter and status are shown from it |
| Done and on-time figures | `report.view`, or your own. They cover all the person's work, as on Performance, over the last 30 days |
| Review standing and top concern | `report.view`, or your own |
| The Managers tab | `report.view` |
| Giving a card | `task.create`, plus `task.assign` when it is for someone else |
| Handing over | `task.assign`. The server rules are unchanged |
| Moving a card | edit rights on it (`can_edit` on each row, from `canEditTask`) |
| Changing "Reports to" | `attendance.policy`, through the unchanged endpoint |

A reporting manager who has been switched off shows as "Name (switched
off)", never as nobody.

**Left for the owner to decide** (not built):

1. Showing everyone's reporting lines to managers who lack the HR permissions.
2. Whether a reporting manager without `task.view.all` should see every card
   of their reports.
3. A tightening outside this build: `PATCH /tasks/:id` with
   `add_assignee_to_project` adds a project member without checking that the
   person handing over can see that project. The new screens never send it
   unless `member-check` asked.

## API (all `GET`, under `/api/taskflow/team-work`)

All endpoints answer active people only. Every request uses a fixed number
of queries, never one per person.

- `GET /access`:
  - `{ can_use, everyone, figures, managers, hr, partial, can_create, can_assign, can_set_manager, modules{projects, okr}, manages{reports, projects, goals, departments}, scopes[], default_scope }`;
  - scope keys: `everyone`, `mine`, `reports`, `projects`, `goals`, `departments`.
- `GET /people?scope=&department_id=&project_id=&objective_id=&search=&sort=overdue|load|name`:
  - `{ people[], scope, partial, figures, total, inactive_open, calendar }`;
  - each person has:
    - `{ id, full_name, job_title, avatar_color, role, department_id, department_name, department_color }`;
    - `via[{ kind, id?, name? }]`;
    - `reports_to|null`;
    - `manages{ reports|null, projects, goals }`;
    - `counts{ open, supporting, groups{ <MY_GROUPS key>: n } }`;
    - `figures|null{ done_30d, on_time_30d, late_30d, on_time_rate, prev_done_30d, prev_on_time_rate }`;
    - `load|null{ status, load_percent, load_basis, capacity_hours, committed_hours, unestimated_tasks, max_concurrent_tasks, away_today }`;
    - `projects[≤3]{ id, name, color, is_lead }`, `projects_total`;
    - `goals[≤3]{ id, title, kind }`, `goals_total`;
    - `works_with[≤3]{ id, full_name, avatar_color, shared }`.
  - A scope the viewer lacks answers 403 with their `scopes`. A `project_id` they cannot see answers 404. `objective_id` answers 404 while Goals is off.
  - Counts are computed from light rows with `groupOf()` and one
    `deadlineClock()`, exactly as `/tasks/mine` does:
    - open = owned, stage not done or cancelled;
    - groups = the person's owned open cards by `MY_GROUPS` key;
    - supporting = follower or tagged, not the owner, open.

    Each count equals `GET /tasks` for the same viewer with the query that
    `boardLink` (moved from MyTasks.jsx into client/src/lib) builds for it.
    With a project filter, both sides add `project_id`.
  - Figures use Performance's predicates, over all the person's cards
    (archived included, as Performance counts them), completed in the last
    30 days and in the 30 days before.
- `GET /board?` (the same filters) `&offset=0&limit=12&per_person=25`, or `&user_ids=a,b` to refresh some columns:
  - `{ people[{ id, full_name, avatar_color, job_title, department_id, department_name, counts{open, overdue}, tasks[], more }], unowned|null{ tasks[], more }, total, offset, limit, partial, calendar }`;
  - task rows are `fullRows` plus `maskProjects` plus `can_edit`. They are sorted with `sortRows(…, 'overdue_age')`.
- `GET /people/:id`:
  - `{ person, reports_to|null, direct_reports|null, tasks[], projects[], goals{objectives[], key_results[]}, works_with[], figures|null, load|null, review|null{month, standing, top_concern}, managing{reports|null, projects[], goals[]}, can{create, assign, set_manager, see_review}, calendar }`;
  - `tasks[]` holds open cards and cards done in the last 14 days, each with `relation` (OWNER or SUPPORTING) and `can_edit`;
  - `works_with[]`, `reports_to` and `direct_reports[]` carry `can_open`;
  - answers 404 outside the viewer's options (and the people on their Managers tab).
- `GET /managers?kind=people|projects|goals|departments` (needs `report.view`):
  - `{ managers[{ id, full_name, avatar_color, job_title, department_name, kinds[], people|null, departments[], decisions{changes, blocks, oldest_days}, projects[], projects_summary, goals[], goals_summary, own{open, overdue}, attention[{tone, text}] }], kinds[], hr }`;
  - "waiting" is one set-based query (`pendingDecisionsByApprover`, beside `APPROVER_SQL`, which stays unchanged). It covers pending deadline changes and blocks the viewer can open, with the named approvers: the reporter (not the owner), the owner's reporting manager (only behind the reporting-lines gate), "Who sees whom" managers (only for `attendance.policy`), and the manager role in the card's department. Ages come from `requested_at` and `recorded_at`;
  - stale key results use `settings.okr.attention.staleKeyResultDays` and `COALESCE(last_check_in_at, created_at)`, as Goals does. A project's update is due under the existing rule in services/projects/workspace.js (exported, not copied).

**Query shape.** These endpoints never call `performanceReview`, `teamReview`, `listProjects`, `departmentManagers` or `waitingForDecision` once per person. Each request runs a fixed number of set-based queries:

1. the viewer's scope ids;
2. users with their department and manager;
3. light visible task rows plus collaborator ids;
4. `workload()` once;
5. figures in one grouped query;
6. project memberships, then one `projectNumbers`;
7. goal ownership;
8. works-with pairs, over visible cards that are open or were done in the last 90 days, top 3 to 5 per person.

There are no new write endpoints. The screens call the existing ones:

- handing over is `PATCH /tasks/:id` with exactly `{assignee_id}`, plus `add_assignee_to_project: true` only when that box was ticked;
- moving is `POST /tasks/:id/move`;
- giving a card is `TaskDialog`, prefilled with the person and their department, plus the filtered project or goal;
- changing "Reports to" is `PUT /attendance/profiles/:userId` with only `{reporting_manager_id}`, offering active people only.

## Links in from existing screens

These are links only:

- Team (the people page): open a person's work.
- Performance (one person): **Their cards** and **Give a task**.
- A project's People tab: person names.
- Goals' "Who is behind": person names.

Each goes to the person page when the viewer can use Team tasks and that
person's page opens for them (anyone, with the Everyone option; otherwise
someone in `people_ids` from `/access`), and to the Board as today otherwise.
So a viewer who sees only some people is never sent to "You can't open this
person's page" from these links (deviation 8).

## Not in this build

- No new permission. No change to roles, to `taskVisibilitySql`, or to any
  existing screen's behaviour beyond the links above.
- No reordering within a column, and no bulk hand-over.
- No migration: the existing indexes cover every lookup.

## Deviations in the server build

Marked here because the build differs from the text above (December 2026):

1. **A person's own page opens.** `GET /team-work/people/:id` also answers
   for the viewer themselves when they can use Team tasks (everything on it
   is their own or a card they can open). The plan listed only the viewer's
   options and their Managers tab.
2. **Extra fields, nothing removed.** `/access` adds `scope_counts`; each
   person adds `reports_to_visible` (false means "not yours to see", so
   `reports_to: null` is never read as "nobody"); `load` adds `open_tasks`
   (the public M in "N of M open cards are ones you can open"); `/people` and
   `/board` add `sort`, `filter` and (board) `per_person` and `unowned.total`;
   each goal chip adds `objective_id` (so a key-result chip can link to its
   objective); `/board` adds `remaining`, `has_more` and `gone`, and
   `unowned` adds `department_id`, `project_id` and `narrowed` (how the No
   owner column is narrowed, so its link to the Board can say honestly what
   it opens: `narrowed` means several departments or projects, which one
   Board filter cannot repeat); the person page adds `person.via`,
   `person.counts`, `person.is_self`, `partial` and `managing.departments`;
   `/managers` adds `kind`, `stale_days` (always, even with nobody listed)
   and `is_self` on each manager.
3. **Answers the plan left open.** An unknown `scope` or Managers `kind` is
   400; a `kind` the viewer may not pick is 403 ("You can't list managers
   this way. Pick another option.") with `details.kinds`. A `user_ids` entry
   that is no longer in the list is not an error, whatever the reason (kept
   out by the filters after a hand-over, out of the scope because a
   goal-linked card changed hands, switched off, never one of the viewer's
   people): the other columns come back, and that id is listed in `gone`.
   Every such id gets the same answer, so nothing is said about hidden people.
4. **The viewer's own line on their own Managers card.** "Waiting for their
   answer" counts the owner's-manager branch, and "Who sees whom" grants, for
   everyone only behind their gates, and for the viewer's own card always
   (their own reporting line and their own grants).
   `pendingDecisionsByApprover` takes `true`, `false` or a list of approver ids
   for each of those two branches.
5. **Stale key results** are counted on active objectives only, as Goals
   counts them, though the Managers card lists draft and on-hold objectives too.
6. **"Show more people" leaves out who is on screen.** A hand-over changes
   the People order, so paging by `offset` could skip or repeat people.
   `GET /board` also takes `exclude_ids` (the people already shown, at most
   600) and answers the next `limit` people who are not among them; `offset`
   still works as before for callers that send it.
7. **Everyone includes the viewer.** The Everyone option is every active
   person, the viewer too, so their own card and column sit among everyone
   else's. The rule that the viewer never appears among their own people
   holds for every other option.
8. **`/access` says whose page opens.** Without the Everyone option it adds
   `people_ids`: the people whose page opens for the viewer, by the page's own
   rule (their options, themselves with Team tasks, and their Managers tab).
   With Everyone it is null, so the list is never the whole company. The
   links in from Team, Performance, Goals and a project's People tab use it, so a viewer
   who sees only some people keeps the Board link for the rest instead of
   reaching "You can't open this person's page".
9. **Small words on a person's page.** The Owns / Supports switch says
   "8 open, 2 done", because it also holds the cards done in the last 14
   days and would otherwise read as a different number from the Open count.
   Key results they own sit under "Goals and key results they own"; Manages
   lists the objectives they own. An address that names nobody (`/abc`, `/0`)
   gets the plain "You can't open this person's page", and a viewer's own
   page, when they cannot use Team tasks, says "This is you. Your cards are on
   Mine." with a link there.
