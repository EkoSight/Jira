import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alsoLinkedLine, collectionForEmail, collectionGmailUrl, collectionLine, collectionLinks, collectionMailtoUrl, collectionPath,
  collectionTextProblem, collectionWhatsappUrl, documentCount, limitedCount, limitedWords, moveBy, notIn, shareText,
} from '../src/lib/libraryCollections.js';
import { alsoLinkedWhere } from '../../shared/libraryCollections.js';
import { matchKey, matchNeedle } from '../../shared/libraryLinks.js';

// Made-up documents only (Sample Example investor deck, Example Capital).

const doc = (over = {}) => ({
  id: 1, title: 'Sample Example investor deck', limited: false,
  version: { url: 'https://docs.google.com/presentation/u/1/d/1InvDeckAbCdEfGh/edit?authuser=1', link_type: 'GOOGLE_SLIDES', label: 'v8', no: 8 },
  ...over,
});
const plan = doc({ id: 2, title: 'Sample Example business plan', version: { url: 'https://example.com/plan.pdf', link_type: 'PDF', no: 1 } });
const empty = doc({ id: 3, title: 'Sample Example draft', version: null });

// ---------------------------------------------------------------- collections

test('collections: the page address and the line under a name', () => {
  assert.equal(collectionPath({ id: 4, space: { id: 2 } }), '/library/s/2/c/4');
  assert.equal(collectionPath({ id: 4, space_id: 9 }), '/library/s/9/c/4');
  assert.equal(documentCount(0), 'No documents');
  assert.equal(documentCount(1), '1 document');
  assert.equal(documentCount(7), '7 documents');
  assert.equal(collectionLine({ count: 3, description: 'For Example Capital' }), '3 documents · For Example Capital');
  assert.equal(collectionLine({ count: 1 }), '1 document');
});

test('collections: a name is needed, kept short, and never holds a web address', () => {
  assert.equal(collectionTextProblem({ name: 'Sample Investor pack' }), null);
  assert.equal(collectionTextProblem({ name: '  ' }), 'Give the collection a name');
  assert.equal(collectionTextProblem({ name: 'x'.repeat(81) }), 'Keep the name to 80 characters');
  assert.equal(collectionTextProblem({ name: 'See https://example.com' }), 'Leave web addresses out of the name');
  assert.equal(collectionTextProblem({ name: 'Sample', description: 'at http://example.com' }), 'Leave web addresses out of the description');
  assert.equal(collectionTextProblem({ name: 'Sample', description: null }), null);
});

test('collections: Copy for email of all of them reuses the one block, with the clean Google address', () => {
  const block = collectionForEmail([doc(), plan, empty]);
  assert.equal(block.count, 2);
  assert.equal(block.skipped, 1);
  assert.equal(block.plain.split('\n').length, 2);
  assert.ok(block.plain.startsWith('Sample Example investor deck (Google Slides, v8): https://docs.google.com/presentation/d/1InvDeckAbCdEfGh/edit'));
  assert.ok(!block.plain.includes('authuser'));
  assert.ok(block.html.includes('<b>Sample Example business plan</b>'));
});

test('collections: Copy links gives one clean address per line, in order', () => {
  assert.deepEqual(collectionLinks([doc(), empty, plan]), {
    plain: 'https://docs.google.com/presentation/d/1InvDeckAbCdEfGh/edit\nhttps://example.com/plan.pdf',
    count: 2,
    skipped: 1,
  });
  assert.deepEqual(collectionLinks([]), { plain: '', count: 0, skipped: 0 });
});

