import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HIDDEN_DOCUMENT, SHARING_CHOICES, activityWords, anyoneNote, audienceWords, copyForEmail, escapeHtml, gmailComposeUrl,
  isPhoneLike, linkOf, looksLikeLinks, mailtoUrl, parsePastedLinks, placePath, problemOf, providerName, roleWords,
  sharingWords, typeName, versionWords, whatsappUrl, writeClipboard,
  appPath, folderChainOf, isLimitedPlace, listQuery, rowIsLimited, taskflowAddress,
  countedPeople, firstDocumentRow, isSwitchedOff, menuHangsLeft, versionStateWords,
} from '../src/lib/library.js';
import {
  LIBRARY_OFF, accessAnswer, clearLibraryAccess, libraryAccessCache, refreshLibraryAccess,
} from '../src/lib/libraryAccessCache.js';

// Made-up documents, people and organisations only.
const SLIDES = 'https://docs.google.com/presentation/u/1/d/1AbCdEfGhIjKlMnOp/edit?authuser=1&usp=sharing';
const SLIDES_CLEAN = 'https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOp/edit?usp=sharing';
const deck = { id: 1, title: 'Investor deck', version: { id: 7, no: 7, label: 'v7', link_type: 'GOOGLE_SLIDES', url: SLIDES } };
const mou = { id: 2, title: 'MOU with Sample Agro', version: { id: 3, no: 1, label: null, link_type: 'PDF', url: 'https://example.com/files/mou.pdf' } };

// ---------------------------------------------------------------- copy for email

test('copy for email gives the plan\'s exact block, with the clean address', () => {
  const out = copyForEmail([deck]);
  assert.equal(out.html, `<a href="${SLIDES_CLEAN}"><b>Investor deck</b></a><br><span style="color:#5f6368;font-size:13px">Google Slides · v7</span>`);
  assert.equal(out.plain, `Investor deck (Google Slides, v7): ${SLIDES_CLEAN}`);
  assert.equal(out.count, 1);
  assert.equal(out.skipped, 0);
  assert.ok(!/updated/i.test(out.html + out.plain), 'never says "updated"');
  assert.ok(!out.html.includes('authuser'), 'no account number for the recipient');
});

test('copy for email escapes titles and addresses, and says nothing it cannot know', () => {
  const tricky = { title: 'Sample A & B <b>"draft"</b>', version: { no: 1, link_type: 'WEB', url: 'https://example.com/a?x=1&y="2"' } };
  const out = copyForEmail([tricky]);
  assert.ok(out.html.includes('<b>Sample A &amp; B &lt;b&gt;&quot;draft&quot;&lt;/b&gt;</b>'));
  assert.ok(out.html.includes('href="https://example.com/a?x=1&amp;y=&quot;2&quot;"'));
  assert.ok(!out.html.includes('<b>"draft"'));
  assert.equal(out.plain, 'Sample A & B <b>"draft"</b> (Web link · example.com): https://example.com/a?x=1&y="2"');
  assert.equal(escapeHtml(`<'&">`), '&lt;&#39;&amp;&quot;&gt;');
});

test('copy for email of several documents gives one line each and skips those with no link', () => {
  const noLink = { title: 'Withdrawn file', version: null };
  const out = copyForEmail([deck, noLink, mou]);
  assert.equal(out.count, 2);
  assert.equal(out.skipped, 1);
  assert.deepEqual(out.plain.split('\n'), [
    `Investor deck (Google Slides, v7): ${SLIDES_CLEAN}`,
    'MOU with Sample Agro (PDF): https://example.com/files/mou.pdf',
  ]);
  assert.equal(out.html.split('<br><br>').length, 2);
  assert.ok(out.html.includes('<span style="color:#5f6368;font-size:13px">PDF</span>'));
  assert.ok(!out.html.includes('Withdrawn file'));
});

test('version words: the label, else v3 from the second version on', () => {
  assert.equal(versionWords({ label: 'Signed copy', no: 2 }), 'Signed copy');
  assert.equal(versionWords({ label: '  ', no: 3 }), 'v3');
  assert.equal(versionWords({ no: 1 }), '');
  assert.equal(versionWords(null), '');
  assert.equal(typeName(null), 'No link');
  assert.equal(typeName({ link_type: 'WEB', url: 'https://www.example.com/page' }), 'Web link · example.com');
});

