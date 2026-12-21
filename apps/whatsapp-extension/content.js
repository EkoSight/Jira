/*
 * TaskFlow for WhatsApp Web: the part that runs on web.whatsapp.com.
 *
 * It watches the page (a MutationObserver; it never clicks, types or
 * scrolls), works out which chat is open from what the page shows (names.js),
 * and hands that chat's rows to the sync engine. Every 12 seconds, and when
 * the tab comes back into view, it offers the open chat's rows again, so a
 * row that was missed or not confirmed is sent (the engine skips what the
 * server already confirmed). It shows a small badge with what it is doing and
 * a Pause button, and keeps a health report (health.js) for the extension's
 * page. All requests to TaskFlow go through the background worker.
 *
 * 2.0, all chats: when an administrator switched on "Read all chats", the
 * background worker puts WA-JS and wa-adapter.js into WhatsApp Web's page.
 * While the adapter says it is ready (and keeps saying so at least every two
 * minutes), its records go to allchats.js and the open-chat sync above is
 * idle, so nothing is sent twice. When the adapter is incompatible or goes
 * quiet, the open-chat sync takes over again at once. After a reload it
 * catches up from when it last ran (at most 7 days back), and it loads older
 * messages (at most 30 days) when asked on the extension's page.
 */
(function main() {
  const T = globalThis.TFWA;
  if (!T || globalThis.__tfwaStarted) return;
  globalThis.__tfwaStarted = true;

  const LABELS = {
    IDLE: 'open a chat with a lead',
    LOADING: 'waiting for WhatsApp Web',
    SIGNED_OUT: 'not signed in (open the extension to pair)',
    CHECKING: 'checking this chat…',
    NOT_A_LEAD: 'not a lead: not copied',
    SYNCING: 'syncing…',
    SYNCED: 'synced',
    RETRYING: 'could not reach TaskFlow, will retry',
    PAUSED: 'paused',
    NOT_IDENTIFIED: 'cannot tell which chat this is: not copied',
    NEEDS_UPDATE: 'needs an update: not copying',
    SWITCHED_OFF: 'switched off by TaskFlow',
    ERROR: 'stopped (see the extension)',
    DIAGNOSE: 'diagnose mode: reading only, nothing is sent',
  };
  const REASONS = {
    DO_NOT_SYNC: 'on a do-not-sync list: not copied',
    OWN_NUMBER: 'your own number: not copied',
    NO_NUMBER_SHOWN: 'open the contact info once (click the name at the top)',
    AMBIGUOUS_NAME: 'two contacts share this name: open the contact info',
    PANEL_SEVERAL: 'the contact info shows more than one number: not copied',
    HEADER_PANEL_DIFFER: 'the contact info shows another number: not copied',
    MIXED_NUMBERS: 'cannot tell which chat this is: not copied',
    NOT_ONE_TO_ONE: 'groups and channels are not copied',
  };
  const RECONCILE_MS = 12000;
  const QUIET_MS = 120000; // the adapter's heartbeat is every 30 s
  const CATCHUP_MAX_MS = 7 * 86400000;
  const ALL_LABELS = {
    SYNCED: 'syncing all chats',
    SYNCING: 'syncing all chats…',
    RETRYING: 'could not reach TaskFlow, will retry (all chats)',
    PAUSED: 'paused',
  };

  // ---------------------------------------------------------------- the badge (in a shadow root, so neither page styles the other)

  const host = document.createElement('div');
  host.setAttribute('data-taskflow-badge', '');
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `
    <style>
      .b { position: fixed; right: 12px; bottom: 12px; z-index: 2147483647; display: flex; gap: 8px; align-items: center;
           font: 12px/1.3 system-ui, sans-serif; background: #1f2933; color: #fff; padding: 6px 10px; border-radius: 999px;
           box-shadow: 0 2px 8px rgba(0,0,0,.25); max-width: 420px; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: #9aa5b1; flex: none; }
      .on .dot { background: #3ebd93; } .warn .dot { background: #f0b429; } .stop .dot { background: #ef4e4e; }
      button { font: inherit; color: #fff; background: transparent; border: 1px solid rgba(255,255,255,.5); border-radius: 999px; padding: 2px 8px; cursor: pointer; }
      button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
      .diag .dot { background: #2a78d6; }
      .r { position: fixed; right: 12px; bottom: 52px; z-index: 2147483647; width: 380px; max-height: 60vh; overflow: auto;
           font: 12px/1.4 system-ui, sans-serif; background: #fff; color: #1f2933; border: 1px solid #cbd2d9; border-radius: 8px;
           box-shadow: 0 2px 12px rgba(0,0,0,.2); padding: 10px; }
      .r ul { margin: 0 0 8px; padding-left: 18px; } .r pre { white-space: pre-wrap; margin: 0 0 8px; font: 11px/1.35 ui-monospace, monospace; }
      .r button { color: #1f2933; border-color: #9aa5b1; }
    </style>
    <div class="r" hidden><strong>TaskFlow diagnose</strong> <span>(nothing is sent; no text, names or whole numbers)</span><ul></ul><pre></pre><button type="button" class="copy">Copy report</button></div>
    <div class="b" role="status" aria-live="polite"><span class="dot" aria-hidden="true"></span><span class="t">TaskFlow</span><button type="button" class="pause">Pause</button></div>`;
  const box = shadow.querySelector('.b');
  const label = shadow.querySelector('.t');
  const button = shadow.querySelector('.pause');
  const panel = shadow.querySelector('.r');
  const panelList = panel.querySelector('ul');
  const panelPre = panel.querySelector('pre');
  const copyButton = panel.querySelector('.copy');

  function show(state) {
    const name = state?.name || 'IDLE';
    const allMode = mode === 'ALL';
    let text = (allMode && ALL_LABELS[name]) || REASONS[state?.reason] || LABELS[name] || name;
    if (!allMode && config?.all_chats && signedIn && !['DIAGNOSE', 'SIGNED_OUT', 'PAUSED'].includes(name)) text += ' · reading one chat at a time';
    label.textContent = `TaskFlow: ${text}`;
    host.setAttribute('data-state', name);
    host.setAttribute('data-mode', mode);
    host.setAttribute('data-reason', state?.reason || '');
    box.className = name === 'DIAGNOSE' ? 'b diag' : `b ${name === 'SYNCED' || name === 'SYNCING' ? 'on' : ['RETRYING', 'CHECKING', 'NOT_A_LEAD', 'PAUSED'].includes(name) ? 'warn' : ['NEEDS_UPDATE', 'ERROR', 'NOT_IDENTIFIED', 'SIGNED_OUT', 'SWITCHED_OFF'].includes(name) ? 'stop' : ''}`;
    button.textContent = paused ? 'Resume' : 'Pause';
    button.hidden = name === 'SIGNED_OUT' || name === 'NEEDS_UPDATE' || name === 'DIAGNOSE';
    panel.hidden = name !== 'DIAGNOSE';
    chrome.runtime.sendMessage({ type: 'state', state: { name, reason: state?.reason || null } }).catch(() => {});
  }

  // ---------------------------------------------------------------- talking to the background worker

  const ask = (msg) => chrome.runtime.sendMessage(msg).catch((err) => ({ ok: false, status: 0, body: { error: String(err?.message || err) } }));
  const transport = {
    chatChanged: (gen) => { ask({ type: 'chat-changed', gen }); },
    check: (number, gen) => ask({ type: 'check', number, gen }),
    send: (payload, gen) => ask({ type: 'send', gen, ...payload }),
  };
  const store = {
    get: async (key) => (await chrome.storage.local.get(key))[key],
    set: (key, value) => chrome.storage.local.set({ [key]: value }),
  };

  let mode = 'DOM'; // 'ALL' while all-chats mode runs
  let config = null; // TaskFlow's settings for this sign-in: { all_chats, create_leads, grant_minutes }
  let paused = false;
  let diagnosing = false;
  let lastReport = '';
  let signedIn = false;
  let broken = false;
  const health = new T.Health(store, { version: chrome.runtime.getManifest?.().version || null });
  const book = new T.NameBook(store);
  const cache = new T.SyncedCache(store);
  let sync = null;
  sync = new T.ChatSync({
    transport,
    cache,
    onState: (state) => { if (mode !== 'DOM') return; show(state); health.onState(state, sync); },
    onSkip: (reason) => health.onSkip(reason),
    order: T.dateOrder(navigator.language),
  });

  // ---------------------------------------------------------------- watching the page

  let pane = null; // the chat pane element of the chat being synced
  let headerKey = null;
  let shownIds = new Set(); // the ids rendered at the last look, to notice a switch between two chats with the same name
  let seen = new Set(); // ids already handed to the engine for this chat (only to tell live rows from the rest)

  const idsOf = (descs) => descs.map((d) => d.dataId).filter(Boolean);

  function forget() { pane = null; headerKey = null; shownIds = new Set(); }

  function startChat(descs, ident) {
    seen = new Set(idsOf(descs));
    sync.openChat(descs, ident).catch((err) => console.warn('TaskFlow for WhatsApp Web:', err));
  }

  function identify(descs, key) {
    return T.chatIdentity({
      descs, visible: T.visibleChatNumber(document), name: key, sameNameInList: T.chatListNameCount(document, key), book,
    });
  }

  // reasons that mean the page now positively contradicts the chat being synced
  const CONTRADICTION = ['NOT_ONE_TO_ONE', 'MIXED_NUMBERS', 'PANEL_SEVERAL', 'HEADER_PANEL_DIFFER'];

  // diagnose mode: read and describe the open chat, send nothing (no /check, no /messages)
  function showDiagnose() {
    const report = T.diagnose(document, { order: T.dateOrder(navigator.language) });
    const text = JSON.stringify(report, null, 1);
    if (text === lastReport) return;
    lastReport = text;
    panelList.replaceChildren(...(report.verdict || []).map((v) => { const li = document.createElement('li'); li.textContent = v; return li; }));
    panelPre.textContent = text;
  }

  function look() {
    if (diagnosing) {
      forget();
      if (sync.state.name !== 'DIAGNOSE') sync.stop('DIAGNOSE');
      showDiagnose();
      return;
    }
    if (!signedIn) { if (sync.state.name !== 'SIGNED_OUT') sync.closeChat('SIGNED_OUT'); return; }
    if (paused) { if (sync.state.name !== 'PAUSED') sync.pause(); return; }
    if (mode === 'ALL') return null; // all-chats mode: the open chat is read through WA-JS too
    const check = T.selfCheck(document);
    if (check.state === 'BROKEN') {
      broken = true;
      forget();
      if (sync.state.name !== 'NEEDS_UPDATE') sync.closeChat('NEEDS_UPDATE', { reason: 'SELECTORS' });
      return;
    }
    broken = false;
    if (!check.ok) {
      forget();
      if (!['IDLE', 'LOADING'].includes(sync.state.name)) sync.closeChat(check.state === 'LOADING' ? 'LOADING' : 'IDLE');
      else if (sync.state.name !== (check.state === 'LOADING' ? 'LOADING' : 'IDLE')) show({ name: check.state === 'LOADING' ? 'LOADING' : 'IDLE' });
      return;
    }
    const nowPane = document.querySelector(T.SEL.pane);
    const key = T.headerKey(document);
    const descs = T.readMessages(document);
    const ids = idsOf(descs);
    const ident = identify(descs, key);
    // another chat: a new pane, a new header, none of the rows seen at the last look
    // (two chats under one name have the same header), or the page shows another number
    const sameRows = !ids.length || !shownIds.size || ids.some((id) => shownIds.has(id));
    if (ids.length) shownIds = new Set(ids);
    const switched = nowPane !== pane || key !== headerKey || !sameRows || (sync.chat && ident.number && ident.number !== sync.chat);
    if (switched) {
      pane = nowPane;
      headerKey = key;
      startChat(descs, ident);
      return null;
    }
    // the same chat: once known, it stays known while it stays open, unless the page says otherwise
    if (sync.chat && !ident.number && CONTRADICTION.includes(ident.reason)) {
      sync.stop('NOT_IDENTIFIED', { reason: ident.reason });
      return null;
    }
    if (['NOT_A_LEAD', 'NOT_IDENTIFIED', 'CHECKING', 'ERROR', 'SWITCHED_OFF'].includes(sync.state.name)) {
      // a chat that could not be identified becomes known once its number shows (the contact info opened)
      if (sync.state.name === 'NOT_IDENTIFIED' && ident.number) startChat(descs, ident);
      return null;
    }
    const fresh = descs.filter((d) => d.dataId && !seen.has(d.dataId));
    for (const d of fresh) seen.add(d.dataId);
    if (fresh.length) sync.addRows(fresh, { live: true });
    return descs;
  }

  // the open chat's rows again, all of them as not live: anything missed or not yet confirmed is sent
  function reconcile() {
    if (diagnosing || broken || mode === 'ALL') return;
    const descs = look();
    if (descs && sync.chat && sync.grant && ['SYNCED', 'SYNCING', 'RETRYING'].includes(sync.state.name)) {
      sync.addRows(descs, { live: false });
    }
  }

  let pending = null;
  const soon = () => { if (!pending) pending = setTimeout(() => { pending = null; look(); }, 300); };
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  button.addEventListener('click', async () => {
    paused = !paused;
    await chrome.storage.local.set({ paused });
    if (paused) { sync.pause(); all?.pause(); } else { forget(); sync.paused = false; all?.resume(); look(); }
    show(mode === 'ALL' && all ? all.state : sync.state);
  });

  async function refreshSignIn() {
    const status = await ask({ type: 'status' });
    const was = signedIn;
    signedIn = Boolean(status?.signedIn);
    await book.use(signedIn ? status?.number?.id : null);
    if (signedIn !== was) forget();
    updateMode();
    look();
  }

  // ---------------------------------------------------------------- 2.0: all chats, through WA-JS and the adapter

  const channel = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const toAdapter = (t, data = {}) => window.postMessage({ __tfwa: channel, dir: 'down', t, ...data }, window.location.origin);
  const sayHello = () => window.postMessage({ __tfwaHello: channel }, window.location.origin);
  let adapter = null; // { state, reason, version }
  let adapterSeenAt = 0;
  let all = null;
  const ADAPTER_STATES = ['starting', 'ready', 'incompatible'];
  const code = (x) => String(x || '').replace(/[^A-Z_]/g, '').slice(0, 40) || null;

  function makeAll() {
    all = new T.AllChats({
      transport: {
        check: (number, hints) => ask({ type: 'check-any', number, hints }),
        send: (payload) => ask({ type: 'send-any', ...payload }),
      },
      cache,
      onState: (state) => { if (mode === 'ALL') { show(state); health.onAll(state, all); } },
      onSkip: (reason) => health.onSkip(reason),
      createLeads: config?.create_leads === true,
      grantMinutes: config?.grant_minutes || 30,
    });
    if (paused) all.pause();
  }

  async function catchUp() {
    const { all_seen_until: last } = await chrome.storage.local.get('all_seen_until');
    const t = Date.now();
    if (!last || t - last < 60000) return;
    toAdapter('history', { job: 'catchup', source: 'catchup', from: Math.max(last - 5 * 60000, t - CATCHUP_MAX_MS), to: t });
  }

  function updateMode() {
    const fresh = Date.now() - adapterSeenAt < QUIET_MS;
    const want = signedIn && !diagnosing && config?.all_chats === true && adapter?.state === 'ready' && fresh;
    health.onMode(want ? 'ALL' : 'DOM', adapter, fresh);
    if (want && mode !== 'ALL') {
      mode = 'ALL';
      forget();
      sync.closeChat('IDLE');
      if (!all || all.stopped) makeAll();
      else if (!paused) all.resume();
      show(all.state);
      catchUp();
      setTimeout(pollFetches, 3000);
    } else if (!want && mode === 'ALL') {
      mode = 'DOM';
      all?.pause();
      forget();
      sync.paused = paused;
      sync.closeChat(paused ? 'PAUSED' : 'IDLE');
      look();
    }
  }

  function onAdapter(d) {
    adapterSeenAt = Date.now();
    if (d.t === 'status') {
      const st = d.status || {};
      if (!ADAPTER_STATES.includes(st.state)) return;
      adapter = { state: st.state, reason: code(st.reason), version: typeof st.version === 'string' ? st.version.slice(0, 20) : null };
      updateMode();
      return;
    }
    if (mode !== 'ALL' || !all) return;
    if (d.t === 'records') {
      if (!Array.isArray(d.records) || d.records.length > 500) return;
      const engine = all;
      adding = adding.then(() => engine.addRecords(d.records, d.chats && typeof d.chats === 'object' ? d.chats : {}, { live: d.source === 'live' })).catch(() => {});
      return;
    }
    if (d.t === 'progress') {
      const n = (x) => (Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
      const p = { job: String(d.job || '').slice(0, 40), total: n(d.total), done: n(d.done), records: n(d.records), finished: d.finished === true, stopped: d.stopped === true, error: code(d.error), at: new Date().toISOString() };
      if (p.job.startsWith('fetch-')) {
        if (p.finished) { const w = jobWaiters.get(p.job); if (w) { jobWaiters.delete(p.job); w({ ...p, found: d.found === true, reason: code(d.reason) }); } }
        return;
      }
      if (p.job === 'catchup') health.onCatchUp(p);
      else chrome.storage.local.set({ history_progress: p });
    }
  }

  // ---------------------------------------------------------------- 2.1: "Fetch WhatsApp chat" from the lead page

  const jobWaiters = new Map(); // job → resolve(progress)
  let adding = Promise.resolve(); // records are handed to the engine in order
  const FETCH_DAYS = 30;
  const NUMBER = /^\d{8,15}$/;
  let fetching = false;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /** One adapter job for one number: the chat's last 30 days, whole. Tries again while another load is running. */
  async function readOne(job, number) {
    for (let i = 0; i < 24; i += 1) {
      const answer = new Promise((resolve) => { jobWaiters.set(job, resolve); setTimeout(() => { if (jobWaiters.get(job) === resolve) { jobWaiters.delete(job); resolve({ error: 'FAILED' }); } }, 180000); });
      toAdapter('history', { job, source: 'history', number, from: Date.now() - FETCH_DAYS * 86400000, to: Date.now() });
      const p = await answer;
      if (p.error !== 'BUSY') return p;
      await wait(5000);
    }
    return { error: 'BUSY' };
  }

  async function fetchOne(f) {
    const numbers = (Array.isArray(f.numbers) ? f.numbers : []).map(String).filter((n) => NUMBER.test(n)).slice(0, 2);
    const results = [];
    for (const [i, number] of numbers.entries()) {
      all.forget(number);
      const p = await readOne(`fetch-${f.id}-${i}`, number);
      if (p.error) { results.push({ reason: p.error === 'BUSY' ? 'BUSY' : 'FAILED', found: false, messages: 0, copied: 0 }); continue; }
      if (!p.found) { results.push({ reason: p.reason === 'NO_NUMBER' ? 'NO_NUMBER' : 'NOT_FOUND', found: false, messages: 0, copied: 0 }); continue; }
      await adding;
      // the records went to the engine; wait until it has sent them all, or TaskFlow said no (at most 3 minutes)
      let o = all.outcome(number);
      for (let t = 0; t < 360 && o && !o.done; t += 1) { await wait(500); o = all.outcome(number); }
      const reason = o?.reason || (o && !o.done ? 'FAILED' : o?.copied ? 'COPIED' : 'ALREADY');
      results.push({ reason, found: true, messages: p.records || 0, copied: o?.copied || 0 });
      all.outcomes.delete(number);
    }
    // the best of the lead's numbers: copied, then found, then why not
    const order = ['COPIED', 'ALREADY', 'NOT_A_LEAD', 'DO_NOT_SYNC', 'OWN_NUMBER', 'BUSY', 'FAILED', 'NO_NUMBER', 'NOT_FOUND'];
    results.sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason));
    const best = results[0] || { reason: 'NOT_FOUND', found: false, messages: 0, copied: 0 };
    best.copied = results.reduce((a, r) => a + r.copied, 0);
    best.messages = results.reduce((a, r) => a + r.messages, 0);
    if (best.copied && best.reason !== 'COPIED') best.reason = 'COPIED';
    await ask({ type: 'fetch-done', id: f.id, result: best });
  }

  /** Requests from the lead page, while all chats are read (they wait in TaskFlow otherwise). */
  async function pollFetches() {
    if (fetching || !signedIn || paused || config?.all_chats !== true) return;
    if (mode !== 'ALL' && adapter?.state !== 'incompatible') return;
    fetching = true;
    try {
      const res = await ask({ type: 'fetches' });
      const list = res?.ok && Array.isArray(res.body?.fetches) ? res.body.fetches.slice(0, 20) : [];
      for (const f of list) {
        if (!Number.isInteger(f?.id)) continue;
        if (mode !== 'ALL' || !all) await ask({ type: 'fetch-done', id: f.id, result: { reason: 'NOT_ALL_CHATS' } });
        else await fetchOne(f).catch(() => ask({ type: 'fetch-done', id: f.id, result: { reason: 'FAILED' } }));
      }
    } finally {
      fetching = false;
    }
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    const d = e.data;
    if (!d || typeof d !== 'object' || d.__tfwa !== channel || d.dir !== 'up' || typeof d.t !== 'string') return;
    onAdapter(d);
  });

  function startHistory(req) {
    const from = Number(req?.from);
    const to = Number(req?.to);
    const job = String(req?.job || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) || 'history';
    if (mode !== 'ALL') {
      chrome.storage.local.set({ history_progress: { job, finished: true, error: 'NOT_ALL_CHATS', at: new Date().toISOString() } });
      return;
    }
    toAdapter('history', { job, source: 'history', from, to });
  }

  copyButton.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(lastReport); copyButton.textContent = 'Copied'; } catch { copyButton.textContent = 'Select the text and copy it'; }
    setTimeout(() => { copyButton.textContent = 'Copy report'; }, 2000);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.diagnose) {
      diagnosing = changes.diagnose.newValue === true;
      lastReport = '';
      if (!diagnosing) { forget(); sync.paused = paused; sync.closeChat(paused ? 'PAUSED' : 'IDLE'); }
      updateMode();
      look();
    }
    if (changes.session) refreshSignIn();
    if (changes.config) {
      config = changes.config.newValue || null;
      // the switches apply at once, without reloading WhatsApp Web
      if (all) { all.createLeads = config?.create_leads === true; all.grantMinutes = config?.grant_minutes || 30; }
      updateMode();
    }
    if (changes.history_request?.newValue) startHistory(changes.history_request.newValue);
    if (changes.history_stop?.newValue) toAdapter('stop');
    if (changes.paused) {
      paused = changes.paused.newValue === true;
      if (paused) all?.pause(); else { forget(); sync.paused = false; if (mode === 'ALL') all?.resume(); }
      look();
    }
  });

  (async () => {
    const started = await ask({ type: 'tab-start' }); // before any request of this page
    config = started?.config || (await chrome.storage.local.get('config')).config || null;
    const saved = await chrome.storage.local.get(['paused', 'diagnose']);
    paused = saved.paused === true;
    diagnosing = saved.diagnose === true;
    document.documentElement.appendChild(host);
    await refreshSignIn();
    setInterval(() => { if (!broken || diagnosing) look(); }, 5000);
    setInterval(reconcile, RECONCILE_MS);
    sayHello();
    setInterval(() => {
      if (!adapter) sayHello(); // the adapter may have loaded after this script
      updateMode(); // falls back to the open chat if the adapter went quiet
      if (mode === 'ALL') chrome.storage.local.set({ all_seen_until: Date.now() });
    }, 15000);
    setInterval(() => ask({ type: 'refresh-config' }), 10 * 60000); // the switch may change
    setInterval(pollFetches, 20000);
  })();

  const retry = () => { sync.retryNow(); all?.retryNow(); };
  window.addEventListener('online', retry);
  window.addEventListener('focus', () => { retry(); reconcile(); pollFetches(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { retry(); reconcile(); pollFetches(); } });
}());
