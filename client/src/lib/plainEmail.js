/**
 * Normal emails and campaign attachments on screen: file sizes, the checks a
 * file must pass before it is uploaded (the server checks again, and also
 * looks inside the file), the links in a normal email, and the small
 * formatting buttons of the editor.
 */

export const DEFAULT_LIMITS = {
  max_files: 5,
  max_bytes: 5 * 1024 * 1024,
  accept: '.pdf,.doc,.docx,.xls,.xlsx,.pptx,.csv,.txt,.jpg,.jpeg,.png,.gif',
};

/** "820 KB", "1.4 MB". */
export function fileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const KIND = {
  pdf: 'PDF', doc: 'Word', docx: 'Word', xls: 'Excel', xlsx: 'Excel', pptx: 'PowerPoint', csv: 'CSV', txt: 'Text',
  jpg: 'Picture', jpeg: 'Picture', png: 'Picture', gif: 'Picture',
};
/** "PDF", "Excel", from a file name. */
export const fileKind = (name) => KIND[(String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1]] || 'File';

/**
 * Why this file cannot be added, or null. `existing` is the campaign's files
 * plus any already picked in this go.
 */
export function attachmentProblem(file, existing = [], limits = DEFAULT_LIMITS) {
  const ext = (String(file?.name || '').toLowerCase().match(/\.([a-z0-9]{1,8})$/) || [])[1];
  const allowed = String(limits.accept || DEFAULT_LIMITS.accept).split(',').map((e) => e.trim().replace(/^\./, ''));
  if (!ext || !allowed.includes(ext)) return `${file?.name || 'This file'}: attach a PDF, Word, Excel, PowerPoint (.pptx), CSV, text file or a picture (JPG, PNG, GIF)`;
  if (!file.size) return `${file.name} is empty`;
  if (existing.length >= limits.max_files) return `A campaign can have up to ${limits.max_files} attachments`;
  const used = existing.reduce((n, f) => n + (Number(f.size) || 0), 0);
  if (used + file.size > limits.max_bytes) {
    return `${file.name} (${fileSize(file.size)}) would take the attachments over ${fileSize(limits.max_bytes)} together. Make it smaller, or put it on the website and link to it.`;
  }
  return null;
}

/** Every web address a normal email links to: [words](link) and addresses typed on their own. */
export function plainLinks(body) {
  const found = new Set();
  const text = String(body || '');
  for (const m of text.matchAll(/\[[^\]]+\]\((https?:\/\/[^)\s]+)\)/g)) found.add(m[1]);
  const rest = text.replace(/\[[^\]]+\]\([^)\s]+\)/g, ' ');
  for (const m of rest.matchAll(/(^|[^[(\w"'=/])(https?:\/\/[^\s<>"()[\]]+[^\s<>"()[\].,;:!?'])/gm)) found.add(m[2]);
  return [...found];
}

/**
 * Wraps the selected words (or puts the placeholder) in the given marks.
 * Returns { text, start, end }: the new text and what to select afterwards.
 */
export function wrapSelection(text, start, end, before, after = before, placeholder = '') {
  const value = String(text || '');
  const chosen = value.slice(start, end) || placeholder;
  const next = `${value.slice(0, start)}${before}${chosen}${after}${value.slice(end)}`;
  return { text: next, start: start + before.length, end: start + before.length + chosen.length };
}

/** Starts each selected line (or the current one) with "- ", for a list. */
export function listLines(text, start, end) {
  const value = String(text || '');
  const from = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const toBreak = value.indexOf('\n', end);
  const to = toBreak === -1 ? value.length : toBreak;
  const lines = value.slice(from, to).split('\n').map((l) => (/^\s*[-•]\s+/.test(l) || !l.trim() ? l : `- ${l}`));
  const block = lines.join('\n');
  return { text: `${value.slice(0, from)}${block}${value.slice(to)}`, start: from, end: from + block.length };
}

/** Puts text in at the cursor. */
export function insertAt(text, start, end, insert) {
  const value = String(text || '');
  return { text: `${value.slice(0, start)}${insert}${value.slice(end)}`, start: start + insert.length, end: start + insert.length };
}