test('a link is never anything but http(s)', () => {
  assert.equal(linkOf({ url: 'javascript:alert(1)' }), null);
  assert.equal(linkOf({ url: '' }), null);
  assert.equal(linkOf({ url: SLIDES }), SLIDES_CLEAN);
  assert.equal(linkOf(undefined), null);
});

// ---------------------------------------------------------------- Gmail, email, WhatsApp

test('the Gmail address opens a new message with the title as subject and the link in the body', () => {
  const url = gmailComposeUrl({ title: 'Deck & MOU #2', link: 'https://example.com/d?a=1&b=2' });
  assert.equal(url, 'https://mail.google.com/mail/?view=cm&fs=1&su=Deck%20%26%20MOU%20%232&body=Deck%20%26%20MOU%20%232%0Ahttps%3A%2F%2Fexample.com%2Fd%3Fa%3D1%26b%3D2');
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('su'), 'Deck & MOU #2');
  assert.equal(parsed.searchParams.get('body'), 'Deck & MOU #2\nhttps://example.com/d?a=1&b=2');
  assert.ok(!url.includes('authuser'));
});

test('the email address fills subject and body and names nobody', () => {
  const url = mailtoUrl({ title: 'Policy: leave', link: 'https://example.com/p' });
  assert.equal(url, 'mailto:?subject=Policy%3A%20leave&body=Policy%3A%20leave%0D%0Ahttps%3A%2F%2Fexample.com%2Fp');
  assert.ok(url.startsWith('mailto:?'), 'no recipient');
});

test('WhatsApp: the person\'s own WhatsApp, Web on a computer and wa.me on a phone, title in bold', () => {
  const desktop = whatsappUrl({ title: 'Investor deck', link: 'https://example.com/d?x=1' });
  assert.equal(desktop, 'https://web.whatsapp.com/send?text=*Investor%20deck*%0Ahttps%3A%2F%2Fexample.com%2Fd%3Fx%3D1');
  const phone = whatsappUrl({ title: 'Investor deck', link: 'https://example.com/d', phone: true });
  assert.equal(phone, 'https://wa.me/?text=*Investor%20deck*%0Ahttps%3A%2F%2Fexample.com%2Fd');
  assert.ok(!/wa\.me\/\d/.test(phone), 'never a number: TaskFlow sends nothing');
  assert.equal(new URL(phone).searchParams.get('text'), '*Investor deck*\nhttps://example.com/d');
  // a star in the title would break the bold
  assert.equal(new URL(whatsappUrl({ title: 'A*B', link: 'https://example.com', phone: true })).searchParams.get('text'), '*AB*\nhttps://example.com');
});

