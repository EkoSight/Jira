import RemindMe from './workspace/RemindMe.jsx';
import DocumentsCard from './library/DocumentsCard.jsx';
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth, useRefData, useToast } from '../state/AppState.jsx';
import { Avatar, Badge, ConfirmButton, Field, Icon, Modal, Spinner, Who } from './ui.jsx';
import {
  Attachments,
  Collaborators,
  PendingAttachments,
  PendingCollaborators,
  Subtasks,
  flushPendingAttachments,
} from './TaskExtras.jsx';
import CompleteTaskDialog from './CompleteTaskDialog.jsx';
import RecordSteps from './todos/RecordSteps.jsx';
import { FromParentTask } from './projects/StartFromExisting.jsx';
import { announceTodosChanged, doneWords } from '../lib/todos.js';
import DiscussionPanel from './DiscussionPanel.jsx';
import CompletionRecord from './CompletionRecord.jsx';
import TaskDeadlinePanel from './TaskDeadlinePanel.jsx';
import TaskOverview from './TaskOverview.jsx';
import { AvailabilityWarning, useAwayOn } from './Availability.jsx';
import { STATUS_META as AWAY_META } from '../lib/availability.js';
import { threadHeadline } from '../lib/threads.js';
import {
  PRIORITIES,
  PRIORITY_LABEL,
  PRIORITY_TONE,
  describeActivity,
  dueLabel,
  formatDate,
  fromDateTimeLocal,
  relativeTime,
  toDateTimeLocal,
} from '../lib/format.js';
import { measurementSummary } from '../lib/okr.js';

/**
 * Loads every objective and its key results once, so the picker can offer the
 * goal first and then only the key results defined under it.
 */
function useGoalCatalogue(active) {
  const toast = useToast();
  const [catalogue, setCatalogue] = useState(null);

  useEffect(() => {
    if (!active || catalogue) return;
    let live = true;
    Promise.all([api.objectives(), api.keyResults()])
      .then(([objectiveData, keyResultData]) => {
        if (!live) return;
        const keyResults = keyResultData.key_results || [];
        const byObjective = new Map();
        for (const keyResult of keyResults) {
          if (!byObjective.has(keyResult.objective_id)) byObjective.set(keyResult.objective_id, []);
          byObjective.get(keyResult.objective_id).push(keyResult);
        }
        setCatalogue({ objectives: objectiveData.objectives || [], byObjective });
      })
      .catch((err) => toast.error(err));
    return () => {
      live = false;
    };
  }, [active, catalogue]);

  return catalogue;
}

/**
 * Pick a goal, then a key result under it. Two steps rather than one long list,
 * because people know which goal they are serving before they know which number.
 */
