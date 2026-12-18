/*
 * TaskFlow for WhatsApp Web: the diagnose report (Phase 1 of the fix for
 * WhatsApp Web's late-2026 page, see README.md).
 *
 * While diagnose mode is on, the extension only reads the open chat and
 * describes what it could tell: which number the page shows for the chat,
 * where it found it, what shape the message ids have, and whether each
 * message's side (received or sent) is readable. It sends nothing to
 * TaskFlow. The report never holds message text, names or whole numbers:
 * numbers appear as their last four digits only.
 *
 * A plain script (content scripts cannot be modules); it puts its function
 * on globalThis.TFWA.
 */
(function setup(root) {
  const TFWA = root.TFWA || (root.TFWA = {});

  const last4 = (digits) => (digits ? `…${String(digits).slice(-4)}` : null);
  const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };

  const WHY = {
    NO_HEADER: 'No chat header found.',
    NO_NUMBER_SHOWN: 'The page shows no number for this chat. Click the name at the top to open the contact info, then look again.',
    PANEL_SEVERAL: 'The contact info shows more than one number next to this name: the chat cannot be told for sure.',
    HEADER_PANEL_DIFFER: 'The header and the contact info show different numbers: the chat cannot be told for sure.',
  };

  /**
   * The report for the page as it is now. `descs` and `visible` can be handed
   * in (the tests do); otherwise they are read from `doc`.
   */
  function diagnose(doc = document, { descs = null, visible = null, check = null, order = null, now = new Date() } = {}) {
    const page = check || TFWA.selfCheck(doc);
    const report = { selectors_version: TFWA.SELECTORS_VERSION, page: page.state };
    if (!page.ok) {
      report.verdict = [page.state === 'BROKEN'
        ? 'The chat pane is open but its header or message list was not found: the extension needs an update.'
        : 'Open a chat in WhatsApp Web.'];
      return report;
    }
    const vis = visible || TFWA.visibleChatNumber(doc);
    const rows = descs || TFWA.readMessages(doc);

    const shapes = {};
    const sides = {};
    const via = {};
    const oldNumbers = new Set();
    let withTime = 0;
    for (const d of rows) {
      const shape = TFWA.idShape(d.dataId);
      bump(shapes, shape);
      bump(sides, d.direction || 'UNKNOWN');
      if (d.directionVia) bump(via, d.directionVia);
      if (TFWA.parsePrePlainText(d.prePlainText, { order, now })) withTime += 1;
      if (shape === 'OLD') oldNumbers.add(TFWA.parseDataId(d.dataId).number);
    }

    report.header = { found: true, shows: vis.headerIsNumber ? `a number ${last4(vis.headerNumber)}` : 'a name' };
    report.contact_info = {
      numbers_on_page_outside_chat: vis.panel.all,
      numbers_next_to_header_name: vis.panel.numbers.map(last4),
    };
    report.identity = vis.number ? { number: last4(vis.number), from: vis.source } : { number: null, why: vis.reason };
    report.rows = {
      count: rows.length,
      id_shapes: shapes,
      side: sides,
      side_read_from: via,
      with_readable_time: withTime,
    };
    if (oldNumbers.size) report.rows.numbers_in_ids = [...oldNumbers].map(last4);
    report.recent = rows.slice(-5).map((d) => ({
      id: TFWA.idShape(d.dataId),
      side: d.direction || 'UNKNOWN',
      side_from: d.directionVia || null,
      time: Boolean(TFWA.parsePrePlainText(d.prePlainText, { order, now })),
      media: d.media?.kind || null,
    }));

    const verdict = [];
    if (vis.number) verdict.push(`Chat number ${last4(vis.number)}, read from the ${vis.source === 'HEADER' ? 'header' : 'contact info'}. Check it is the right person.`);
    else verdict.push(WHY[vis.reason] || 'The chat cannot be told.');
    if (oldNumbers.size && vis.number && [...oldNumbers].some((n) => n !== vis.number)) verdict.push('Message ids name another number than the page shows: the chat cannot be told for sure.');
    const unknown = sides.UNKNOWN || 0;
    if (via.CONFLICT) verdict.push(`${via.CONFLICT} messages show signs of both received and sent: left unread on purpose.`);
    const readable = rows.length - (shapes.ALBUM || 0);
    if (rows.length === 0) verdict.push('No messages found in the open chat.');
    else if (unknown) verdict.push(`${unknown} of ${rows.length} messages: received or sent could not be read.`);
    else verdict.push('Received or sent was read on every message. Check it matches what you see.');
    if (rows.length && withTime < readable) verdict.push(`${readable - withTime} messages have no readable time (photos or voice notes without a caption are expected here).`);
    report.verdict = verdict;
    return report;
  }

  Object.assign(TFWA, { diagnose, diagnoseLast4: last4 });
}(globalThis));
