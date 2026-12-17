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

  /** One rendered message → a plain descriptor for rows.js. */
  function describe(el) {
    const copy = el.querySelector(SEL.copyable);
    const textEl = copy ? copy.querySelector(SEL.text) : null;
    return {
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

  Object.assign(TFWA, { SEL, selfCheck, describe, readMessages, messageElements, listElement, headerElement, headerKey, textOf });
}(globalThis));
