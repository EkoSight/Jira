import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LINK_TYPES, LINK_TYPE_CODES, TILE_TONES, MAX_KEY_LENGTH, addressProblem, cleanUrl, detectLink, hostOf,
  isLinkType, isUsableAddress, linkLabel, linkTile, matchKey,
} from '../../shared/libraryLinks.js';
import {
  DATE_FIELDS, FIELD_LABELS, KINDS, KIND_CODES, KIND_GROUPS, fieldLabel, isKind, kindLabel, noticeDate, suggestKind,
} from '../../shared/libraryKinds.js';
import {
  AUDIENCE_LABELS, EXPECTED_SHARING, EXPECTED_SHARING_LABELS, SPACE_AUDIENCES, SPACE_COLORS, SPACE_ICONS,
  STARTER_KEYS, STARTER_SPACES, starterByKey,
} from '../../shared/libraryStarter.js';
import {
  FILLER_WORDS, MAX_WORDS, foldWord, highlightParts, kindsMatching, likeEscape, likePatterns, searchWords, wordForms,
} from '../../shared/librarySearch.js';

// Made-up file ids, people and organisations only.
const DOC_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
const FOLDER_ID = '1FolderIdExampleAbCdEfGhIjKlMnOp';

// ---------------------------------------------------------------- link types

test('every link type has a label and a tile with a 1 to 3 character mark and a known tone', () => {
  assert.ok(LINK_TYPE_CODES.length >= 24);
  for (const code of LINK_TYPE_CODES) {
    const { label, tile } = LINK_TYPES[code];
    assert.match(code, /^[A-Z][A-Z_]*$/, code);
    assert.ok(label && typeof label === 'string', code);
    assert.ok(tile.mark.length >= 1 && tile.mark.length <= 3, `${code} mark`);
    assert.ok(Object.hasOwn(TILE_TONES, tile.tone), `${code} tone ${tile.tone}`);
    assert.ok(code.length <= 30);
  }
  assert.ok(isLinkType('GOOGLE_DOC'));
  assert.equal(isLinkType('google-docs'), false, 'the task attachments provider names are not library codes');
  assert.deepEqual(linkTile('NOT_A_TYPE'), LINK_TYPES.WEB.tile);
  assert.equal(linkLabel('WEB', 'example.com'), 'Web link · example.com');
  assert.equal(linkLabel('NOT_A_TYPE'), 'Web link');
});

test('a table of addresses, one or more per type', () => {
  const table = [
    [`https://docs.google.com/document/d/${DOC_ID}/edit`, 'GOOGLE_DOC', 'Google Doc'],
    ['https://docs.google.com/spreadsheets/d/1SheetIdExampleAbCdEfGhIjK/edit#gid=0', 'GOOGLE_SHEET', 'Google Sheet'],
    ['https://docs.google.com/presentation/d/1SlidesIdExampleAbCdEfGhIj/edit', 'GOOGLE_SLIDES', 'Google Slides'],
    ['https://docs.google.com/document/d/1WordIdExampleAbCdEfGhIjKl/edit?usp=sharing&ouid=1&rtpof=true&sd=true', 'WORD_IN_DRIVE', 'Word in Drive'],
    ['https://docs.google.com/spreadsheets/d/1ExcelIdExampleAbCdEfGhIj/edit?rtpof=true&sd=true', 'EXCEL_IN_DRIVE', 'Excel in Drive'],
    ['https://docs.google.com/presentation/d/1PptIdExampleAbCdEfGhIjKl/edit?rtpof=true', 'POWERPOINT_IN_DRIVE', 'PowerPoint in Drive'],
    ['https://docs.google.com/forms/d/e/1FAIpQLSexampleFormIdAbCdEfGh/viewform', 'GOOGLE_FORM', 'Google Form'],
    ['https://docs.google.com/forms/d/1FormEditIdExampleAbCdEfGh/edit', 'GOOGLE_FORM', 'Google Form'],
    ['https://forms.gle/AbC123xyz', 'GOOGLE_FORM', 'Google Form'],
    ['https://docs.google.com/drawings/d/1DrawingIdExampleAbCdEfGh/edit', 'GOOGLE_DRAWING', 'Google Drawing'],
    ['https://drive.google.com/file/d/1DriveFileIdExampleAbCdEf/view?usp=sharing', 'DRIVE_FILE', 'Drive file'],
    [`https://drive.google.com/drive/folders/${FOLDER_ID}`, 'DRIVE_FOLDER', 'Drive folder'],
    ['https://www.canva.com/design/DAFexample1/AbCdEfGhIj/view', 'CANVA_DESIGN', 'Canva design'],
    ['https://canva.link/AbC123xyz', 'CANVA_LINK', 'Canva link (short)'],
    ['https://example-my.sharepoint.com/:x:/g/personal/ana_example_com/EAbCdEf', 'ONEDRIVE_EXCEL', 'Excel on OneDrive'],
    ['https://example-my.sharepoint.com/:p:/g/personal/ana_example_com/EAbCdEf', 'ONEDRIVE_POWERPOINT', 'PowerPoint on OneDrive'],
    ['https://example.sharepoint.com/:w:/r/sites/Sales/Shared%20Documents/Plan.docx', 'ONEDRIVE_WORD', 'Word on OneDrive'],
    ['https://example.sharepoint.com/:b:/s/Sales/EAbCdEf', 'ONEDRIVE_PDF', 'PDF on OneDrive'],
    ['https://example.sharepoint.com/:f:/s/Sales/EAbCdEf', 'ONEDRIVE_FOLDER', 'Folder on OneDrive'],
    ['https://onedrive.live.com/?id=ABC123&cid=DEF456', 'ONEDRIVE', 'OneDrive'],
    ['https://1drv.ms/u/s!AbCdEfGh', 'ONEDRIVE', 'OneDrive'],
    ['https://www.dropbox.com/s/AbC123/Plan.pdf?dl=0', 'DROPBOX', 'Dropbox'],
    ['https://www.notion.so/example/Sales-playbook-0123456789abcdef', 'NOTION', 'Notion'],
    ['https://www.figma.com/file/AbC123/Brand-board', 'FIGMA', 'Figma'],
    ['https://www.youtube.com/watch?v=AbCdEfGhIjK', 'VIDEO', 'Video'],
    ['https://www.loom.com/share/0123456789abcdef0123456789abcdef', 'VIDEO', 'Video'],
    ['https://example.com/files/Price-list.PDF', 'PDF', 'PDF'],
    ['https://www.example.com/about', 'WEB', 'Web link · example.com'],
  ];
  for (const [url, linkType, label] of table) {
    const found = detectLink(url);
    assert.ok(found, url);
    assert.equal(found.link_type, linkType, url);
    assert.equal(found.label, label, url);
    assert.ok(isLinkType(found.link_type));
  }
  const covered = new Set(table.map(([, linkType]) => linkType));
  for (const code of LINK_TYPE_CODES) assert.ok(covered.has(code), `the table covers ${code}`);
});

