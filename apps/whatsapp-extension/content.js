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
    const text = REASONS[state?.reason] || LABELS[name] || name;
    label.textContent = `TaskFlow: ${text}`;
    host.setAttribute('data-state', name);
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

  let paused = false;
  let diagnosing = false;
  let lastReport = '';
  let signedIn = false;
  let broken = false;
  const health = new T.Health(store, { version: chrome.runtime.getManifest?.().version || null });
  const book = new T.NameBook(store);
  let sync = null;
  sync = new T.ChatSync({
    transport,
    cache: new T.SyncedCache(store),
    onState: (state) => { show(state); health.onState(state, sync); },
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
    if (diagnosing || broken) return;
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
    if (paused) sync.pause();
    else { forget(); sync.paused = false; look(); }
    show(sync.state);
  });

  async function refreshSignIn() {
    const status = await ask({ type: 'status' });
    const was = signedIn;
    signedIn = Boolean(status?.signedIn);
    await book.use(signedIn ? status?.number?.id : null);
    if (signedIn !== was) forget();
    look();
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
      look();
    }
    if (changes.session) refreshSignIn();
    if (changes.paused) { paused = changes.paused.newValue === true; if (!paused) { forget(); sync.paused = false; } look(); }
  });

  (async () => {
    await ask({ type: 'tab-start' }); // before any request of this page
    const saved = await chrome.storage.local.get(['paused', 'diagnose']);
    paused = saved.paused === true;
    diagnosing = saved.diagnose === true;
    document.documentElement.appendChild(host);
    await refreshSignIn();
    setInterval(() => { if (!broken || diagnosing) look(); }, 5000);
    setInterval(reconcile, RECONCILE_MS);
  })();

  window.addEventListener('online', () => sync.retryNow());
  window.addEventListener('focus', () => { sync.retryNow(); reconcile(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { sync.retryNow(); reconcile(); } });
}());