test('phones are told apart by the narrow screen or the browser', () => {
  assert.equal(isPhoneLike({ matchMedia: () => ({ matches: true }), navigator: { userAgent: 'Desktop' } }), true);
  assert.equal(isPhoneLike({ matchMedia: () => ({ matches: false }), navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' } }), true);
  assert.equal(isPhoneLike({ matchMedia: () => ({ matches: false }), navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' } }), false);
});

// ---------------------------------------------------------------- the two locks

const fmt = () => '3 Dec';

test('copy messages in a limited place: the plan\'s short words', () => {
  assert.deepEqual(sharingWords({ value: 'RESTRICTED', how: 'PERSON', by_name: 'Sample Priya Example', at: '2026-12-03' }, { limited: true, linkType: 'GOOGLE_SLIDES' }).copied(),
    { text: 'Link copied · Recorded as Restricted at Google (not checked by TaskFlow)', tone: 'success' });
  assert.deepEqual(sharingWords({ value: 'ANYONE_WITH_LINK' }, { limited: true, linkType: 'GOOGLE_DOC' }).copied(),
    { text: 'Link copied · Anyone with the link can open it (recorded)', tone: 'warning' });
  assert.deepEqual(sharingWords({ value: 'UNKNOWN' }, { limited: true, linkType: 'GOOGLE_SHEET' }).copied(),
    { text: 'Link copied · Sharing at Google not checked', tone: 'success' });
  assert.equal(sharingWords(null, { limited: true, linkType: 'CANVA_DESIGN' }).copied().text, 'Link copied · Sharing at Canva not checked');
  assert.equal(sharingWords({ value: 'RESTRICTED' }, { limited: true, linkType: 'GOOGLE_DOC' }).copied('Copied for email').text,
    'Copied for email · Recorded as Restricted at Google (not checked by TaskFlow)');
});

test('in a space open to everyone a copy just says so, and nothing warns', () => {
  const words = sharingWords({ value: 'ANYONE_WITH_LINK' }, { limited: false, linkType: 'GOOGLE_SLIDES' });
  assert.deepEqual(words.copied(), { text: 'Link copied', tone: 'success' });
  assert.equal(words.outside, null);
  assert.equal(words.warn, false);
  assert.equal(words.anyoneNote, null);
});

test('the lock words say who recorded it and that TaskFlow did not check', () => {
  const restricted = sharingWords({ value: 'RESTRICTED', how: 'PERSON', by_name: 'Priya', at: '2026-12-03T10:00:00Z' }, { linkType: 'GOOGLE_DOC', formatDate: fmt });
  assert.equal(restricted.long, 'Restricted: only people added in Google (recorded by Priya, 3 Dec)');
  assert.equal(restricted.note, 'TaskFlow did not check.');
  assert.equal(restricted.short, 'Restricted (recorded)');
  const published = sharingWords({ value: 'PUBLIC', how: 'ADDRESS' }, { linkType: 'GOOGLE_DOC' });
  assert.equal(published.long, "Published on the web (from the link's address)");
  assert.equal(published.note, null);
  assert.equal(published.warn, true);
  assert.equal(sharingWords({ value: 'DOMAIN', by_name: 'Sam', at: '2026-12-03' }, { formatDate: fmt, linkType: 'GOOGLE_DOC' }).long,
    'Anyone at the company with the link (recorded by Sam, 3 Dec)');
  assert.equal(sharingWords({ value: 'ANYONE_WITH_LINK' }, { linkType: 'GOOGLE_DOC' }).short, 'Anyone with link ⚠');
  assert.equal(sharingWords({ value: 'nonsense' }).value, 'UNKNOWN', 'an unknown value reads as not checked');
  assert.equal(sharingWords({}).long, 'Not checked');
});

test('outside the company: the Share window\'s words by recorded sharing', () => {
  const g = { limited: true, linkType: 'GOOGLE_SLIDES' };
  assert.equal(sharingWords({ value: 'RESTRICTED' }, g).outside,
    'People outside can open this only if you share it with them in Google first. Open it in Google and press Share.');
  assert.equal(sharingWords({ value: 'ANYONE_WITH_LINK' }, g).outside,
    'Anyone you send this to can open it and pass it on. Taking it back means changing its sharing in Google.');
  assert.equal(sharingWords({ value: 'UNKNOWN' }, g).outside,
    "TaskFlow doesn't know how this is shared in Google. They may see 'Request access'.");
});

test('wider and narrower than the space expects', () => {
  const w = sharingWords({ value: 'ANYONE_WITH_LINK', wider: true }, { linkType: 'GOOGLE_DOC' });
  assert.equal(w.wider, 'Wider at Google than in TaskFlow');
  assert.equal(w.narrower, null);
  const n = sharingWords({ value: 'RESTRICTED', narrower: true }, { linkType: 'GOOGLE_DOC', limited: false });
  assert.equal(n.narrower, 'Narrower at Google: some people here may see Request access.');
});

test('the note for "Anyone with the link" in a limited place', () => {
  assert.equal(anyoneNote({ count: 4 }),
    'This place is for 4 people, but anyone who gets this Google link can open it, even people with no TaskFlow account. To keep it to these 4 people, open it in Google, press Share, set General access to Restricted and add them.');
  assert.ok(anyoneNote({ count: 4, driveFolder: true }).endsWith('Anything put in this Drive folder later is shared the same way.'));
  assert.ok(anyoneNote({}).startsWith('This place is limited,'));
  assert.deepEqual(SHARING_CHOICES.map((c) => c.label), ['Not checked', 'Restricted', 'Anyone at the company', 'Anyone with the link']);
});

test('providers by link type', () => {
  assert.equal(providerName('GOOGLE_SLIDES'), 'Google');
  assert.equal(providerName('DRIVE_FOLDER'), 'Google');
  assert.equal(providerName('EXCEL_IN_DRIVE'), 'Google');
  assert.equal(providerName('CANVA_LINK'), 'Canva');
  assert.equal(providerName('ONEDRIVE_PDF'), 'OneDrive');
  assert.equal(providerName('PDF'), null);
  assert.equal(sharingWords({ value: 'UNKNOWN' }, { linkType: 'PDF' }).copied().text, 'Link copied · Sharing at its site not checked');
});

// ---------------------------------------------------------------- who can see, where

test('audience words', () => {
  assert.equal(audienceWords({ audience: 'EVERYONE', count: 41 }), 'Everyone');
  assert.equal(audienceWords({ audience: 'LIMITED', count: 4 }), 'Limited · 4 people');
  assert.equal(audienceWords({ audience: 'LIMITED', count: 1 }), 'Limited · 1 person');
  assert.equal(audienceWords({ audience: 'LIMITED', departments: ['Sales'], people: 2 }), 'Sales department + 2');
  assert.equal(audienceWords({ audience: 'LIMITED', departments: [{ name: 'Sales' }, { name: 'R&D' }], people: 0 }), 'Sales and R&D departments');
  assert.equal(audienceWords({ audience: 'LIMITED' }), 'Limited');
  assert.equal(roleWords('MANAGE'), 'You manage this');
  assert.equal(roleWords('ADD'), 'You can add');
  assert.equal(roleWords('VIEW'), null);
});

test('place path', () => {
  assert.equal(placePath({ space: { id: 1, name: 'Investors' }, path: ['Pitch decks'] }), 'Investors › Pitch decks');
  assert.equal(placePath({ space: { name: 'Investors' }, path: [{ id: 4, name: 'Investors' }, { id: 5, name: 'Data room' }, { id: 6, name: 'Legal' }] }), 'Investors › Data room › Legal');
  assert.equal(placePath({ space: { name: 'Marketing' }, folder: { id: 2, name: 'Videos' }, path: [] }), 'Marketing › Videos');
  assert.equal(placePath({ space: { name: 'Marketing' }, folder: null }), 'Marketing');
  assert.equal(placePath({}), '');
});

// ---------------------------------------------------------------- the clipboard

test('the clipboard gets rich and plain text where the browser can', async () => {
  const written = [];
  class FakeItem { constructor(parts) { this.parts = parts; } }
  const env = {
    ClipboardItem: FakeItem,
    Blob: class { constructor(parts, opts) { this.text = parts.join(''); this.type = opts.type; } },
    navigator: { clipboard: { write: async (items) => written.push(items[0].parts), writeText: async () => { throw new Error('not used'); } } },
  };
  assert.equal(await writeClipboard({ html: '<b>x</b>', plain: 'x' }, env), 'html');
  assert.deepEqual(Object.keys(written[0]), ['text/html', 'text/plain']);
  assert.equal(written[0]['text/plain'].text, 'x');
});

test('the clipboard falls back to plain text and says so', async () => {
  let plain = null;
  const env = { navigator: { clipboard: { writeText: async (t) => { plain = t; } } } };
  assert.equal(await writeClipboard({ html: '<b>x</b>', plain: 'x' }, env), 'plain');
  assert.equal(plain, 'x');
  const refusing = {
    ClipboardItem: class {},
    Blob: class {},
    navigator: { clipboard: { write: async () => { throw new Error('NotAllowed'); }, writeText: async (t) => { plain = t; } } },
  };
  assert.equal(await writeClipboard({ html: '<b>y</b>', plain: 'y' }, refusing), 'plain');
  assert.equal(plain, 'y');
  await assert.rejects(writeClipboard({ plain: 'z' }, { navigator: {} }));
});

// ---------------------------------------------------------------- pasting links

test('rich anchors from a Google Doc give the titles for free', () => {
  const html = '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span>Important links</span></p>'
    + '<ul><li dir="ltr"><p dir="ltr"><a href="https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOp/edit?usp=sharing" style="text-decoration:none;"><span style="color:#1155cc;">Investor deck</span></a></p></li>'
    + '<li><a href="https://www.canva.com/design/DAFabc123/view">Brochure &amp; one-pager</a></li>'
    + '<li><a href="https://www.google.com/url?q=https://example.com/policy&amp;sa=D&amp;source=editors">Leave policy</a></li>'
    + '<li><a href="mailto:ana@example.com">Ana</a></li>'
    + '<li><a href="https://example.com/raw">https://example.com/raw</a></li></ul></b>';
  const text = 'Important links\nInvestor deck\nBrochure & one-pager\nLeave policy\nAna\nhttps://example.com/raw';
  assert.deepEqual(parsePastedLinks(html, text), [
    { title: 'Investor deck', url: 'https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOp/edit?usp=sharing' },
    { title: 'Brochure & one-pager', url: 'https://www.canva.com/design/DAFabc123/view' },
    { title: 'Leave policy', url: 'https://example.com/policy' },
    { title: '', url: 'https://example.com/raw' },
  ]);
});

test('tab-separated rows from a sheet, in both orders', () => {
  const text = 'Title\tLink\nInvestor deck\thttps://example.com/deck\nhttps://example.com/mou\tMOU with Sample Agro\n\t\nPrice list\t https://example.com/prices ';
  assert.deepEqual(parsePastedLinks('', text), [
    { title: 'Investor deck', url: 'https://example.com/deck' },
    { title: 'MOU with Sample Agro', url: 'https://example.com/mou' },
    { title: 'Price list', url: 'https://example.com/prices' },
  ]);
});

test('"Title - link" lines, bullets and Markdown', () => {
  const text = '- Investor deck - https://example.com/deck\n• Brand guidelines: https://example.com/brand.\n2. NDA format – https://example.com/nda\n[Leave policy](https://example.com/leave)';
  assert.deepEqual(parsePastedLinks(null, text), [
    { title: 'Investor deck', url: 'https://example.com/deck' },
    { title: 'Brand guidelines', url: 'https://example.com/brand' },
    { title: 'NDA format', url: 'https://example.com/nda' },
    { title: 'Leave policy', url: 'https://example.com/leave' },
  ]);
});

test('bare links, several on a line, and a bracket that belongs to the sentence', () => {
  assert.deepEqual(parsePastedLinks('', 'https://example.com/a https://example.com/b\n(see https://example.com/c)'), [
    { title: '', url: 'https://example.com/a' },
    { title: '', url: 'https://example.com/b' },
    { title: 'see', url: 'https://example.com/c' },
  ]);
  assert.deepEqual(parsePastedLinks('', 'https://en.example.com/wiki/Thing_(word)'), [{ title: '', url: 'https://en.example.com/wiki/Thing_(word)' }]);
});

test('mixed paste keeps the order, drops repeats and fills a missing title', () => {
  const html = '<a href="https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit">https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit</a>';
  const text = [
    'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/view\tGrant application',
    'Annual plan - https://example.com/plan',
    'https://example.com/plan?utm_source=mail',
    'javascript:alert(1)',
    'ftp://example.com/file',
    'https://example.com/last',
  ].join('\n');
  assert.deepEqual(parsePastedLinks(html, text), [
    { title: 'Grant application', url: 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit' },
    { title: 'Annual plan', url: 'https://example.com/plan' },
    { title: '', url: 'https://example.com/last' },
  ]);
});

test('nothing to find gives nothing', () => {
  assert.deepEqual(parsePastedLinks('', ''), []);
  assert.deepEqual(parsePastedLinks(undefined, undefined), []);
  assert.deepEqual(parsePastedLinks('<p>No links here</p>', 'No links here'), []);
});

test('looks like links: one opens Add, several open Add several, prose is left alone', () => {
  assert.equal(looksLikeLinks('https://example.com/a'), 'one');
  assert.equal(looksLikeLinks('  Investor deck - https://example.com/a  '), 'one');
  assert.equal(looksLikeLinks('https://example.com/a\nhttps://example.com/b'), 'several');
  assert.equal(looksLikeLinks('Deck\thttps://example.com/a\nMOU\thttps://example.com/b\nNDA\thttps://example.com/c'), 'several');
  assert.equal(looksLikeLinks('Hello Ravi,\nThe meeting moved to Tuesday.\nSee you there.\nhttps://example.com/agenda'), null);
  assert.equal(looksLikeLinks('Just some words'), null);
  assert.equal(looksLikeLinks(''), null);
  assert.equal(looksLikeLinks('https://example.com/a\nhttps://example.com/a?utm_source=x'), 'one');
});

// ---------------------------------------------------------------- answers

test('a refusal\'s numbers are read from details or from the body', () => {
  assert.deepEqual(problemOf({ status: 409, details: { code: 'WIDENS_ACCESS', adds: 41 } }), { code: 'WIDENS_ACCESS', adds: 41 });
  assert.deepEqual(problemOf({ status: 409, details: [{ field: 'x' }], body: { code: 'ALREADY_HERE', matches: [] } }), { code: 'ALREADY_HERE', matches: [] });
  assert.equal(problemOf({ status: 400 }), null);
  assert.equal(problemOf(null), null);
});

test('history lines use the names the server gave, and never invent one', () => {
  assert.equal(activityWords({ action: 'ITEM_MOVED', detail: { from_name: 'Investors', to_name: 'Marketing' } }), 'Moved from Investors to Marketing');
  assert.equal(activityWords({ action: 'ITEM_MOVED', detail: { from_name: "a place you can't see", to_name: 'Marketing' } }), "Moved from a place you can't see to Marketing");
  assert.equal(activityWords({ action: 'SOMETHING_NEW' }), 'Something new');
  assert.equal(activityWords({ action: 'X', summary: 'Link fixed (Google Doc)' }), 'Link fixed (Google Doc)');
});

test('the hidden-document message is the plan\'s, word for word', () => {
  assert.equal(HIDDEN_DOCUMENT, "This document isn't available to you. It may have been moved or archived, or it is in a space you're not in.");
});

// ---------------------------------------------------------------- limited places, the one test

test('a more private or archived folder makes an open space limited; the server\'s own answer on a row wins', () => {
  const open = { id: 4, audience: 'EVERYONE' };
  const folders = [
    { id: 40, parent_id: null, name: 'Sample Fundraising', is_private: false },
    { id: 41, parent_id: 40, name: 'Cap table', is_private: true },
    { id: 42, parent_id: 41, name: 'Term sheets', is_private: false },
    { id: 43, parent_id: null, name: 'Old decks', archived: true },
  ];
  assert.deepEqual(folderChainOf(folders, 42).map((f) => f.id), [40, 41, 42]);
  assert.deepEqual(folderChainOf(folders, '41').map((f) => f.id), [40, 41]);
  assert.deepEqual(folderChainOf(folders, null), []);
  assert.deepEqual(folderChainOf(folders, 99), []);
  // a loop in bad data stops
  assert.ok(folderChainOf([{ id: 1, parent_id: 2 }, { id: 2, parent_id: 1 }], 1).length <= 10);

  assert.equal(isLimitedPlace(open, []), false);
  assert.equal(isLimitedPlace(open, folderChainOf(folders, 40)), false);
  assert.equal(isLimitedPlace(open, folderChainOf(folders, 42)), true, 'below a more private folder');
  assert.equal(isLimitedPlace(open, folderChainOf(folders, 43)), true, 'an archived folder');
  assert.equal(isLimitedPlace({ ...open, archived: true }, []), true, 'an archived space');
  assert.equal(isLimitedPlace({ id: 5, audience: 'LIMITED' }, []), true);
  assert.equal(isLimitedPlace(null, []), true, 'nothing known reads as limited');

  assert.equal(rowIsLimited({ limited: true }, false), true);
  assert.equal(rowIsLimited({ limited: false }, true), false);
  assert.equal(rowIsLimited({}, false), false);
  assert.equal(rowIsLimited({}, () => true), true);
  assert.equal(rowIsLimited(null), true);
});

test('a filter at the top of a space looks through its folders; the plain view and a folder do not', () => {
  assert.deepEqual(listQuery({ spaceId: 4 }), { space_id: 4, sort: 'newest', archived: 0 });
  assert.deepEqual(listQuery({ spaceId: 4, filters: { sharing: 'UNKNOWN', kind: '' } }), { space_id: 4, within: 1, sort: 'newest', sharing: 'UNKNOWN', archived: 0 });
  assert.deepEqual(listQuery({ spaceId: 4, folderId: 41, filters: { kind: 'PITCH_DECK' }, sort: 'title', archived: true }),
    { space_id: 4, folder_id: 41, sort: 'title', kind: 'PITCH_DECK', archived: 1 });
});

test('the TaskFlow address keeps the app\'s own path', () => {
  assert.equal(appPath('/taskflow/'), '/taskflow');
  assert.equal(appPath('/'), '');
  assert.equal(appPath(undefined), '');
  assert.equal(taskflowAddress(12, { origin: 'https://example.com', base: '/taskflow/' }), 'https://example.com/taskflow/library/d/12');
  assert.equal(taskflowAddress(12, { origin: 'https://example.com', base: '/' }), 'https://example.com/library/d/12');
  assert.equal(taskflowAddress(3, { origin: 'https://example.com' }), 'https://example.com/library/d/3');
});

// ---------------------------------------------------------------- the access answer

test('asking about the Library again keeps the last answer on screen; another person never gets it', () => {
  clearLibraryAccess();
  assert.deepEqual(accessAnswer(null, null), { ...LIBRARY_OFF, loading: false });
  assert.deepEqual(accessAnswer(null, '7|t|true|false'), { ...LIBRARY_OFF, loading: true });

  const answer = { ...LIBRARY_OFF, on: true, has_spaces: true, shows: true };
  libraryAccessCache.set({ key: '7|t|true|false', data: answer, promise: null });
  assert.deepEqual(accessAnswer(libraryAccessCache.get(), '7|t|true|false'), { ...answer, loading: false });

  let told = 0;
  const stop = libraryAccessCache.subscribe(() => { told += 1; });
  refreshLibraryAccess();
  assert.equal(told, 1, 'the screens are told to ask again');
  const asking = libraryAccessCache.get();
  assert.equal(asking.key, null);
  assert.deepEqual(asking.last, answer);
  assert.deepEqual(accessAnswer(asking, '7|t|true|false'), { ...answer, loading: false, refreshing: true }, 'nothing unmounts while it asks');
  // the hook then sets a pending entry for the same key, carrying the last answer
  const pending = { key: '7|t|true|false', data: null, promise: Promise.resolve(), last: answer, lastKey: '7|t|true|false' };
  assert.deepEqual(accessAnswer(pending, '7|t|true|false'), { ...answer, loading: false, refreshing: true });
  // a different sign-in or switch position never sees it
  assert.deepEqual(accessAnswer(asking, '8|u|true|false'), { ...LIBRARY_OFF, loading: true });
  assert.deepEqual(accessAnswer(pending, '7|t|false|false'), { ...LIBRARY_OFF, loading: true });

  clearLibraryAccess();
  assert.equal(libraryAccessCache.get(), null);
  assert.equal(told, 2);
  refreshLibraryAccess();
  assert.equal(libraryAccessCache.get(), null, 'nothing to keep after a sign-out');
  stop();
});

// ---------------------------------------------------------------- after the walks

test('the finder starts a new search on its first document, so Ctrl or Shift Enter copies at once', () => {
  const folder = { type: 'folder', key: 'f44' };
  const doc = { type: 'item', key: 'i24' };
  assert.equal(firstDocumentRow([folder, folder, doc, doc]), 2, 'folders are listed first');
  assert.equal(firstDocumentRow([doc, folder]), 0);
  assert.equal(firstDocumentRow([folder]), 0, 'only folders: the first row');
  assert.equal(firstDocumentRow([]), 0);
  assert.equal(firstDocumentRow(null), 0);
});

test('a ⋯ menu hangs from the side of its button that keeps it on the screen', () => {
  // iPhone 13 (390 wide): the editor ⋯ at 155-191 would run to -19 from its right edge
  assert.equal(menuHangsLeft({ left: 155, right: 191 }, { width: 390 }), true);
  // 360 wide, the ⋯ at 290-326: it fits from the right edge (116 to 326)
  assert.equal(menuHangsLeft({ left: 290, right: 326 }, { width: 360 }), false);
  // asked to hang left: it does while it fits, else from the right edge
  assert.equal(menuHangsLeft({ left: 20, right: 56 }, { align: 'left', width: 360 }), true);
  assert.equal(menuHangsLeft({ left: 300, right: 336 }, { align: 'left', width: 360 }), false);
  // a screen too narrow either way: from the left, where it starts in view
  assert.equal(menuHangsLeft({ left: 100, right: 136 }, { align: 'left', width: 200 }), true);
  assert.equal(menuHangsLeft(null, { align: 'left' }), true);
  assert.equal(menuHangsLeft(null), false);
});

test('a space page counts its people as the card and the lock do: named super admins and people without the Library apart', () => {
  const list = {
    audience: 'LIMITED',
    people: [
      { id: 3, full_name: 'Sample Manager', role: 'MANAGE', uses_library: true, super_admin: false },
      { id: 1, full_name: 'Sample Super Admin', role: 'MANAGE', uses_library: true, super_admin: true },
      { id: 4, full_name: 'Sample Adder', role: 'ADD', uses_library: true, super_admin: false },
      { id: 9, full_name: 'Sample No Library', role: 'VIEW', uses_library: false, super_admin: false },
    ],
    departments: [],
    super_admins: 1,
  };
  assert.equal(countedPeople(list), 2);
  assert.equal(countedPeople({ people: [] }), 0);
  assert.equal(countedPeople(null), 0);
  // an older answer without the marks counts everyone, as before
  assert.equal(countedPeople({ people: [{ id: 1 }, { id: 2 }] }), 2);
});

test('the Library switched off meanwhile is told apart from a hidden document', () => {
  const off = Object.assign(new Error('The Library is switched off'), { status: 404 });
  const hidden = Object.assign(new Error('Not found'), { status: 404 });
  assert.equal(isSwitchedOff(off), true);
  assert.equal(isSwitchedOff(hidden), false);
  assert.equal(isSwitchedOff(Object.assign(new Error('The Library is switched off'), { status: 500 })), false);
  assert.equal(isSwitchedOff(null), false);
});

test('a newer version restored after it was withdrawn reads "not the current version", never "superseded" under an older one', () => {
  const day = (d) => d.slice(0, 10);
  const v1 = { no: 1, superseded_at: null, withdrawn_at: null };
  const v2 = { no: 2, superseded_at: '2026-12-18T04:36:00Z', withdrawn_at: null };
  assert.equal(versionStateWords(v2, v1, { formatDate: day }), ' · Not the current version (restored)');
  // an older version under a newer current one: superseded, as before
  const v3 = { version_no: 3, superseded_at: null, withdrawn_at: null };
  assert.equal(versionStateWords({ version_no: 2, superseded_at: '2026-12-01T10:00:00Z' }, v3, { formatDate: day }), ' · Superseded on 2026-12-01');
  assert.equal(versionStateWords(v1, v1), '', 'the current one');
  assert.equal(versionStateWords({ no: 2, superseded_at: '2026-12-01T10:00:00Z', withdrawn_at: '2026-12-02T10:00:00Z' }, v1), '', 'a withdrawn one says so itself');
  assert.equal(versionStateWords({ no: 2, superseded_at: '2026-12-01T10:00:00Z' }, null, { formatDate: day }), ' · Superseded on 2026-12-01', 'no current version known');
});