test('detectLink answers every field, site without www and the lower-case host', () => {
  const found = detectLink('  https://WWW.Example.com/Page?id=7  ');
  assert.deepEqual(Object.keys(found).sort(), ['canva_edit', 'clean_url', 'host', 'label', 'link_type', 'match_key', 'published', 'site']);
  assert.equal(found.site, 'example.com');
  assert.equal(found.host, 'www.example.com');
  assert.equal(found.clean_url, 'https://WWW.Example.com/Page?id=7', 'non-Google addresses stay as typed, trimmed');
  assert.equal(found.published, false);
  assert.equal(found.canva_edit, false);
  assert.equal(hostOf('https://Docs.Google.com:443/x'), 'docs.google.com');
  assert.equal(hostOf('not an address'), null);
});

// ---------------------------------------------------------------- the clean form

test('the clean form drops /u/N/ and authuser from Google addresses and keeps resourcekey, gid and the rest', () => {
  assert.equal(
    cleanUrl(`https://docs.google.com/document/u/1/d/${DOC_ID}/edit?authuser=1&usp=sharing`),
    `https://docs.google.com/document/d/${DOC_ID}/edit?usp=sharing`,
  );
  assert.equal(
    cleanUrl(`https://drive.google.com/file/u/2/d/${DOC_ID}/view?resourcekey=0-AbCdEf&authuser=ana%40example.com`),
    `https://drive.google.com/file/d/${DOC_ID}/view?resourcekey=0-AbCdEf`,
  );
  assert.equal(
    cleanUrl(`https://docs.google.com/spreadsheets/d/${DOC_ID}/edit?authuser=0&gid=123#gid=123`),
    `https://docs.google.com/spreadsheets/d/${DOC_ID}/edit?gid=123#gid=123`,
  );
  assert.equal(
    cleanUrl(`https://drive.google.com/drive/u/1/folders/${FOLDER_ID}?resourcekey=0-Xy`),
    `https://drive.google.com/drive/folders/${FOLDER_ID}?resourcekey=0-Xy`,
  );
  assert.equal(
    cleanUrl(`https://docs.google.com/document/d/${DOC_ID}/edit?authuser=1`),
    `https://docs.google.com/document/d/${DOC_ID}/edit`,
    'no empty ? is left behind',
  );
  assert.equal(
    cleanUrl(`https://docs.google.com/presentation/d/${DOC_ID}/edit?rtpof=true&sd=true`),
    `https://docs.google.com/presentation/d/${DOC_ID}/edit?rtpof=true&sd=true`,
  );
  assert.equal(
    cleanUrl('  https://Example.com/A?utm_source=news&authuser=1  '),
    'https://Example.com/A?utm_source=news&authuser=1',
    'other sites are only trimmed',
  );
  assert.equal(detectLink(`https://docs.google.com/document/u/1/d/${DOC_ID}/edit`).clean_url, `https://docs.google.com/document/d/${DOC_ID}/edit`);
});

// ---------------------------------------------------------------- match keys

test('rtpof links keep the file key', () => {
  assert.equal(matchKey(`https://docs.google.com/document/d/${DOC_ID}/edit?rtpof=true&sd=true`), `google:${DOC_ID}`);
  assert.equal(detectLink(`https://docs.google.com/document/d/${DOC_ID}/edit?rtpof=false`).link_type, 'GOOGLE_DOC');
});

test('edit, view, present and Drive links of one Google file share a key', () => {
  const forms = [
    `https://docs.google.com/presentation/d/${DOC_ID}/edit?usp=sharing`,
    `https://docs.google.com/presentation/d/${DOC_ID}/view`,
    `https://docs.google.com/presentation/u/1/d/${DOC_ID}/present`,
    `https://docs.google.com/a/example.com/presentation/d/${DOC_ID}/edit`,
    `https://docs.google.com/presentation/d/${DOC_ID}/edit?rtpof=true`,
    `https://drive.google.com/file/d/${DOC_ID}/view`,
    `https://drive.google.com/file/u/0/d/${DOC_ID}/view?usp=drive_link`,
    `https://drive.google.com/open?id=${DOC_ID}`,
    `https://drive.google.com/uc?id=${DOC_ID}&export=download`,
    `https://docs.google.com/uc?id=${DOC_ID}`,
  ];
  for (const url of forms) assert.equal(matchKey(url), `google:${DOC_ID}`, url);
  assert.equal(matchKey(`https://docs.google.com/spreadsheets/d/${DOC_ID}/edit#gid=5`), `google:${DOC_ID}`, 'tabs of one Sheet are one file');
});

test('Drive folder links share a gfolder key', () => {
  const forms = [
    `https://drive.google.com/drive/folders/${FOLDER_ID}`,
    `https://drive.google.com/drive/u/1/folders/${FOLDER_ID}?usp=sharing`,
    `https://drive.google.com/drive/mobile/folders/${FOLDER_ID}`,
    `https://drive.google.com/drive/u/0/mobile/folders/${FOLDER_ID}?resourcekey=0-AbC`,
    `https://drive.google.com/folderview?id=${FOLDER_ID}`,
  ];
  for (const url of forms) {
    const found = detectLink(url);
    assert.equal(found.link_type, 'DRIVE_FOLDER', url);
    assert.equal(found.match_key, `gfolder:${FOLDER_ID}`, url);
  }
  assert.notEqual(matchKey(`https://drive.google.com/drive/folders/${FOLDER_ID}`), matchKey(`https://drive.google.com/file/d/${FOLDER_ID}/view`));
});

test('YouTube and Loom keys', () => {
  const youtube = [
    'https://www.youtube.com/watch?v=AbCdEfGhIjK',
    'https://youtube.com/watch?v=AbCdEfGhIjK&t=30s',
    'https://m.youtube.com/watch?v=AbCdEfGhIjK',
    'https://youtu.be/AbCdEfGhIjK?si=XyZ',
    'https://www.youtube.com/shorts/AbCdEfGhIjK',
    'https://www.youtube.com/embed/AbCdEfGhIjK',
  ];
  for (const url of youtube) {
    assert.equal(detectLink(url).link_type, 'VIDEO', url);
    assert.equal(matchKey(url), 'yt:AbCdEfGhIjK', url);
  }
  assert.notEqual(matchKey('https://youtu.be/AbCdEfGhIjK'), matchKey('https://youtu.be/abcdefghijk'), 'video ids are case-sensitive');
  assert.equal(matchKey('https://www.loom.com/share/0123456789abcdef0123456789abcdef?sid=1'), 'loom:0123456789abcdef0123456789abcdef');
  assert.equal(matchKey('https://www.loom.com/embed/0123456789abcdef0123456789abcdef'), 'loom:0123456789abcdef0123456789abcdef');
  assert.equal(matchKey('https://www.youtube.com/playlist?list=PLexample'), 'www.youtube.com/playlist?list=PLexample');
});

