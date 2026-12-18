/*
 * TaskFlow for WhatsApp Web: reading one message row, with no DOM.
 *
 * selectors.js turns each rendered message into a plain descriptor
 *   { dataId, direction, prePlainText, text, media: { kind, fileName } | null, deleted, edited }
 * and this file decides, strictly, what it is. Anything it cannot read for
 * sure is skipped, never guessed: an id in any other shape (@lid, groups,
 * broadcasts, channels, albums, a new format), a time it cannot read, or a
 * bare id (WhatsApp Web since December 2026) without a known chat or side.
 *
 * A plain script (content scripts cannot be modules); it puts its functions
 * on globalThis.TFWA so the other scripts, and the tests, can use them.
 */
(function setup(root) {
  const TFWA = root.TFWA || (root.TFWA = {});

  // the only id shape accepted: a one-to-one chat with a phone number
  const DATA_ID = /^(true|false)_(\d{8,15})@c\.us_([A-Za-z0-9]{8,64})$/;
  // ids that show the open chat is not one-to-one with a phone number
  const NOT_ONE_TO_ONE = /@(g\.us|broadcast|newsletter|lid)(?![a-z.])/;
  // what WhatsApp Web shows since late 2026: the message's own id only, no number (sent as web:<chat>:<id>)
  const BARE_ID = /^[A-Za-z0-9]{8,64}$/;

  /**
   * The shape of a row's id, for the diagnose report: OLD (number inside),
   * BARE (message id only), ALBUM (a group of photos), NOT_ONE_TO_ONE, OTHER.
   * Never the id itself.
   */
  function idShape(raw) {
    const v = String(raw || '');
    if (!v) return 'NONE';
    if (DATA_ID.test(v)) return 'OLD';
    if (NOT_ONE_TO_ONE.test(v)) return 'NOT_ONE_TO_ONE';
    if (/^album-/.test(v)) return 'ALBUM';
    if (BARE_ID.test(v)) return 'BARE';
    return 'OTHER';
  }

  /** { direction, number, id, raw } or null. */
  function parseDataId(raw) {
    const m = DATA_ID.exec(String(raw || ''));
    if (!m) return null;
    return { direction: m[1] === 'true' ? 'OUTBOUND' : 'INBOUND', number: m[2], id: m[3], raw: m[0] };
  }

  /**
   * The order of day, month and year in this browser's dates, from Intl, so
   * "05/06/2026" is read the way WhatsApp Web wrote it. null if unknown.
   */
  function dateOrder(locale) {
    try {
      const parts = new Intl.DateTimeFormat(locale || undefined, { year: 'numeric', month: '2-digit', day: '2-digit' })
        .formatToParts(new Date(2026, 11, 17));
      const order = parts.filter((p) => ['day', 'month', 'year'].includes(p.type)).map((p) => p.type[0]).join('');
      return ['dmy', 'mdy', 'ymd'].includes(order) ? order : null;
    } catch {
      return null;
    }
  }

  /**
   * "[10:32 am, 17/12/2026] Asha: " → { at: Date, sender }. Times are the
   * browser's local time (WhatsApp Web shows them so). null when any part is
   * unsure: an unknown am/pm word, an impossible date, or a day/month order
   * that cannot be told apart.
   */
  function parsePrePlainText(value, { order = null, now = new Date() } = {}) {
    const m = /^\[([^,\]]+),\s*([^\]]+)\]\s*(.*)$/.exec(String(value || '').trim());
    if (!m) return null;
    m[3] = m[3].replace(/:\s*$/, '');
    const time = /^(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([^\d\s]+\.?\s*[^\d\s]*)?$/i.exec(m[1].trim().replace(/\u202f|\u00a0/g, ' '));
    if (!time) return null;
    let hour = Number(time[1]);
    const minute = Number(time[2]);
    const marker = (time[4] || '').toLowerCase().replace(/[.\s]/g, '');
    if (marker) {
      if (marker === 'am') { if (hour === 12) hour = 0; } else if (marker === 'pm') { if (hour !== 12) hour += 12; } else return null;
      if (Number(time[1]) < 1 || Number(time[1]) > 12) return null;
    }
    if (hour > 23 || minute > 59) return null;
    const d = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/.exec(m[2].trim());
    if (!d) return null;
    const a = Number(d[1]);
    const b = Number(d[2]);
    const c = Number(d[3]);
    let year;
    let month;
    let day;
    if (d[1].length === 4) { year = a; month = b; day = c; } else {
      year = d[3].length === 2 ? 2000 + c : c;
      if (d[3].length !== 2 && d[3].length !== 4) return null;
      if (a > 12 && b <= 12) { day = a; month = b; } else if (b > 12 && a <= 12) { month = a; day = b; } else if (a <= 12 && b <= 12) {
        if (a === b) { day = a; month = b; } else if (order === 'dmy') { day = a; month = b; } else if (order === 'mdy') { month = a; day = b; } else return null;
      } else return null;
    }
    const at = new Date(year, month - 1, day, hour, minute);
    if (at.getFullYear() !== year || at.getMonth() !== month - 1 || at.getDate() !== day) return null;
    if (at.getTime() > now.getTime() + 86400000) return null;
    return { at, sender: m[3] };
  }

  const KINDS = ['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO', 'STICKER', 'MEDIA', 'CONTACT', 'LOCATION', 'OTHER'];

  /**
   * A descriptor → an item to send, or { skip: reason }. `chat` is the number
   * the open chat was identified as; a row from any other number is refused.
   */
  function readRow(desc, { chat = null, order = null, now = new Date(), live = false } = {}) {
    const raw = String(desc?.dataId || '');
    let id = parseDataId(raw);
    if (id) {
      if (chat && id.number !== chat) return { skip: 'OTHER_CHAT', number: id.number };
    } else if (NOT_ONE_TO_ONE.test(raw)) return { skip: 'NOT_ONE_TO_ONE' };
    else if (BARE_ID.test(raw)) {
      // WhatsApp Web since December 2026: the id holds no number, so the chat is
      // the one read off the page, and the side the one read off the bubble
      if (!chat) return { skip: 'NO_CHAT' };
      if (desc.direction !== 'INBOUND' && desc.direction !== 'OUTBOUND') return { skip: 'NO_DIRECTION' };
      id = { direction: desc.direction, number: chat, id: raw, raw: `web:${chat}:${raw}` };
    } else return { skip: 'UNKNOWN_ID' };
    const when = parsePrePlainText(desc.prePlainText, { order, now });
    if (!when) return { skip: 'NO_TIME' };
    const text = typeof desc.text === 'string' ? desc.text.trim() : '';
    const media = desc.media && KINDS.includes(desc.media.kind) ? desc.media : null;
    return {
      item: {
        providerId: id.raw,
        chatNumber: id.number,
        direction: id.direction,
        kind: desc.deleted ? 'TEXT' : media ? media.kind : 'TEXT',
        body: desc.deleted ? null : (text || null),
        fileName: media?.fileName ? String(media.fileName).slice(0, 200) : null,
        sentAt: when.at.toISOString(),
        live: live === true && Math.abs(now.getTime() - when.at.getTime()) <= 5 * 60000,
        deleted: desc.deleted === true,
        edited: desc.edited === true,
      },
    };
  }

  /**
   * Which chat is open, from its rows: the one number every readable row
   * names. null (and why) when there is none, more than one, or a sign of a
   * group, broadcast or channel. Nothing is sent for an unidentified chat.
   */
  function identifyChat(descs) {
    const numbers = new Set();
    for (const d of descs) {
      const raw = String(d?.dataId || '');
      if (NOT_ONE_TO_ONE.test(raw)) return { number: null, reason: 'NOT_ONE_TO_ONE' };
      const id = parseDataId(raw);
      if (id) numbers.add(id.number);
    }
    if (numbers.size === 0) return { number: null, reason: 'NO_READABLE_ROWS' };
    if (numbers.size > 1) return { number: null, reason: 'MIXED_NUMBERS' };
    return { number: [...numbers][0], reason: null };
  }

  Object.assign(TFWA, { DATA_ID, BARE_ID, idShape, parseDataId, dateOrder, parsePrePlainText, readRow, identifyChat });
}(globalThis));
