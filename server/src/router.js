import { Router } from 'express';
import { authenticate, touchActivity } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import departmentRoutes from './routes/departments.js';
import statusRoutes from './routes/statuses.js';
import taskRoutes from './routes/tasks.js';
import taskViewRoutes from './routes/taskViews.js';
import reminderRoutes from './routes/reminders.js';
import taskReviewRoutes from './routes/taskReview.js';
import blackmarkRoutes from './routes/blackmarks.js';
import reportRoutes from './routes/reports.js';
import teamWorkRoutes from './routes/teamWork.js';
import settingsRoutes from './routes/settings.js';
import accountEmailRoutes from './routes/accountEmails.js';
import celebrationRoutes from './routes/celebrations.js';
import notificationRoutes from './routes/notifications.js';
import noteRoutes from './routes/notes.js';
import featureRequestRoutes from './routes/featureRequests.js';
import recognitionRoutes from './routes/recognition.js';
import objectiveRoutes from './routes/objectives.js';
import keyResultRoutes from './routes/keyResults.js';
import accountRoutes from './routes/accounts.js';
import threadRoutes from './routes/threads.js';
import opportunityRoutes from './routes/opportunities.js';
import crmWeeklyRoutes from './routes/crmWeekly.js';
import crmControlsRoutes from './routes/crmControls.js';
import meetingRoutes from './routes/meetings.js';
import engagementRoutes from './routes/engagements.js';
import resourceRoutes from './routes/resources.js';
import availabilityRoutes from './routes/availability.js';
import attendanceRoutes from './routes/attendance.js';
import leaveRoutes from './routes/leave.js';
import payrollRoutes from './routes/payroll.js';
import standupRoutes from './routes/standup.js';
import workspaceRoutes from './routes/workspace.js';
import applicationRoutes from './routes/applications.js';
import projectRoutes from './routes/projects.js';
import todoRoutes from './routes/todos.js';
import salesBroadcastRoutes from './routes/salesBroadcasts.js';
import libraryRoutes from './routes/library/index.js';
import { requireModule, requireProjectsEnabled, requireTodosEnabled } from './middleware/modules.js';
import { requireAttendance } from './services/attendance.js';
import chatRoutes, { chatEventsRouter } from './routes/googleChat.js';
import marketingRoutes from './routes/marketing.js';
import marketingPublicRoutes from './routes/marketingPublic.js';
import salesRoutes from './routes/sales.js';
import salesPublicRoutes from './routes/salesPublic.js';
import salesDealRoutes from './routes/salesDeals.js';
import salesOpsRoutes from './routes/salesOps.js';
import salesCallingRoutes from './routes/salesCalling.js';
import salesWorkRoutes from './routes/salesWork.js';
import salesPhoneRoutes from './routes/salesPhone.js';
import chatSyncRoutes, { myWhatsAppRoutes } from './routes/waChatSync.js';
import deviceRoutes from './routes/device.js';
import waExtensionRoutes from './routes/waExtension.js';
import photoRoutes from './routes/photos.js';
import { brandingAdminRouter, publicBrandingRouter } from './routes/branding.js';
import { requireMarketingEnabled } from './middleware/marketing.js';
import { requireOkrEnabled } from './middleware/okr.js';
import { requireCrmEnabled } from './middleware/crm.js';
import { requirePermission } from './middleware/auth.js';

/**
 * The whole TaskFlow API as a single Express router.
 *
 * Standalone:  app.use('/api/taskflow', createTaskFlowRouter())
 * Embedded:    existingApp.use('/api/taskflow', requireHostLogin, createTaskFlowRouter())
 *              with TRUST_HOST_AUTH=true so the host session is reused.
 */