test('Canva designs share a key across view and edit links, and the edit link is flagged', () => {
  const view = detectLink('https://www.canva.com/design/DAFexample1/AbCdEfGhIj/view?utm_content=x&utm_source=sharebutton');
  const edit = detectLink('https://www.canva.com/design/DAFexample1/edit');
  const editWithToken = detectLink('https://www.canva.com/design/DAFexample1/XyZ123/edit?utm_medium=link');
  assert.equal(view.match_key, 'canva:DAFexample1');
  assert.equal(edit.match_key, 'canva:DAFexample1');
  assert.equal(editWithToken.match_key, 'canva:DAFexample1');
  assert.equal(view.canva_edit, false);
  assert.equal(edit.canva_edit, true);
  assert.equal(editWithToken.canva_edit, true);
  assert.equal(detectLink('https://www.canva.com/templates/').link_type, 'WEB');
});

test('pages told apart only by ?id= stay apart, and query order does not matter', () => {
  assert.notEqual(matchKey('https://example.com/page?id=1'), matchKey('https://example.com/page?id=2'));
  assert.equal(matchKey('https://example.com/p?b=2&a=1'), matchKey('https://example.com/p?a=1&b=2'));
  assert.equal(matchKey('https://example.com/p?a=1'), 'example.com/p?a=1');
  assert.equal(matchKey('http://example.com/p#top'), matchKey('https://example.com/p'), 'scheme and fragment are not part of the key');
});

test('short links keep their case; the host does not', () => {
  assert.notEqual(matchKey('https://canva.link/AbC'), matchKey('https://canva.link/abc'));
  assert.notEqual(matchKey('https://www.dropbox.com/s/AbC123/deck.pdf'), matchKey('https://www.dropbox.com/s/abc123/deck.pdf'));
  assert.equal(matchKey('https://CANVA.link/AbC'), 'canva.link/AbC');
  assert.equal(matchKey('https://Example.COM/Report'), 'example.com/Report');
});

test('fallback keys leave out utm_*, usp, fbclid and gclid, and keep the rest', () => {
  assert.equal(
    matchKey('https://example.com/a?utm_source=x&UTM_Medium=y&fbclid=z&gclid=g&usp=s&ref=1'),
    'example.com/a?ref=1',
  );
  assert.equal(matchKey('https://example.com/a?utm_campaign=launch'), 'example.com/a');
  assert.equal(matchKey('https://example.com:8443/a'), 'example.com:8443/a', 'a port that is not the default is kept');
});

test('a very long fallback key is shortened to a stable, distinct key', () => {
  const long = (n) => `https://example.com/${'a'.repeat(900)}?n=${n}`;
  const one = matchKey(long(1));
  assert.ok(one.length <= MAX_KEY_LENGTH);
  assert.equal(one, matchKey(long(1)));
  assert.notEqual(one, matchKey(long(2)));
});

test('published Google links are recognised from the address and keyed apart from the file', () => {
  const slides = detectLink('https://docs.google.com/presentation/d/e/2PACX-1vExampleAbCdEf/pub?start=false&loop=false');
  assert.equal(slides.link_type, 'GOOGLE_SLIDES');
  assert.equal(slides.published, true);
  assert.equal(slides.match_key, 'docs.google.com/presentation/d/e/2PACX-1vExampleAbCdEf/pub?loop=false&start=false');
  const sheet = detectLink('https://docs.google.com/spreadsheets/d/e/2PACX-1vExampleAbCdEf/pubhtml?gid=0&single=true');
  assert.equal(sheet.link_type, 'GOOGLE_SHEET');
  assert.equal(sheet.published, true);
  const doc = detectLink('https://docs.google.com/document/d/e/2PACX-1vExampleAbCdEf/pub');
  assert.equal(doc.link_type, 'GOOGLE_DOC');
  assert.equal(doc.published, true);
  assert.equal(detectLink(`https://docs.google.com/document/d/${DOC_ID}/edit`).published, false);
  assert.equal(detectLink('https://docs.google.com/forms/d/e/1FAIpQLSexampleFormIdAbCdEfGh/viewform').published, false, 'a form answer link is not published');
});

// ---------------------------------------------------------------- refused addresses

test('refused addresses: not http(s), credentials, this machine, private and link-local ranges, intranet names', () => {
  const refused = [
    'javascript:alert(1)',
    'data:text/html,<b>hi</b>',
    'ftp://example.com/file.pdf',
    'file:///etc/passwd',
    'mailto:ana@example.com',
    'http://localhost:3000/x',
    'http://app.localhost/',
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://0.0.0.0/',
    'http://10.1.2.3/doc',
    'http://172.16.0.1/',
    'http://172.31.255.1/',
    'http://192.168.0.10/',
    'http://169.254.169.254/latest/meta-data',
    'http://100.64.0.1/',
    'http://[::1]/',
    'http://[::]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fe80::1]/',
    'http://[fd00::1]/',
    'https://ana:secret@example.com/deck',
    'https://ana@example.com/deck',
    'http://fileserver/docs',
    'http://printer.local/',
    'http://wiki.internal/page',
    'http://10.example.com/',
    'not an address',
    'example.com/no-scheme',
    '',
    '   ',
    null,
    undefined,
    42,
    `https://example.com/${'a'.repeat(2100)}`,
  ];
  for (const url of refused) {
    assert.equal(isUsableAddress(url), false, String(url));
    assert.equal(detectLink(url), null, String(url));
    assert.equal(matchKey(url), null, String(url));
    assert.equal(cleanUrl(url), null, String(url));
    assert.equal(typeof addressProblem(url), 'string', String(url));
  }
  assert.equal(addressProblem('javascript:alert(1)'), 'Only http and https links can be saved');
  assert.equal(addressProblem('http://localhost/'), 'That address is not reachable outside this machine');
  assert.equal(addressProblem('not an address'), 'That does not look like a web address');
  assert.match(addressProblem('https://ana:secret@example.com/'), /user name or password/);
});

