/**
 * A task card's row as every list sends it: the task, its names (status,
 * department, people, parent, organization, deal, project, milestone) and its
 * counts (comments, reviews, help, steps, attachments, tagged people,
 * subtasks), plus its deadline health.
 *
 * Moved unchanged from routes/tasks.js, so the Board, My tasks and Team work
 * build their rows with the same code and can never send different shapes.
 * Callers still pass the rows through maskProjects(viewer, rows).
 */
import { query } from '../db/pool.js';
import { withHealth } from './deadlines.js';
import { healthOf } from '../../../shared/deadlineHealth.js';

export const TASK_SELECT = `
  SELECT t.*,
         s.name AS status_name, s.slug AS status_slug, s.stage, s.color AS status_color,
         d.name AS department_name, d.key AS department_key, d.color AS department_color,
         a.full_name AS assignee_name, a.avatar_color AS assignee_color, a.email AS assignee_email,
         f.full_name AS follower_name, f.avatar_color AS follower_color,
         r.full_name AS reporter_name,
         c.full_name AS created_by_name,
         p.ref AS parent_ref, p.title AS parent_title,
         acc.name AS account_name, acc.type AS account_type,
         opp.name AS opportunity_name,
         pj.name AS project_name, pj.status AS project_status, pms.name AS milestone_name,
         (t.due_date IS NOT NULL AND t.due_date < now() AND t.deferral_id IS NULL AND s.stage NOT IN ('done','cancelled')) AS is_overdue,
         -- comments live in discussion threads now; counting the old table here
         -- would freeze every card's badge at its pre-upgrade number
         (SELECT COUNT(*)::int
            FROM discussion_messages dm
            JOIN discussion_threads dt ON dt.id = dm.thread_id
           WHERE dt.entity_type = 'TASK' AND dt.entity_id = t.id) AS comment_count,
         (SELECT COUNT(*)::int FROM discussion_threads dt
           WHERE dt.entity_type = 'TASK' AND dt.entity_id = t.id
             AND dt.status = 'open' AND dt.kind = 'review') AS open_reviews,
         (SELECT COUNT(*)::int FROM discussion_threads dt
           WHERE dt.entity_type = 'TASK' AND dt.entity_id = t.id
             AND dt.status = 'open' AND dt.kind = 'help_needed') AS open_help,
         (SELECT COUNT(*)::int FROM task_checklist_items ci WHERE ci.task_id = t.id) AS checklist_total,
         (SELECT COUNT(*)::int FROM task_checklist_items ci WHERE ci.task_id = t.id AND ci.is_done) AS checklist_done,
         (SELECT COUNT(*)::int FROM task_attachments ta WHERE ta.task_id = t.id) AS attachment_count,
         (SELECT COUNT(*)::int FROM task_collaborators tcol WHERE tcol.task_id = t.id) AS collaborator_count,
         (SELECT COUNT(*)::int FROM tasks st WHERE st.parent_task_id = t.id AND st.is_archived = FALSE) AS subtask_total,
         (SELECT COUNT(*)::int FROM tasks st
            JOIN workflow_statuses ss ON ss.id = st.status_id
           WHERE st.parent_task_id = t.id AND st.is_archived = FALSE AND ss.stage = 'done') AS subtask_done,
         -- when a card has sub tasks its progress is the average of theirs, so a
         -- parent can never claim to be further along than its children
         COALESCE((
           SELECT ROUND(AVG(CASE WHEN ss.stage = 'done' THEN 100 ELSE st.progress END))::int
             FROM tasks st
             JOIN workflow_statuses ss ON ss.id = st.status_id
            WHERE st.parent_task_id = t.id AND st.is_archived = FALSE
         ), t.progress) AS effective_progress
    FROM tasks t
    JOIN workflow_statuses s ON s.id = t.status_id
    JOIN departments d ON d.id = t.department_id
    LEFT JOIN users a ON a.id = t.assignee_id
    LEFT JOIN users f ON f.id = t.follower_id
    LEFT JOIN users r ON r.id = t.reporter_id
    LEFT JOIN users c ON c.id = t.created_by
    LEFT JOIN tasks p ON p.id = t.parent_task_id
    LEFT JOIN accounts acc ON acc.id = t.account_id
    LEFT JOIN opportunities opp ON opp.id = t.opportunity_id
    LEFT JOIN projects pj ON pj.id = t.project_id
    LEFT JOIN project_milestones pms ON pms.id = t.milestone_id
`;

const PRIORITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
const time = (v) => (v ? new Date(v).getTime() : Infinity);

/** The board's sort orders, applied in one place for the rows and the counts. */
export function sortRows(rows, sort, c) {
  const by = {
    position: (a, b) => Number(a.position) - Number(b.position) || b.id - a.id,
    due_date: (a, b) => time(a.due_date) - time(b.due_date) || a.id - b.id,
    // the longest overdue first, then everything else by its deadline
    overdue_age: (a, b) => {
      const ao = healthOf(a, c).code === 'OVERDUE';
      const bo = healthOf(b, c).code === 'OVERDUE';
      if (ao !== bo) return ao ? -1 : 1;
      return time(a.due_date) - time(b.due_date) || a.id - b.id;
    },
    priority: (a, b) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9) || time(a.due_date) - time(b.due_date),
    created: (a, b) => new Date(b.created_at) - new Date(a.created_at),
    updated: (a, b) => new Date(b.updated_at) - new Date(a.updated_at),
  };
  return [...rows].sort(by[sort] || by.position);
}

/** Full rows for these ids, in this order, with their deadline health. */
export async function fullRows(ids, c) {
  if (!ids.length) return [];
  const { rows } = await query(`${TASK_SELECT} WHERE t.id = ANY($1::int[])`, [ids]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return withHealth(ids.map((id) => byId.get(id)).filter(Boolean), c);
}
