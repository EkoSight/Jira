/*
 * TaskFlow for WhatsApp Web: the background worker. It alone talks to
 * TaskFlow (the manifest lets it reach the TaskFlow server named there and
 * nothing else), keeps the sign-in, and cancels the requests of a chat the
 * person has left.
 *
 * 2.0: it also puts WA-JS and the adapter (wa-config.js, vendor/wa-js.js,
 * wa-adapter.js) into WhatsApp Web's page, from the next page load, only
 * while TaskFlow says "Read all chats" is switched on, and takes them out
 * again when it is off or the extension is signed out.
 */
import { DEFAULT_API_BASE, EXTENSION_VERSION } from './defaults.js';

const TIMEOUT_MS = 20000;
const MAIN_SCRIPTS = { id: 'tfwa-main', matches: ['https://web.whatsapp.com/*'], js: ['wa-config.js', 'vendor/wa-js.js', 'wa-adapter.js'], runAt: 'document_start', world: 'MAIN', allFrames: false, persistAcrossSessions: true };

/** WA-JS in WhatsApp Web's page from the next load, or not. Answers whether it is registered now. */
async function mainScripts(on) {
  if (!chrome.scripting?.getRegisteredContentScripts) return false;
  try {
    const have = (await chrome.scripting.getRegisteredContentScripts({ ids: [MAIN_SCRIPTS.id] })).length > 0;
    if (on && !have) await chrome.scripting.registerContentScripts([MAIN_SCRIPTS]);
    if (!on && have) await chrome.scripting.unregisterContentScripts({ ids: [MAIN_SCRIPTS.id] });
    return on;
  } catch (err) {
    console.warn('TaskFlow for WhatsApp Web: could not change the page scripts', err);
    return false;
  }
}

/** TaskFlow's settings for this sign-in (/config), kept for the page and the extension's page. */
async function refreshConfig() {
  const s = await session();
  if (!s?.token) { await mainScripts(false); await chrome.storage.local.remove('config'); return null; }
  const res = await call('/config', { method: 'GET' });
  if (!res.ok) return (await chrome.storage.local.get('config')).config || null;
  const config = { all_chats: res.body?.all_chats === true, create_leads: res.body?.create_leads === true, grant_minutes: res.body?.grant_minutes || 30, at: new Date().toISOString() };
  await chrome.storage.local.set({ config });
  config.scripts = await mainScripts(config.all_chats);
  return config;
}

// per WhatsApp Web tab: the current chat generation, and the requests in flight with theirs
const tabGen = new Map();
const inflight = new Map(); // tabId → Set<{ gen, controller }>

async function session() {
  return (await chrome.storage.local.get('session')).session || null;
}

/** Signing out also forgets the remembered contact names (names.js) of every paired number. */
async function dropSession() {
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(['session', 'config', ...Object.keys(all).filter((k) => k.startsWith('names:'))]);
  await mainScripts(false);
}

