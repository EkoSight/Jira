/**
 * Normal emails and attachments in email campaigns.
 *
 * A campaign can be a normal email (typed like a letter, no designed
 * sections) and can carry files. What must hold: only safe files of the
 * kinds people open are accepted, and only when they are what they say; the
 * files are part of what is approved; every recipient gets exactly the
 * approved files; the footer and one-click unsubscribe are still there; and
 * campaigns made before this change are drawn and approved exactly as before.
 *
 * Sending uses the outbox provider: nothing is delivered. Everyone here is
 * made up (example.com).
 */

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

delete process.env.EMAIL_PROVIDER;

const { config } = await import('../src/config.js');
const { createApp } = await import('../src/app.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { query, closePool } = await import('../src/db/pool.js');
const { hashPassword } = await import('../src/lib/password.js');
const { buildMime, parseMime } = await import('../src/lib/mime.js');
const { checkPlain, linkBareUrls, plainLinks, renderPlainEmail } = await import('../src/lib/emailPlain.js');
const { clearOutbox, outbox, providerByName } = await import('../src/services/marketing/providers.js');
const { MAX_ATTACHMENT_BYTES, checkAttachment, cleanFilename } = await import('../src/services/marketing/attachments.js');
const { fingerprint } = await import('../src/services/marketing/campaigns.js');

let server;
let baseUrl;
let available = true;
const tokens = {};
const ids = {};

const call = async (method, path, { token, body, raw = false } = {}) => {
  const res = await fetch(`${baseUrl}/api/taskflow${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (raw) return { status: res.status, headers: res.headers, buffer: Buffer.from(await res.arrayBuffer()) };
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
};
const upload = async (campaignId, filename, buffer, token = tokens.mgr1) => {
  const res = await fetch(`${baseUrl}/api/taskflow/marketing/campaigns/${campaignId}/attachments?filename=${encodeURIComponent(filename)}`, {
    method: 'POST', headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${token}` }, body: buffer,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const tick = () => call('POST', '/marketing/worker/run', { token: tokens.admin, body: {} });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const skip = (t) => { if (!available) { t.skip('no database'); return true; } return false; };

// ---------------------------------------------------------------- made-up files

const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
// the start of an Office file: a ZIP with [Content_Types].xml and the program's folder
const office = (folder, extra = '') => Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(26, 0),
  Buffer.from(`[Content_Types].xml...${folder}document.xml...${extra}`, 'latin1'), Buffer.alloc(64, 0),
]);
const OLE_HEAD = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const oldExcel = (extra = '') => Buffer.concat([OLE_HEAD, Buffer.alloc(56, 0), Buffer.from('Workbook', 'utf16le'), Buffer.from(extra, 'utf16le'), Buffer.alloc(64, 0)]);
const CSV = Buffer.from('Item,Price (₹)\nSample fertiliser,450\nSample seed,1200\n', 'utf8');

