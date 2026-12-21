import { DEFAULT_API_BASE } from './defaults.js';

const $ = (id) => document.getElementById(id);
const say = (text, kind = '') => { $('message').textContent = text; $('message').className = kind; };
const ask = (msg) => chrome.runtime.sendMessage(msg);

const REASON_WORDS = {
  NO_TIME: 'no readable time (photos, voice notes or files without a caption)',
  NO_DIRECTION: 'received or sent could not be read',
  UNKNOWN_ID: 'a kind of message it does not read (an album, or something new)',
  NOT_ONE_TO_ONE: 'from a group or channel',
  NO_CHAT: 'the chat was not known yet',
  NO_NUMBER_SHOWN: 'a saved contact whose info was not opened yet',
  AMBIGUOUS_NAME: 'a name two contacts share',
  PANEL_SEVERAL: 'the contact info showed more than one number',
  HEADER_PANEL_DIFFER: 'the contact info showed another number',
  MIXED_NUMBERS: 'rows from more than one chat',
  NO_NUMBER: 'a chat whose phone number WhatsApp Web does not show',
  BAD_RECORD: 'a message the extension could not read',
  CHAT_MISMATCH: 'refused by TaskFlow: from another chat',
  REFUSED: 'refused by TaskFlow',
};
const HISTORY_ERRORS = {
  NOT_ALL_CHATS: 'Loading older messages needs "Read all chats" running: open WhatsApp Web (reload it once after the switch was turned on).',
  NOT_READY: 'WhatsApp Web is not ready yet. Try again in a minute.',
  BUSY: 'Older messages are already loading.',
  BAD_RANGE: 'Choose a From date before the To date, within the last 30 days.',
  FAILED: 'Loading stopped because WhatsApp Web did not answer. Try again later.',
};
const DAY = 86400000;
const dateValue = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const ago = (iso) => {
  if (!iso) return 'not yet';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : new Date(iso).toLocaleString();
};

