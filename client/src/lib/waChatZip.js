/**
 * Reading a WhatsApp chat export in the browser.
 *
 * WhatsApp's "Export chat" gives a .txt (without media) or a .zip (with
 * media: the chat text plus photos, voice notes and documents). Only the chat
 * text is ever sent to TaskFlow: a .zip is opened here, its first .txt is
 * read, and nothing else in it is touched. The zip is read in slices (its
 * directory at the end, then the one entry), so a large export with media is
 * never loaded whole.
 *
 * Limits: at most 2,000 entries in the zip, and at most 5 MB of chat text.
 */

export const MAX_CHAT_BYTES = 5 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 2000;

export class ChatFileError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const TOO_BIG = 'This chat file is larger than 5 MB. Export the chat again without media, or export a shorter part.';

const u16 = (v, at) => v.getUint16(at, true);
const u32 = (v, at) => v.getUint32(at, true);
const view = async (blob, start, end) => new DataView(await blob.slice(start, end).arrayBuffer());

/** Whether the first bytes say "zip" (PK\x03\x04). */
export async function looksLikeZip(blob) {
  if (!blob || blob.size < 4) return false;
  const v = await view(blob, 0, 4);
  return u32(v, 0) === 0x04034b50;
}

/** The zip's entries from its central directory: name, method, sizes, where its data starts. */
export async function zipEntries(blob) {
  if (!blob || blob.size < 22) throw new ChatFileError('NOT_ZIP', 'This is not a WhatsApp chat export. Export the chat again from WhatsApp.');
  const tailStart = Math.max(0, blob.size - 65557);
  const tail = await view(blob, tailStart, blob.size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i -= 1) {
    if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ChatFileError('NOT_ZIP', 'This .zip cannot be opened. Export the chat again from WhatsApp.');
  const count = u16(tail, eocd + 10);
  const cdSize = u32(tail, eocd + 12);
  const cdOffset = u32(tail, eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new ChatFileError('TOO_BIG', 'This .zip is too large to open here. Export the chat again without media.');
  }
  if (count > MAX_ZIP_ENTRIES) {
    throw new ChatFileError('TOO_MANY', `This .zip holds more than ${MAX_ZIP_ENTRIES.toLocaleString('en-IN')} files. Export the chat again without media.`);
  }
  if (cdOffset + cdSize > blob.size) throw new ChatFileError('NOT_ZIP', 'This .zip is incomplete. Share or download it again.');
  const cd = await view(blob, cdOffset, cdOffset + cdSize);
  const names = new TextDecoder('utf-8');
  const out = [];
  let p = 0;
  for (let i = 0; i < count; i += 1) {
    if (p + 46 > cd.byteLength || u32(cd, p) !== 0x02014b50) throw new ChatFileError('NOT_ZIP', 'This .zip cannot be opened. Export the chat again from WhatsApp.');
    const nameLen = u16(cd, p + 28);
    const extraLen = u16(cd, p + 30);
    const commentLen = u16(cd, p + 32);
    const name = names.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    out.push({
      name,
      flags: u16(cd, p + 8),
      method: u16(cd, p + 10),
      compressedSize: u32(cd, p + 20),
      size: u32(cd, p + 24),
      localOffset: u32(cd, p + 42),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** The entry that holds the chat: the first .txt that is not a folder or a macOS leftover. */
export function chatEntry(entries) {
  return entries.find((e) => /\.txt$/i.test(e.name) && !e.name.endsWith('/') && !/(^|\/)__MACOSX\//.test(e.name) && !/(^|\/)\._/.test(e.name)) || null;
}

/** Reads a stream into bytes, stopping as soon as it passes `limit`. */
async function readLimited(stream, limit) {
  const reader = stream.getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      try { await reader.cancel(); } catch { /* already closed */ }
      throw new ChatFileError('TOO_BIG', TOO_BIG);
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { bytes.set(part, at); at += part.byteLength; }
  return bytes;
}

const decodeText = (bytes) => new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');

/** The chat text inside a WhatsApp .zip export, and the name of the file it came from. */
export async function readZipChat(blob) {
  const entries = await zipEntries(blob);
  const entry = chatEntry(entries);
  if (!entry) throw new ChatFileError('NO_TEXT', 'This .zip has no chat text in it. Export the chat again from WhatsApp.');
  if (entry.flags & 1) throw new ChatFileError('LOCKED', 'This .zip is protected with a password. Export the chat again from WhatsApp.');
  if (entry.size > MAX_CHAT_BYTES) throw new ChatFileError('TOO_BIG', TOO_BIG);
  const local = await view(blob, entry.localOffset, entry.localOffset + 30);
  if (u32(local, 0) !== 0x04034b50) throw new ChatFileError('NOT_ZIP', 'This .zip cannot be opened. Export the chat again from WhatsApp.');
  const start = entry.localOffset + 30 + u16(local, 26) + u16(local, 28);
  const data = blob.slice(start, start + entry.compressedSize);
  let bytes;
  if (entry.method === 0) {
    bytes = await readLimited(data.stream(), MAX_CHAT_BYTES);
  } else if (entry.method === 8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new ChatFileError('NO_UNZIP', 'This browser cannot open a .zip. Open the zip on the phone and share the .txt inside it, or use a newer browser.');
    }
    try {
      bytes = await readLimited(data.stream().pipeThrough(new DecompressionStream('deflate-raw')), MAX_CHAT_BYTES);
    } catch (err) {
      if (err instanceof ChatFileError) throw err;
      throw new ChatFileError('NOT_ZIP', 'This .zip is damaged. Share or download it again.');
    }
  } else {
    throw new ChatFileError('NOT_ZIP', 'This .zip is packed in a way TaskFlow cannot open. Open it on the phone and share the .txt inside it.');
  }
  return { text: decodeText(bytes), entryName: entry.name };
}

/**
 * The chat text of a file someone chose or shared: a .txt as it is, a .zip
 * opened here. Throws a ChatFileError with what to do next.
 */
export async function readChatFile(file) {
  if (!file || !file.size) throw new ChatFileError('EMPTY', 'The chat file is empty. Export the chat again from WhatsApp.');
  const name = String(file.name || 'chat.txt');
  if (/\.zip$/i.test(name) || /zip/i.test(file.type || '') || (await looksLikeZip(file))) {
    const { text } = await readZipChat(file);
    return { text, fileName: name };
  }
  if (file.size > MAX_CHAT_BYTES) throw new ChatFileError('TOO_BIG', TOO_BIG);
  const text = decodeText(new Uint8Array(await file.arrayBuffer()));
  return { text, fileName: name };
}
