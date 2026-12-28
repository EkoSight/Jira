export const BASE = import.meta.env?.VITE_API_URL || '/api/taskflow';
const TOKEN_KEY = 'taskflow.token';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(message, status, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => {
  onUnauthorized = fn;
};

/**
 * Whether a failed request means this device has no connection, as opposed to
 * a server that is not answering (a gateway page, status 0 too): the words
 * differ, "you're offline" against "the server is not answering".
 */
export const lostConnection = (err) => err?.status === 0 && err?.details?.code !== 'UNREADABLE_ANSWER';

/**
 * The answer's JSON. A body that is not JSON did not come from TaskFlow: a
 * gateway's 502 or 504 page while the server restarts, a proxy's block page.
 * It counts as no answer at all, status 0 like a lost connection, so offline
 * queues keep their work and opening the app keeps the sign-in. The status
 * the gateway gave is kept in details.http_status.
 */
export function readAnswer(text, response) {
  if (!text && [502, 503, 504].includes(response?.status)) {
    throw new ApiError('The server is not answering right now. Try again in a moment.', 0, { code: 'UNREADABLE_ANSWER', http_status: response.status });
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const status = response?.status;
    const message = [502, 503, 504].includes(status)
      ? 'The server is not answering right now. Try again in a moment.'
      : `The server sent an answer TaskFlow could not read (${status})`;
    throw new ApiError(message, 0, { code: 'UNREADABLE_ANSWER', http_status: status });
  }
}

async function request(method, path, body, options = {}) {
  const token = tokenStore.get();
  const headers = { ...(body ? { 'Content-Type': 'application/json' } : {}), ...options.headers };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: options.signal,
    });
  } catch {
    throw new ApiError('Cannot reach the server — check your connection', 0);
  }

  const offline = response.headers.get('X-Taskflow-Offline') === 'true';
  const text = await response.text();
  const data = readAnswer(text, response);

  if (!response.ok) {
    if (response.status === 401) onUnauthorized();
    // the server wants today's check-in first: let the shell show the check-in screen
    if (data.details?.code === 'ATTENDANCE_REQUIRED' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('taskflow:attendance-required'));
    }
    const error = new ApiError(data.error || `Request failed (${response.status})`, response.status, data.details);
    // the whole answer, for refusals that carry their numbers at the top
    // (the library's 409 WIDENS_ACCESS and ALREADY_HERE)
    error.body = data;
    throw error;
  }

  if (offline && data && typeof data === 'object') data.__offline = true;
  return data;
}

/**
 * A small note to the server that must survive the tab leaving (the library's
 * "used" record after Open). Sent with keepalive; it never throws and nobody
 * waits for it.
 */
function keepalivePost(path, body) {
  try {
    const token = tokenStore.get();
    return fetch(`${BASE}${path}`, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body || {}),
    }).then(() => undefined, () => undefined);
  } catch {
    return Promise.resolve();
  }
}

/** Multipart upload — the browser sets its own Content-Type boundary. */
async function upload(path, file, title) {
  const form = new FormData();
  form.append('file', file);
  if (title) form.append('title', title);

  const token = tokenStore.get();
  let response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
  } catch {
    throw new ApiError('Cannot reach the server — check your connection', 0);
  }

  const text = await response.text();
  const data = readAnswer(text, response);
  if (!response.ok) {
    if (response.status === 401) onUnauthorized();
    throw new ApiError(data.error || `Upload failed (${response.status})`, response.status);
  }
  return data;
}

/** Fetches a protected file and returns an object URL the browser can render. */
export async function fetchBlobUrl(url) {
  const token = tokenStore.get();
  const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!response.ok) throw new ApiError('Could not load the attachment', response.status);
  return URL.createObjectURL(await response.blob());
}

/** Downloads a protected file (a CSV export) under the given name. */
export async function downloadFile(url, filename) {
  const token = tokenStore.get();
  const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!response.ok) {
    const text = await response.text();
    let message = `Download failed (${response.status})`;
    try { message = JSON.parse(text).error || message; } catch { /* not JSON */ }
    throw new ApiError(message, response.status);
  }
  const href = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** POSTs a JSON body and saves the file that comes back (an export made from a selection). */