test('ordinary addresses, public IPs and IPv6 are accepted', () => {
  const accepted = [
    'https://example.com',
    'http://example.com/a',
    'https://8.8.8.8/',
    'https://172.32.0.1/',
    'https://[2606:4700::1111]/',
    'https://sub.example.co.in/x?y=1#z',
    `https://docs.google.com/document/d/${DOC_ID}/edit`,
  ];
  for (const url of accepted) {
    assert.equal(addressProblem(url), null, url);
    assert.ok(detectLink(url), url);
  }
});

// ---------------------------------------------------------------- kinds

test('every kind has a label, a group and lower-case search words; OTHER exists', () => {
  assert.ok(isKind('OTHER'));
  assert.equal(new Set(KIND_CODES).size, KIND_CODES.length);
  const grouped = KIND_GROUPS.flatMap((group) => group.kinds);
  assert.deepEqual([...grouped].sort(), [...KIND_CODES].sort(), 'each kind is in exactly one group');
  for (const code of KIND_CODES) {
    const k = KINDS[code];
    assert.match(code, /^[A-Z][A-Z_]*$/, code);
    assert.ok(k.label, code);
    assert.ok(KIND_GROUPS.some((group) => group.code === k.group), `${code} group`);
    for (const word of k.words) assert.equal(word, word.toLowerCase(), `${code} word ${word}`);
    for (const field of k.fields) assert.ok(FIELD_LABELS[field], `${code} field ${field}`);
    for (const field of Object.keys(k.dateLabels)) assert.ok(DATE_FIELDS.includes(field), `${code} date ${field}`);
  }
  assert.deepEqual(KIND_GROUPS.map((group) => group.label), ['Decks and documents', 'Policies', 'Agreements', 'Company and IP', 'Other']);
  assert.ok(KINDS.MOU.words.includes('memorandum of understanding'));
  assert.ok(KINDS.NDA.words.includes('non-disclosure'));
  assert.ok(KINDS.PITCH_DECK.words.includes('investor deck'));
  assert.equal(isKind('mou'), false);
  assert.equal(isKind('toString'), false);
  assert.equal(kindLabel('PROCEDURE'), 'Procedure (SOP)');
  assert.equal(kindLabel('NOT_A_KIND'), 'Other');
});

test('the kind decides the extra fields and the date labels', () => {
  assert.deepEqual(KINDS.PITCH_DECK.fields, []);
  assert.deepEqual(KINDS.POLICY.fields, ['review_on']);
  assert.ok(KINDS.MOU.fields.includes('notice_days'));
  assert.ok(KINDS.TRADEMARK.fields.includes('details.class'));
  assert.ok(KINDS.PATENT.fields.includes('details.next_fee_due'));
  assert.equal(fieldLabel('MOU', 'expires_on'), 'Ends on');
  assert.equal(fieldLabel('TRADEMARK', 'expires_on'), 'Valid until');
  assert.equal(fieldLabel('MOU', 'effective_on'), 'Starts on');
  assert.equal(fieldLabel('POLICY', 'review_on'), 'Review by');
  assert.equal(fieldLabel('OTHER', 'counterparty'), 'Other party');
  assert.ok(KINDS.OTHER.fields.length >= 10, 'Other shows every field, all optional');
});

test('suggestKind: the link type when it settles it, then the title, then the folder, then the type, else OTHER', () => {
  const cases = [
    [{ link_type: 'DRIVE_FOLDER', title: 'MOUs signed' }, 'FOLDER'],
    [{ link_type: 'ONEDRIVE_FOLDER' }, 'FOLDER'],
    [{ link_type: 'VIDEO', title: 'Pitch deck walkthrough' }, 'VIDEO'],
    [{ link_type: 'GOOGLE_FORM', title: 'Onboarding' }, 'FORM'],
    [{ link_type: 'GOOGLE_DOC', title: 'Sample Agro MOU' }, 'MOU'],
    [{ link_type: 'PDF', title: 'Sample Agro MoU (signed)' }, 'MOU'],
    [{ link_type: 'GOOGLE_DOC', title: 'Memorandum of understanding with Example Capital' }, 'MOU'],
    [{ link_type: 'GOOGLE_DOC', title: 'NDA with Example Capital' }, 'NDA'],
    [{ link_type: 'GOOGLE_DOC', title: 'Non-disclosure agreement' }, 'NDA'],
    [{ link_type: 'GOOGLE_DOC', title: 'NDA format' }, 'FORM'],
    [{ link_type: 'GOOGLE_DOC', title: 'Office lease agreement' }, 'LEASE'],
    [{ link_type: 'GOOGLE_DOC', title: 'Service agreement' }, 'CONTRACT'],
    [{ link_type: 'PDF', title: 'Trademark registration certificate' }, 'TRADEMARK'],
    [{ link_type: 'PDF', title: 'GST return March' }, 'STATUTORY_FILING'],
    [{ link_type: 'PDF', title: 'GST registration' }, 'CERTIFICATE'],
    [{ link_type: 'GOOGLE_DOC', title: 'Leave policy' }, 'POLICY'],
    [{ link_type: 'GOOGLE_SLIDES', title: 'Investor deck v7' }, 'PITCH_DECK'],
    [{ link_type: 'GOOGLE_SLIDES', title: 'Sample Agro intro', folderName: 'Pitch decks' }, 'PITCH_DECK'],
    [{ link_type: 'GOOGLE_SLIDES', title: 'Q3 board review' }, 'PRESENTATION'],
    [{ link_type: 'GOOGLE_SHEET', title: 'Q3 numbers' }, 'SPREADSHEET'],
    [{ link_type: 'CANVA_DESIGN', title: 'Diwali post' }, 'DESIGN'],
    [{ link_type: 'GOOGLE_DOC', title: 'Notes' }, 'OTHER'],
    [{}, 'OTHER'],
  ];
  for (const [input, expected] of cases) assert.equal(suggestKind(input), expected, JSON.stringify(input));
  assert.equal(suggestKind(), 'OTHER');
  for (const starter of STARTER_SPACES) {
    for (const f of starter.folders) assert.ok(isKind(suggestKind({ link_type: 'GOOGLE_DOC', folderName: f.name })), f.name);
  }
});

test('noticeDate is the end date minus the notice period, or null', () => {
  assert.equal(noticeDate({ expires_on: '2027-03-31', notice_days: 30 }), '2027-03-01');
  assert.equal(noticeDate({ expires_on: '2027-03-31', notice_days: 0 }), '2027-03-31');
  assert.equal(noticeDate({ expires_on: '2028-03-01', notice_days: 1 }), '2028-02-29', 'leap day');
  assert.equal(noticeDate({ expires_on: '2027-01-15', notice_days: '30' }), '2026-12-16');
  assert.equal(noticeDate({ expires_on: new Date(Date.UTC(2027, 5, 30)), notice_days: 90 }), '2027-04-01');
  assert.equal(noticeDate({ expires_on: '2027-03-31', notice_days: null }), null);
  assert.equal(noticeDate({ expires_on: '2027-03-31' }), null);
  assert.equal(noticeDate({ expires_on: null, notice_days: 30 }), null);
  assert.equal(noticeDate({ expires_on: '2027-02-30', notice_days: 1 }), null, 'not a real date');
  assert.equal(noticeDate({ expires_on: '2027-03-31', notice_days: -1 }), null);
  assert.equal(noticeDate({ expires_on: '2027-03-31', notice_days: 3651 }), null);
  assert.equal(noticeDate({ expires_on: '2027-03-31', notice_days: 1.5 }), null);
  assert.equal(noticeDate(), null);
});