function renderHealth(h) {
  const list = $('health');
  if (!h) { list.replaceChildren(Object.assign(document.createElement('li'), { textContent: 'Nothing yet: open WhatsApp Web.' })); return; }
  const lines = [
    `Last copied: ${ago(h.last_sync_at)}`,
    `Now: ${h.state}${h.reason ? ` (${h.reason})` : ''}${h.retrying_in_ms ? `, next try in ${Math.round(h.retrying_in_ms / 1000)} s` : ''}`,
    `Waiting to be confirmed: ${h.pending}`,
    `Tries again since WhatsApp Web was opened: ${h.retries}`,
    ...Object.entries(h.skipped || {}).map(([k, n]) => `Not copied, ${REASON_WORDS[k] || k}: ${n}`),
    ...Object.entries(h.not_identified || {}).map(([k, n]) => `Chats not known, ${REASON_WORDS[k] || k}: ${n}`),
    `WhatsApp Web could not be read: ${h.selector_failures} time${h.selector_failures === 1 ? '' : 's'}`,
    ...(h.wa_js ? [`WA-JS: ${h.wa_js.quiet ? 'not answering' : h.wa_js.state}${h.wa_js.reason ? ` (${h.wa_js.reason})` : ''}${h.wa_js.version ? `, version ${h.wa_js.version}` : ''}`] : []),
    ...(h.all ? [
      `All chats: ${h.all.chats_seen} chats with new messages, ${h.all.chats_synced} copied, ${h.all.not_leads} not leads, ${h.all.leads_created} new leads made`,
      `All chats: ${h.all.messages_synced} messages copied${h.all.refused ? `, ${h.all.refused} batches refused` : ''}`,
    ] : []),
    ...(h.catch_up ? [`Catching up after a reload: ${h.catch_up.done} of ${h.catch_up.total} chats${h.catch_up.finished ? ', done' : ''}`] : []),
    `Mode: ${h.mode === 'ALL' ? 'all chats (through WA-JS)' : 'the open chat only'}`,
    `Version ${h.extension_version || '?'}, page reading version ${h.selectors_version ?? '?'}`,
  ];
  list.replaceChildren(...lines.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
}

function renderProgress(p) {
  const el = $('history-progress');
  if (!p) { el.textContent = ''; return; }
  if (p.error) { el.textContent = HISTORY_ERRORS[p.error] || `Stopped (${p.error}).`; return; }
  const chats = `${p.done || 0} of ${p.total || 0} chats looked at, ${p.records || 0} messages found`;
  el.textContent = p.finished ? `${p.stopped ? 'Stopped' : 'Done'}: ${chats}. Messages with leads are copied in the background; see "How syncing is going".` : `Loading: ${chats}…`;
}

function renderMode(config) {
  const allChats = config?.all_chats === true;
  $('history-section').hidden = !allChats;
  $('mode-line').textContent = allChats
    ? `Read all chats is on: new messages in every chat with a lead are copied without opening the chat${config.create_leads ? ', and any chat whose number is not in TaskFlow yet becomes your lead (saved contacts too)' : ''}. Reload WhatsApp Web once after it was switched on. If WhatsApp Web changes and this stops working, it goes back to copying the open chat.`
    : 'It copies the chat you have open. For a contact saved on your phone, open its contact info once (click the name at the top of the chat) so the extension can see its number.';
}

async function render() {
  const status = await ask({ type: 'status' });
  if (status.signedIn) await ask({ type: 'refresh-config' });
  const { paused, diagnose, health, config, history_progress: progress } = await chrome.storage.local.get(['paused', 'diagnose', 'health', 'config', 'history_progress']);
  renderMode(status.signedIn ? config : null);
  renderProgress(progress);
  if (!$('from').value) { $('to').value = dateValue(Date.now()); $('from').value = dateValue(Date.now() - 7 * DAY); }
  $('from').min = dateValue(Date.now() - 30 * DAY);
  $('to').max = dateValue(Date.now());
  $('diagnose').checked = diagnose === true;
  renderHealth(health);
  $('signed-in').hidden = !status.signedIn;
  $('pair').hidden = status.signedIn;
  if (status.signedIn) {
    const n = status.number || {};
    $('who').textContent = `${status.user?.name || 'You'}, WhatsApp number ${n.label ? `${n.label} ` : ''}${n.last4 || ''}`;
    $('expires').textContent = status.expires_at ? `This sign-in ends on ${new Date(status.expires_at).toLocaleDateString()}, or after 7 days unused.` : '';
    $('paused').checked = paused === true;
  } else {
    $('api').value = status.apiBase || DEFAULT_API_BASE || '';
  }
}

$('pair-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  say('Pairing…');
  const res = await ask({ type: 'pair', apiBase: $('api').value, code: $('code').value, label: $('label').value });
  if (res.ok) { say('Paired. Open WhatsApp Web and a chat with a lead.', 'ok'); $('code').value = ''; } else say(res.body?.error || 'TaskFlow could not be reached. Check the address.', 'error');
  render();
});

$('sign-out').addEventListener('click', async () => { await ask({ type: 'sign-out' }); say('Signed out.', 'ok'); render(); });
$('paused').addEventListener('change', async () => { await chrome.storage.local.set({ paused: $('paused').checked }); say($('paused').checked ? 'Paused.' : 'Syncing again.', 'ok'); });

$('diagnose').addEventListener('change', async () => {
  await chrome.storage.local.set({ diagnose: $('diagnose').checked });
  say($('diagnose').checked ? 'Diagnose mode is on: open WhatsApp Web and a chat. Nothing is sent.' : 'Diagnose mode is off.', 'ok');
});

$('history-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const from = new Date(`${$('from').value}T00:00:00`).getTime();
  const to = Math.min(Date.now(), new Date(`${$('to').value}T23:59:59`).getTime());
  if (!(from < to) || from < Date.now() - 30 * DAY - DAY) { renderProgress({ error: 'BAD_RANGE' }); return; }
  renderProgress({ total: 0, done: 0, records: 0 });
  await chrome.storage.local.set({ history_request: { job: `h${Date.now()}`, from: Math.max(from, Date.now() - 30 * DAY), to } });
});
$('history-stop').addEventListener('click', () => chrome.storage.local.set({ history_stop: Date.now() }));

render();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.health) renderHealth(changes.health.newValue);
  if (changes.history_progress) renderProgress(changes.history_progress.newValue);
  if (changes.config) renderMode(changes.config.newValue);
});