export function createTaskFlowRouter() {
  const router = Router();

  router.get('/health', (req, res) => res.json({ ok: true, service: 'taskflow' }));
  router.use('/auth', authRoutes);
  // Google Chat calls this itself, with a token Google signs — not a TaskFlow login
  router.use('/integrations/google-chat/events', chatEventsRouter);
  // what email recipients and providers reach: tracking, unsubscribe and
  // preference pages, signup forms, images, delivery reports. Always on, so a
  // link in an email already sent keeps working.
  router.use('/m', marketingPublicRoutes);
  // the name, colours and logo: the sign-in page needs them before anyone signs in
  router.use('/branding', publicBrandingRouter);
  // the sales CRM's lead capture and provider webhooks, reached without signing in
  router.use('/s', requireCrmEnabled, salesPublicRoutes);
  // the TaskFlow Android app, in the background: its own device token, nothing else
  router.use('/device', requireCrmEnabled, deviceRoutes);
  // the WhatsApp Web extension (chat sync Part D): its own token, nothing else
  router.use('/wa-extension', requireCrmEnabled, waExtensionRoutes);

  // everything below needs a signed-in caller
  router.use(authenticate, touchActivity);

  router.use('/users', userRoutes);
  router.use('/photos', photoRoutes);
  router.use('/branding', brandingAdminRouter);
  router.use('/departments', departmentRoutes);
  router.use('/statuses', statusRoutes);
  router.use('/task-views', taskViewRoutes);
  router.use('/reminders', reminderRoutes);
  router.use('/task-review', taskReviewRoutes);
  router.use('/tasks', requireAttendance, taskRoutes);
  router.use('/blackmarks', blackmarkRoutes);
  router.use('/reports', reportRoutes);
  // My tasks → Team tasks and Managers: read-only, so no check-in gate (docs/TEAM_WORK_PLAN.md)
  router.use('/team-work', teamWorkRoutes);
  router.use('/settings', settingsRoutes);
  router.use('/account-emails', accountEmailRoutes);
  router.use('/celebrations', celebrationRoutes);
  router.use('/notifications', notificationRoutes);
  router.use('/notes', noteRoutes);
  router.use('/feature-requests', featureRequestRoutes);
  router.use('/recognition', recognitionRoutes);
  // who is away and when — open to everyone signed in, so work is planned around it
  router.use('/availability', availabilityRoutes);

  // Attendance, leave and payroll. Attendance and leave are never behind the
  // check-in requirement — someone who cannot check in can always reach their
  // own record, ask for a correction or leave, and sign out.
  router.use('/attendance', attendanceRoutes);
  router.use('/leave', leaveRoutes);
  router.use('/payroll', payrollRoutes);
  // the daily standup: a plan can be posted before checking in
  router.use('/standup', standupRoutes);
  // My workspace: the caller's own home, layout and widget data
  router.use('/workspace', workspaceRoutes);
  // projects: each department's projects, their milestones, members and tasks
  router.use('/projects', requireProjectsEnabled, projectRoutes);
  // to-dos and Today's plan: private to each person unless shared onto a record
  router.use('/todos', requireTodosEnabled, todoRoutes);
  // your own Google Chat link and alerts; the admin's view of the set-up
  router.use('/chat', chatRoutes);
  // the company library: spaces, folders and documents as links (docs/LIBRARY_PLAN.md).
  // Off until switched on (404 while off); behind check-in for changes, like every work page
  router.use('/library', requireAttendance, requireModule('library', 'The Library is switched off'), requirePermission('library.view'), libraryRoutes);

  // Discussion and review threads. One mount for tasks, key results and goals,
  // because the conversation is the same shape wherever the work sits — and each
  // request asks that entity's own access rule before it answers.
  router.use('/threads', requireAttendance, threadRoutes);

  // Goals / OKR. Mounted alongside the rest rather than woven through it, so the
  // routes above are byte-for-byte the ones that shipped before this module.
  router.use('/objectives', requireAttendance, requireOkrEnabled, requirePermission('okr.view'), objectiveRoutes);
  router.use('/key-results', requireAttendance, requireOkrEnabled, requirePermission('okr.view'), keyResultRoutes);

  // CRM / pipeline, mounted the same way — off cleanly when disabled
  router.use('/accounts', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), accountRoutes);
  // deals live alongside the organizations that hold them, behind the same gate
  router.use('/opportunities', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), opportunityRoutes);
  router.use('/meetings', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), meetingRoutes);
  // applications to programmes, grants and tenders: deals in their own pipeline
  router.use('/applications', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), applicationRoutes);
  router.use('/engagements', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), engagementRoutes);
  router.use('/resources', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), resourceRoutes);
  // the week's record, weekly reviews and imported correspondence
  router.use('/crm', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), crmWeeklyRoutes);
  router.use('/crm', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), crmControlsRoutes);
  // the sales CRM: leads, routing, assignment, follow-ups, quotes, communications, reports
  // WhatsApp chat sync's "My WhatsApp": pausing, removing one's own chats and the
  // do-not-sync list work without checking in for the day (docs/WHATSAPP_CHAT_SYNC.md)
  router.use('/sales/my-whatsapp', requireCrmEnabled, requirePermission('crm.view'), myWhatsAppRoutes);
  router.use('/sales', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), salesRoutes);
  // WhatsApp chat sync: numbers, chat files, synced chats on leads, the report
  router.use('/sales', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), chatSyncRoutes);
  // pipelines, quotations, approvals, handover, renewals and payments
  router.use('/sales', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), salesDealRoutes);
  // calls, WhatsApp, automation, imports and exports, reports, integrations and audit
  router.use('/sales', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), salesOpsRoutes);
  router.use('/sales', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), salesCallingRoutes);
  // calls on company phones: sessions, recordings, the phone policy, opt-outs, Settings → Calling, phones.
  // Before the calls-as-records routes, whose /calls/:id would otherwise catch /calls/pending.
  router.use('/sales', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), salesPhoneRoutes);
  // calls as records, follow-up reminders, the daily Chat summary, the work queue, locations
  router.use('/sales', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), salesWorkRoutes);
  // WhatsApp broadcasts: one approved template to a filtered list of leads who agreed to WhatsApp
  router.use('/sales', requireAttendance, requireCrmEnabled, requirePermission('crm.view'), salesBroadcastRoutes);

  // email marketing, mounted the same way — off cleanly when disabled
  router.use('/marketing', requireAttendance, requireMarketingEnabled, requirePermission('marketing.view'), marketingRoutes);

  return router;
}

export default createTaskFlowRouter;
