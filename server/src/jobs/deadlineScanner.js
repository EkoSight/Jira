import { config } from '../config.js';
import { query } from '../db/pool.js';
import { runBlackMarkScan } from '../services/blackmarks.js';
import { shiftLeaveTasks } from '../services/dayProtection.js';
import { runOkrScan } from './okrScanner.js';
import { runAccountScan } from './accountScanner.js';
import { runAttendanceScan } from './attendanceScanner.js';
import { runPipelineWeekly } from './pipelineWeekly.js';
import { runLibrarySweep } from './librarySweep.js';
import { getSettings } from '../services/settings.js';

let timer = null;

/** Warns assignees about deadlines that land inside the "due soon" window. */
async function sendDueSoonReminders() {
  const settings = await getSettings();
  // retired once the planned task reminders are live (services/taskReminders.js):
  // they remind once, before the deadline, at a sensible hour, with the details
  if (settings.reminders?.mode === 'LIVE') return;
  const days = settings.workload.dueSoonDays;

  await query(
    `INSERT INTO notifications (user_id, type, title, body, task_id)
     SELECT t.assignee_id,
            'due_soon',
            'Deadline approaching: ' || t.ref,
            t.title,
            t.id
       FROM tasks t
       JOIN workflow_statuses s ON s.id = t.status_id
      WHERE t.assignee_id IS NOT NULL
        AND t.is_archived = FALSE
        AND s.stage NOT IN ('done','cancelled')
        AND t.due_date IS NOT NULL
        AND t.due_date >= now()
        AND t.due_date < now() + ($1 || ' days')::interval
        AND NOT EXISTS (
          SELECT 1 FROM notifications n
           WHERE n.task_id = t.id AND n.type = 'due_soon'
             AND n.created_at > now() - interval '24 hours'
        )`,
    [days],
  );
}

export async function runScanOnce() {
  // first, so nothing below judges or announces a deadline that is about to move
  try {
    const leave = await shiftLeaveTasks();
    if (leave.moved.length) console.log(`[taskflow] moved ${leave.moved.length} deadline(s) that fell on approved leave`);
  } catch (err) {
    console.error('[taskflow] moving work due during leave failed:', err.message);
  }

  const result = await runBlackMarkScan();
  await sendDueSoonReminders();
  if (result.created.length) {
    console.log(`[taskflow] deadline scan created ${result.created.length} black mark(s)`);
  }

  // the OKR nudges ride the same interval; a failure here must not stop the
  // black-mark scan from having run
  try {
    const okr = await runOkrScan();
    if (okr.notified?.length) {
      console.log(`[taskflow] OKR scan reminded ${okr.notified.length} person(s)`);
    }
  } catch (err) {
    console.error('[taskflow] OKR scan failed:', err.message);
  }

  try {
    const crm = await runAccountScan();
    if (crm.notified?.length) {
      console.log(`[taskflow] CRM scan nudged ${crm.notified.length} person(s)`);
    }
  } catch (err) {
    console.error('[taskflow] CRM scan failed:', err.message);
  }

  try {
    const weekly = await runPipelineWeekly();
    if (weekly.snapshot?.stored) {
      console.log(`[taskflow] pipeline week of ${weekly.snapshot.week_start} recorded`);
    }
  } catch (err) {
    console.error('[taskflow] weekly pipeline pass failed:', err.message);
  }

  try {
    const attendance = await runAttendanceScan();
    if (attendance.notified?.length) {
      console.log(`[taskflow] attendance scan reminded ${attendance.notified.length} person(s)`);
    }
  } catch (err) {
    console.error('[taskflow] attendance scan failed:', err.message);
  }

  // once a day: each person's Library Recent keeps 90 days
  try {
    const sweep = await runLibrarySweep();
    if (sweep.removed) console.log(`[taskflow] library sweep cleared ${sweep.removed} old Recent row(s)`);
  } catch (err) {
    console.error('[taskflow] library sweep failed:', err.message);
  }

  return result;
}

export function startDeadlineScanner({ intervalMinutes = config.jobs.intervalMinutes } = {}) {
  if (timer) return timer;
  const runSafely = () => runScanOnce().catch((err) => console.error('[taskflow] scan failed:', err.message));

  // give the process a moment to finish booting before the first pass
  setTimeout(runSafely, 10_000).unref?.();
  timer = setInterval(runSafely, Math.max(1, intervalMinutes) * 60_000);
  timer.unref?.();
  console.log(`[taskflow] deadline scanner running every ${intervalMinutes} minute(s)`);
  return timer;
}

export function stopDeadlineScanner() {
  if (timer) clearInterval(timer);
  timer = null;
}
