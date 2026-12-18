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
};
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
    `Version ${h.extension_version || '?'}, page reading version ${h.selectors_version ?? '?'}`,
  ];
  list.replaceChildren(...lines.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
}

async function render() {
  const status = await ask({ type: 'status' });
  const { paused, diagnose, health } = await chrome.storage.local.get(['paused', 'diagnose', 'health']);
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

render();
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.health) renderHealth(changes.health.newValue); });
