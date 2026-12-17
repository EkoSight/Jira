import { DEFAULT_API_BASE } from './defaults.js';

const $ = (id) => document.getElementById(id);
const say = (text, kind = '') => { $('message').textContent = text; $('message').className = kind; };
const ask = (msg) => chrome.runtime.sendMessage(msg);

async function render() {
  const status = await ask({ type: 'status' });
  const { paused } = await chrome.storage.local.get('paused');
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

render();