before(async () => {
  assert.match(config.db.schema, /test/, 'refusing to run outside a test schema');
  try { await query('SELECT 1'); } catch { available = false; return; }
  await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`);
  await runMigrations({ verbose: false });
  await query(`INSERT INTO departments (key, name, color, position) VALUES ('MKT', 'Marketing', '#1f7a4d', 1)`);
  await query(`INSERT INTO workflow_statuses (name, slug, stage, color, position, is_default) VALUES ('To Do', 'to-do', 'todo', '#3b82f6', 1, TRUE)`);
  const dept = (await query(`SELECT id FROM departments WHERE key = 'MKT'`)).rows[0].id;
  const password = await hashPassword('Password123!');
  const people = { admin: ['Sample Admin', 'admin'], mgr1: ['Sample Writer', 'manager'], mgr2: ['Sample Approver', 'manager'], member: ['Sample Member', 'member'] };
  for (const [key, [name, role]] of Object.entries(people)) {
    ids[key] = (await query(
      `INSERT INTO users (full_name, email, password_hash, role, department_id, must_change_password) VALUES ($1,$2,$3,$4,$5,FALSE) RETURNING id`,
      [name, `att-${key}@example.com`, password, role, dept],
    )).rows[0].id;
  }
  await new Promise((resolve) => { server = createApp().listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  for (const key of Object.keys(people)) {
    tokens[key] = (await call('POST', '/auth/login', { body: { email: `att-${key}@example.com`, password: 'Password123!' } })).body.token;
  }
  const settings = await call('PUT', '/marketing/settings', {
    token: tokens.admin,
    body: {
      company: 'Sample Company', postalAddress: '1 Sample Road, Sample Town 000000',
      defaultFromEmail: 'news@example.com', defaultReplyTo: 'replies@example.com',
      senders: [{ email: 'news@example.com', name: 'Sample Company' }],
      limits: { perContactPerDay: 0, perContactPerWeek: 0, ratePerMinute: 600 },
    },
  });
  assert.equal(settings.status, 200, JSON.stringify(settings.body));
  ids.dealers = (await call('GET', '/marketing/audiences', { token: tokens.mgr1 })).body.audiences.find((a) => a.slug === 'dealers').id;
  for (const [email, first] of [['dealer.one@example.com', 'Asha'], ['dealer.two@example.com', 'Ravi'], ['dealer.three@example.com', 'Meena']]) {
    const r = await call('POST', '/marketing/contacts', { token: tokens.mgr1, body: { email, first_name: first, audience_ids: [ids.dealers], basis: 'Sample dealer who asked for price lists' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  clearOutbox();
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (available) await query(`DROP SCHEMA IF EXISTS "${config.db.schema}" CASCADE`).catch(() => {});
  await closePool().catch(() => {});
});

// ================================================================ pure parts

test('a message with files is multipart/mixed and reads back byte for byte; without files nothing changes', () => {
  const base = { from: 'news@example.com', fromName: 'Sample Company', to: 'a@example.com', subject: 'मूल्य सूची', html: '<p>Hi</p>', text: 'Hi' };
  const plain = buildMime(base);
  assert.match(plain.raw, /\r\nContent-Type: multipart\/alternative; boundary="tf_[0-9a-f]+"\r\n\r\n--tf_/, 'no files: the same shape as before');
  assert.ok(!plain.raw.includes('multipart/mixed'));
  assert.deepEqual(parseMime(plain.raw).attachments, []);

  const files = [
    { filename: 'Price list.pdf', contentType: 'application/pdf', content: PDF },
    { filename: 'मूल्य सूची.csv', contentType: 'text/csv', content: CSV },
  ];
  const mixed = buildMime({ ...base, attachments: files });
  assert.match(mixed.raw, /\r\nContent-Type: multipart\/mixed; boundary="tf_[0-9a-f]+"\r\n/);
  const parsed = parseMime(mixed.raw);
  assert.equal(parsed.subject, 'मूल्य सूची');
  assert.equal(parsed.text, 'Hi');
  assert.equal(parsed.html, '<p>Hi</p>');
  assert.deepEqual(parsed.attachments.map((a) => [a.filename, a.contentType, sha(a.content)]), files.map((f) => [f.filename, f.contentType, sha(f.content)]));
  assert.ok(mixed.raw.includes("filename*=UTF-8''%E0%A4%AE"), 'a Hindi file name is encoded for mail programs (RFC 2231)');
  assert.ok(mixed.raw.split('\r\n').every((line) => line.length <= 998), 'no line is longer than mail allows');
});

test('only safe files of the allowed kinds are accepted, and only when they are what their name says', () => {
  assert.equal(checkAttachment({ buffer: PDF, filename: 'Price list.pdf' }).mime, 'application/pdf');
  assert.equal(checkAttachment({ buffer: PNG, filename: 'photo.PNG' }).mime, 'image/png');
  assert.equal(checkAttachment({ buffer: office('word/'), filename: 'letter.docx' }).ext, 'docx');
  assert.equal(checkAttachment({ buffer: office('xl/'), filename: 'rates.xlsx' }).ext, 'xlsx');
  assert.equal(checkAttachment({ buffer: oldExcel(), filename: 'old rates.xls' }).ext, 'xls');
  assert.equal(checkAttachment({ buffer: CSV, filename: 'prices.csv' }).mime, 'text/csv');

  const refused = (buffer, filename, pattern) => assert.throws(() => checkAttachment({ buffer, filename }), pattern, filename);
  refused(Buffer.from('MZ\x90\x00'), 'setup.exe', /Attach a PDF, Word/);
  refused(office('word/'), 'files.zip', /Attach a PDF, Word/);
  refused(Buffer.from('<html><body>x</body></html>'), 'page.html', /Attach a PDF, Word/);
  refused(PNG, 'invoice.pdf', /not really a PDF/);
  refused(PDF, 'invoice.pdf.exe', /Attach a PDF, Word/);
  refused(Buffer.from('%PDF-1.4 /OpenAction << /S /JavaScript /JS (app.alert(1)) >>'), 'form.pdf', /scripts/);
  refused(office('word/', 'word/vbaProject.bin'), 'macro.docx', /macros/);
  refused(oldExcel('_VBA_PROJECT_CUR'), 'macro.xls', /macros/);
  refused(office('ppt/'), 'slides.docx', /not really a Word/);
  refused(Buffer.from([0x61, 0x00, 0x62]), 'data.csv', /not really a CSV/);
  refused(Buffer.from('<script>alert(1)</script>'), 'note.txt', /program code/);
  refused(Buffer.alloc(0), 'empty.pdf', /empty/);
  refused(Buffer.concat([PDF, Buffer.alloc(MAX_ATTACHMENT_BYTES)]), 'huge.pdf', /up to 5\.0 MB/);

  assert.equal(cleanFilename('C:\\Users\\sample\\..\\Price "list"\u0007.PDF', 'pdf'), 'Price list.pdf');
  assert.equal(cleanFilename('../../etc/passwd.csv', 'csv'), 'passwd.csv');
  assert.equal(cleanFilename('...', 'pdf'), 'attachment.pdf');
  assert.ok(Buffer.byteLength(cleanFilename('मूल्य'.repeat(40), 'pdf')) <= 100, 'names are kept short enough for every mail program');
});

test('a normal email is a plain letter with the footer, escaped merge values and tracked links', () => {
  const body = 'Dear {{first_name|Sir or Madam}},\n\nThe **new price list** is attached. Details: https://example.com/prices?a=1&b=2.\n\n- Seed\n- Fertiliser\n\nRegards,\nSample Writer';
  const { html, text } = renderPlainEmail(body, {
    person: { first_name: '<b onmouseover=x>Asha</b>' },
    data: { unsubscribe_url: 'https://t.example.com/u/1', preferences_url: 'https://t.example.com/u/1' },
    footer: { company: 'Sample Company', address: '1 Sample Road', reason: { en: 'you are on our Dealers list.' } },
    track: { openPixel: 'https://t.example.com/o/1.gif', href: (u) => `https://t.example.com/c/1?to=${encodeURIComponent(u)}` },
    subject: 'Price list', preheader: 'This month',
  });
  assert.ok(!html.includes('<b onmouseover'), 'a merge value is text, never markup');
  assert.ok(html.includes('&lt;b onmouseover=x&gt;Asha&lt;/b&gt;'));
  assert.ok(!/lockup|mark-96|brand\//.test(html), 'no banner or logo: it looks like a letter');
  assert.ok(html.includes('<strong') && html.includes('<ul'), 'bold and lists still work');
  assert.ok(html.includes('https://t.example.com/c/1?to=https%3A%2F%2Fexample.com%2Fprices%3Fa%3D1%26b%3D2'), 'a typed web address becomes a tracked link');
  for (const must of ['Sample Company', '1 Sample Road', 'you are on our Dealers list.', 'https://t.example.com/u/1', 'Unsubscribe', 'https://t.example.com/o/1.gif']) {
    assert.ok(html.includes(must), `the HTML has ${must}`);
  }
  assert.ok(text.includes('Unsubscribe: https://t.example.com/u/1') && text.includes('Sample Company, 1 Sample Road'));
  assert.deepEqual(plainLinks(body), ['https://example.com/prices?a=1&b=2']);
  assert.equal(linkBareUrls('[site https://example.com](https://example.com)'), '[site https://example.com](https://example.com)', 'a written link is left alone');

  const hi = renderPlainEmail({ en: 'Hello', hi: 'नमस्ते {{first_name|}}' }, { lang: 'hi', person: { first_name: 'आशा' }, data: { unsubscribe_url: 'https://t/u' } });
  assert.ok(hi.html.includes('नमस्ते आशा') && hi.html.includes('सदस्यता समाप्त करें') && hi.html.includes('lang="hi"'));

  const checks = checkPlain({ body: 'Hi {{nickname}} [click](javascript:alert(1))', subject: '' });
  assert.ok(checks.problems.some((p) => /subject/i.test(p)));
  assert.ok(checks.problems.some((p) => /nickname/.test(p)));
  assert.ok(checks.problems.some((p) => /https:\/\//.test(p)));
  assert.ok(checkPlain({ body: '  ', subject: 'x' }).problems.some((p) => /no words/.test(p)));
});

test('campaigns made before this change keep the approval they were given', () => {
  const campaign = {
    subject: 'Kharif offer', subject_hi: null, preheader: 'Book now', preheader_hi: null, from_name: null, from_email: null, reply_to: null,
    design: { blocks: [{ type: 'text', text: 'Hello' }] }, audience_id: 3, segment_id: null, topic_id: null, ab_test: null, track_opens: true, track_clicks: true,
    format: 'DESIGNED', plain_body: null, plain_body_hi: null,
  };
  // the hash exactly as it was worked out before normal emails and attachments existed
  const fields = ['subject', 'subject_hi', 'preheader', 'preheader_hi', 'from_name', 'from_email', 'reply_to', 'design', 'audience_id', 'segment_id', 'topic_id', 'ab_test', 'track_opens', 'track_clicks'];
  const before = crypto.createHash('sha256').update(JSON.stringify({ ...Object.fromEntries(fields.map((f) => [f, campaign[f] ?? null])), variants: [] })).digest('hex');
  assert.equal(fingerprint(campaign, [], []), before);
  assert.equal(fingerprint({ ...campaign, states: [], include_no_state: false }, [], []), before, 'no states chosen is what was approved');
  const inStates = fingerprint({ ...campaign, states: ['Gujarat'], include_no_state: false }, [], []);
  assert.notEqual(inStates, before, 'the states are approved');
  assert.notEqual(fingerprint({ ...campaign, states: ['Gujarat'], include_no_state: true }, [], []), inStates);
  assert.notEqual(fingerprint({ ...campaign, format: 'PLAIN', plain_body: 'Hi' }, [], []), before, 'a normal email’s words are approved');
  const withFile = fingerprint(campaign, [], [{ filename: 'a.pdf', sha256: sha(PDF) }]);
  assert.notEqual(withFile, before, 'files are approved');
  assert.notEqual(fingerprint(campaign, [], [{ filename: 'a.pdf', sha256: sha(CSV) }]), withFile, 'a different file under the same name is noticed');
});

test('Brevo is handed the files with their names', async () => {
  let sent = null;
  const brevo = providerByName('brevo');
  await brevo.send({
    from: 'news@example.com', to: 'a@example.com', subject: 'Price list', html: '<p>Hi</p>', text: 'Hi', reference: 'ref1', headers: {},
    attachments: [{ filename: 'Price list.pdf', contentType: 'application/pdf', content: PDF }],
  }, { fetchImpl: async (url, init) => { sent = JSON.parse(init.body); return { ok: true, status: 201, text: async () => '{"messageId":"<m1@example.com>"}' }; } });
  assert.deepEqual(sent.attachment, [{ name: 'Price list.pdf', content: PDF.toString('base64') }]);
  await brevo.send({ from: 'news@example.com', to: 'a@example.com', subject: 'x', html: '', text: '', reference: 'ref2', headers: {} },
    { fetchImpl: async (url, init) => { sent = JSON.parse(init.body); return { ok: true, status: 201, text: async () => '{}' }; } });
  assert.equal(sent.attachment, undefined, 'without files nothing is added');
});

// ================================================================ the whole flow

test('a normal email with files: uploaded, approved, sent to every subscriber with exactly those files', async (t) => {
  if (skip(t)) return;
  const created = await call('POST', '/marketing/campaigns', {
    token: tokens.mgr1,
    body: {
      name: 'Sample price list for dealers', audience_id: ids.dealers, format: 'PLAIN',
      subject: 'New price list, {{first_name|}}', preheader: 'Prices from next month',
      plain_body: 'Dear {{first_name|Sir or Madam}},\n\nPlease find the new price list attached. Details: https://example.com/prices\n\nRegards,\nSample Writer',
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const c = created.body.campaign;
  ids.campaign = c.id;
  assert.equal(c.format, 'PLAIN');
  assert.deepEqual(c.attachments, []);

  assert.equal((await upload(c.id, 'setup.exe', Buffer.from('MZ'))).status, 400, 'a program is refused');
  assert.equal((await upload(c.id, 'fake.pdf', PNG)).status, 400, 'a picture named .pdf is refused');
  assert.equal((await upload(c.id, 'Price list.pdf', PDF, tokens.member)).status, 403, 'only people who manage email marketing attach files');
  const pdf = await upload(c.id, 'Price list.pdf', PDF);
  assert.equal(pdf.status, 201, JSON.stringify(pdf.body));
  assert.equal(pdf.body.attachment.sha256, sha(PDF));
  const csv = await upload(c.id, 'prices.csv', CSV);
  assert.equal(csv.status, 201);
  assert.deepEqual(csv.body.campaign.attachments.map((a) => a.filename), ['Price list.pdf', 'prices.csv']);
  assert.ok(!('data' in csv.body.campaign.attachments[0]), 'the campaign carries file names, not file contents');

  const download = await call('GET', `/marketing/campaigns/${c.id}/attachments/${pdf.body.attachment.id}`, { token: tokens.mgr2, raw: true });
  assert.equal(download.status, 200);
  assert.equal(sha(download.buffer), sha(PDF));
  assert.match(download.headers.get('content-disposition'), /^attachment;/);
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff');

  const checks = await call('GET', `/marketing/campaigns/${c.id}/checks`, { token: tokens.mgr1 });
  assert.deepEqual(checks.body.problems, []);
  assert.equal(checks.body.recipients, 3);

  const preview = await call('POST', `/marketing/campaigns/${c.id}/preview`, { token: tokens.mgr1, body: {} });
  assert.ok(preview.body.html.includes('Please find the new price list attached') && preview.body.html.includes('Unsubscribe'));

  assert.equal((await call('POST', `/marketing/campaigns/${c.id}/submit`, { token: tokens.mgr1, body: {} })).body.campaign.status, 'IN_REVIEW');
  assert.equal((await call('POST', `/marketing/campaigns/${c.id}/approve`, { token: tokens.mgr2, body: {} })).body.campaign.status, 'APPROVED');

  // a file added after approval sends it back; so does removing one
  const extra = await upload(c.id, 'photo.png', PNG);
  assert.equal(extra.body.campaign.status, 'DRAFT', 'a new file needs approving again');
  assert.equal(extra.body.campaign.approved_fingerprint, null);
  assert.equal((await call('POST', `/marketing/campaigns/${c.id}/submit`, { token: tokens.mgr1, body: {} })).body.campaign.status, 'IN_REVIEW');
  const removed = await call('DELETE', `/marketing/campaigns/${c.id}/attachments/${extra.body.attachment.id}`, { token: tokens.mgr1 });
  assert.equal(removed.body.campaign.status, 'DRAFT', 'removing a file needs approving again too');
  assert.equal(removed.body.campaign.attachments.length, 2);

  // a test carries the files, and goes only to the tester
  clearOutbox();
  const testSend = await call('POST', `/marketing/campaigns/${c.id}/test`, { token: tokens.mgr1, body: { emails: ['att-mgr1@example.com'] } });
  assert.equal(testSend.status, 200, JSON.stringify(testSend.body));
  assert.equal(testSend.body.messages[0].status, 'SENT');
  const testMail = outbox();
  assert.equal(testMail.length, 1);
  assert.equal(testMail[0].to, 'att-mgr1@example.com');
  assert.match(testMail[0].subject, /^\[Test\] /);
  assert.deepEqual(testMail[0].attachments.map((a) => a.filename), ['Price list.pdf', 'prices.csv']);

  // approved by someone else and sent
  assert.equal((await call('POST', `/marketing/campaigns/${c.id}/submit`, { token: tokens.mgr1, body: {} })).body.campaign.status, 'IN_REVIEW');
  assert.equal((await call('POST', `/marketing/campaigns/${c.id}/approve`, { token: tokens.mgr2, body: {} })).body.campaign.status, 'APPROVED');
  const scheduled = await call('POST', `/marketing/campaigns/${c.id}/schedule`, { token: tokens.mgr1, body: { strategy: 'NOW' } });
  assert.equal(scheduled.body.campaign.status, 'SENDING', JSON.stringify(scheduled.body));
  clearOutbox();
  const run = await tick();
  assert.equal(run.body.queue.sent, 3, JSON.stringify(run.body));
  const mails = outbox().sort((a, b) => a.to.localeCompare(b.to));
  assert.deepEqual(mails.map((m) => m.to), ['dealer.one@example.com', 'dealer.three@example.com', 'dealer.two@example.com']);
  for (const m of mails) {
    assert.deepEqual(m.attachments.map((a) => [a.filename, a.sha256]), [['Price list.pdf', sha(PDF)], ['prices.csv', sha(CSV)]], `${m.to} gets exactly the approved files`);
  }
  const parsed = parseMime(mails[0].raw);
  assert.equal(parsed.subject, 'New price list, Asha');
  assert.ok(parsed.html.includes('Dear Asha,'));
  assert.ok(!/lockup-|mark-96/.test(parsed.html), 'a normal email has no banner');
  assert.ok(parsed.html.includes('1 Sample Road, Sample Town 000000'), 'the postal address is in the footer');
  assert.ok(/\/m\/c\/[A-Za-z0-9_-]+\/\d+/.test(parsed.html), 'the typed web address is a tracked link');
  assert.ok(parsed.html.includes('/m/o/'), 'opens are tracked as the campaign says');
  assert.match(parsed.headers['list-unsubscribe'], /\/m\/u\/[A-Za-z0-9_-]+\/one-click>$/);
  assert.equal(parsed.headers['list-unsubscribe-post'], 'List-Unsubscribe=One-Click');
  assert.deepEqual(parsed.attachments.map((a) => sha(a.content)), [sha(PDF), sha(CSV)], 'the message itself carries the bytes');

  // once it has gone, its files cannot change, and are kept
  assert.equal((await upload(c.id, 'late.pdf', PDF)).status, 409);
  assert.equal((await call('DELETE', `/marketing/campaigns/${c.id}/attachments/${pdf.body.attachment.id}`, { token: tokens.mgr1 })).status, 409);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM mkt_attachments WHERE campaign_id = $1', [c.id])).rows[0].n, 2);
});

test('a duplicate is a new draft with the same words and files; limits on number and size hold', async (t) => {
  if (skip(t)) return;
  const copy = await call('POST', `/marketing/campaigns/${ids.campaign}/duplicate`, { token: tokens.mgr1, body: {} });
  assert.equal(copy.status, 201, JSON.stringify(copy.body));
  const c = copy.body.campaign;
  assert.equal(c.status, 'DRAFT');
  assert.equal(c.format, 'PLAIN');
  assert.match(c.plain_body, /new price list attached/);
  assert.deepEqual(c.attachments.map((a) => [a.filename, a.sha256]), [['Price list.pdf', sha(PDF)], ['prices.csv', sha(CSV)]]);

  for (let i = 0; i < 3; i += 1) assert.equal((await upload(c.id, `sheet ${i}.csv`, CSV)).status, 201);
  const sixth = await upload(c.id, 'sixth.csv', CSV);
  assert.equal(sixth.status, 400);
  assert.match(sixth.body.error, /up to 5 attachments/);

  const roomy = (await call('POST', '/marketing/campaigns', { token: tokens.mgr1, body: { name: 'Sample big files', format: 'PLAIN', plain_body: 'Hi' } })).body.campaign;
  const big = Buffer.concat([PDF, Buffer.alloc(3 * 1024 * 1024, 0x20)]);
  assert.equal((await upload(roomy.id, 'big one.pdf', big)).status, 201);
  const over = await upload(roomy.id, 'big two.pdf', big);
  assert.equal(over.status, 400, 'together they would be over 5 MB');
  assert.match(over.body.error, /5\.0 MB together/);
  const tooBig = await upload(roomy.id, 'huge.pdf', Buffer.concat([PDF, Buffer.alloc(MAX_ATTACHMENT_BYTES + 2048)]));
  assert.equal(tooBig.status, 400, 'a file over the limit is refused with a clear message');
  assert.match(tooBig.body.error, /5 MB/);
  const checks = await call('GET', `/marketing/campaigns/${roomy.id}/checks`, { token: tokens.mgr1 });
  assert.ok(checks.body.warnings.some((w) => /add 3\.0 MB to every email/.test(w)), JSON.stringify(checks.body.warnings));
});

test('a designed campaign can carry files too, and is drawn exactly as before', async (t) => {
  if (skip(t)) return;
  const designed = (await call('POST', '/marketing/campaigns', {
    token: tokens.mgr1,
    body: { name: 'Sample designed with a file', audience_id: ids.dealers, subject: 'Season update', design: { blocks: [{ type: 'text', text: 'Hello {{first_name|}}' }] } },
  })).body.campaign;
  assert.equal(designed.format, 'DESIGNED', 'designed is the default');
  assert.equal((await upload(designed.id, 'Price list.pdf', PDF)).status, 201);
  const submitted = await call('POST', `/marketing/campaigns/${designed.id}/submit`, { token: tokens.mgr1, body: {} });
  assert.equal(submitted.body.campaign.status, 'IN_REVIEW', JSON.stringify(submitted.body));
  await call('POST', `/marketing/campaigns/${designed.id}/approve`, { token: tokens.mgr2, body: {} });
  clearOutbox();
  await call('POST', `/marketing/campaigns/${designed.id}/schedule`, { token: tokens.mgr1, body: { strategy: 'NOW' } });
  await tick();
  const mail = outbox().find((m) => m.to === 'dealer.one@example.com');
  assert.ok(mail, 'sent');
  const parsed = parseMime(mail.raw);
  assert.ok(/lockup-/.test(parsed.html), 'the designed email keeps its brand frame');
  assert.deepEqual(parsed.attachments.map((a) => a.filename), ['Price list.pdf']);
});

test('campaigns that already exist become DESIGNED, and the format takes only its two values', async (t) => {
  if (skip(t)) return;
  const { rows } = await query(
    `SELECT column_name, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = 'mkt_campaigns' AND column_name IN ('format', 'plain_body', 'plain_body_hi') ORDER BY column_name`,
    [config.db.schema],
  );
  assert.deepEqual(rows.map((r) => [r.column_name, r.is_nullable]), [['format', 'NO'], ['plain_body', 'YES'], ['plain_body_hi', 'YES']]);
  assert.match(rows[0].column_default, /'DESIGNED'/);
  await assert.rejects(query(`UPDATE mkt_campaigns SET format = 'FANCY' WHERE id = $1`, [ids.campaign]), /mkt_campaigns_format_check/);
});
