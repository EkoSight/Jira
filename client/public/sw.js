/* TaskFlow service worker — app shell caching + offline reads. */
// bumped to clear payroll copies cached by earlier versions, then for the new icons and branding,
// then so no copy of call data from before the calling screens is kept, then so
// the one shared copy of everyone's reads (which the next person on the same
// browser could be shown offline) is dropped
const VERSION = 'taskflow-v5';
const SHELL_CACHE = `${VERSION}-shell`;
// Offline copies of API reads are kept per sign-in: each sign-in token gets its
// own cache, named from a hash of the token, so one person is never shown
// another's copy. Signing in or out deletes them all (src/lib/offline.js).
const DATA_PREFIX = `${VERSION}-data-`;
// a recording shared to TaskFlow from the phone waits here for "Which call is this?"
// (the same names as src/lib/sharedFiles.js)
const SHARE_CACHE = 'taskflow-shared-recordings';
const sharedKey = (id) => `/__shared/recording/${encodeURIComponent(id)}`;
// a WhatsApp chat file shared to TaskFlow waits here for "Which lead is this chat with?",
// at most an hour (the same names as src/lib/sharedFiles.js)
const CHAT_SHARE_CACHE = 'taskflow-shared-chats';
const chatKey = (id) => `/__shared/chat/${encodeURIComponent(id)}`;
const CHAT_HOLD_MS = 60 * 60 * 1000;

const SHELL_ASSETS = ['/', '/index.html', '/manifest.webmanifest', '/brand/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => undefined)),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION) && k !== SHARE_CACHE && k !== CHAT_SHARE_CACHE).map((k) => caches.delete(k))))
      .then(() => dropOldChats())
      .then(() => self.clients.claim()),
  );
});

/** Held chat files older than an hour are removed. */
async function dropOldChats(keepNone = false) {
  try {
    const cache = await caches.open(CHAT_SHARE_CACHE);
    for (const key of await cache.keys()) {
      const res = keepNone ? null : await cache.match(key);
      const at = Number(res?.headers.get('X-Shared-At'));
      if (keepNone || !(at > 0) || Date.now() - at > CHAT_HOLD_MS) await cache.delete(key);
    }
  } catch { /* storage may be unavailable */ }
}

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
  // signing in or out: every offline copy of API reads goes, then the page is told
  if (event.data === 'clear-data') {
    event.waitUntil(
      caches.keys()
        .then((keys) => Promise.all(keys.filter((k) => /-data(-|$)/.test(k)).map((k) => caches.delete(k))))
        .then(() => event.source?.postMessage('data-cleared')),
    );
  }
});

const isApiRequest = (url) => url.pathname.includes('/api/');

/**
 * The most private reads are never kept on the device at all: private notes,
 * to-dos and the notebook, reminder preferences and My reminders. Everything
 * else is kept only in this sign-in's own cache (so, for example, the app can
 * still open offline with the person's own details).
 */
const PERSONAL = /\/api\/[^/]+\/(notes|todos|reminders|workspace\/reminders)(\/|$)/;

/** The cache for this request's sign-in, or null when it has none (never cached). */
async function dataCacheFor(request) {
  const auth = request.headers.get('Authorization');
  if (!auth) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(auth));
  const hex = [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${DATA_PREFIX}${hex}`;
}

/**
 * A recording shared from the phone (the manifest's share target): kept for a
 * moment, then the "Which call is this?" page opens. Nothing is sent to the
 * server until the person picks the call there.
 */
async function receiveShare(request) {
  let id = 'none';
  try {
    const form = await request.formData();
    const file = form.getAll('recording').find((f) => f && typeof f === 'object' && f.size > 0);
    const chat = file ? null : form.getAll('chat').find((f) => f && typeof f === 'object' && f.size > 0);
    if (chat) return await holdChat(chat);
    if (file) {
      id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const cache = await caches.open(SHARE_CACHE);
      // only the latest share is kept
      for (const key of await cache.keys()) await cache.delete(key);
      await cache.put(new Request(sharedKey(id)), new Response(file, {
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name || 'recording'),
          'X-Last-Modified': String(file.lastModified || ''),
        },
      }));
    }
  } catch {
    id = 'none';
  }
  return Response.redirect(`/sales/share-recording?shared=${id}`, 303);
}

/**
 * A WhatsApp chat file (.txt, or a .zip with media) shared from the phone:
 * held here, never sent, until the person picks the lead on "Which lead is
 * this chat with?". Only the latest one is kept, for at most an hour.
 */
async function holdChat(file) {
  let id = 'none';
  try {
    id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    await dropOldChats(true);
    const cache = await caches.open(CHAT_SHARE_CACHE);
    await cache.put(new Request(chatKey(id)), new Response(file, {
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name || 'chat.txt'),
        'X-Shared-At': String(Date.now()),
      },
    }));
  } catch {
    id = 'none';
  }
  return Response.redirect(`/sales/share-chat?shared=${id}`, 303);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share-recording') {
    event.respondWith(receiveShare(request));
    return;
  }
  if (request.method !== 'GET') return;

  if (url.origin !== self.location.origin) return;
  // public pages (enquiry forms, the privacy notice) and short-lived links to call
  // recordings and the Android app: never kept on a device
  if (/\/api\/[^/]+\/s\//.test(url.pathname)) return;
  // calls on company phones: what is going on now, recordings and phone settings are
  // always fresh, and never kept by the offline copy
  if (/\/api\/[^/]+\/(sales\/calls|sales\/calling|device)(\/|$)/.test(url.pathname)) return;
  // email marketing's public pages and tracking (unsubscribe, forms, opens,
  // clicks) are for recipients: never cached on a colleague's device
  if (/\/api\/[^/]+\/m\//.test(url.pathname)) return;
  // pay estimates are never kept on a device, and never shown from an old copy
  if (/\/api\/[^/]+\/payroll(\/|$)/.test(url.pathname)) return;
  // the company library is never kept on a device either: who can see a space,
  // a folder or a document changes, and an old copy must never show it again
  if (/\/api\/[^/]+\/library(\/|$)/.test(url.pathname)) return;
  // profile photos (and the private originals) are never kept by the offline copy:
  // a deleted photo must not linger on a shared device
  if (/\/api\/[^/]+\/photos(\/|$)/.test(url.pathname)) return;
  // personal reads: always fresh, never kept
  if (PERSONAL.test(url.pathname)) return;

  // API: network first, fall back to the last good response so the board still
  // renders something useful when the phone drops off the network — from this
  // sign-in's own cache only.
  if (isApiRequest(url)) {
    event.respondWith((async () => {
      const name = await dataCacheFor(request);
      return fetch(request)
        .then((response) => {
          if (response.ok && name) {
            const copy = response.clone();
            caches.open(name).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = name ? await (await caches.open(name)).match(request) : null;
          if (cached) {
            const headers = new Headers(cached.headers);
            headers.set('X-Taskflow-Offline', 'true');
            return new Response(await cached.blob(), { status: 200, headers });
          }
          return new Response(JSON.stringify({ error: 'You are offline' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        });
    })());
    return;
  }

  // Navigations: serve the cached shell when offline so the PWA opens.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/index.html').then((r) => r || caches.match('/'))),
    );
    return;
  }

  // Static assets: cache first, refresh in the background.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
