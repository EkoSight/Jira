/**
 * Permission catalogue.
 *
 * A user's effective permissions = role defaults + extra_permissions - revoked_permissions.
 * This lets an admin hand out a single extra capability (say "blackmark.waive") to a
 * team lead without inventing a new role.
 *
 * Roles, highest first: super_admin, admin, manager, member, viewer.
 *
 *   super_admin  the founders. Every permission, always (nothing can be revoked
 *                from them, so they cannot be locked out). Not part of daily
 *                work tracking: no attendance, check-in, check-out, reminders,
 *                standup expectation or attendance-based payroll.
 *   admin        runs the system day to day, without the powers kept for super
 *                admins (SUPER_ADMIN_ONLY), and cannot create admins or touch a
 *                super admin's account.
 */
export const PERMISSIONS = {
  'task.view.all': 'See tasks across every department',
  'task.view.department': 'See tasks in own department',
  'task.create': 'Create task cards',
  'task.edit.any': 'Edit any task card',
  'task.edit.own': 'Edit tasks they created or are assigned',
  'task.assign': 'Assign / reassign task cards',
  'task.delete': 'Delete or archive task cards',
  'task.comment': 'Comment on task cards',

  'user.view': 'View team members',
  'user.create': 'Add team members',
  'user.edit': 'Edit team member profiles and capacity',
  'user.permissions': 'Change roles and permissions',
  'user.delete': 'Deactivate team members',

  'department.manage': 'Create and edit departments',
  'workflow.manage': 'Create and edit statuses / stages',

  'blackmark.view': 'View black marks',
  'blackmark.create': 'Raise a manual black mark',
  'blackmark.waive': 'Waive / cancel a black mark',
  'blackmark.rules': 'Create and edit black mark rules',

  'report.view': 'View dashboards and monthly reviews',
  'settings.manage': 'Change system settings',

  'note.use': 'Keep private notes',
  'feature.request': 'Send feature requests to the admin',
  'feature.manage': 'Triage and respond to feature requests',
  'kudos.give': 'Give kudos to a colleague',
  'recognition.manage': 'Award performer of the month',

  'okr.view': 'See objectives and key results',
  'okr.create.company': 'Create company-wide objectives',
  'okr.create.department': 'Create objectives for a department',
  'okr.manage.any': 'Edit any objective or key result',
  'okr.checkin': 'Update key result values and post check-ins',
  'okr.link.task': 'Link tasks to key results',

  // asking someone to improve their own goal or task is a management act;
  // joining a discussion, or saying you are blocked, is not
  'review.raise': 'Ask for a goal, key result or task to be improved',

  // projects: managers and above create them (approved by the owner); a
  // project's lead manages their own project whatever their role
  'project.create': 'Create projects in their own department, and edit that department\'s projects',
  'project.manage.any': 'Create and edit projects in any department',

  'crm.view': 'See leads, customers and partners',
  'crm.create': 'Add leads and accounts',
  'crm.manage.any': 'Edit any account, not only their own',
  'crm.activity.log': 'Log activities and move a deal along',
  'crm.stages.manage': 'Create and edit pipeline stages',
  // The sales CRM. What an agent sees is their own and shared records (see the
  // visibility setting); managers see their teams; these widen or add powers.
  'crm.view.all': 'See every CRM record, not only their own or their teams\'',
  'crm.view.team': 'See the CRM records of their own and granted departments',
  'crm.assign': 'Assign and reassign leads and deals, and make bulk changes',
  'crm.routing': 'Classify leads and manage the TeleCRM hand-off',
  'crm.import': 'Import leads, organizations and contacts',
  'crm.export': 'Export CRM lists',
  'crm.export.sensitive': 'Include phone numbers, emails and registration ids in exports',
  'crm.merge': 'Merge duplicate leads, organizations and contacts',
  'crm.approve': 'Approve quotations and proposals',
  'crm.finance': 'Verify payments, record refunds and corrections, and set currency rates',
  'crm.recordings': 'Listen to call recordings of other people\'s calls',
  'crm.audit': 'See the CRM audit history',
  'crm.settings': 'Configure pipelines, assignment, scoring, sources, catalogue, templates and integrations',
  'crm.automation': 'Create, test and switch on CRM automation',

  // Everyone records and sees their own attendance; these are about other people.
  // A manager sees only the departments granted to them and their direct reports.
  'attendance.team': 'See attendance for the teams they are authorised for',
  'attendance.all': 'See attendance for everyone',
  'attendance.location': 'See the check-in location of people they can see',
  'attendance.approve': 'Decide attendance corrections and unrecorded days',
  'attendance.extra.review': 'Decide whether time after office hours may offset a shortfall',
  'attendance.policy': 'Set working hours, holidays, employee schedules and attendance policy',
  'leave.approve': 'Approve or reject leave requests',
  // The daily standup: a plan for the day, never a penalty
  'standup.review': 'See the daily standup review and follow it up',
  'standup.manage': 'Set up the daily standup: its space, times and who takes part',
  // proposing a holiday change needs attendance.policy; putting it in force needs this
  'holiday.approve': 'Approve or reject holiday and closure changes',
  // Money is separate from attendance oversight
  'payroll.view': 'See monthly salary estimates',
  'payroll.manage': 'Prepare payroll months: submit, send back and export',
  'payroll.approve': 'Approve and lock payroll months',
  'payroll.reopen': 'Reopen a locked payroll month',
  'payroll.salary.edit': 'Record and change salary amounts',

  // Email marketing. Contacts are personal data, so seeing them is its own permission.
  'marketing.view': 'See email marketing: contacts, audiences, campaigns and reports',
  'marketing.manage': 'Create and edit contacts, audiences, templates, campaigns and automations',
  'marketing.send': 'Schedule and send approved campaigns, and switch automations on',
  'marketing.approve': 'Approve campaigns and automations before anything is sent',
  'marketing.settings': 'Set up sending: senders, domain, limits, festivals and compliance',
  'marketing.export': 'Export contacts and marketing reports',

  // The company library (docs/LIBRARY_PLAN.md). No key opens a limited space:
  // only the space's own list and the super admin role do.
  'library.view': 'Use the company library: the spaces open to everyone, and any they are added to',
  'library.manage': 'Make library spaces and look after the ones they manage. It never opens a space they are not on',
};