function GoalPicker({ catalogue, alreadyLinked, onPick, onCancel }) {
  const [objectiveId, setObjectiveId] = useState('');

  const keyResults = catalogue?.byObjective.get(Number(objectiveId)) || [];
  const available = keyResults.filter((keyResult) => !alreadyLinked.includes(keyResult.id));

  if (!catalogue) return <div className="small muted">Loading goals…</div>;

  if (catalogue.objectives.length === 0) {
    return (
      <div className="small muted">
        No goals have been set yet. Once someone creates one under Goals, you can point work at it.
      </div>
    );
  }

  return (
    <div className="stack-sm">
      <Field label="Which goal does this serve?">
        <select className="select" value={objectiveId} onChange={(e) => setObjectiveId(e.target.value)}>
          <option value="">Choose a goal…</option>
          {catalogue.objectives.map((objective) => (
            <option key={objective.id} value={objective.id}>
              {objective.scope_type === 'COMPANY' ? 'Company' : objective.department_name} · {objective.title}
            </option>
          ))}
        </select>
      </Field>

      {objectiveId && (
        <Field
          label="And which key result does it move?"
          hint={
            keyResults.length === 0
              ? 'That goal has no key results yet, so there is no number to attach this to.'
              : undefined
          }
        >
          <select
            className="select"
            value=""
            disabled={available.length === 0}
            onChange={(e) => {
              const chosen = available.find((keyResult) => String(keyResult.id) === e.target.value);
              if (chosen) {
                onPick(chosen);
                setObjectiveId('');
              }
            }}
          >
            <option value="">
              {keyResults.length === 0
                ? 'Nothing to choose'
                : available.length === 0
                  ? 'All of them are linked already'
                  : 'Choose a key result…'}
            </option>
            {available.map((keyResult) => (
              <option key={keyResult.id} value={keyResult.id}>
                {keyResult.title} — {measurementSummary(keyResult)}
              </option>
            ))}
          </select>
        </Field>
      )}

      {onCancel && (
        <div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

/** One linked key result, shown under the goal it belongs to. */
function AlignmentRow({ keyResult, primary, onRemove }) {
  return (
    <div className="alignment">
      <div className="small muted truncate">{keyResult.objective_title}</div>
      <div className="row-between wrap" style={{ gap: 6 }}>
        <span style={{ fontWeight: 600, fontSize: 13 }}>{keyResult.title}</span>
        <div className="row">
          {primary && <Badge tone="brand">primary</Badge>}
          {onRemove && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label={`Unlink ${keyResult.title}`}
              onClick={onRemove}
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Staged alignment for a card that does not exist yet. The links are sent the
 * moment the task is created — see flushPendingAlignment below.
 */
function PendingAlignment({ selected, onChange }) {
  const [picking, setPicking] = useState(true);
  const catalogue = useGoalCatalogue(true);

  return (
    <div className="card card-pad stack-sm">
      <div className="row-between">
        <h3>Goal this supports</h3>
        {!picking && (
          <button type="button" className="btn btn-sm" onClick={() => setPicking(true)}>
            <Icon name="target" size={13} /> {selected.length ? 'Link another' : 'Link a goal'}
          </button>
        )}
      </div>

      {selected.map((keyResult, index) => (
        <AlignmentRow
          key={keyResult.id}
          keyResult={keyResult}
          primary={index === 0 && selected.length > 1}
          onRemove={() => onChange(selected.filter((item) => item.id !== keyResult.id))}
        />
      ))}

      {picking && (
        <GoalPicker
          catalogue={catalogue}
          alreadyLinked={selected.map((keyResult) => keyResult.id)}
          onPick={(keyResult) => {
            onChange([...selected, keyResult]);
            setPicking(false);
          }}
          onCancel={selected.length > 0 ? () => setPicking(false) : undefined}
        />
      )}

      {selected.length === 0 && catalogue?.objectives.length > 0 && (
        <div className="small muted">Optional. Most cards are day-to-day work and support no goal directly.</div>
      )}
    </div>
  );
}

/** Sends the staged links once the card has an id. Returns how many failed. */
async function flushPendingAlignment(taskId, keyResults) {
  let failed = 0;
  for (const [index, keyResult] of keyResults.entries()) {
    try {
      await api.linkTask(keyResult.id, { task_id: taskId, is_primary: index === 0 });
    } catch {
      failed += 1;
    }
  }
  return failed;
}

/**
 * Alignment on a card that already exists.
 *
 * A card that supports no goal shows one line offering to link one, so nothing
 * about an ordinary task changes.
 */
function Alignment({ taskId, keyResults, canLink, onChanged }) {
  const toast = useToast();
  const [picking, setPicking] = useState(false);
  const catalogue = useGoalCatalogue(picking);

  const link = async (keyResult) => {
    try {
      await api.linkTask(keyResult.id, { task_id: taskId, is_primary: keyResults.length === 0 });
      setPicking(false);
      onChanged();
    } catch (err) {
      toast.error(err);
    }
  };

  if (!keyResults.length && !canLink) return null;

  return (
    <div className="card card-pad stack-sm">
      <div className="row-between">
        <h3>Goal this supports</h3>
        {canLink && !picking && (
          <button type="button" className="btn btn-sm" onClick={() => setPicking(true)}>
            <Icon name="target" size={13} /> Link a goal
          </button>
        )}
      </div>

      {keyResults.length === 0 && !picking && (
        <div className="small muted">Not linked to a goal. That is fine — most cards are not.</div>
      )}

      {keyResults.map((keyResult) => (
        <AlignmentRow
          key={keyResult.id}
          keyResult={keyResult}
          primary={keyResult.is_primary}
          onRemove={
            canLink
              ? async () => {
                  try {
                    await api.unlinkTask(keyResult.id, taskId);
                    onChanged();
                  } catch (err) {
                    toast.error(err);
                  }
                }
              : undefined
          }
        />
      ))}

      {picking && (
        <GoalPicker
          catalogue={catalogue}
          alreadyLinked={keyResults.map((keyResult) => keyResult.id)}
          onPick={link}
          onCancel={() => setPicking(false)}
        />
      )}
    </div>
  );
}

const blankTask = (defaults = {}) => ({
  title: defaults.title || '',
  description: defaults.description || '',
  department_id: defaults.department_id || '',
  status_id: defaults.status_id || '',
  priority: 'medium',
  task_type: 'task',
  assignee_id: defaults.assignee_id || '',
  follower_id: '',
  due_date: defaults.due_date || '',
  estimate_hours: '',
  progress: 0,
  tags: [],
  recurrence: 'none',
  // a task created against a lead/partner carries it through
  account_id: defaults.account_id || null,
  // the project it belongs to, and one of that project's milestones
  project_id: defaults.project_id || '',
  milestone_id: defaults.milestone_id || '',
  parent_task_id: defaults.parent_task_id || null,
  // a task made from a to-do linked to a deal or application goes on it
  opportunity_id: defaults.opportunity_id || null,
});

const RECURRENCE_OPTIONS = [
  ['none', 'Does not repeat'],
  ['daily', 'Every day'],
  ['weekdays', 'Every weekday (Mon–Sat)'],
  ['weekly', 'Every week'],
  ['monthly', 'Every month'],
];

/**
 * One dialog serves both "new card" and "open card" — the same fields, so people
 * only learn the layout once.
 */
export default function TaskDialog({ taskId, defaults, onClose, onSaved, onOpenTask }) {
  // once a new card is created the dialog stays open on it, so attachments,
  // sub tasks and the checklist are reachable without hunting for it again
  const [activeId, setActiveId] = useState(taskId ?? null);
  const isNew = !activeId;

  const { user, can } = useAuth();
  const { departments, statuses, users, usersError, settings } = useRefData();
  const toast = useToast();

  const [loading, setLoading] = useState(Boolean(taskId));
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState(() => blankTask(defaults));
  // why the deadline is moving: every move needs one (D1), and it is kept in the history
  const [deadlineReason, setDeadlineReason] = useState('');
  const [checklistDraft, setChecklistDraft] = useState('');
  const [stepsAsk, setStepsAsk] = useState(null);
  // an existing card opens on its overview; the form is only for creating, or
  // for deliberately editing the task's details
  const [tab, setTab] = useState(taskId ? 'overview' : 'details');
  // a finished task is read, not edited: its record is what opens first
  const isDone = detail?.task?.stage === 'done';
  const [summary, setSummary] = useState(null);
  // how many threads are still waiting on somebody, which is what the tab counts
  const openThreads = (detail?.threads || []).filter((t) => t.status === 'open').length;
  // the one thing worth saying at the top of the card: somebody is waiting
  const headline = threadHeadline(detail?.threads || []);
  // a routine that runs every day has one obvious deadline, so the server fills
  // it in rather than making somebody type tomorrow's date every day
  const autoDeadline = form.recurrence === 'daily' || form.recurrence === 'weekdays';
  // staged while the task does not exist yet
  const [pending, setPending] = useState([]);
  const [pendingTags, setPendingTags] = useState([]);
  // a card started from a key result arrives already pointed at it
  const [pendingGoals, setPendingGoals] = useState(() =>
    defaults?.key_result ? [defaults.key_result] : []);
  // set when a done-transition needs the completion prompt
  const [completing, setCompleting] = useState(null);

  const taskTypes = settings?.taskTypes || ['task'];
  // projects this person can put work in (open ones they can see), with their milestones
  const projectsOn = settings?.projects?.enabled !== false;
  const [projectOptions, setProjectOptions] = useState([]);
  useEffect(() => {
    if (!projectsOn) return;
    api.get('/projects/options').then((r) => setProjectOptions(r.projects || [])).catch(() => setProjectOptions([]));
  }, [projectsOn]);
  const chosenProject = projectOptions.find((p) => String(p.id) === String(form.project_id));
  // giving a project task to someone from another department asks whether to add them
  const [memberAsk, setMemberAsk] = useState(null);
  // "Turn this task into a project": a reviewed preview, nothing changes until confirmed
  const [makingProject, setMakingProject] = useState(false);
  useEffect(() => {
    setMemberAsk(null);
    if (!form.project_id || !form.assignee_id) return;
    let cancelled = false;
    api.get(`/projects/${form.project_id}/member-check`, { user_id: form.assignee_id })
      .then((r) => { if (!cancelled && r.ask) setMemberAsk({ ...r, add: true }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [form.project_id, form.assignee_id]);
  // the deadline picker starts from now, so an already-late date cannot be chosen
  const minDeadline = toDateTimeLocal(new Date());
  // one condition for both the staged and the live alignment sections
  const goalsAvailable = settings?.okr?.enabled !== false && can('okr.view') && can('okr.link.task');

  const reload = () => {
    if (!activeId) return;
    api
      .task(activeId)
      .then(setDetail)
      .catch((err) => toast.error(err));
  };

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    setLoading(true);
    api
      .task(activeId)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        setForm({
          title: data.task.title,
          description: data.task.description || '',
          department_id: data.task.department_id,
          status_id: data.task.status_id,
          priority: data.task.priority,
          task_type: data.task.task_type,
          assignee_id: data.task.assignee_id || '',
          follower_id: data.task.follower_id || '',
          due_date: toDateTimeLocal(data.task.due_date),
          estimate_hours: data.task.estimate_hours ?? '',
          progress: data.task.progress,
          tags: data.task.tags || [],
          recurrence: data.task.recurrence || 'none',
          project_id: data.task.project_id || '',
          milestone_id: data.task.milestone_id || '',
          parent_task_id: data.task.parent_task_id || null,
        });
      })
      .catch((err) => toast.error(err))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  /**
   * A finished task opens on its record rather than on the form.
   *
   * Once the work is done the useful question is what happened, not which boxes
   * could still be changed — so the record is fetched as soon as we know the
   * task is closed, and becomes the tab you land on.
   */
  useEffect(() => {
    if (!activeId || !isDone) {
      setSummary(null);
      return undefined;
    }
    let cancelled = false;
    api
      .taskSummary(activeId)
      .then((data) => !cancelled && setSummary(data))
      .catch((err) => !cancelled && toast.error(err));
    // only move them onto the record when they have not already chosen a tab
    setTab((current) => (current === 'overview' ? 'record' : current));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, isDone]);

  const set = (key) => (event) => {
    const value = event?.target ? event.target.value : event;
    setForm((current) => ({ ...current, [key]: value }));
  };

  // who is away on the deadline (or today, before one is picked), so the owner
  // list can say so before anyone is chosen
  const dueIso = form.due_date ? fromDateTimeLocal(form.due_date) : null;
  const awayOnDue = useAwayOn(dueIso);
  const awayLabel = (userId) => {
    const entry = awayOnDue[userId];
    if (!entry) return '';
    const meta = AWAY_META[entry.status];
    return ` — ${(meta?.label || 'away').toLowerCase()} ${dueIso ? 'that day' : 'today'}`;
  };

  const canEdit = isNew ? can('task.create') : detail?.can_edit;
  // handing the task to someone else stays open even on a task you are not part of
  const canReassign = isNew ? can('task.create') : Boolean(detail?.can_edit || detail?.can_reassign);
  const handOverOnly = !isNew && !canEdit && canReassign;
  // who can be chosen as owner: everyone with "Assign / reassign", otherwise yourself.
  // Yourself and the current owner are always there, even when the team list could not load.
  const ownerChoices = (() => {
    const list = users.filter((u) => can('task.assign') || u.id === user.id);
    const ensure = (id, name) => { if (id && !list.some((u) => u.id === Number(id))) list.unshift({ id: Number(id), full_name: name || 'Current owner' }); };
    const current = detail?.task;
    if (current?.assignee_id && current.assignee_id !== user.id) ensure(current.assignee_id, current.assignee_name);
    ensure(user.id, `${user.full_name} (me)`);
    return list;
  })();
  const ownerListProblem = usersError === 'NO_PERMISSION'
    ? 'You can only choose yourself: your account cannot see the team list ("View team members" is off). Ask an administrator to check your permissions.'
    : usersError ? 'The team list could not be loaded, so only you are shown. Check your connection and open this again.' : null;
  const task = detail?.task;
  const dueMoved = !isNew && Boolean(task?.due_date) && Boolean(form.due_date)
    && Math.abs(new Date(fromDateTimeLocal(form.due_date)).getTime() - new Date(task.due_date).getTime()) >= 60_000;

  const payload = () => {
    const data = {
      title: form.title.trim(),
      description: form.description || null,
      department_id: Number(form.department_id),
      priority: form.priority,
      task_type: form.task_type,
      assignee_id: form.assignee_id ? Number(form.assignee_id) : null,
      follower_id: form.follower_id ? Number(form.follower_id) : null,
      due_date: fromDateTimeLocal(form.due_date),
      estimate_hours: form.estimate_hours === '' ? null : Number(form.estimate_hours),
      progress: Number(form.progress) || 0,
      tags: form.tags,
      recurrence: form.recurrence || 'none',
    };
    if (form.status_id) data.status_id = Number(form.status_id);
    if (form.account_id) data.account_id = Number(form.account_id);
    if (dueMoved) data.deadline_reason = deadlineReason.trim();
    // a subtask follows its parent's project, so it never sends one of its own;
    // otherwise the project and milestone go only when they changed
    if (projectsOn && !form.parent_task_id && !task?.project_hidden) {
      const pid = form.project_id ? Number(form.project_id) : null;
      const mid = form.milestone_id ? Number(form.milestone_id) : null;
      if (isNew ? pid : pid !== (task?.project_id || null)) data.project_id = pid;
      if (isNew ? mid : mid !== (task?.milestone_id || null) || data.project_id !== undefined) data.milestone_id = pid ? mid : null;
    }
    if (isNew && form.parent_task_id) data.parent_task_id = form.parent_task_id;
    if (isNew && form.opportunity_id) data.opportunity_id = Number(form.opportunity_id);
    if (memberAsk?.ask && memberAsk.add) data.add_assignee_to_project = true;
    return data;
  };

  const save = async () => {
    if (!form.title.trim() || form.title.trim().length < 3) return toast.error('Give the task a title first');
    if (!form.department_id) return toast.error('Pick a department');
    if (dueMoved && deadlineReason.trim().length < 5) return toast.error('Say why the deadline is moving (a few words): it is kept in the task\'s history');
    if (isNew && !form.assignee_id) return toast.error('Select a task owner before creating the task');
    if (isNew && !form.due_date && !autoDeadline) {
      return toast.error('Set a deadline — every task needs a date it is expected by');
    }
    // only a deadline that is being set or changed has to be in the future: an
    // overdue task can still be saved with its deadline as it is
    const dueChanged = isNew || !task?.due_date
      || Math.abs(new Date(fromDateTimeLocal(form.due_date)).getTime() - new Date(task.due_date).getTime()) >= 60_000;
    if (dueChanged && form.due_date && new Date(form.due_date).getTime() < Date.now() - 60_000) {
      return toast.error('That deadline has already passed — pick a date and time in the future');
    }

    setSaving(true);
    try {
      if (isNew) {
        const body = payload();
        if (pendingTags.length) body.collaborator_ids = pendingTags;

        const { task: created } = await api.createTask(body);

        // the card exists now, so anything staged can finally be sent
        const failed = pending.length ? await flushPendingAttachments(created.id, pending) : 0;
        const goalsFailed = pendingGoals.length
          ? await flushPendingAlignment(created.id, pendingGoals)
          : 0;

        if (failed > 0 || goalsFailed > 0) {
          const problems = [
            failed > 0 && `${failed} attachment(s)`,
            goalsFailed > 0 && `${goalsFailed} goal link(s)`,
          ].filter(Boolean);
          toast.error(`${created.ref} created, but ${problems.join(' and ')} could not be added`);
        } else {
          const extras = [
            pending.length && `${pending.length} attachment(s)`,
            pendingGoals.length && `${pendingGoals.length} goal link(s)`,
          ].filter(Boolean);
          toast.success(extras.length ? `${created.ref} created with ${extras.join(' and ')}` : `${created.ref} created`);
        }

        setPending([]);
        setPendingTags([]);
        setPendingGoals([]);
        onSaved?.(created);
        // keep the dialog open on the new card so sub tasks and files are to hand —
        // now as the task it has become, not the form that made it
        setActiveId(created.id);
        setTab('overview');
      } else {
        // marking done through the status dropdown must still capture an outcome:
        // persist any other edits now (keeping the current status), then hand off
        // to the completion prompt to do the actual move into the done column
        const target = statuses.find((s) => String(s.id) === String(form.status_id));
        const goingDone = target?.stage === 'done' && detail?.task?.stage !== 'done';
        if (goingDone) {
          const body = payload();
          body.status_id = detail.task.status_id;
          const { task: updated } = await api.updateTask(activeId, body);
          setDetail((current) => ({ ...current, task: updated }));
          setCompleting({ statusId: target.id });
        } else {
          // someone who may only hand the task over sends just those two fields —
          // the server rejects anything wider from them
          const body = handOverOnly
            ? {
                assignee_id: form.assignee_id ? Number(form.assignee_id) : null,
                follower_id: form.follower_id ? Number(form.follower_id) : null,
                ...(memberAsk?.ask && memberAsk.add ? { add_assignee_to_project: true } : {}),
              }
            : payload();

          const { task: updated, deadline_request: request, project_move: move } = await api.updateTask(activeId, body);
          const moveWords = move ? [
            move.subtasks ? `${move.subtasks} subtask${move.subtasks === 1 ? '' : 's'} moved with it` : null,
            move.milestone_cleared ? 'its milestone was cleared (it belonged to the other project)' : null,
          ].filter(Boolean).join('; ') : '';
          toast.success(handOverOnly ? 'Task handed over'
            : request?.status === 'PENDING' ? `Saved. The new deadline is waiting for approval${request.why ? `: ${request.why}` : ''}`
              : moveWords ? `Saved: ${moveWords}` : 'Saved');
          setDeadlineReason('');
          setDetail((current) => ({ ...current, task: updated }));
          onSaved?.(updated);
          reload();
          setTab('overview');
        }
      }
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  /**
   * Moving the task on from its overview. Done still goes through the completion
   * prompt, so an outcome is always captured however the task is closed.
   */
  const changeStatus = async (statusId) => {
    const target = statuses.find((s) => s.id === statusId);
    if (!target || statusId === detail?.task?.status_id) return;
    if (target.stage === 'done') {
      setCompleting({ statusId });
      return;
    }
    try {
      await api.moveTask(activeId, { status_id: statusId });
      toast.success(`Moved to ${target.name}`);
      reload();
      onSaved?.();
    } catch (err) {
      toast.error(err);
    }
  };

  const addChecklistItem = async () => {
    if (!checklistDraft.trim()) return;
    try {
      const { item } = await api.addChecklistItem(activeId, checklistDraft.trim());
      setDetail((current) => ({ ...current, checklist: [...current.checklist, item] }));
      setChecklistDraft('');
    } catch (err) {
      toast.error(err);
    }
  };

  const changeChecklistItem = async (item, change) => {
    try {
      const { item: updated, ask_complete: ask } = await api.updateChecklistItem(activeId, item.id, change);
      setDetail((current) => ({
        ...current,
        checklist: current.checklist.map((c) => (c.id === updated.id ? updated : c)),
      }));
      // every step done: the assignee is asked, and nothing completes by itself
      setStepsAsk(ask || null);
      announceTodosChanged();
    } catch (err) {
      toast.error(err);
    }
  };
  const toggleChecklistItem = (item) => changeChecklistItem(item, { is_done: !item.is_done });

  const archive = async () => {
    try {
      await api.archiveTask(activeId);
      toast.success('Task archived');
      onSaved?.(null);
      onClose();
    } catch (err) {
      toast.error(err);
    }
  };

  const deleteTask = async () => {
    try {
      await api.deleteTask(activeId);
      toast.success('Task deleted');
      onSaved?.(null);
      onClose();
    } catch (err) {
      toast.error(err);
    }
  };

  // whoever created a task can delete it outright — the fix for accidental
  // duplicates. Managers keep the softer "Archive".
  const isCreator = task && task.created_by === user.id;
  const subtaskCount = detail?.subtasks?.length || 0;

  const title = isNew ? (
    'New task'
  ) : task ? (
    <div className="row" style={{ gap: 8 }}>
      <span className="task-ref">{task.ref}</span>
      <Badge dot={task.status_color}>{task.status_name}</Badge>
      {task.is_overdue && <Badge tone="critical"><Icon name="alert" size={11} /> Overdue</Badge>}
    </div>
  ) : (
    'Task'
  );

  // The record is a read, so it does not carry the controls for changing a task.
  // Offering Delete and Save beside an account of what already happened invites
  // an edit nobody came here to make.
  const footer = !isNew && tab !== 'details' ? (
    <>
      <span className="grow" />
      {(canEdit || handOverOnly) && (
        <button type="button" className="btn" onClick={() => setTab('details')}>
          <Icon name="edit" size={13} /> {handOverOnly ? 'Hand over' : 'Edit details'}
        </button>
      )}
      <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>
    </>
  ) : (
    <>
      {!isNew && isCreator && (
        <ConfirmButton
          label="Delete"
          confirmLabel={subtaskCount ? `Delete this and ${subtaskCount} subtask${subtaskCount === 1 ? '' : 's'}?` : 'Tap again to delete'}
          onConfirm={deleteTask}
        />
      )}
      {!isNew && !isCreator && can('task.delete') && (
        <ConfirmButton label="Archive" confirmLabel="Tap again to archive" onConfirm={archive} />
      )}
      <span className="grow" />
      <button type="button" className="btn" onClick={() => (isNew ? onClose() : setTab('overview'))}>
        {isNew ? 'Close' : 'Cancel'}
      </button>
      {(canEdit || handOverOnly) && (
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
          {saving ? 'Saving…' : isNew ? 'Create task' : handOverOnly ? 'Hand over' : 'Save changes'}
        </button>
      )}
    </>
  );

  // Subtasks, the checklist, files, people and goals are how a task is WORKED —
  // they belong on the view people open, not behind the edit form
  // Subtasks, the checklist, files, people and goals are how a task is WORKED —
  // they belong on the view people open, not behind the edit form. The ones
  // with something in them show in full; the empty ones fold into one row of
  // "add" buttons, so a new card is not a wall of empty boxes.
  const [openedSections, setOpenedSections] = useState({});
  // opening a subtask reuses this dialog; its sections start folded again
  useEffect(() => { setOpenedSections({}); }, [activeId]);
  const goalsShown = settings?.okr?.enabled !== false && can('okr.view');
  const sections = !isNew && detail ? [
    { key: 'subtasks', label: 'Sub task', count: detail.subtasks?.length || 0, node: (
      <Subtasks
          task={detail.task}
          subtasks={detail.subtasks}
          canEdit={canEdit}
          onOpen={(id) => onOpenTask?.(id)}
          onChanged={reload}
        />
    ) },
    { key: 'checklist', label: 'Checklist step', count: detail.checklist?.length || 0, node: (
      <div className="card card-pad stack-sm">
          <div className="row-between">
            <h3>Checklist</h3>
            <span className="small muted tnum">
              {detail.checklist.filter((c) => c.is_done).length}/{detail.checklist.length}
            </span>
          </div>
          {stepsAsk && (
            <div className="td-donenote" role="group" aria-label="All steps are done">
              <span>{stepsAsk.words}</span>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => {
                const done = statuses.find((st) => st.stage === 'done');
                if (done) setCompleting({ statusId: done.id });
                setStepsAsk(null);
              }}>Complete…</button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setStepsAsk(null)}>Not now</button>
            </div>
          )}
          {detail.checklist.map((item) => (
            <label key={item.id} className={`checklist-item ${item.is_done ? 'done' : ''}`}>
              <input type="checkbox" checked={item.is_done} onChange={() => toggleChecklistItem(item)} />
              <span className="grow">
                {item.title}
                {(item.owner_name || item.planned_on || item.is_done) && (
                  <span className="small muted td-step-meta">
                    {item.owner_name && <> · <Who id={item.owner_user_id} name={item.owner_name} size={16} /></>}
                    {item.planned_on && !item.is_done && ` · ${item.planned_on}${item.planned_time ? ` ${item.planned_time}` : ''}`}
                    {item.is_done && <> · {item.done_by_name && <><Who id={item.done_by} name={item.done_by_name} size={16} />, </>}{doneWords({ done: true, done_at: item.done_at, done_date_unknown: !item.done_at })}</>}
                  </span>
                )}
              </span>
              {!item.is_done && !item.owner_user_id && (detail.task?.assignee_id === user?.id || detail.collaborators?.some?.((c) => (c.user_id || c.id) === user?.id)) && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={(e) => { e.preventDefault(); changeChecklistItem(item, { owner_user_id: user.id }); }}>
                  Mine
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={async () => {
                  await api.deleteChecklistItem(activeId, item.id);
                  setDetail((c) => ({ ...c, checklist: c.checklist.filter((i) => i.id !== item.id) }));
                }}
                aria-label="Remove item"
              >
                <Icon name="close" size={13} />
              </button>
            </label>
          ))}
          <div className="row">
            <input
              className="input"
              placeholder="Add a step…"
              value={checklistDraft}
              onChange={(e) => setChecklistDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addChecklistItem()}
            />
            <button type="button" className="btn" onClick={addChecklistItem}>
              Add
            </button>
          </div>
          <RecordSteps type="TASK" id={activeId} label={`${detail.task?.ref || ''} ${detail.task?.title || ''}`.trim()} showShared={false} compact />
        </div>
    ) },
    { key: 'attachments', label: 'Link or file', count: detail.attachments?.length || 0, node: (
      <Attachments
          taskId={activeId}
          attachments={detail.attachments}
          canEdit={canEdit}
          onChange={(attachments) => setDetail((c) => ({ ...c, attachments }))}
        />
    ) },
    { key: 'people', label: 'Person to tag', count: detail.collaborators?.length || 0, node: (
      <Collaborators
          taskId={activeId}
          collaborators={detail.collaborators}
          canEdit={canEdit}
          onChange={(collaborators) => setDetail((c) => ({ ...c, collaborators }))}
        />
    ) },
    ...(goalsShown ? [{ key: 'goals', label: 'Goal it supports', count: detail.key_results?.length || 0, node: (
      'okr.view') && (
        <Alignment
          taskId={activeId}
          keyResults={detail.key_results || []}
          canLink={can('okr.link.task')}
          onChanged={reload}
        />
    ) }] : []),
  ] : [];

  const workSections = !isNew && detail ? (
    <>
      <div className="row wrap" style={{ gap: 6 }}>
        <RemindMe entityType="TASK" entityId={activeId} label="Remind me" />
        <span className="small muted">A private reminder for you; it does not change the deadline.</span>
      </div>
      <DocumentsCard type="TASK" id={activeId} compact />
      {sections.filter((sec) => sec.count > 0 || openedSections[sec.key]).map((sec) => (
        <div key={sec.key}>{sec.node}</div>
      ))}
      {sections.some((sec) => sec.count === 0 && !openedSections[sec.key]) && canEdit && (
        <div className="task-add-row">
          <span className="small muted">Add to this task:</span>
          {sections.filter((sec) => sec.count === 0 && !openedSections[sec.key]).map((sec) => (
            <button key={sec.key} type="button" className="btn btn-sm btn-ghost"
              onClick={() => setOpenedSections((c) => ({ ...c, [sec.key]: true }))}>
              <Icon name="plus" size={12} /> {sec.label}
            </button>
          ))}
        </div>
      )}
    </>
  ) : null;

  return (
    <>
    <Modal title={title} onClose={onClose} footer={footer} size="lg">
      {/* a freshly created card has an id but no loaded detail yet, so wait for it
          rather than rendering the sections that read from it */}
      {loading || (!isNew && !detail) ? (
        <Spinner />
      ) : (
        <div className="stack">
          {!isNew && (
            <div className="tabs tabs-scroll">
              {[
                ...(isDone ? [['record', 'Record']] : []),
                ['overview', 'Task'],
                ['discussion', `Discussion${openThreads ? ` (${openThreads})` : ''}`],
                ['history', 'History'],
                ...(canEdit || handOverOnly ? [['details', handOverOnly ? 'Hand over' : 'Edit details']] : []),
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`tab ${tab === key ? 'active' : ''}${key === 'details' ? ' tab-edit' : ''}`}
                  onClick={() => setTab(key)}
                >
                  {key === 'details' && <Icon name="edit" size={12} />} {label}
                </button>
              ))}
            </div>
          )}

          {tab === 'overview' && !isNew && (
            <TaskOverview
              detail={detail}
              canEdit={canEdit}
              canMove={Boolean(canEdit)}
              headline={headline}
              onStatus={changeStatus}
              onEdit={() => setTab('details')}
              onOpenDiscussion={() => setTab('discussion')}
              onPostUpdate={() => setTab('discussion')}
            >
              {workSections}
              <TaskDeadlinePanel task={detail?.task} onChanged={() => { reload(); onSaved?.(); }} />
            </TaskOverview>
          )}

          {tab === 'record' && (
            <CompletionRecord data={summary} onOpenTask={(id) => setActiveId(id)} />
          )}

          {tab === 'details' && (
            <div className="stack">
              {!isNew && (
                <div className="small muted">
                  Changing the task itself. To move it on, tick off a step or post an update, use the Task tab.
                </div>
              )}
              {isNew && headline && (
                <div className={`ask-banner ask-${headline.severity}`}>
                  <Icon name="alert" size={15} />
                  <div className="grow">
                    <strong>{headline.label}</strong>
                    <div className="small">
                      Someone is waiting on this card.{' '}
                      <button type="button" className="btn-link" onClick={() => setTab('discussion')}>
                        Open the discussion
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {detail?.task?.account_name && (
                <div className="alignment">
                  <div className="small muted">Part of the work on</div>
                  <span style={{ fontWeight: 600, fontSize: 13 }}>{detail.task.account_name}</span>
                </div>
              )}

              <Field label="Title">
                <input
                  className="input"
                  value={form.title}
                  onChange={set('title')}
                  disabled={!canEdit}
                  placeholder="What needs doing?"
                  autoFocus={isNew}
                />
              </Field>

              <Field label="Description" hint="Context, links, acceptance criteria — anything the assignee needs.">
                <textarea
                  className="textarea"
                  value={form.description}
                  onChange={set('description')}
                  disabled={!canEdit}
                  rows={4}
                />
              </Field>

              <div className="grid-2">
                <Field label="Department">
                  <select className="select" value={form.department_id} onChange={set('department_id')} disabled={!canEdit}>
                    <option value="">Select…</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </Field>

                {projectsOn && (projectOptions.length > 0 || form.project_id) && (
                  <Field
                    label="Project"
                    hint={form.parent_task_id ? 'A subtask is always in its parent\'s project' : task?.project_hidden ? 'In a project you cannot see' : 'Optional: the project this work belongs to'}
                  >
                    <select
                      className="select"
                      value={form.project_id}
                      onChange={(e) => setForm((current) => ({ ...current, project_id: e.target.value, milestone_id: '' }))}
                      disabled={!canEdit || Boolean(form.parent_task_id) || Boolean(task?.project_hidden)}
                    >
                      <option value="">No project</option>
                      {form.project_id && !chosenProject && <option value={form.project_id}>{task?.project_name || 'Current project'}</option>}
                      {projectOptions.map((p) => (
                        <option key={p.id} value={p.id}>{p.name} · {p.department_name}</option>
                      ))}
                    </select>
                  </Field>
                )}
                {projectsOn && !isNew && canEdit && task && !task.project_id && !task.parent_task_id && !task.project_hidden
                  && (detail?.subtasks?.length || 0) > 0 && (can('project.create') || can('project.manage.any')) && (
                  <div className="small" style={{ gridColumn: '1 / -1' }}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMakingProject(true)}>
                      Turn this task and its {detail.subtasks.length} subtask{detail.subtasks.length === 1 ? '' : 's'} into a project…
                    </button>
                  </div>
                )}
                {isNew && goalsAvailable && chosenProject?.key_results?.length > 0 && (
                  <fieldset className="field" style={{ border: 0, padding: 0, margin: 0, gridColumn: '1 / -1' }}>
                    <legend className="field-label">This project supports these key results</legend>
                    {chosenProject.key_results.map((k) => {
                      const on = pendingGoals.some((g) => g.id === k.id);
                      return (
                        <label key={k.id} className="row small" style={{ gap: 6 }}>
                          <input type="checkbox" checked={on} onChange={(e) => setPendingGoals((goals) => (e.target.checked ? [...goals, { id: k.id, title: k.title, objective_title: k.objective_title }] : goals.filter((g) => g.id !== k.id)))} />
                          Also link this task to &quot;{k.title}&quot;
                        </label>
                      );
                    })}
                    <span className="field-hint">Not linked unless you tick it</span>
                  </fieldset>
                )}
                {projectsOn && chosenProject?.milestones?.length > 0 && (
                  <Field label="Milestone" hint="Optional: one of the project's checkpoints">
                    <select className="select" value={form.milestone_id} onChange={set('milestone_id')} disabled={!canEdit}>
                      <option value="">No milestone</option>
                      {chosenProject.milestones.filter((m) => !m.reached_at || String(m.id) === String(form.milestone_id)).map((m) => (
                        <option key={m.id} value={m.id}>{m.name}{m.target_date ? ` · ${String(m.target_date).slice(0, 10)}` : ''}</option>
                      ))}
                    </select>
                  </Field>
                )}

                <Field label="Status / stage">
                  <select className="select" value={form.status_id} onChange={set('status_id')} disabled={!canEdit}>
                    {isNew && <option value="">Default (first column)</option>}
                    {statuses.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field
                  label="Task owner *"
                  hint={
                    ownerListProblem
                      || (handOverOnly
                        ? 'You can hand this task to someone else'
                        : can('task.assign')
                          ? 'Required — accountable for the deadline'
                          : 'You can only give tasks to yourself ("Assign / reassign task cards" is off for your account)')
                  }
                >
                  <select
                    className="select"
                    value={form.assignee_id}
                    onChange={set('assignee_id')}
                    disabled={!canReassign}
                  >
                    <option value="">Select an owner…</option>
                    {ownerChoices
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name}
                          {u.department_name ? ` · ${u.department_name}` : ''}
                          {awayLabel(u.id)}
                        </option>
                      ))}
                  </select>
                  {memberAsk?.ask && (
                    <label className="row small" style={{ gap: 6, marginTop: 6, alignItems: 'flex-start' }}>
                      <input type="checkbox" checked={memberAsk.add} onChange={(e) => setMemberAsk((m) => ({ ...m, add: e.target.checked }))} />
                      <span>Add {memberAsk.full_name} to the project? Members see all its tasks.</span>
                    </label>
                  )}
                </Field>

                <Field
                  label="Second person (follower)"
                  hint="Works on it too, but the owner carries the deadline"
                >
                  <select
                    className="select"
                    value={form.follower_id}
                    onChange={set('follower_id')}
                    disabled={!canReassign}
                  >
                    <option value="">Nobody</option>
                    {users
                      .filter((u) => String(u.id) !== String(form.assignee_id))
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name}
                          {u.department_name ? ` · ${u.department_name}` : ''}
                        </option>
                      ))}
                  </select>
                </Field>

                <Field label="Priority">
                  <select className="select" value={form.priority} onChange={set('priority')} disabled={!canEdit}>
                    {PRIORITIES.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field
                  label={autoDeadline ? 'Deadline' : 'Deadline *'}
                  hint={
                    autoDeadline
                      ? 'Set for you each cycle — fill it in only to use a different time'
                      : !isNew && task?.due_date_changes > 0
                        ? `Moved ${task.due_date_changes} time${task.due_date_changes === 1 ? '' : 's'}`
                        : 'Required — missing this date is what triggers a black mark'
                  }
                >
                  <input
                    type="datetime-local"
                    className="input"
                    value={form.due_date}
                    onChange={set('due_date')}
                    disabled={!canEdit}
                    min={minDeadline}
                  />
                </Field>
                {dueMoved && (
                  <Field
                    label="Why is the deadline moving? *"
                    hint="Kept in the task's history. You can move your own deadline once, before it passes; otherwise the reporter or your manager approves it first."
                  >
                    <input className="input" value={deadlineReason} onChange={(e) => setDeadlineReason(e.target.value)} placeholder="For example: the supplier delivers on Friday" />
                  </Field>
                )}

                <Field label="Type">
                  <select className="select" value={form.task_type} onChange={set('task_type')} disabled={!canEdit}>
                    {taskTypes.map((type) => (
                      <option key={type} value={type}>
                        {type.replace(/-/g, ' ')}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field
                  label="Repeats"
                  hint={
                    form.recurrence !== 'none'
                      ? 'Completing this creates the next one automatically'
                      : 'Turn a daily/weekly routine into a repeating task'
                  }
                >
                  <select className="select" value={form.recurrence} onChange={set('recurrence')} disabled={!canEdit}>
                    {RECURRENCE_OPTIONS.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label="Estimate (hours)" hint="Feeds the team bandwidth view">
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    className="input"
                    value={form.estimate_hours}
                    onChange={set('estimate_hours')}
                    disabled={!canEdit}
                  />
                </Field>

                <Field label={`Progress — ${form.progress}%`}>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    value={form.progress}
                    onChange={set('progress')}
                    disabled={!canEdit}
                    style={{ width: '100%', accentColor: 'var(--brand)' }}
                  />
                </Field>
              </div>

              {!isDone && (
                <AvailabilityWarning
                  assigneeId={form.assignee_id}
                  dueIso={dueIso}
                  dueLocal={form.due_date}
                  departmentId={form.department_id}
                  away={awayOnDue}
                  canReassign={canReassign && can('task.assign')}
                  canEdit={canEdit}
                  taskId={task?.id}
                  onReassign={(id) => setForm((c) => ({ ...c, assignee_id: String(id) }))}
                  onMoveDeadline={(value) => setForm((c) => ({ ...c, due_date: value }))}
                />
              )}

              <Field label="Tags" hint="Comma separated">
                <input
                  className="input"
                  value={form.tags.join(', ')}
                  onChange={(e) =>
                    setForm((c) => ({
                      ...c,
                      tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean),
                    }))
                  }
                  disabled={!canEdit}
                  placeholder="vendor, q3, escalation"
                />
              </Field>

              {isNew && goalsAvailable && (
                <PendingAlignment selected={pendingGoals} onChange={setPendingGoals} />
              )}
              {isNew && <PendingAttachments pending={pending} onChange={setPending} />}
              {isNew && <PendingCollaborators selected={pendingTags} onChange={setPendingTags} />}
              {isNew && (
                <div className="small muted">
                  Sub tasks, comments and the checklist open up as soon as the card is created.
                </div>
              )}

              {!isNew && task?.completion_note && (
                <div>
                  <div className="small" style={{ fontWeight: 600, marginBottom: 4 }}>
                    Outcome recorded on completion
                  </div>
                  <div className="outcome-box">{task.completion_note}</div>
                </div>
              )}

              {!isNew && task && (
                <div className="row wrap small muted" style={{ gap: 14 }}>
                  <span>Created by <Who id={task.created_by} name={task.created_by_name} size={16} fallback="someone" /> · {formatDate(task.created_at)}</span>
                  {task.completed_at && <span>Completed {formatDate(task.completed_at, { withTime: true })}</span>}
                  {task.due_date && <span>Deadline status: {dueLabel(task.due_date, { done: task.stage === 'done' }).text}</span>}
                </div>
              )}
            </div>
          )}

          {tab === 'discussion' && (
            <DiscussionPanel
              entityType="TASK"
              entityId={activeId}
              threads={detail.threads || []}
              canRaiseReview={detail.can_raise_review}
              onChanged={reload}
            />
          )}

          {tab === 'history' && (
            <div>
              {detail.activity.length === 0 && <div className="empty small">Nothing recorded yet</div>}
              {detail.activity.map((item) => (
                <div key={item.id} className="activity-line">
                  <Avatar userId={item.actor_id} name={item.actor_name || '?'} color={item.actor_name ? item.avatar_color : '#94a3b8'} size={22} />
                  <div className="grow">
                    <strong>{item.actor_name || 'System'}</strong> {describeActivity(item)}
                    {item.field && item.to_value && (
                      <span className="muted">
                        {' '}
                        → {String(item.to_value).slice(0, 60)}
                      </span>
                    )}
                  </div>
                  <span className="small muted" style={{ whiteSpace: 'nowrap' }}>
                    {relativeTime(item.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>

    {completing && detail?.task && (
      <CompleteTaskDialog
        task={detail.task}
        targetStatusId={completing.statusId}
        onClose={() => setCompleting(null)}
        onCompleted={(result) => {
          setCompleting(null);
          reload();
          onSaved?.(result.task);
        }}
      />
    )}
    {makingProject && detail?.task && (
      <FromParentTask taskId={detail.task.id} onClose={() => setMakingProject(false)} onCreated={() => { setMakingProject(false); onClose?.(); }} />
    )}
    </>
  );
}

export { PRIORITY_LABEL, PRIORITY_TONE };