// ---------------------------------------------------------------- starters

test('the 13 starter spaces, in the plan order, with stable keys and only allowed values', () => {
  assert.equal(STARTER_SPACES.length, 13);
  assert.deepEqual(STARTER_SPACES.map((s) => s.name), [
    'Company papers', 'Investors & fundraising', 'Business plan & strategy', 'Finance & tax', 'Agreements & MOUs',
    'Patents & trademarks', 'Research & product', 'Grants & schemes', 'Sales & proposals', 'Marketing', 'Brand kit',
    'Policies & handbook', 'Forms & letterheads',
  ]);
  assert.equal(new Set(STARTER_KEYS).size, 13);
  assert.deepEqual(STARTER_KEYS, STARTER_SPACES.map((s) => s.key));
  for (const s of STARTER_SPACES) {
    assert.match(s.key, /^[a-z][a-z0-9_]*$/, s.key);
    assert.ok(SPACE_AUDIENCES.includes(s.audience), s.key);
    assert.ok(EXPECTED_SHARING.includes(s.expected_sharing), s.key);
    assert.ok(SPACE_COLORS.includes(s.color), s.key);
    assert.doesNotMatch(s.color, /#|^[0-9a-f]{3,8}$/i, `${s.key} colour is a name, never a hex value`);
    assert.ok(SPACE_ICONS.includes(s.icon), s.key);
    assert.equal(s.everyone_can_add, false, s.key);
    assert.match(s.description, /^[A-Z][^.]*\.$/, `${s.key} description is one plain sentence`);
    assert.ok(s.access_hint, s.key);
    if (s.expected_sharing === 'RESTRICTED') assert.equal(s.departments_hint, null, `${s.key} takes named people only`);
    assert.ok(s.folders.length >= 4, s.key);
    assert.equal(new Set(s.folders.map((f) => f.name)).size, s.folders.length, `${s.key} folder names are unique`);
    for (const f of s.folders) {
      assert.deepEqual(Object.keys(f).sort(), ['description', 'name', 'private_hint']);
      assert.equal(typeof f.private_hint, 'boolean');
    }
  }
  const privateHints = STARTER_SPACES.flatMap((s) => s.folders.filter((f) => f.private_hint).map((f) => `${s.key}/${f.name}`));
  assert.deepEqual(privateHints, ['investors_fundraising/Term sheets & agreements', 'investors_fundraising/Cap table']);
  assert.equal(starterByKey('marketing').audience, 'EVERYONE');
  assert.equal(starterByKey('marketing').expected_sharing, 'ANYONE_WITH_LINK');
  assert.equal(starterByKey('research_product').departments_hint, 'R&D');
  assert.equal(starterByKey('sales_proposals').departments_hint, 'Sales');
  assert.equal(starterByKey('nope'), null);
  assert.equal(AUDIENCE_LABELS.EVERYONE, 'Everyone');
  assert.equal(EXPECTED_SHARING_LABELS.DOMAIN, 'Within the company');
});

test('the starter list holds no people, contact details or templates/assets wording', () => {
  const text = JSON.stringify(STARTER_SPACES);
  assert.doesNotMatch(text, /@|\b\d{10}\b|https?:/);
  assert.doesNotMatch(text, /\b(templates?|assets?)\b/i, 'those words already mean email things in TaskFlow');
  assert.doesNotMatch(text, /\b(personnel|payroll|salary)\b/i, 'kept out on purpose');
});

test('space icons exist in the shared Icon set (folder arrives with the Library)', () => {
  const ui = readFileSync(new URL('../src/components/ui.jsx', import.meta.url), 'utf8');
  for (const icon of SPACE_ICONS.filter((name) => name !== 'folder')) {
    assert.match(ui, new RegExp(`^\\s*${icon}: '`, 'm'), icon);
  }
});

// ---------------------------------------------------------------- search

test('searchWords drops filler while other words remain, folds plurals, dedupes and keeps at most 8', () => {
  assert.deepEqual(searchWords('latest investor deck'), ['investor', 'deck']);
  assert.deepEqual(searchWords('MOUs'), ['mou']);
  assert.deepEqual(searchWords('policies'), ['policy']);
  assert.deepEqual(searchWords('Our final NDAs for Sample Agro'), ['nda', 'sample', 'agro']);
  assert.ok(searchWords('the latest').length >= 1, 'only filler: the words are kept');
  assert.deepEqual(searchWords('Pitch-deck, NDA!'), ['pitch', 'deck', 'nda']);
  assert.deepEqual(searchWords('R&D lab reports'), ['r&d', 'lab', 'report']);
  assert.deepEqual(searchWords("director's report"), ['director', 'report']);
  assert.deepEqual(searchWords('deck decks DECK'), ['deck']);
  assert.deepEqual(searchWords('business class gst'), ['business', 'class', 'gst']);
  assert.deepEqual(searchWords('form 16'), ['form', '16']);
  assert.equal(searchWords('one two three four five six seven eight nine ten').length, MAX_WORDS);
  assert.deepEqual(searchWords(''), []);
  assert.deepEqual(searchWords(null), []);
  assert.ok(FILLER_WORDS.includes('latest'));
});

test('foldWord and wordForms', () => {
  assert.equal(foldWord('mous'), 'mou');
  assert.equal(foldWord('decks'), 'deck');
  assert.equal(foldWord('policies'), 'policy');
  assert.equal(foldWord('branches'), 'branch');
  assert.equal(foldWord('addresses'), 'address');
  assert.equal(foldWord('business'), 'business');
  assert.equal(foldWord('ads'), 'ads');
  assert.deepEqual(wordForms('policy'), ['policy', 'policies']);
  assert.deepEqual(wordForms('day'), ['day']);
  assert.deepEqual(wordForms('deck'), ['deck']);
});

test('likeEscape escapes % _ and the backslash; likePatterns wraps each form', () => {
  assert.equal(likeEscape('50%_off'), '50\\%\\_off');
  assert.equal(likeEscape('a\\b'), 'a\\\\b');
  assert.equal(likeEscape('plain'), 'plain');
  assert.deepEqual(likePatterns('policy'), ['%policy%', '%policies%']);
  assert.deepEqual(likePatterns('100%'), ['%100\\%%']);
});

test('kindsMatching finds kinds by label and search words', () => {
  assert.deepEqual(kindsMatching('mou'), ['MOU']);
  assert.ok(kindsMatching('mous').includes('MOU'));
  assert.ok(kindsMatching('memorandum').includes('MOU'));
  assert.ok(kindsMatching('disclosure').includes('NDA'));
  assert.ok(kindsMatching('confidentiality').includes('NDA'));
  assert.ok(kindsMatching('deck').includes('PITCH_DECK'));
  assert.ok(kindsMatching('investor').includes('PITCH_DECK'));
  assert.ok(kindsMatching('policy').includes('POLICY'));
  assert.ok(kindsMatching('sop').includes('PROCEDURE'));
  assert.ok(kindsMatching('trademark').includes('TRADEMARK'));
  assert.equal(kindsMatching('po').includes('PROPOSAL'), false, 'short words match whole words only');
  assert.deepEqual(kindsMatching(''), []);
  assert.deepEqual(kindsMatching('zzzz'), []);
  for (const word of searchWords('latest investor deck')) {
    assert.ok(kindsMatching(word).includes('PITCH_DECK'), `"${word}" finds a Pitch deck by its kind`);
  }
});

test('highlightParts marks the matching words for bold, case-insensitively', () => {
  assert.deepEqual(highlightParts('Pitch deck v7', ['deck']), [
    { text: 'Pitch ', hit: false }, { text: 'deck', hit: true }, { text: ' v7', hit: false },
  ]);
  assert.deepEqual(highlightParts('HR Policies', ['policy']), [{ text: 'HR ', hit: false }, { text: 'Policies', hit: true }]);
  assert.deepEqual(highlightParts('Sample Agro MOU', ['mou', 'sample']), [
    { text: 'Sample', hit: true }, { text: ' Agro ', hit: false }, { text: 'MOU', hit: true },
  ]);
  assert.deepEqual(highlightParts('Investor deck', []), [{ text: 'Investor deck', hit: false }]);
  assert.deepEqual(highlightParts('', ['deck']), []);
  assert.deepEqual(highlightParts('a+b (c)', ['+b']), [{ text: 'a', hit: false }, { text: '+b', hit: true }, { text: ' (c)', hit: false }]);
  assert.equal(highlightParts('Decks and decks', ['deck']).map((p) => p.text).join(''), 'Decks and decks');
});

// ---------------------------------------------------------------- (1b) the form's fields, the dates, the variants, the place

test('1b kindFields: the plan\'s fields per kind, in order, with labels, types and where each is kept', async () => {
  const { kindFields, detailKeys, FIELD_TYPES, NOTICE_LABEL } = await import('../../shared/libraryKinds.js');
  const keys = (code) => kindFields(code).map((f) => `${f.in === 'details' ? 'details.' : ''}${f.key}`);
  assert.deepEqual(kindFields('PITCH_DECK'), []);
  assert.deepEqual(kindFields('FOLDER'), []);
  assert.deepEqual(kindFields('POLICY'), [{ key: 'review_on', label: 'Review by', type: 'date', in: 'column' }]);
  assert.deepEqual(keys('PROCEDURE'), ['review_on']);
  for (const code of ['MOU', 'NDA', 'CONTRACT', 'TERM_SHEET', 'LETTER_OF_INTENT', 'LEASE']) {
    assert.deepEqual(keys(code), ['counterparty', 'reference_no', 'signed_on', 'effective_on', 'expires_on', 'notice_days'], code);
  }
  assert.deepEqual(kindFields('MOU').map((f) => f.label), ['Other party', 'Reference no.', 'Signed on', 'Starts on', 'Ends on', 'Notice period (days)']);
  assert.deepEqual(kindFields('MOU').map((f) => f.type), ['text', 'text', 'date', 'date', 'date', 'number']);
  assert.equal(kindFields('MOU')[0].max, 200);
  for (const code of ['CERTIFICATE', 'LICENCE', 'BOARD_RESOLUTION', 'STATUTORY_FILING', 'DESIGN_REGISTRATION', 'COPYRIGHT', 'DOMAIN']) {
    assert.deepEqual(keys(code), ['reference_no', 'jurisdiction', 'filed_on', 'granted_on', 'expires_on'], code);
  }
  assert.deepEqual(kindFields('TRADEMARK').map((f) => f.label), ['Reference no.', 'Office or jurisdiction', 'Filed on', 'Granted or registered on', 'Valid until', 'Class']);
  assert.deepEqual(kindFields('TRADEMARK').at(-1), { key: 'class', label: 'Class', type: 'text', in: 'details', max: 40 });
  assert.deepEqual(kindFields('PATENT').at(-1), { key: 'next_fee_due', label: 'Next fee due', type: 'date', in: 'details' });
  assert.equal(kindFields('OTHER').length, 10, 'Other: every column, all optional');
  assert.deepEqual(kindFields('NOT_A_KIND'), kindFields('OTHER'));
  assert.deepEqual(detailKeys('TRADEMARK'), ['class']);
  assert.deepEqual(detailKeys('PATENT'), ['next_fee_due']);
  assert.deepEqual(detailKeys('MOU'), []);
  for (const f of KIND_CODES.flatMap((c) => KINDS[c].fields)) assert.ok(FIELD_TYPES[f], f);
  assert.ok(!KIND_CODES.some((c) => kindFields(c).some((f) => f.label === NOTICE_LABEL)), '"Renew or give notice by" is never a field');
});

test('1b kindDateProblem: it cannot end before it starts; anything else is left alone', async () => {
  const { kindDateProblem } = await import('../../shared/libraryKinds.js');
  assert.equal(kindDateProblem({ kind: 'MOU', effective_on: '2027-04-01', expires_on: '2027-03-31' }), "Ends on can't be before Starts on");
  assert.equal(kindDateProblem({ kind: 'MOU', effective_on: '2027-04-01', expires_on: '2027-04-01' }), null, 'the same day');
  assert.equal(kindDateProblem({ kind: 'MOU', effective_on: '2027-04-01' }), null);
  assert.equal(kindDateProblem({ kind: 'MOU', expires_on: '2027-04-01' }), null);
  assert.equal(kindDateProblem({ kind: 'OTHER', effective_on: '2027-04-01', expires_on: '2026-01-01' }), "Ends on can't be before Starts on");
  assert.equal(kindDateProblem({ kind: 'TRADEMARK', effective_on: '2027-04-01', expires_on: '2026-01-01' }), "Valid until can't be before Starts on");
  assert.equal(kindDateProblem({ kind: 'MOU', effective_on: '2027-02-30', expires_on: '2026-01-01' }), null, 'not a real date: the date check says so');
  assert.equal(kindDateProblem(), null);
});

test('1b nextDate and datesAhead: the nearest date that matters for the kind, today or later', async () => {
  const { DATE_SOURCE_KINDS, datesAhead, nextDate } = await import('../../shared/libraryKinds.js');
  const today = '2027-01-10';
  const mou = { kind: 'MOU', expires_on: '2027-03-31', notice_days: 30 };
  assert.deepEqual(datesAhead(mou, today), [
    { key: 'notice_on', label: 'Renew or give notice by', date: '2027-03-01' },
    { key: 'expires_on', label: 'Ends on', date: '2027-03-31' },
  ]);
  assert.equal(nextDate(mou, today), '2027-03-01', 'the notice date first');
  assert.equal(nextDate(mou, '2027-03-02'), '2027-03-31', 'then the end, once the notice date has passed');
  assert.equal(nextDate(mou, '2027-03-31'), '2027-03-31', 'today counts');
  assert.equal(nextDate(mou, '2027-04-01'), null, 'all passed');
  assert.deepEqual(datesAhead({ kind: 'MOU', expires_on: '2027-03-31', notice_days: 0 }, today).map((d) => d.key), ['notice_on', 'expires_on'], 'the same day: notice first');
  assert.equal(nextDate({ kind: 'TRADEMARK', expires_on: '2027-05-01' }, today), '2027-05-01');
  assert.equal(datesAhead({ kind: 'TRADEMARK', expires_on: '2027-05-01' }, today)[0].label, 'Valid until');
  assert.equal(nextDate({ kind: 'TRADEMARK', expires_on: '2027-05-01', notice_days: 10 }, today), '2027-05-01', 'no notice period for a trademark');
  assert.deepEqual(datesAhead({ kind: 'PATENT', expires_on: '2040-01-01', details: { next_fee_due: '2027-02-01' } }, today)[0], { key: 'next_fee_due', label: 'Next fee due', date: '2027-02-01' });
  assert.equal(nextDate({ kind: 'TRADEMARK', details: { next_fee_due: '2027-02-01' } }, today), null, 'Next fee due counts for patents only');
  assert.deepEqual(datesAhead({ kind: 'POLICY', review_on: '2027-06-30', expires_on: '2027-01-20' }, today), [{ key: 'review_on', label: 'Review by', date: '2027-06-30' }]);
  assert.equal(nextDate({ kind: 'PITCH_DECK', expires_on: '2027-01-20', review_on: '2027-01-20' }, today), null, 'decks and documents have no dates');
  assert.equal(nextDate({ kind: 'OTHER', review_on: '2027-02-01', expires_on: '2027-03-01', notice_days: 40 }, today), '2027-01-20', 'Other: every date');
  assert.equal(nextDate({ kind: 'NOT_A_KIND', review_on: '2027-02-01' }, today), '2027-02-01', 'an unknown kind reads as Other');
  assert.equal(nextDate({ kind: 'MOU', expires_on: '2027-02-30' }, today), null, 'not a real date');
  assert.equal(nextDate({}, today), null);
  assert.ok(DATE_SOURCE_KINDS.notice_on.includes('LEASE') && !DATE_SOURCE_KINDS.notice_on.includes('PATENT'));
  assert.deepEqual([...DATE_SOURCE_KINDS.next_fee_due], ['PATENT']);
});

test('1b suggestKind: title words for agreements, IP papers and policies', () => {
  const cases = [
    ['Distributor agreement with Sample Agro', 'CONTRACT'],
    ['Service level agreement', 'CONTRACT'],
    ['Master services agreement', 'CONTRACT'],
    ['Partnership deed', 'CONTRACT'],
    ['Addendum to the supply contract', 'CONTRACT'],
    ['Lease deed for the Sample office', 'LEASE'],
    ['Investment agreement Example Capital', 'TERM_SHEET'],
    ['Convertible note Example Capital', 'TERM_SHEET'],
    ['SHA Example Capital', 'TERM_SHEET'],
    ['TM application class 31', 'TRADEMARK'],
    ['Trade mark certificate', 'TRADEMARK'],
    ['PCT filing for the sensor', 'PATENT'],
    ['Provisional specification draft', 'PATENT'],
    ['Patent filing receipt', 'PATENT'],
    ['Employee handbook', 'POLICY'],
    ['Code of ethics', 'POLICY'],
    ['Whistleblower rules', 'POLICY'],
    ['HR guidelines', 'POLICY'],
    ['Brand guidelines', 'BRAND_GUIDELINES'],
    ['Onboarding checklist', 'PROCEDURE'],
    ['Office insurance policy', 'OTHER'],
  ];
  for (const [title, expected] of cases) assert.equal(suggestKind({ link_type: 'GOOGLE_DOC', title }), expected, title);
});

test('1b linkVariants: Slides as a slideshow, Make a copy and PDF for native files, preview and download for Drive files', async () => {
  const { VARIANT_LABELS, linkVariants } = await import('../../shared/libraryLinks.js');
  const urls = (input) => Object.fromEntries(linkVariants(input).map((v) => [v.key, v.url]));
  const slides = `https://docs.google.com/presentation/d/${DOC_ID}/edit?usp=sharing`;
  assert.deepEqual(linkVariants(slides), [
    { key: 'PRESENT', label: 'Link that opens as a slideshow', url: `https://docs.google.com/presentation/d/${DOC_ID}/present` },
    { key: 'COPY', label: 'Link that offers "Make a copy"', url: `https://docs.google.com/presentation/d/${DOC_ID}/copy` },
    { key: 'PDF', label: 'PDF download link', url: `https://docs.google.com/presentation/d/${DOC_ID}/export/pdf` },
  ]);
  assert.deepEqual(urls(`https://docs.google.com/document/u/1/d/${DOC_ID}/edit?authuser=1`), {
    COPY: `https://docs.google.com/document/d/${DOC_ID}/copy`,
    PDF: `https://docs.google.com/document/d/${DOC_ID}/export?format=pdf`,
  });
  assert.deepEqual(urls(`https://docs.google.com/spreadsheets/d/${DOC_ID}/edit?resourcekey=0-AbC_dEf#gid=123`), {
    COPY: `https://docs.google.com/spreadsheets/d/${DOC_ID}/copy?resourcekey=0-AbC_dEf`,
    PDF: `https://docs.google.com/spreadsheets/d/${DOC_ID}/export?format=pdf&gid=123&resourcekey=0-AbC_dEf`,
  }, 'resourcekey kept; the Sheet tab (gid) kept for the PDF only');
  assert.deepEqual(urls(`https://docs.google.com/presentation/d/${DOC_ID}/edit?resourcekey=0-XyZ`).PRESENT, `https://docs.google.com/presentation/d/${DOC_ID}/present?resourcekey=0-XyZ`);
  assert.deepEqual(urls(`https://docs.google.com/a/example.com/document/d/${DOC_ID}/edit`).COPY, `https://docs.google.com/a/example.com/document/d/${DOC_ID}/copy`, 'the /a/<domain>/ part stays');
  assert.deepEqual(urls(`https://drive.google.com/file/d/${DOC_ID}/view?usp=sharing&resourcekey=0-xyz`), {
    PREVIEW: `https://drive.google.com/file/d/${DOC_ID}/preview?resourcekey=0-xyz`,
    DOWNLOAD: `https://drive.google.com/uc?export=download&id=${DOC_ID}&resourcekey=0-xyz`,
  });
  assert.deepEqual(Object.keys(urls(`https://drive.google.com/open?id=${DOC_ID}`)), ['PREVIEW', 'DOWNLOAD']);
  assert.deepEqual(Object.keys(urls(`https://docs.google.com/document/d/${DOC_ID}/edit?rtpof=true`)), ['PREVIEW', 'DOWNLOAD'], 'Word kept in Drive is a Drive file');
  // a detected link or a version row works the same as the address
  assert.deepEqual(linkVariants(detectLink(slides)), linkVariants(slides));
  assert.deepEqual(linkVariants({ url: slides }), linkVariants(slides));
  // nothing for published links, folders, forms, drawings, other providers, refused addresses
  for (const input of [
    'https://docs.google.com/document/d/e/2PACX-1vAbCdEfGhIjKlMn/pub',
    `https://docs.google.com/presentation/d/${DOC_ID}/pub?start=false`,
    `https://drive.google.com/drive/folders/${FOLDER_ID}`,
    `https://docs.google.com/forms/d/${DOC_ID}/viewform`,
    `https://docs.google.com/drawings/d/${DOC_ID}/edit`,
    'https://www.canva.com/design/DAFAbCdEfGh/view',
    'https://example.com/sample.pdf',
    'https://docs.google.com/document/d/short/edit',
    'javascript:alert(1)',
    'http://localhost/doc',
    null,
    undefined,
    {},
  ]) assert.deepEqual(linkVariants(input), [], String(input));
  assert.deepEqual(Object.keys(VARIANT_LABELS), ['PRESENT', 'COPY', 'PDF', 'PREVIEW', 'DOWNLOAD']);
  // every variant is itself a usable Google address of the same file
  for (const v of linkVariants(slides)) assert.equal(matchKey(v.url), `google:${DOC_ID}`, v.key);
  for (const v of linkVariants(`https://drive.google.com/file/d/${DOC_ID}/view`)) assert.equal(matchKey(v.url), `google:${DOC_ID}`, v.key);
});

test('1b suggestPlace: a place from title words, only among the places given, starter mark first, then names', async () => {
  const { suggestPlace } = await import('../../shared/libraryStarter.js');
  const place = (space_id, space_name, folder_id = null, folder_name = null, starter_key = null) => ({ space_id, folder_id, space_name, folder_name, starter_key });
  const agreeTop = place(5, 'Agreements & MOUs', null, null, 'agreements_mous');
  const mous = place(5, 'Agreements & MOUs', 9, 'MOUs', 'agreements_mous');
  const ndas = place(5, 'Agreements & MOUs', 10, 'NDAs', 'agreements_mous');
  const invTop = place(2, 'Investors & fundraising', null, null, 'investors_fundraising');
  const pitch = place(2, 'Investors & fundraising', 20, 'Pitch decks', 'investors_fundraising');
  const terms = place(2, 'Investors & fundraising', 21, 'Term sheets & agreements', 'investors_fundraising');
  const mktTop = place(7, 'Marketing', null, null, 'marketing');
  const decks = place(7, 'Marketing', 30, 'Company decks', 'marketing');
  const ipTop = place(6, 'Patents & trademarks', null, null, 'patents_trademarks');
  const tms = place(6, 'Patents & trademarks', 40, 'Trademarks', 'patents_trademarks');
  const pats = place(6, 'Patents & trademarks', 41, 'Patents', 'patents_trademarks');
  const forms = place(8, 'Forms & letterheads', 50, 'NDA format', 'forms_letterheads');
  const all = [agreeTop, mous, ndas, invTop, pitch, terms, mktTop, decks, ipTop, tms, pats, forms];

  assert.equal(suggestPlace('Sample Agro MOU', all), mous, 'the very object given');
  assert.equal(suggestPlace('NDA with Example Capital', all), ndas);
  assert.equal(suggestPlace('Supply agreement with Sample Agro', all), agreeTop, 'no folder shares a word: the top of the space');
  assert.equal(suggestPlace('Sample pitch deck v7', all), pitch);
  assert.equal(suggestPlace('Company deck 2026', all), decks, '"deck" alone: Marketing first');
  assert.equal(suggestPlace('Trademark class 31 certificate', all), tms);
  assert.equal(suggestPlace('Patent filing receipt', all), pats);
  assert.equal(suggestPlace('Example Capital term sheet', all), terms, 'a term sheet belongs with the investors');
  assert.equal(suggestPlace('NDA format', all), forms, 'a format is a form');
  assert.equal(suggestPlace('Sample notes', all), null);
  assert.equal(suggestPlace('', all), null);
  assert.equal(suggestPlace('Sample Agro MOU', []), null);
  assert.equal(suggestPlace('Sample Agro MOU', null), null);

  // only places given: no Investors, so a pitch deck goes to Marketing; nothing matching, nothing offered
  assert.equal(suggestPlace('Sample pitch deck', [mktTop, decks, agreeTop]), decks);
  assert.equal(suggestPlace('Trademark renewal', [agreeTop, mous, mktTop]), null);
  // spaces made by hand have no starter mark (and the screens see the mark only for super admins): names count
  const plainAgree = place(11, 'Sample agreements', null, null);
  const plainMou = place(11, 'Sample agreements', 12, 'Sample MOUs');
  const plainIp = place(13, 'Sample IP papers', 14, 'Trademarks');
  assert.equal(suggestPlace('Sample Agro MOU', [plainAgree, plainMou, plainIp]), plainMou);
  assert.equal(suggestPlace('Trademark class 31', [plainAgree, plainMou, plainIp]), plainIp, 'a folder name can name the place');
  // a starter mark wins over a name
  assert.equal(suggestPlace('Sample Agro MOU', [plainAgree, plainMou, agreeTop, mous]), mous);
});