async function call(path, { method = 'POST', body, token, signal } = {}) {
  const s = await session();
  const apiBase = s?.apiBase || DEFAULT_API_BASE;
  if (!apiBase) return { ok: false, status: 0, body: { error: 'No TaskFlow address is set' } };
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS);
  const onAbort = () => timeout.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(`${apiBase.replace(/\/+$/, '')}/wa-extension${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-extension-version': EXTENSION_VERSION,
        ...((token ?? s?.token) ? { authorization: `Extension ${token ?? s.token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: timeout.signal,
      credentials: 'omit',
    });
    let parsed = null;
    try { parsed = await res.json(); } catch { parsed = null; }
    if (res.status === 401 && path !== '/pair') await dropSession();
    return { ok: res.ok, status: res.status, body: parsed };
  } catch (err) {
    return { ok: false, status: 0, aborted: signal?.aborted === true, body: { error: String(err?.message || err) } };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function chatChanged(tabId, gen) {
  const current = tabGen.get(tabId) || 0;
  if (gen < current) return;
  tabGen.set(tabId, gen);
  for (const r of inflight.get(tabId) || []) if (r.gen < gen) r.controller.abort();
}

/** A request for a chat generation: refused if the tab has moved on, cancelled if it moves on meanwhile. */
async function forChat(tabId, gen, path, body) {
  const current = tabGen.get(tabId);
  if (current === undefined || gen > current) tabGen.set(tabId, gen); // the worker restarted
  else if (gen < current) return { ok: false, status: 0, stale: true, body: { code: 'STALE' } };
  const controller = new AbortController();
  const entry = { gen, controller };
  if (!inflight.has(tabId)) inflight.set(tabId, new Set());
  inflight.get(tabId).add(entry);
  try {
    const res = await call(path, { body, signal: controller.signal });
    if (controller.signal.aborted || (tabGen.get(tabId) || 0) !== gen) return { ok: false, status: 0, stale: true, body: { code: 'STALE' } };
    return res;
  } finally {
    inflight.get(tabId)?.delete(entry);
  }
}

/** A request of a tab's all-chats mode: cancelled only when the page reloads. */
async function forTab(tabId, path, body, method = 'POST') {
  const controller = new AbortController();
  const entry = { gen: Infinity, controller };
  if (!inflight.has(tabId)) inflight.set(tabId, new Set());
  inflight.get(tabId).add(entry);
  try {
    const res = await call(path, { method, body, signal: controller.signal });
    if (controller.signal.aborted) return { ok: false, status: 0, stale: true, body: { code: 'STALE' } };
    return res;
  } finally {
    inflight.get(tabId)?.delete(entry);
  }
}

const BADGE = {
  SYNCED: ['✓', '#3ebd93'], SYNCING: ['…', '#3ebd93'], PAUSED: ['II', '#f0b429'], RETRYING: ['!', '#f0b429'],
  NEEDS_UPDATE: ['!', '#ef4e4e'], NOT_IDENTIFIED: ['?', '#ef4e4e'], SIGNED_OUT: ['off', '#9aa5b1'], DIAGNOSE: ['D', '#2a78d6'], ERROR: ['!', '#ef4e4e'], SWITCHED_OFF: ['off', '#9aa5b1'],
};

function setBadge(tabId, state) {
  const [text, color] = BADGE[state?.name] || ['', '#9aa5b1'];
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
}

async function pair({ apiBase, code, label }) {
  const base = String(apiBase || DEFAULT_API_BASE || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(`${base}/`)) {
    return { ok: false, status: 0, body: { error: 'The TaskFlow address must start with https://' } };
  }
  await dropSession(); // a new pairing starts with no remembered names
  await chrome.storage.local.set({ session: { apiBase: base } });
  const res = await call('/pair', { body: { code, label: label || null }, token: '' });
  if (!res.ok) { await chrome.storage.local.remove('session'); return res; }
  await chrome.storage.local.set({
    session: { apiBase: base, token: res.body.token, number: res.body.number, user: res.body.user, expires_at: res.body.expires_at },
    paused: false,
  });
  await refreshConfig();
  return { ok: true, status: res.status, body: { number: res.body.number, user: res.body.user, expires_at: res.body.expires_at } };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab?.id ?? -1;
  (async () => {
    switch (msg?.type) {
      case 'status': {
        const s = await session();
        return { signedIn: Boolean(s?.token), number: s?.number || null, user: s?.user || null, apiBase: s?.apiBase || DEFAULT_API_BASE, expires_at: s?.expires_at || null };
      }
      case 'tab-start': {
        // the page was (re)loaded: its generations start again from 0, and nothing of the old page is still wanted
        for (const r of inflight.get(tabId) || []) r.controller.abort();
        tabGen.delete(tabId);
        return { ok: true, config: await refreshConfig() };
      }
      case 'chat-changed': chatChanged(tabId, Number(msg.gen) || 0); return { ok: true };
      case 'check': return forChat(tabId, Number(msg.gen) || 0, '/check', { number: String(msg.number || '') });
      case 'send': return forChat(tabId, Number(msg.gen) || 0, '/messages', { number: String(msg.number || ''), grant: String(msg.grant || ''), items: msg.items || [] });
      // 2.0, all chats: no chat generations (there is no chat to leave); a page reload still cancels them (tab-start)
      case 'check-any': {
        const body = { number: String(msg.number || '') };
        if (msg.hints && typeof msg.hints === 'object') {
          if (typeof msg.hints.saved === 'boolean') body.saved = msg.hints.saved;
          if (typeof msg.hints.firstInbound === 'boolean') body.firstInbound = msg.hints.firstInbound;
          if (typeof msg.hints.name === 'string') body.name = msg.hints.name.slice(0, 200);
        }
        return forTab(tabId, '/check', body);
      }
      case 'send-any': return forTab(tabId, '/messages', { number: String(msg.number || ''), grant: String(msg.grant || ''), items: msg.items || [] });
      // 2.1: "Fetch WhatsApp chat" requests from the lead page
      case 'fetches': return forTab(tabId, '/fetches', undefined, 'GET');
      case 'fetch-done': {
        const r = msg.result || {};
        const body = { reason: String(r.reason || 'FAILED'), found: r.found === true, messages: Number(r.messages) || 0, copied: Number(r.copied) || 0 };
        return forTab(tabId, `/fetches/${Math.max(0, Math.floor(Number(msg.id) || 0))}/done`, body);
      }
      case 'refresh-config': return { ok: true, config: await refreshConfig() };
      case 'state': setBadge(tabId, msg.state); return { ok: true };
      case 'pair': return pair(msg);
      case 'config': return call('/config', { method: 'GET' });
      case 'sign-out': {
        const res = await call('/sign-out');
        await dropSession();
        return res;
      }
      default: return { ok: false, status: 0, body: { error: 'Unknown message' } };
    }
  })().then(reply, (err) => reply({ ok: false, status: 0, body: { error: String(err?.message || err) } }));
  return true; // answered asynchronously
});

chrome.tabs?.onRemoved?.addListener((tabId) => { tabGen.delete(tabId); inflight.delete(tabId); });
