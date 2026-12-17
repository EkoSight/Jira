/*
 * TaskFlow for WhatsApp Web: every place this extension touches WhatsApp
 * Web's page, in one file. It only reads elements that are already rendered:
 * it never clicks, types, scrolls, opens a chat, or calls WhatsApp's own code.
 *
 * WhatsApp changes its page from time to time. If the parts below cannot be
 * found, selfCheck() says so and the extension stops ("needs update") rather
 * than guess.
 */
(function setup(root) {
  const TFWA = root.TFWA || (root.TFWA = {});

  // raised whenever what this file reads changes, and shown in the diagnose report
  const SELECTORS_VERSION = 2;

  const SEL = {
    app: '#app',
    chatList: '#pane-side',
    pane: '#main',
    header: '#main header',
    headerTitle: '[data-testid="conversation-info-header-chat-title"], span[dir="auto"][title], span[title]',
    list: '#main [role="application"], #main [data-tab="8"]',
    message: '#main [data-id]',
    copyable: '.copyable-text[data-pre-plain-text]',
    text: 'span.selectable-text, [data-testid="selectable-text"]',
    deleted: '[data-icon="recalled"], [data-icon="recalled-in"], [data-icon="recalled-out"]',
    edited: '[data-testid="msg-edited"], [aria-label="Edited"]',
    // which side a message is on: WhatsApp Web's bubble classes, else the ticks only sent messages carry
    out: '.message-out',
    in: '.message-in',
    outTicks: '[data-icon="msg-check"], [data-icon="msg-dblcheck"], [data-icon="msg-time"], [data-icon="msg-check-light"], [data-icon="msg-dblcheck-light"]',
    // parts of the page that are never read for the contact's number
    notPanel: '#main, #pane-side',
    media: {
      AUDIO: '[data-icon="audio-play"], [data-icon="ptt-play"], [data-icon="audio-download"], [data-icon="ptt-status"]',
      VIDEO: '[data-icon="media-play"], [data-icon="video-pip"], video',
      DOCUMENT: '[data-icon="document-generic"], [data-icon^="document-"], [data-icon="audio-file"]',
      STICKER: '[data-testid="sticker"], img[alt="sticker" i]',
      LOCATION: '[data-icon="location"], a[href*="maps.google"]',
      CONTACT: '[data-icon="vcard"], [data-testid="vcard-msg"]',
      IMAGE: 'img[src^="blob:"], [data-testid="image-thumb"]',
    },
  };

  /**
   * What is on the page: OK with a chat open, NO_CHAT (the chat list without
   * an open chat, or still loading), or BROKEN when a chat pane is there but
   * its header or message list cannot be found.
   */
  function selfCheck(doc = document) {
    if (!doc.querySelector(SEL.app)) return { ok: false, state: 'LOADING' };
    const pane = doc.querySelector(SEL.pane);
    if (!pane) return { ok: false, state: doc.querySelector(SEL.chatList) ? 'NO_CHAT' : 'LOADING' };
    if (!doc.querySelector(SEL.header) || !doc.querySelector(SEL.list)) return { ok: false, state: 'BROKEN' };
    return { ok: true, state: 'OK' };
  }

  // text with emoji (WhatsApp draws them as images with the emoji as alt)
  function textOf(el) {
    if (!el) return '';
    let out = '';
    for (const node of el.childNodes) {
      if (node.nodeType === 3) out += node.nodeValue;
      else if (node.nodeType === 1) {
        if (node.tagName === 'IMG') out += node.getAttribute('alt') || '';
        else if (node.tagName === 'BR') out += '\n';
        else out += textOf(node);
      }
    }
    return out;
  }

  function mediaOf(el) {
    for (const [kind, sel] of Object.entries(SEL.media)) {
      if (el.querySelector(sel)) {
        let fileName = null;
        if (kind === 'DOCUMENT') {
          const t = el.querySelector('[title]');
          fileName = t ? t.getAttribute('title') : null;
        }
        return { kind, fileName };
      }
    }
    return null;
  }

  const within = (el, sel) => Boolean(el.matches?.(sel) || el.querySelector(sel) || el.closest(sel));

  /**
   * Which side a message is on, or null when unsure: the bubble's class (one
   * side only), else the ticks that only sent messages carry. No ticks do not
   * mean "received": that stays null.
   */
  function directionOf(el) {
    const out = within(el, SEL.out);
    const inn = within(el, SEL.in);
    if (out && !inn) return { direction: 'OUTBOUND', via: 'CLASS' };
    if (inn && !out) return { direction: 'INBOUND', via: 'CLASS' };
    if (!out && !inn && el.querySelector(SEL.outTicks)) return { direction: 'OUTBOUND', via: 'TICKS' };
    return { direction: null, via: null };
  }

  /** One rendered message → a plain descriptor for rows.js. */
  function describe(el) {
    const copy = el.querySelector(SEL.copyable);
    const textEl = copy ? copy.querySelector(SEL.text) : null;
    const side = directionOf(el);
    return {
      direction: side.direction,
      directionVia: side.via,
      dataId: el.getAttribute('data-id'),
      prePlainText: copy ? copy.getAttribute('data-pre-plain-text') : null,
      text: textEl ? textOf(textEl) : '',
      media: mediaOf(el),
      deleted: Boolean(el.querySelector(SEL.deleted)),
      edited: Boolean(el.querySelector(SEL.edited)),
    };
  }

  /** The messages rendered in the open chat, oldest first (as WhatsApp lays them out). */
  function messageElements(doc = document) {
    // only the outermost element with a data-id is a message; inner ones are parts of it
    return [...doc.querySelectorAll(SEL.message)].filter((el) => !el.parentElement?.closest('[data-id]'));
  }

  const readMessages = (doc = document) => messageElements(doc).map(describe);

  /** The element whose changes mean "new rows" (the message list), or null. */
  const listElement = (doc = document) => doc.querySelector(SEL.list);

  /** The element whose changes mean "another chat" (the chat pane's header). */
  const headerElement = (doc = document) => doc.querySelector(SEL.header);

  /** The open chat's name as its header shows it (not its "online" or "typing…" line), to notice a switch. */
  function headerKey(doc = document) {
    const header = headerElement(doc);
    const title = header ? header.querySelector(SEL.headerTitle) : null;
    if (!title) return null;
    return (title.getAttribute('title') || title.textContent || '').trim().slice(0, 200) || null;
  }

  // ---------------------------------------------------------------- the number the page shows

  /**
   * The digits of a text that is wholly a phone number ("+91 98765 43210",
   * "098765-43210"), 8 to 15 digits; else null. A name with digits in it is
   * not a number.
   */
  function phoneDigits(text) {
    const t = String(text || '').replace(/[\u00a0\u202f\u2007]/g, ' ').trim();
    if (!/^[+\d\s().-]{8,24}$/.test(t) || (t.match(/\+/g) || []).length > 1 || /\d\+/.test(t)) return null;
    const digits = t.replace(/\D/g, '');
    return digits.length >= 8 && digits.length <= 15 ? digits : null;
  }

  // text nodes outside the open chat and the chat list (whole subtrees of those are skipped)
  function textsOutsideChat(doc) {
    const out = [];
    if (!doc.body) return out;
    const walker = doc.createTreeWalker(doc.body, 1 | 4, {
      acceptNode: (n) => (n.nodeType === 1 && n.matches(SEL.notPanel) ? 2 /* reject subtree */ : 1),
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeType === 3) out.push(n);
    return out;
  }

  // whether `el` holds a text node that is exactly `title` (the header's name), outside the open chat
  function holdsExactText(el, title) {
    const walker = el.ownerDocument.createTreeWalker(el, 4);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeValue.trim() === title && !n.parentElement?.closest(SEL.notPanel)) return true;
    }
    return false;
  }

  /**
   * Phone numbers shown outside the open chat and the chat list (the contact
   * info panel the person opened). `nextToName` are those that sit in the same
   * part of the page as a text exactly equal to the header's name, found by
   * climbing at most 12 levels and never into a part that holds the open chat
   * or the chat list. Read only; nothing is clicked.
   */
  function panelNumbers(doc, title) {
    let all = 0;
    const nextToName = new Set();
    for (const node of textsOutsideChat(doc)) {
      const digits = phoneDigits(node.nodeValue);
      if (!digits) continue;
      all += 1;
      if (!title) continue;
      let el = node.parentElement;
      for (let i = 0; el && i < 12; i += 1, el = el.parentElement) {
        if (el.querySelector(SEL.notPanel)) break;
        if (holdsExactText(el, title)) { nextToName.add(digits); break; }
      }
    }
    return { all, numbers: [...nextToName] };
  }

  /**
   * The open chat's number as the page shows it, or why not:
   *   - HEADER: the header's title is a phone number (a contact not saved on the phone);
   *   - INFO_PANEL: the contact info panel, open beside this chat, shows exactly one
   *     number next to the header's name.
   * Reasons: NO_HEADER, NO_NUMBER_SHOWN, PANEL_SEVERAL (more than one number next to
   * the name), HEADER_PANEL_DIFFER (the panel shows another number than the header).
   */
  function visibleChatNumber(doc = document) {
    const title = headerKey(doc);
    if (!title) return { number: null, source: null, reason: 'NO_HEADER', panel: { all: 0, numbers: [] }, headerIsNumber: false, headerNumber: null };
    const fromHeader = phoneDigits(title);
    const panel = panelNumbers(doc, title);
    const base = { panel, headerIsNumber: Boolean(fromHeader), headerNumber: fromHeader };
    if (fromHeader) {
      if (panel.numbers.some((n) => n !== fromHeader)) return { ...base, number: null, source: null, reason: 'HEADER_PANEL_DIFFER' };
      return { ...base, number: fromHeader, source: 'HEADER', reason: null };
    }
    if (panel.numbers.length === 1) return { ...base, number: panel.numbers[0], source: 'INFO_PANEL', reason: null };
    if (panel.numbers.length > 1) return { ...base, number: null, source: null, reason: 'PANEL_SEVERAL' };
    return { ...base, number: null, source: null, reason: 'NO_NUMBER_SHOWN' };
  }

  Object.assign(TFWA, {
    SELECTORS_VERSION, SEL, selfCheck, describe, directionOf, readMessages, messageElements, listElement, headerElement, headerKey, textOf,
    phoneDigits, panelNumbers, visibleChatNumber,
  });
}(globalThis));
