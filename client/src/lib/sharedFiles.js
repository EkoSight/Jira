/**
 * A recording shared to TaskFlow from the phone (the installed app is a
 * share target). The service worker keeps the file for a moment, under these
 * names, so the "Which call is this?" page can read it; public/sw.js uses the
 * same names (it cannot import this file).
 */
export const SHARE_CACHE = 'taskflow-shared-recordings';
export const sharedKey = (id) => `/__shared/recording/${encodeURIComponent(id)}`;

/** The shared file, or null when it is gone (already attached, or the phone cleared it). */
export async function readShared(id) {
  if (!id || typeof caches === 'undefined') return null;
  const cache = await caches.open(SHARE_CACHE);
  const res = await cache.match(sharedKey(id));
  if (!res) return null;
  const blob = await res.blob();
  const name = decodeURIComponent(res.headers.get('X-File-Name') || 'recording');
  const lastModified = Number(res.headers.get('X-Last-Modified')) || null;
  return { file: new File([blob], name, { type: blob.type, lastModified: lastModified || Date.now() }), lastModified };
}

/** Forgets the shared file: once attached, or when the person cancels. */
export async function dropShared(id) {
  if (!id || typeof caches === 'undefined') return;
  const cache = await caches.open(SHARE_CACHE);
  await cache.delete(sharedKey(id));
}

/**
 * A WhatsApp chat file shared to TaskFlow (the same share target, its "chat"
 * field) waits here for "Which lead is this chat with?". It never reaches the
 * server before the person confirms; it is removed on confirm, on cancel, on
 * sign-out and after an hour. public/sw.js uses the same names.
 */
export const CHAT_SHARE_CACHE = 'taskflow-shared-chats';
export const chatKey = (id) => `/__shared/chat/${encodeURIComponent(id)}`;
export const CHAT_HOLD_MS = 60 * 60 * 1000;

/** Whether a held chat file is past its hour (pure; `sharedAt` in ms). */
export const chatExpired = (sharedAt, now = Date.now()) => !(Number(sharedAt) > 0) || now - Number(sharedAt) > CHAT_HOLD_MS || Number(sharedAt) > now + 60_000;

/** The held chat file, or null when it is gone or older than an hour (then it is removed). */
export async function readSharedChat(id) {
  if (!id || typeof caches === 'undefined') return null;
  const cache = await caches.open(CHAT_SHARE_CACHE);
  const res = await cache.match(chatKey(id));
  if (!res) return null;
  if (chatExpired(res.headers.get('X-Shared-At'))) {
    await cache.delete(chatKey(id));
    return null;
  }
  const blob = await res.blob();
  const name = decodeURIComponent(res.headers.get('X-File-Name') || 'chat.txt');
  return { file: new File([blob], name, { type: blob.type }) };
}

/** Forgets the held chat file. */
export async function dropSharedChat(id) {
  if (!id || typeof caches === 'undefined') return;
  const cache = await caches.open(CHAT_SHARE_CACHE);
  await cache.delete(chatKey(id));
}

/** Forgets every held chat file (signing in or out). */
export async function dropAllSharedChats() {
  try {
    if (typeof caches !== 'undefined') await caches.delete(CHAT_SHARE_CACHE);
  } catch { /* storage may be unavailable */ }
}