export async function postDownload(url, body, filename) {
  const token = tokenStore.get();
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  if (!response.ok) {
    let message = `Download failed (${response.status})`;
    try { message = (await response.json()).error || message; } catch { /* not JSON */ }
    throw new ApiError(message, response.status);
  }
  const href = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** A form with several files and fields (profile photos, logos). */
async function formRequest(method, path, form) {
  const token = tokenStore.get();
  let response;
  try {
    response = await fetch(`${BASE}${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  } catch {
    throw new ApiError('Cannot reach the server — check your connection', 0);
  }
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (!response.ok) {
    if (response.status === 401) onUnauthorized();
    throw new ApiError(data.error || `Upload failed (${response.status})`, response.status, data.details);
  }
  return data;
}

/** A body that is not JSON — a CSV file, an image — sent as it is. */
async function rawRequest(method, path, body, contentType) {
  const token = tokenStore.get();
  let response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'Content-Type': contentType || 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body,
    });
  } catch {
    throw new ApiError('Cannot reach the server — check your connection', 0);
  }
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (!response.ok) {
    if (response.status === 401) onUnauthorized();
    throw new ApiError(data.error || `Request failed (${response.status})`, response.status, data.details);
  }
  return data;
}

const qs = (params = {}) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, value);
  }
  const str = search.toString();
  return str ? `?${str}` : '';
};

export const api = {
  // any route, for screens that are not wrapped below
  get: (path, params) => request('GET', `${path}${qs(params)}`),
  post: (path, body) => request('POST', path, body || {}),
  put: (path, body) => request('PUT', path, body || {}),
  patch: (path, body) => request('PATCH', path, body || {}),
  del: (path, body) => request('DELETE', path, body),
  form: (path, form, method = 'POST') => formRequest(method, path, form),
  url: (path, params) => `${BASE}${path}${qs(params)}`,
  token: tokenStore,

  login: (email, password) => request('POST', '/auth/login', { email, password }),
  me: (options) => request('GET', '/auth/me', undefined, options),
  changePassword: (currentPassword, newPassword) =>
    request('POST', '/auth/change-password', { currentPassword, newPassword }),
  authOptions: () => request('GET', '/auth/options'),
  forgotPassword: (email) => request('POST', '/auth/forgot-password', { email }),

  tasks: (params) => request('GET', `/tasks${qs(params)}`),
  myTasks: () => request('GET', '/tasks/mine'),
  task: (id) => request('GET', `/tasks/${id}`),
  createTask: (data) => request('POST', '/tasks', data),
  updateTask: (id, data) => request('PATCH', `/tasks/${id}`, data),
  moveTask: (id, data) => request('POST', `/tasks/${id}/move`, data),
  // finishing deal work: what to ask, and progress on work that is not finished
  taskCompletionContext: (id) => request('GET', `/tasks/${id}/completion-context`),
  taskProgress: (id, data) => request('POST', `/tasks/${id}/progress`, data),
  archiveTask: (id) => request('DELETE', `/tasks/${id}`),
  deleteTask: (id) => request('DELETE', `/tasks/${id}?permanent=true`),
  restoreTask: (id) => request('POST', `/tasks/${id}/restore`),
  addComment: (id, body) => request('POST', `/tasks/${id}/comments`, { body }),
  deleteComment: (taskId, commentId) => request('DELETE', `/tasks/${taskId}/comments/${commentId}`),
  addChecklistItem: (id, title) => request('POST', `/tasks/${id}/checklist`, { title }),
  updateChecklistItem: (taskId, itemId, data) => request('PATCH', `/tasks/${taskId}/checklist/${itemId}`, data),
  deleteChecklistItem: (taskId, itemId) => request('DELETE', `/tasks/${taskId}/checklist/${itemId}`),

  addTaskLink: (id, url, title) => request('POST', `/tasks/${id}/attachments/link`, { url, title }),
  uploadTaskFile: (id, file, title) => upload(`/tasks/${id}/attachments/upload`, file, title),
  attachmentUrl: (taskId, id) => `${BASE}/tasks/${taskId}/attachments/${id}/raw`,
  deleteAttachment: (taskId, id) => request('DELETE', `/tasks/${taskId}/attachments/${id}`),
  addCollaborator: (id, userId) => request('POST', `/tasks/${id}/collaborators`, { user_id: userId }),
  removeCollaborator: (taskId, userId) => request('DELETE', `/tasks/${taskId}/collaborators/${userId}`),

  // discussion and review threads — the same four calls whatever is being
  // discussed, because the conversation is the same shape everywhere
  threads: (entityType, entityId) =>
    request('GET', `/threads${qs({ entity_type: entityType, entity_id: entityId })}`),
  openThread: (data) => request('POST', '/threads', data),
  replyToThread: (id, body) => request('POST', `/threads/${id}/messages`, { body }),
  resolveThread: (id, conclusion) => request('POST', `/threads/${id}/resolve`, { conclusion }),
  reopenThread: (id) => request('POST', `/threads/${id}/reopen`),
  leadThreads: (accountId) => request('GET', `/threads/lead/${accountId}`),
  addThreadParticipants: (id, userIds) =>
    request('POST', `/threads/${id}/participants`, { user_ids: userIds }),
  updateBlocker: (id, data) => request('PATCH', `/threads/${id}/blocker`, data),

  goalsDashboard: (params) => request('GET', `/objectives/dashboard${qs(params)}`),
  goalInsights: (params) => request('GET', `/objectives/insights${qs(params)}`),
  runGoalScan: (force) => request('POST', '/objectives/scan', { force: force === true }),
  objectives: (params) => request('GET', `/objectives${qs(params)}`),
  objective: (id) => request('GET', `/objectives/${id}`),
  createObjective: (data) => request('POST', '/objectives', data),
  updateObjective: (id, data) => request('PATCH', `/objectives/${id}`, data),
  setObjectiveHealth: (id, health, reason) => request('POST', `/objectives/${id}/health`, { health, reason }),
  archiveObjective: (id) => request('DELETE', `/objectives/${id}`),
  addKeyResult: (objectiveId, data) => request('POST', `/objectives/${objectiveId}/key-results`, data),
  equaliseWeights: (objectiveId) => request('POST', `/objectives/${objectiveId}/key-results/equalise-weights`),

  keyResults: (params) => request('GET', `/key-results${qs(params)}`),
  keyResult: (id) => request('GET', `/key-results/${id}`),
  updateKeyResult: (id, data) => request('PATCH', `/key-results/${id}`, data),
  archiveKeyResult: (id) => request('DELETE', `/key-results/${id}`),
  checkIn: (id, data) => request('POST', `/key-results/${id}/check-ins`, data),
  checkInHistory: (id) => request('GET', `/key-results/${id}/check-ins`),
  setKeyResultHealth: (id, health, reason) => request('POST', `/key-results/${id}/health`, { health, reason }),
  keyResultTasks: (id) => request('GET', `/key-results/${id}/tasks`),
  linkTask: (id, data) => request('POST', `/key-results/${id}/tasks`, data),
  unlinkTask: (id, taskId) => request('DELETE', `/key-results/${id}/tasks/${taskId}`),

  // ---- B2B: organizations, the deals inside them, and the people who decide
  crmSegments: () => request('GET', '/accounts/meta/segments'),
  accountContacts: (id, params) => request('GET', `/accounts/${id}/contacts${qs(params)}`),
  addContact: (id, data) => request('POST', `/accounts/${id}/contacts`, data),
  updateContact: (accountId, contactId, data) =>
    request('PATCH', `/accounts/${accountId}/contacts/${contactId}`, data),
  deactivateContact: (accountId, contactId) =>
    request('DELETE', `/accounts/${accountId}/contacts/${contactId}`),
  addAccountLocation: (id, data) => request('POST', `/accounts/${id}/locations`, data),
  deleteAccountLocation: (accountId, locationId) =>
    request('DELETE', `/accounts/${accountId}/locations/${locationId}`),
  uploadAccountImage: (id, kind, file) => upload(`/accounts/${id}/image/${kind}`, file),
  removeAccountImage: (id, kind) => request('DELETE', `/accounts/${id}/image/${kind}`),

  opportunities: (params) => request('GET', `/opportunities${qs(params)}`),
  opportunity: (id) => request('GET', `/opportunities/${id}`),
  createOpportunity: (data) => request('POST', '/opportunities', data),
  updateOpportunity: (id, data) => request('PATCH', `/opportunities/${id}`, data),
  moveOpportunityStage: (id, data) => request('POST', `/opportunities/${id}/stage`, data),
  setOpportunityStatus: (id, data) => request('POST', `/opportunities/${id}/status`, data),
  archiveOpportunity: (id) => request('DELETE', `/opportunities/${id}`),
  dealBoard: (params) => request('GET', `/opportunities/board${qs(params)}`),
  stageRules: () => request('GET', '/opportunities/stage-rules'),
  setNextAction: (id, data) => request('POST', `/opportunities/${id}/next-action`, data),
  addDealCollaborator: (id, data) => request('POST', `/opportunities/${id}/collaborators`, data),
  removeDealCollaborator: (id, userId) => request('DELETE', `/opportunities/${id}/collaborators/${userId}`),
  myHandovers: () => request('GET', '/opportunities/handovers/mine'),
  acknowledgeHandover: (id) => request('POST', `/opportunities/handovers/${id}/acknowledge`),
  dealCommercial: (id) => request('GET', `/opportunities/${id}/commercial`),
  addProposal: (id, data) => request('POST', `/opportunities/${id}/proposals`, data),
  setProposalStatus: (id, proposalId, data) =>
    request('POST', `/opportunities/${id}/proposals/${proposalId}/status`, data),
  addOrder: (id, data) => request('POST', `/opportunities/${id}/orders`, data),
  cancelOrder: (id, orderId, reason) =>
    request('POST', `/opportunities/${id}/orders/${orderId}/cancel`, { reason }),
  addInvoice: (id, data) => request('POST', `/opportunities/${id}/invoices`, data),
  cancelInvoice: (id, invoiceId, reason) =>
    request('POST', `/opportunities/${id}/invoices/${invoiceId}/cancel`, { reason }),
  addPayment: (id, data) => request('POST', `/opportunities/${id}/payments`, data),
  voidPayment: (id, paymentId, reason) =>
    request('POST', `/opportunities/${id}/payments/${paymentId}/void`, { reason }),
  opportunityRequirements: (id) => request('GET', `/opportunities/${id}/requirements`),
  addRequirement: (id, data) => request('POST', `/opportunities/${id}/requirements`, data),
  updateRequirement: (opportunityId, requirementId, data) =>
    request('PATCH', `/opportunities/${opportunityId}/requirements/${requirementId}`, data),
  deleteRequirement: (opportunityId, requirementId) =>
    request('DELETE', `/opportunities/${opportunityId}/requirements/${requirementId}`),
  linkOpportunityContact: (id, data) => request('POST', `/opportunities/${id}/contacts`, data),
  unlinkOpportunityContact: (id, contactId, role) =>
    request('DELETE', `/opportunities/${id}/contacts/${contactId}${qs({ role })}`),
  // paused on purpose until a date, and what the customer said they would do
  setDealWaiting: (id, data) => request('POST', `/opportunities/${id}/waiting`, data),
  clearDealWaiting: (id, reason) => request('DELETE', `/opportunities/${id}/waiting${qs({ reason })}`),
  dealCommitments: (id) => request('GET', `/opportunities/${id}/commitments`),
  addDealCommitment: (id, data) => request('POST', `/opportunities/${id}/commitments`, data),
  resolveCommitment: (commitmentId, data) =>
    request('POST', `/opportunities/commitments/${commitmentId}/resolve`, data),

  // the week on the record, each owner's review of it, and correspondence to confirm
  crmWeek: (start) => request('GET', `/crm/week${qs({ start })}`),
  crmWeeks: () => request('GET', '/crm/weeks'),
  snapshotWeek: (start) => request('POST', '/crm/weeks/snapshot', { start }),
  myWeeklyReview: (start) => request('GET', `/crm/reviews/mine${qs({ start })}`),
  saveWeeklyReviewItem: (opportunityId, data, start) =>
    request('PUT', `/crm/reviews/mine/items/${opportunityId}${qs({ start })}`, data),
  submitWeeklyReview: (summary, start) =>
    request('POST', `/crm/reviews/mine/submit${qs({ start })}`, { summary }),
  teamWeeklyReviews: (params) => request('GET', `/crm/reviews/team${qs(params)}`),
  importEmail: (data) => request('POST', '/crm/import/email', data),
  importCalendar: (data) => request('POST', '/crm/import/calendar', data),
  crmSuggestions: () => request('GET', '/crm/suggestions'),
  confirmSuggestion: (id, data) => request('POST', `/crm/suggestions/${id}/confirm`, data),
  dismissSuggestion: (id) => request('POST', `/crm/suggestions/${id}/dismiss`),
  mailboxSync: () => request('GET', '/crm/mailbox-sync'),
  setMailboxSync: (data) => request('PUT', '/crm/mailbox-sync', data),
  runMailboxSync: () => request('POST', '/crm/mailbox-sync/run'),

  // reporting and controls: data quality, who owes what, the investor summary,
  // the audit trail, and each person's reminders
  dataQuality: (params) => request('GET', `/crm/data-quality${qs(params)}`),
  dismissDuplicate: (accountIds, reason) =>
    request('POST', '/crm/data-quality/duplicates/dismiss', { account_ids: accountIds, reason }),
  pipelineWorkload: (params) => request('GET', `/crm/workload${qs(params)}`),
  escalateDeal: (id, data) => request('POST', `/opportunities/${id}/escalate`, data),
  investorSummary: (params) => request('GET', `/crm/investor-summary${qs(params)}`),
  investorSummaryCsvUrl: (params) => `${BASE}/crm/investor-summary.csv${qs(params)}`,
  investorSummaryPrinted: (data) => request('POST', '/crm/investor-summary/printed', data),
  auditLog: (params) => request('GET', `/crm/audit${qs(params)}`),
  auditCsvUrl: (params) => `${BASE}/crm/audit.csv${qs(params)}`,
  myReminders: () => request('GET', '/crm/reminders/mine'),
  setMyReminders: (data) => request('PUT', '/crm/reminders/mine', data),

  // meetings and demos — scheduled is not completed, and the API keeps them apart
  meetings: (params) => request('GET', `/meetings${qs(params)}`),
  meeting: (id) => request('GET', `/meetings/${id}`),
  scheduleMeeting: (data) => request('POST', '/meetings', data),
  updateMeeting: (id, data) => request('PATCH', `/meetings/${id}`, data),
  rescheduleMeeting: (id, data) => request('POST', `/meetings/${id}/reschedule`, data),
  recordMeetingOutcome: (id, data) => request('POST', `/meetings/${id}/outcome`, data),
  addMeetingPrepTasks: (id) => request('POST', `/meetings/${id}/prep-tasks`),

  // delivery, after the win
  engagements: (params) => request('GET', `/engagements${qs(params)}`),
  engagement: (id) => request('GET', `/engagements/${id}`),
  startDelivery: (opportunityId, data) =>
    request('POST', `/engagements/from-opportunity/${opportunityId}`, data ?? {}),
  updateEngagement: (id, data) => request('PATCH', `/engagements/${id}`, data),
  addMilestone: (id, data) => request('POST', `/engagements/${id}/milestones`, data),
  updateMilestone: (engagementId, milestoneId, data) =>
    request('PATCH', `/engagements/${engagementId}/milestones/${milestoneId}`, data),
  deleteMilestone: (engagementId, milestoneId) =>
    request('DELETE', `/engagements/${engagementId}/milestones/${milestoneId}`),

  // the link library — links, never files
  resources: (params) => request('GET', `/resources${qs(params)}`),
  resourceFolders: (params) => request('GET', `/resources/folders${qs(params)}`),
  createResourceFolder: (data) => request('POST', '/resources/folders', data),
  addResource: (data) => request('POST', '/resources', data),
  updateResource: (id, data) => request('PATCH', `/resources/${id}`, data),
  pinResource: (id) => request('POST', `/resources/${id}/pin`),
  removeResource: (id) => request('DELETE', `/resources/${id}`),
  referenceResource: (id, data) => request('POST', `/resources/${id}/reference`, data),
  unreferenceResource: (id, accountId) =>
    request('DELETE', `/resources/${id}/reference/${accountId}`),
  resourceShares: (id) => request('GET', `/resources/${id}/shares`),
  accountShares: (accountId) => request('GET', `/resources/shares/account/${accountId}`),
  recordShare: (id, data) => request('POST', `/resources/${id}/shares`, data),

  // the views and the dashboards
  crmMap: (params) => request('GET', `/accounts/views/map${qs(params)}`),
  crmTree: (params) => request('GET', `/accounts/views/tree${qs(params)}`),
  crmDashboard: (params) => request('GET', `/accounts/dashboard/b2b${qs(params)}`),
  crmPeople: (params) => request('GET', `/accounts/dashboard/people${qs(params)}`),
  crmNudges: (params) => request('GET', `/accounts/nudges${qs(params)}`),
  snoozeNudge: (data) => request('POST', '/accounts/nudges/snooze', data),
  crmSnoozes: () => request('GET', '/accounts/nudges/snoozes'),
  unsnoozeNudge: (id) => request('DELETE', `/accounts/nudges/snoozes/${id}`),

  pipeline: (params) => request('GET', `/accounts/pipeline${qs(params)}`),
  crmInsights: (params) => request('GET', `/accounts/insights${qs(params)}`),
  runCrmScan: (force) => request('POST', '/accounts/scan', { force: force === true }),
  accountStages: (params) => request('GET', `/accounts/stages${qs(params)}`),
  createAccountStage: (data) => request('POST', '/accounts/stages', data),
  updateAccountStage: (id, data) => request('PATCH', `/accounts/stages/${id}`, data),
  accounts: (params) => request('GET', `/accounts${qs(params)}`),
  account: (id) => request('GET', `/accounts/${id}`),
  createAccount: (data) => request('POST', '/accounts', data),
  updateAccount: (id, data) => request('PATCH', `/accounts/${id}`, data),
  // extra carries a loss reason, or the agreed amount when moved to Won
  moveAccountStage: (id, stageId, extra = {}) =>
    request('POST', `/accounts/${id}/stage`, { stage_id: stageId, ...extra }),
  // extra names the deal that was signed, so the month counts it as won
  convertAccount: (id, type, extra = {}) =>
    request('POST', `/accounts/${id}/convert`, { type, ...extra }),
  // leave and availability — who is away, and when
  availability: (params) => request('GET', `/availability${qs(params)}`),
  availabilitySummary: (params) => request('GET', `/availability/summary${qs(params)}`),
  availabilityOn: (params) => request('GET', `/availability/on${qs(params)}`),
  checkAvailability: (userId, due, taskId) =>
    request('GET', `/availability/check${qs({ user_id: userId, due, task_id: taskId })}`),
  addAvailability: (data) => request('POST', '/availability', data),
  updateAvailability: (id, data) => request('PATCH', `/availability/${id}`, data),
  cancelAvailability: (id) => request('DELETE', `/availability/${id}`),

  // attendance — Check In / Start Work, Check Out / End Work
  attendanceToday: () => request('GET', '/attendance/today'),
  // named apart from the key-result checkIn above: one object key, one meaning
  attendanceCheckIn: (body) => request('POST', '/attendance/check-in', body),
  attendanceCheckOut: (body) => request('POST', '/attendance/check-out', body),
  fieldDay: (body) => request('POST', '/attendance/field-day', body),
  fieldDayPreview: () => request('GET', '/attendance/field-day/preview'),
  myAttendance: (month) => request('GET', `/attendance/me${qs({ month })}`),
  personAttendance: (userId, month) => request('GET', `/attendance/people/${userId}${qs({ month })}`),
  sessionLocation: (id) => request('GET', `/attendance/sessions/${id}/location`),
  teamToday: (params) => request('GET', `/attendance/team/today${qs(params)}`),
  teamMonth: (params) => request('GET', `/attendance/team/month${qs(params)}`),
  reviewQueue: (month) => request('GET', `/attendance/review-queue${qs({ month })}`),
  corrections: (params) => request('GET', `/attendance/corrections${qs(params)}`),
  requestCorrection: (body) => request('POST', '/attendance/corrections', body),
  decideCorrection: (id, body) => request('POST', `/attendance/corrections/${id}/decide`, body),
  cancelCorrection: (id) => request('POST', `/attendance/corrections/${id}/cancel`),
  reviewDay: (body) => request('POST', '/attendance/reviews/day', body),
  reviewExtra: (body) => request('POST', '/attendance/reviews/extra', body),
  attendancePolicy: () => request('GET', '/attendance/policy'),
  createPolicyVersion: (body) => request('POST', '/attendance/policy', body),
  updatePolicy: (id, config, note) => request('PATCH', `/attendance/policy/${id}`, { config, note }),
  acceptPolicy: (id) => request('POST', `/attendance/policy/${id}/accept`),
  holidays: (year) => request('GET', `/attendance/holidays${qs({ year })}`),
  // holiday changes are proposed, approved by someone else, then reconciled
  holidayCalendar: (params) => request('GET', `/attendance/holidays/manage${qs(params)}`),
  holidayHistory: (id) => request('GET', `/attendance/holidays/${id}/history`),
  proposeHoliday: (body) => request('POST', '/attendance/holiday-requests', body),
  holidayRequest: (id) => request('GET', `/attendance/holiday-requests/${id}`),
  approveHoliday: (id, note) => request('POST', `/attendance/holiday-requests/${id}/approve`, { note: note || null }),
  rejectHoliday: (id, note) => request('POST', `/attendance/holiday-requests/${id}/reject`, { note }),
  withdrawHoliday: (id, note) => request('POST', `/attendance/holiday-requests/${id}/withdraw`, { note: note || null }),
  holidayCorrections: (params) => request('GET', `/attendance/holiday-corrections${qs(params)}`),
  applyHolidayCorrection: (id, note) => request('POST', `/attendance/holiday-corrections/${id}/apply`, note ? { note } : {}),
  rejectHolidayCorrection: (id, note) => request('POST', `/attendance/holiday-corrections/${id}/reject`, { note }),
  reverseHolidayCorrection: (id, reason) => request('POST', `/attendance/holiday-corrections/${id}/reverse`, { reason }),
  workProfiles: () => request('GET', '/attendance/profiles'),
  saveWorkProfile: (userId, body) => request('PUT', `/attendance/profiles/${userId}`, body),
  teamAccess: () => request('GET', '/attendance/team-access'),
  setTeamAccess: (managerId, departmentIds) => request('PUT', `/attendance/team-access/${managerId}`, { department_ids: departmentIds }),
  attendanceAudit: (params) => request('GET', `/attendance/audit${qs(params)}`),
  attendanceExportUrl: (params) => `${BASE}/attendance/export.csv${qs(params)}`,

  // leave requests
  leaveMeta: () => request('GET', '/leave/meta'),
  myLeave: () => request('GET', '/leave/mine'),
  leaveBalance: (params) => request('GET', `/leave/balance${qs(params)}`),
  leavePreview: (params) => request('GET', `/leave/preview${qs(params)}`),
  teamLeave: (params) => request('GET', `/leave/team${qs(params)}`),
  requestLeave: (body) => request('POST', '/leave', body),
  submitLeave: (id) => request('POST', `/leave/${id}/submit`),
  decideLeave: (id, body) => request('POST', `/leave/${id}/decide`, body),
  cancelLeave: (id, reason) => request('POST', `/leave/${id}/cancel`, { reason }),

  // payroll — a monthly estimate, behind its own permission
  payrollMonth: (month) => request('GET', `/payroll/${month}`),
  payrollPerson: (month, userId) => request('GET', `/payroll/${month}/people/${userId}`),
  payrollAction: (month, userId, action, reason, expected) => request('POST', `/payroll/${month}/people/${userId}/${action}`, { reason, expected }),
  payrollReadiness: (month) => request('GET', `/payroll/${month}/readiness`),
  // the daily standup
  standupMe: () => request('GET', '/standup/me'),
  standupCheck: (body) => request('POST', '/standup/check', body),
  standupSubmit: (body) => request('POST', '/standup/me', body),
  standupDays: () => request('GET', '/standup/days'),
  standupDay: (date) => request('GET', `/standup/days/${date}`),
  standupResolve: (id, body) => request('POST', `/standup/reviews/${id}/resolve`, body),
  standupAttribute: (id, body) => request('POST', `/standup/unmatched/${id}/resolve`, body),
  standupMembers: () => request('GET', '/standup/members'),
  standupAddMember: (body) => request('POST', '/standup/members', body),
  standupEnrolActive: () => request('POST', '/standup/members/enrol-active'),
  standupUpdateMember: (id, body) => request('PATCH', `/standup/members/${id}`, body),
  standupVerifyMember: (id, body) => request('POST', `/standup/members/${id}/verify`, body),
  standupSettings: () => request('GET', '/standup/settings'),
  standupSaveSettings: (body) => request('PUT', '/standup/settings', body),
  standupCheckSpace: () => request('POST', '/standup/settings/check-space'),
  standupRun: () => request('POST', '/standup/run'),
  payrollBulk: (month, body) => request('POST', `/payroll/${month}/bulk`, body),
  salaryBasis: (userId) => request('GET', `/payroll/salary/${userId}`),
  addSalaryBasis: (userId, body) => request('POST', `/payroll/salary/${userId}`, body),
  payrollExportUrl: (month) => `${BASE}/payroll/${month}/export.csv`,

  // Google Chat
  chatMe: () => request('GET', '/chat/me'),
  chatPreferences: (body) => request('PUT', '/chat/me/preferences', body),
  chatTest: () => request('POST', '/chat/me/test'),
  chatAdmin: () => request('GET', '/chat/admin'),
  chatUpdateSpace: (id, body) => request('PATCH', `/chat/admin/spaces/${id}`, body),
  chatRetry: () => request('POST', '/chat/admin/retry'),
  chatSync: () => request('POST', '/chat/admin/sync'),

  crmStates: (params) => request('GET', `/accounts/views/states${qs(params)}`),
  archiveAccount: (id) => request('DELETE', `/accounts/${id}`),
  accountActivities: (id) => request('GET', `/accounts/${id}/activities`),
  logAccountActivity: (id, data) => request('POST', `/accounts/${id}/activities`, data),

  notes: (params) => request('GET', `/notes${qs(params)}`),
  createNote: (data) => request('POST', '/notes', data),
  updateNote: (id, data) => request('PATCH', `/notes/${id}`, data),
  deleteNote: (id) => request('DELETE', `/notes/${id}`),

  featureRequests: (params) => request('GET', `/feature-requests${qs(params)}`),
  createFeatureRequest: (data) => request('POST', '/feature-requests', data),
  voteFeatureRequest: (id) => request('POST', `/feature-requests/${id}/vote`),
  updateFeatureRequest: (id, data) => request('PATCH', `/feature-requests/${id}`, data),
  deleteFeatureRequest: (id) => request('DELETE', `/feature-requests/${id}`),

  leaderboard: (params) => request('GET', `/recognition/leaderboard${qs(params)}`),
  awards: () => request('GET', '/recognition/awards'),
  giveAward: (data) => request('POST', '/recognition/awards', data),
  removeAward: (id) => request('DELETE', `/recognition/awards/${id}`),
  kudos: (params) => request('GET', `/recognition/kudos${qs(params)}`),
  giveKudos: (data) => request('POST', '/recognition/kudos', data),

  users: (params) => request('GET', `/users${qs(params)}`),
  user: (id) => request('GET', `/users/${id}`),
  createUser: (data) => request('POST', '/users', data),
  updateUser: (id, data) => request('PATCH', `/users/${id}`, data),
  resetPassword: (id, body) => request('POST', `/users/${id}/reset-password`, body || {}),
  resendSignIn: (id) => request('POST', `/users/${id}/resend-sign-in`),
  accountEmails: (id) => request('GET', `/users/${id}/account-emails`),
  accountEmailReadiness: () => request('GET', '/users/account-email-status'),
  accountEmailStatus: () => request('GET', '/account-emails/status'),
  sendAccountTestEmail: () => request('POST', '/account-emails/test'),
  deactivateUser: (id) => request('DELETE', `/users/${id}`),
  permissionCatalogue: () => request('GET', '/users/permissions/catalogue'),
  accessStatus: () => request('GET', '/users/access/status'),
  claimSuperAdmin: (password) => request('POST', '/users/access/claim-super-admin', { password }),

  departments: (params) => request('GET', `/departments${qs(params)}`),
  createDepartment: (data) => request('POST', '/departments', data),
  updateDepartment: (id, data) => request('PATCH', `/departments/${id}`, data),
  deleteDepartment: (id) => request('DELETE', `/departments/${id}`),

  statuses: (params) => request('GET', `/statuses${qs(params)}`),
  createStatus: (data) => request('POST', '/statuses', data),
  updateStatus: (id, data) => request('PATCH', `/statuses/${id}`, data),
  reorderStatuses: (order) => request('POST', '/statuses/reorder', { order }),
  deleteStatus: (id, moveTo) => request('DELETE', `/statuses/${id}${qs({ move_to: moveTo })}`),

  blackMarks: (params) => request('GET', `/blackmarks${qs(params)}`),
  createBlackMark: (data) => request('POST', '/blackmarks', data),
  waiveBlackMark: (id, reason) => request('POST', `/blackmarks/${id}/waive`, { reason }),
  restoreBlackMark: (id) => request('POST', `/blackmarks/${id}/restore`),
  blackMarkHistory: (id) => request('GET', `/blackmarks/${id}/history`),
  blackMarkRecheck: () => request('GET', '/blackmarks/recheck'),
  review: (params) => request('GET', `/blackmarks/review${qs(params)}`),
  rules: () => request('GET', '/blackmarks/rules'),
  createRule: (data) => request('POST', '/blackmarks/rules', data),
  updateRule: (id, data) => request('PATCH', `/blackmarks/rules/${id}`, data),
  deleteRule: (id) => request('DELETE', `/blackmarks/rules/${id}`),
  runScan: () => request('POST', '/blackmarks/scan'),

  dashboard: (params) => request('GET', `/reports/dashboard${qs(params)}`),
  performance: (userId, params) => request('GET', `/reports/performance/${userId}${qs(params)}`),
  teamPerformance: (params) => request('GET', `/reports/performance${qs(params)}`),
  sharePerformance: (userId, data) => request('POST', `/reports/performance/${userId}/share`, data),
  // the records behind a figure on a review
  performanceEvidence: (userId, params) =>
    request('GET', `/reports/performance/${userId}/evidence${qs(params)}`),
  // what happened on a task, rather than what its fields are
  taskSummary: (id) => request('GET', `/tasks/${id}/summary`),
  workloadReport: (params) => request('GET', `/reports/workload${qs(params)}`),

  // My tasks → Team tasks and Managers: read only; handing over, moving and
  // giving a card go through the task calls above, with all their checks
  teamWorkAccess: () => request('GET', '/team-work/access'),
  // `options.signal` lets a screen drop a request it no longer needs
  teamWorkPeople: (params, options) => request('GET', `/team-work/people${qs(params)}`, undefined, options),
  teamWorkBoard: (params, options) => request('GET', `/team-work/board${qs(params)}`, undefined, options),
  teamWorkPerson: (id, params) => request('GET', `/team-work/people/${id}${qs(params)}`),
  teamWorkManagers: (params) => request('GET', `/team-work/managers${qs(params)}`),

  settings: () => request('GET', '/settings'),
  updateSettings: (key, value) => request('PUT', `/settings/${key}`, { value }),

  // Email marketing: one namespace, paths relative to /marketing
  mkt: {
    get: (path, params) => request('GET', `/marketing${path}${qs(params)}`),
    post: (path, body) => request('POST', `/marketing${path}`, body || {}),
    patch: (path, body) => request('PATCH', `/marketing${path}`, body || {}),
    put: (path, body) => request('PUT', `/marketing${path}`, body || {}),
    del: (path, params) => request('DELETE', `/marketing${path}${qs(params)}`),
    send: (path, body, contentType, params) => rawRequest('POST', `/marketing${path}${qs(params)}`, body, contentType),
    url: (path, params) => `${BASE}/marketing${path}${qs(params)}`,
  },

  // The sales CRM: one namespace, paths relative to /sales
  sales: {
    get: (path, params) => request('GET', `/sales${path}${qs(params)}`),
    post: (path, body) => request('POST', `/sales${path}`, body || {}),
    patch: (path, body) => request('PATCH', `/sales${path}`, body || {}),
    put: (path, body) => request('PUT', `/sales${path}`, body || {}),
    del: (path, params) => request('DELETE', `/sales${path}${qs(params)}`),
    send: (path, body, contentType, params) => rawRequest('POST', `/sales${path}${qs(params)}`, body, contentType),
    url: (path, params) => `${BASE}/sales${path}${qs(params)}`,
  },

  notifications: () => request('GET', '/notifications'),
  markNotificationsRead: (ids) => request('POST', '/notifications/read', ids ? { ids } : {}),

  // The company library (docs/LIBRARY_PLAN.md, "Phase 1 API"). A hidden or
  // missing id answers 404 { error: 'Not found' }; refusals with numbers
  // (409 WIDENS_ACCESS, ALREADY_HERE, NAMED_PEOPLE_ONLY; 403 NEEDS_MANAGER)
  // carry them in err.details or err.body (read both with problemOf in
  // lib/library.js). `options.signal` lets a screen drop a stale request.
  library: {
    // overview and search
    access: (options) => request('GET', '/library/access', undefined, options),
    home: (options) => request('GET', '/library/home', undefined, options),
    // { q, space_id, folder_id, kind, type, status, sharing, owner_id, tag, has_date_within, archived, sort, limit, cursor }
    search: (params, options) => request('GET', `/library/search${qs(params)}`, undefined, options),

    // spaces
    createStarterSpaces: (spaces) => request('POST', '/library/spaces/starter', { spaces }),
    createSpace: (data) => request('POST', '/library/spaces', data),
    space: (id, options) => request('GET', `/library/spaces/${id}`, undefined, options),
    updateSpace: (id, data) => request('PATCH', `/library/spaces/${id}`, data),
    spacePeople: (id, options) => request('GET', `/library/spaces/${id}/people`, undefined, options),
    previewSpacePeople: (id, data) => request('POST', `/library/spaces/${id}/people/preview`, data),
    setSpacePeople: (id, data) => request('PUT', `/library/spaces/${id}/people`, data),
    archiveSpace: (id) => request('POST', `/library/spaces/${id}/archive`, {}),
    restoreSpace: (id, data) => request('POST', `/library/spaces/${id}/restore`, data || {}),
    spaceActivity: (id, params) => request('GET', `/library/spaces/${id}/activity${qs(params)}`),
    // { resolved: 1 } lists the items already resolved
    needsLook: (id, params) => request('GET', `/library/spaces/${id}/needs-look${qs(params)}`),
    resolveFlag: (id, note) => request('POST', `/library/flags/${id}/resolve`, note ? { note } : {}),

    // folders
    createFolder: (data) => request('POST', '/library/folders', data),
    updateFolder: (id, data) => request('PATCH', `/library/folders/${id}`, data),
    // { with_documents: true } archives it with what is still in it (409 FOLDER_HAS_DOCUMENTS otherwise)
    archiveFolder: (id, data) => request('POST', `/library/folders/${id}/archive`, data || {}),
    restoreFolder: (id, data) => request('POST', `/library/folders/${id}/restore`, data || {}),
    // a more private folder: who can see it (anyone who sees the folder; `people`, its own list, for managers only),
    // then { is_private, people: [user ids], confirm_widen? } previewed and saved (managers; 409 WIDENS_ACCESS)
    folderPeople: (id, options) => request('GET', `/library/folders/${id}/people`, undefined, options),
    previewFolderPeople: (id, data) => request('POST', `/library/folders/${id}/people/preview`, data),
    setFolderPeople: (id, data) => request('PUT', `/library/folders/${id}/people`, data),

    // documents
    // { space_id, folder_id, kind, status, sharing, tag, owner_id, starred, archived, sort, limit, cursor }
    items: (params, options) => request('GET', `/library/items${qs(params)}`, undefined, options),
    // a POST, so pasted addresses stay out of server logs
    checkUrl: (data) => request('POST', '/library/items/check-url', data),
    item: (id, options) => request('GET', `/library/items/${id}`, undefined, options),
    createItem: (data) => request('POST', '/library/items', data),
    bulkItems: (data) => request('POST', '/library/items/bulk', data),
    updateItem: (id, data) => request('PATCH', `/library/items/${id}`, data),
    setSharing: (id, sourceSharing) => request('PUT', `/library/items/${id}/sharing`, { source_sharing: sourceSharing }),
    addVersion: (id, data) => request('POST', `/library/items/${id}/versions`, data),
    fixVersion: (id, versionId, data) => request('PATCH', `/library/items/${id}/versions/${versionId}`, data),
    withdrawVersion: (id, versionId, reason) => request('POST', `/library/items/${id}/versions/${versionId}/withdraw`, { reason }),
    restoreVersion: (id, versionId) => request('POST', `/library/items/${id}/versions/${versionId}/restore`, {}),
    // { item_ids, space_id, folder_id?, confirm_widen? }
    previewMove: (data) => request('POST', '/library/items/move/preview', data),
    moveItems: (data) => request('POST', '/library/items/move', data),
    archiveItems: (itemIds) => request('POST', '/library/items/archive', { item_ids: itemIds }),
    restoreItem: (id) => request('POST', `/library/items/${id}/restore`, {}),
    star: (id) => request('PUT', `/library/items/${id}/star`, {}),
    unstar: (id) => request('DELETE', `/library/items/${id}/star`),
    // 'OPEN' | 'COPY' | 'EMAIL' | 'SHARE': feeds the person's own Recent; never blocks the action
    used: (id, action) => keepalivePost(`/library/items/${id}/used`, { action }),
    itemActivity: (id, params) => request('GET', `/library/items/${id}/activity${qs(params)}`),
    // { featured, position? } (managers) → the same answer as item()
    feature: (id, data) => request('PUT', `/library/items/${id}/feature`, data),
    // { reason: DOESNT_OPEN | ASKS_FOR_ACCESS | OUT_OF_DATE | WRONG_PLACE, note? } → 204
    report: (id, data) => request('POST', `/library/items/${id}/report`, data),
    // "Sent (recorded)": TaskFlow sends nothing; { channel, recipient?, note?, version_id? } → { claim, message }
    claims: (id, params) => request('GET', `/library/items/${id}/claims${qs(params)}`),
    addClaim: (id, data) => request('POST', `/library/items/${id}/claims`, data),
    // Ask for it: an in-app notice to the people who manage the Library (429 after 5 in an hour)
    ask: (words) => request('POST', '/library/ask', { words }),
    // phase 3: the library where the work is (docs/API.md, "Company library, phase 3")
    dates: (params, options) => request('GET', `/library/dates${qs(params)}`, undefined, options),
    work: (id, options) => request('GET', `/library/items/${id}/work`, undefined, options),
    addKeyDate: (id, data) => request('POST', `/library/items/${id}/dates`, data),
    updateKeyDate: (id, dateId, data) => request('PATCH', `/library/items/${id}/dates/${dateId}`, data),
    endKeyDate: (id, dateId) => request('POST', `/library/items/${id}/dates/${dateId}/end`, {}),
    follow: (id) => request('PUT', `/library/items/${id}/watch`, {}),
    unfollow: (id) => request('DELETE', `/library/items/${id}/watch`),
    links: (id, options) => request('GET', `/library/items/${id}/links`, undefined, options),
    addLink: (id, data) => request('POST', `/library/items/${id}/links`, data),
    endLink: (id, linkId) => request('POST', `/library/items/${id}/links/${linkId}/end`, {}),
    searchRecords: (params, options) => request('GET', `/library/records/search${qs(params)}`, undefined, options),
    recordDocuments: (type, id, options) => request('GET', `/library/records/${type}/${id}/documents`, undefined, options),
    linkFromRecord: (type, id, itemId) => request('POST', `/library/records/${type}/${id}/documents`, { item_id: itemId }),
    unlinkFromRecord: (type, id, linkId) => request('POST', `/library/records/${type}/${id}/documents/${linkId}/end`, {}),
    sendPeople: (id, params, options) => request('GET', `/library/items/${id}/send/people${qs(params)}`, undefined, options),
    sendTo: (id, data) => request('POST', `/library/items/${id}/send`, data),
    checkups: (options) => request('GET', '/library/checkups', undefined, options),
    // phase 4 (docs/API.md, "Company library, phase 4"): Also linked from, read-only
    alsoLinked: (id, options) => request('GET', `/library/items/${id}/also-linked`, undefined, options),
    // Collections: named groups of documents inside one space; each reader sees only what they can see
    collections: (spaceId, params, options) => request('GET', `/library/spaces/${spaceId}/collections${qs(params)}`, undefined, options),
    collection: (id, options) => request('GET', `/library/collections/${id}`, undefined, options),
    createCollection: (data) => request('POST', '/library/collections', data),
    updateCollection: (id, data) => request('PATCH', `/library/collections/${id}`, data),
    addToCollection: (id, itemIds) => request('POST', `/library/collections/${id}/items`, { item_ids: itemIds }),
    removeFromCollection: (id, itemId) => request('POST', `/library/collections/${id}/items/${itemId}/end`, {}),
    orderCollection: (id, itemIds) => request('PUT', `/library/collections/${id}/order`, { item_ids: itemIds }),
    archiveCollection: (id) => request('POST', `/library/collections/${id}/archive`, {}),
    restoreCollection: (id) => request('POST', `/library/collections/${id}/restore`, {}),
  },
};