export const PERMISSION_KEYS = Object.keys(PERMISSIONS);

/**
 * The permissions grouped by area of work, roughly as the company's own teams
 * divide it, so an administrator can give one person access to a feature
 * without looking through every permission. Grouping only: it changes nothing
 * any role or person may do. Every permission is in exactly one group.
 */
export const PERMISSION_GROUPS = [
  {
    key: 'tasks', label: 'Tasks and projects',
    hint: 'Seeing, creating, assigning and editing task cards; projects; asking for improvements',
    permissions: ['task.view.all', 'task.view.department', 'task.create', 'task.edit.any', 'task.edit.own', 'task.assign', 'task.delete', 'task.comment',
      'project.create', 'project.manage.any', 'review.raise'],
  },
  {
    key: 'people', label: 'Team and access (HR)',
    hint: 'Team members, their accounts, roles and permissions, and departments',
    permissions: ['user.view', 'user.create', 'user.edit', 'user.permissions', 'user.delete', 'department.manage'],
  },
  {
    key: 'attendance', label: 'Attendance, leave and holidays (HR)',
    hint: 'Other people\'s attendance, corrections, leave, holidays and the attendance policy',
    permissions: ['attendance.team', 'attendance.all', 'attendance.location', 'attendance.approve', 'attendance.extra.review', 'attendance.policy', 'leave.approve', 'holiday.approve'],
  },
  {
    key: 'standup', label: 'Daily standup',
    hint: 'The daily plan review and its set-up',
    permissions: ['standup.review', 'standup.manage'],
  },
  {
    key: 'payroll', label: 'Payroll (finance)',
    hint: 'Salary estimates and payroll months; approving, reopening and salary amounts are kept for super admins',
    permissions: ['payroll.view', 'payroll.manage', 'payroll.approve', 'payroll.reopen', 'payroll.salary.edit'],
  },
  {
    key: 'crm', label: 'Sales CRM (sales)',
    hint: 'Leads, customers and partners, deals, calls, imports and exports, CRM settings',
    permissions: ['crm.view', 'crm.create', 'crm.manage.any', 'crm.activity.log', 'crm.stages.manage', 'crm.view.all', 'crm.view.team', 'crm.assign', 'crm.routing',
      'crm.import', 'crm.export', 'crm.export.sensitive', 'crm.merge', 'crm.approve', 'crm.finance', 'crm.recordings', 'crm.audit', 'crm.settings', 'crm.automation'],
  },
  {
    key: 'marketing', label: 'Email marketing (marketing)',
    hint: 'Contacts, audiences, campaigns, approvals and sending',
    permissions: ['marketing.view', 'marketing.manage', 'marketing.send', 'marketing.approve', 'marketing.settings', 'marketing.export'],
  },
  {
    key: 'goals', label: 'Goals (objectives and key results)',
    hint: 'Seeing, creating and updating goals, and linking tasks to them',
    permissions: ['okr.view', 'okr.create.company', 'okr.create.department', 'okr.manage.any', 'okr.checkin', 'okr.link.task'],
  },
  {
    key: 'performance', label: 'Black marks and recognition',
    hint: 'Black marks and their rules, kudos and performer of the month',
    permissions: ['blackmark.view', 'blackmark.create', 'blackmark.waive', 'blackmark.rules', 'kudos.give', 'recognition.manage'],
  },
  {
    key: 'library', label: 'Company library',
    hint: 'Using the company library and making its spaces; a limited space opens only to the people on its list',
    permissions: ['library.view', 'library.manage'],
  },
  {
    key: 'admin', label: 'Settings, reports and requests (admin)',
    hint: 'System settings, board columns, dashboards, private notes and feature requests',
    permissions: ['settings.manage', 'workflow.manage', 'report.view', 'note.use', 'feature.request', 'feature.manage'],
  },
];