test('collections: Share… text, and the Gmail, email and WhatsApp addresses built from it', () => {
  const text = shareText('Sample Investor pack', [doc(), empty]);
  assert.equal(text.subject, 'Sample Investor pack');
  assert.equal(text.body, 'Sample Investor pack\n\nSample Example investor deck: https://docs.google.com/presentation/d/1InvDeckAbCdEfGh/edit');
  assert.equal(text.count, 1);
  assert.equal(text.skipped, 1);
  const gmail = collectionGmailUrl('Sample Investor pack', [doc()]);
  assert.ok(gmail.startsWith('https://mail.google.com/mail/?view=cm&fs=1&su=Sample%20Investor%20pack&body='));
  assert.equal(new URL(gmail).searchParams.get('body'), text.body);
  const mail = collectionMailtoUrl('Sample Investor pack', [doc()]);
  assert.ok(mail.startsWith('mailto:?subject=Sample%20Investor%20pack&body='));
  assert.ok(mail.includes('%0D%0A'), 'line breaks as CRLF for mail apps');
  const wa = collectionWhatsappUrl('Sample *Investor* pack', [doc()]);
  assert.ok(wa.startsWith('https://web.whatsapp.com/send?text='));
  assert.ok(decodeURIComponent(wa.split('text=')[1]).startsWith('*Sample Investor pack*\n\n'));
  assert.ok(collectionWhatsappUrl('Sample', [doc()], { phone: true }).startsWith('https://wa.me/?text='));
  assert.equal(shareText('', []).subject, 'Documents');
});

test('collections: the limited-place words before sharing', () => {
  assert.equal(limitedCount([doc(), doc({ limited: true })]), 1);
  assert.equal(limitedWords([doc()]), null);
  assert.equal(limitedWords([doc({ limited: true })]), 'It sits in a limited place. People outside the company can open a link only if it is shared with them at Google or Canva.');
  assert.ok(limitedWords([doc({ limited: true }), doc({ limited: true })]).startsWith('They sit'));
  assert.ok(limitedWords([doc({ limited: true }), plan]).startsWith('1 of them sit'));
  // a row that does not say counts as limited
  assert.equal(limitedCount([{ id: 9 }]), 1);
});

test('collections: reorder one place up or down; the ends stay put; Add offers only what is not in it', () => {
  assert.deepEqual(moveBy([1, 2, 3], 3, -1), [1, 3, 2]);
  assert.deepEqual(moveBy([1, 2, 3], 1, 1), [2, 1, 3]);
  assert.deepEqual(moveBy([1, 2, 3], 1, -1), [1, 2, 3]);
  assert.deepEqual(moveBy([1, 2, 3], 3, 1), [1, 2, 3]);
  assert.deepEqual(moveBy([1, 2, 3], 9, 1), [1, 2, 3]);
  assert.deepEqual(notIn([{ id: 1 }, { id: 2 }, { id: 5 }], [{ id: 2 }]).map((r) => r.id), [1, 5]);
});

// ---------------------------------------------------------------- Also linked from

test('also linked from: the line under a record, and the words for each place', () => {
  assert.equal(alsoLinkedLine({ where_words: ['Attached link'], current: true }), 'Attached link');
  assert.equal(alsoLinkedLine({ where_words: ['Agreement link', 'Invoice'], current: false }), 'Agreement link, Invoice · an older version');
  assert.equal(alsoLinkedLine({}), '');
  assert.equal(alsoLinkedWhere('ORG_LINKS'), 'In its links');
  assert.equal(alsoLinkedWhere('NOPE'), 'A saved link');
});

test('also linked from: the narrowing text every address of the same file holds', () => {
  const key = matchKey('https://docs.google.com/document/u/1/d/1InvDeckAbCdEfGh/view?usp=sharing');
  assert.equal(key, 'google:1InvDeckAbCdEfGh');
  assert.equal(matchNeedle(key), '1invdeckabcdefgh');
  for (const url of ['https://drive.google.com/open?id=1InvDeckAbCdEfGh', 'https://docs.google.com/document/d/1InvDeckAbCdEfGh/edit']) {
    assert.ok(url.toLowerCase().includes(matchNeedle(matchKey(url))), url);
  }
  assert.equal(matchNeedle('canva:DAFabc123'), 'dafabc123');
  assert.equal(matchNeedle(matchKey('https://example.com/price-list?utm_source=x')), '/price-list');
  assert.equal(matchNeedle(matchKey('https://example.com/')), 'example.com');
  assert.equal(matchNeedle(matchKey('https://example.com/a b')), 'example.com', 'a path that needs escaping falls back to the host');
  assert.equal(matchNeedle(''), null);
  assert.equal(matchNeedle('yt:abc'), null);
});
