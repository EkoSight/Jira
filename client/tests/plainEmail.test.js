import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LIMITS, attachmentProblem, fileKind, fileSize, insertAt, listLines, plainLinks, wrapSelection,
} from '../src/lib/plainEmail.js';

const file = (name, size) => ({ name, size });

test('file sizes read naturally', () => {
  assert.equal(fileSize(900), '900 bytes');
  assert.equal(fileSize(820 * 1024), '820 KB');
  assert.equal(fileSize(1.4 * 1024 * 1024), '1.4 MB');
  assert.equal(fileKind('Price list.PDF'), 'PDF');
  assert.equal(fileKind('rates.xlsx'), 'Excel');
  assert.equal(fileKind('notes'), 'File');
});

test('a file is checked before it is uploaded: kind, emptiness, number and total size', () => {
  assert.equal(attachmentProblem(file('Price list.pdf', 1000)), null);
  assert.match(attachmentProblem(file('setup.exe', 1000)), /attach a PDF/);
  assert.match(attachmentProblem(file('archive.zip', 1000)), /attach a PDF/);
  assert.match(attachmentProblem(file('noext', 1000)), /attach a PDF/);
  assert.match(attachmentProblem(file('empty.csv', 0)), /empty/);
  const five = Array.from({ length: 5 }, (_, i) => ({ filename: `f${i}.pdf`, size: 10 }));
  assert.match(attachmentProblem(file('sixth.pdf', 10), five), /up to 5 attachments/);
  const big = [{ filename: 'big.pdf', size: 4 * 1024 * 1024 }];
  assert.match(attachmentProblem(file('more.pdf', 2 * 1024 * 1024), big), /over 5\.0 MB together/);
  assert.equal(attachmentProblem(file('small.pdf', 512 * 1024), big), null);
  assert.equal(DEFAULT_LIMITS.max_files, 5);
});

test('the links in a normal email are found, written and typed', () => {
  const body = 'See [our prices](https://example.com/prices) or https://example.com/catalogue. Write to [us](mailto:a@example.com).';
  assert.deepEqual(plainLinks(body), ['https://example.com/prices', 'https://example.com/catalogue']);
  assert.deepEqual(plainLinks(''), []);
  assert.deepEqual(plainLinks(null), []);
});

test('the formatting buttons wrap the selection, or put a placeholder in', () => {
  assert.deepEqual(wrapSelection('Hello world', 6, 11, '**'), { text: 'Hello **world**', start: 8, end: 13 });
  assert.deepEqual(wrapSelection('Hi ', 3, 3, '[', '](https://)', 'link words'), { text: 'Hi [link words](https://)', start: 4, end: 14 });
  assert.equal(listLines('Intro\nSeed\nFertiliser', 7, 18).text, 'Intro\n- Seed\n- Fertiliser');
  assert.equal(listLines('- Seed', 2, 2).text, '- Seed', 'a list line is not marked twice');
  assert.deepEqual(insertAt('Dear ,', 5, 5, '{{first_name}}'), { text: 'Dear {{first_name}},', start: 19, end: 19 });
});