/**
 * Powers kept for super admins: money decisions. An admin does not have them,
 * and only a super admin can hand one to anyone as an extra permission.
 */
export const SUPER_ADMIN_ONLY = ['payroll.approve', 'payroll.reopen', 'payroll.salary.edit'];

export const ROLE_PERMISSIONS = {
  super_admin: PERMISSION_KEYS,
  admin: PERMISSION_KEYS.filter((p) => !SUPER_ADMIN_ONLY.includes(p)),

  manager: [
    'task.view.all',
    'task.view.department',
    'task.create',
    'task.edit.any',
    'task.edit.own',
    'task.assign',
    'task.delete',
    'task.comment',
    'user.view',
    'user.create',
    'user.edit',
    'blackmark.view',
    'blackmark.create',
    'blackmark.waive',
    'report.view',
    'note.use',
    'feature.request',
    'feature.manage',
    'kudos.give',
    'recognition.manage',
    'okr.view',
    'okr.create.department',
    'okr.checkin',
    'okr.link.task',
    'review.raise',
    'project.create',
    'crm.view',
    'crm.create',
    'crm.manage.any',
    'crm.activity.log',
    'crm.stages.manage',
    'crm.view.team',
    'crm.assign',
    'crm.routing',
    'crm.import',
    'crm.export',
    'crm.merge',
    'crm.approve',
    'crm.recordings',
    'crm.audit',
    'attendance.team',
    'attendance.location',
    'attendance.approve',
    'attendance.extra.review',
    'leave.approve',
    'standup.review',
    'marketing.view',
    'marketing.manage',
    'marketing.send',
    'marketing.approve',
    'marketing.export',
    'library.view',
  ],

  member: [
    'task.view.department',
    'task.create',
    'task.edit.own',
    // everyone hands work to everyone here, so assigning is not a manager-only act
    'task.assign',
    'task.comment',
    'user.view',
    'blackmark.view',
    'note.use',
    'feature.request',
    'kudos.give',
    'okr.view',
    'okr.checkin',
    'okr.link.task',
    'crm.view',
    'crm.create',
    'crm.activity.log',
    'library.view',
  ],

  viewer: [
    'task.view.department',
    'user.view',
    'blackmark.view',
    'note.use',
    'feature.request',
    'okr.view',
    'crm.view',
    'library.view',
  ],
};

export const ROLES = Object.keys(ROLE_PERMISSIONS);

export const ROLE_LABELS = { super_admin: 'Super admin', admin: 'Admin', manager: 'Manager', member: 'Member', viewer: 'Viewer' };

const RANK = { super_admin: 4, admin: 3, manager: 2, member: 1, viewer: 0 };
const rank = (role) => RANK[role] ?? -1;

export const isSuperAdmin = (user) => user?.role === 'super_admin';
/** An administrator of either kind, for the few checks that name the role. */
export const isAdmin = (user) => user?.role === 'admin' || user?.role === 'super_admin';
/** Whether a person's day is tracked: attendance, check-in, reminders, the standup. */
export const tracksAttendance = (user) => user?.role !== 'super_admin';

/**
 * Whether someone may act on another person's account: their role, their
 * permissions, their password, their sign-in email, switching them off. Only
 * on someone below them; a super admin on anyone, including the other super admin.
 */
export function canManageAccount(actor, target) {
  if (!actor || !target) return false;
  if (isSuperAdmin(actor)) return true;
  return rank(actor.role) > rank(target.role);
}

/** Whether someone may give a role: only one below their own (any, for a super admin). */
export function canAssignRole(actor, role) {
  if (!actor || !ROLES.includes(role)) return false;
  if (isSuperAdmin(actor)) return true;
  return rank(role) < rank(actor.role);
}

/** Whether someone may hand out a permission as an extra: the kept powers only by a super admin. */
export const canGrantPermission = (actor, permission) => isSuperAdmin(actor) || !SUPER_ADMIN_ONLY.includes(permission);

export function effectivePermissions(user) {
  if (!user) return [];
  // a super admin's powers cannot be revoked, so the founders can never be locked out
  if (user.role === 'super_admin') return [...PERMISSION_KEYS];
  const base = new Set(ROLE_PERMISSIONS[user.role] || []);
  for (const p of user.extra_permissions || []) base.add(p);
  for (const p of user.revoked_permissions || []) base.delete(p);
  return [...base];
}

export function hasPermission(user, permission) {
  if (!user) return false;
  return effectivePermissions(user).includes(permission);
}

export function hasAnyPermission(user, permissions) {
  const effective = new Set(effectivePermissions(user));
  return permissions.some((p) => effective.has(p));
}
