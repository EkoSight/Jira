import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANVA_EDIT_NOTE, EDITED_IN_PLACE, FLAG_ACTION_WORDS, ROLE_WORDS, SETUP_PEOPLE_NOTE,
  addBackPlan, addPayload, addProblem, alreadyHereText, bulkRequests, bulkRows, canAddToSpace, convertOffer, departmentNote,
  editPayload, findChoice, firstName, flagButtons, folderPaths, foldersForWords, fromClipboard, grantsBody, grantsFrom,
  historyRows, moveWords, nameList, narrowSpaceWords, newVersionQuestion, parsePlaceKey, placeChoices, placeKey, readClipboard,
  removePersonPlan, resetNote, restoreWords, roleChoices, rowAction, rowProblem, runLimited, sameGrants, saveCount,
  spaceEntryWords, splitTags, starterChecklist, starterPayload, titleWithVersion, widenSpaceWords,
  ownerPlace, previewIsFor, starterMadeWords,
  FOLDER_ARCHIVE_WORDS, MAX_FOLDER_DEPTH, emptyListWords, flagWhen, folderTotals, folderTreeOrder, rowChoices,
} from '../src/lib/libraryManage.js';
import { STARTER_SPACES } from '../../shared/libraryStarter.js';

// Made-up people, places and organisations only (Ana, Sam, Priya, Ravi, Meera; Sample Agro, Example Capital).
const DECK = 'https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOp/edit';
const SHEET = 'https://docs.google.com/spreadsheets/d/1XyZaBcDeFgHiJkL/edit';

// ---------------------------------------------------------------- the plan's own sentences

test('people in words: all names up to three, else two and how many others', () => {
  assert.equal(nameList(['Ravi', 'Meera', 'Ana'], 41), 'Ravi, Meera and 39 others');
  assert.equal(nameList(['Ana', 'Sam'], 2), 'Ana and Sam');
  assert.equal(nameList(['Ana', 'Sam', 'Priya'], 3), 'Ana, Sam and Priya');
  assert.equal(nameList(['Ravi', 'Meera', 'Ana'], 6), 'Ravi, Meera and 4 others');
  assert.equal(nameList(['Ana', 'Sam'], 3), 'Ana, Sam and 1 other');
  assert.equal(nameList([], 4), '');
  assert.equal(firstName('Ana Example'), 'Ana');
});

test('a move that widens: the plan words for someone who must ask, and for a manager', () => {
  const preview = {
    documents: 1, adds: 41, removes: 0, sample_adds: ['Ravi', 'Meera', 'Ana'], sample_removes: [],
    needs_manager: true, managers: ['Ana', 'Sam'], from: [{ space: { id: 2, name: 'Investors' }, documents: 1 }], to: { place: 'Marketing' },
  };
  const asking = moveWords(preview, { needManager: ['Investors'] });
  assert.equal(asking.text, 'Moving to Marketing would let 41 more people see it. Ask a manager of Investors to move it (Ana, Sam).');
  assert.equal(asking.blocked, true);
  assert.equal(asking.widens, true);

  const manager = moveWords({ ...preview, needs_manager: false });
  assert.equal(manager.text, 'Moving to Marketing: 41 more people will be able to see it (Ravi, Meera and 39 others).');
  assert.equal(manager.blocked, false);
  assert.equal(manager.tone, 'warning');
});

test('a move that narrows says who loses access; several documents read "them"; nothing to move is said plainly', () => {
  const narrow = moveWords({ documents: 3, adds: 0, removes: 2, sample_removes: ['Ana', 'Sam'], to: { place: 'Investors › Data room' } });
  assert.equal(narrow.text, 'Moving to Investors › Data room: 2 people will no longer see them (Ana and Sam).');
  assert.equal(narrow.widens, false);
  assert.equal(moveWords({ documents: 1, adds: 0, removes: 0, to: { place: 'Sales' } }).text, 'Moving to Sales: the same people will see it.');
  assert.deepEqual(moveWords({ documents: 0, to: { place: 'Sales' } }), { text: 'Already in Sales. Choose another place.', tone: 'neutral', blocked: true, widens: false });
});

test('saving a wider or narrower audience, and restoring, use the plan words', () => {
  assert.equal(widenSpaceWords({ adds: 6, sample: ['Ravi', 'Meera', 'Ana'] }, 'Investors'),
    '6 more people will be able to see everything in Investors: Ravi, Meera and 4 others. Save?');
  assert.equal(narrowSpaceWords({ removes: 2, sample_removes: ['Ana', 'Sam'] }, 'Investors'),
    '2 people will no longer be able to see Investors: Ana and Sam. Save?');
  assert.equal(restoreWords({ adds: 6, sample: ['Ravi', 'Meera'] }, 'Investors'),
    'Restoring Investors lets 6 people see it again: Ravi, Meera and 4 others. Restore?');
  assert.equal(widenSpaceWords({ adds: 1, sample: ['Priya'] }, 'Pitch decks', { verb: 'Move' }),
    '1 more person will be able to see everything in Pitch decks: Priya. Move?');
});

test('adding a person names their folders; departments and resets have their notes', () => {
  assert.equal(
    foldersForWords({ full_name: 'Ana Example', folders: [{ name: 'Pitch decks' }, { name: 'Investor updates' }, { name: 'Data room' }, { name: 'Financial model' }] }, 'Investors'),
    'Ana will see Pitch decks, Investor updates, Data room and Financial model.',
  );
  assert.equal(departmentNote({ movers: 9, departments: ['Sales'] }),
    'Anyone who can edit team members (9 people: managers and admins) can move people into Sales, and so give them access. Every such move is recorded and shown under Needs a look.');
  assert.match(resetNote(['Ana Example']), /^People above Ana's role who can edit the team \(admins, and managers for members and viewers\) can reset their password, and so could sign in as them\. A reset is recorded and shown here\.$/);
  assert.equal(resetNote([]), '');
  assert.equal(convertOffer([{ name: 'Sales', people: 12 }]), 'Add the 12 people in Sales by name instead');
  assert.equal(convertOffer([{ name: 'Sales', people: 2 }, { name: 'Support', people: 1 }]), 'Add the 3 people in Sales and Support by name instead');
});

test('Add: the new-version question, "Already here" and the notes', () => {
  assert.equal(newVersionQuestion({ title: 'Investor deck', version: { no: 7 } }), 'Add as a new version of Investor deck (v7)?');
  assert.equal(newVersionQuestion({ title: 'Investor deck', version: { no: 7, label: 'Board copy' } }), 'Add as a new version of Investor deck (Board copy)?');
  assert.equal(EDITED_IN_PLACE, 'A Google file edited in place keeps its link and needs no new version.');
  assert.match(CANVA_EDIT_NOTE, /^This is an edit link\. Anyone it reaches can change the design/);
  assert.equal(alreadyHereText({ title: 'Investor deck', version_no: 7, place: 'Investors › Pitch decks' }), 'Already here: Investor deck (v7) in Investors › Pitch decks');
  assert.equal(alreadyHereText({ title: 'Brand book', version_no: 1, space: { name: 'Marketing' }, path: [{ name: 'Brand' }], archived: true }),
    'Already here: Brand book in Marketing › Brand (archived)');
  assert.equal(titleWithVersion('Investor deck', { no: 1 }), 'Investor deck');
});

// ---------------------------------------------------------------- places you may add to

const SPACES = [
  { id: 1, name: 'Marketing', audience: 'EVERYONE', everyone_can_add: true, my_role: 'ADD', people_count: null, folders: [
    { id: 10, parent_id: null, name: 'Brand', can: { add: true } },
    { id: 11, parent_id: 10, name: 'Logos', can: { add: true } },
    { id: 12, parent_id: null, name: 'Old', archived: true, can: { add: true } },
  ] },
  { id: 2, name: 'Investors', audience: 'LIMITED', my_role: 'VIEW', people_count: 4, folders: [{ id: 20, name: 'Pitch decks', can: { add: true } }] },
  { id: 3, name: 'Agreements', audience: 'LIMITED', my_role: 'MANAGE', people_count: 6, folders: [
    { id: 30, name: 'Sample Agro', can: { add: true } },
    { id: 31, name: 'Board', is_private: true, can: { add: false } },
    { id: 32, parent_id: 31, name: 'Minutes', can: { add: false } },
  ] },
  { id: 4, name: 'Archived space', audience: 'EVERYONE', my_role: 'MANAGE', archived: true, folders: [] },
];

test('who may add at the top of a space', () => {
  assert.equal(canAddToSpace(SPACES[0]), true);
  assert.equal(canAddToSpace(SPACES[1]), false);
  assert.equal(canAddToSpace(SPACES[2]), true);
  assert.equal(canAddToSpace(SPACES[3]), false);
  assert.equal(canAddToSpace({ audience: 'EVERYONE', everyone_can_add: false, my_role: 'VIEW' }), false);
});

test('the Where picker offers only places the person may add to, each with its path', () => {
  const choices = placeChoices(SPACES);
  const keys = choices.map((c) => c.key);
  // a folder the server says they may add to, in a space they only view, is still offered (its own answer)
  assert.deepEqual(keys, ['s:1', 'f:1:10', 'f:1:11', 'f:2:20', 's:3', 'f:3:30']);
  const logos = findChoice(choices, { space_id: 1, folder_id: 11 });
  assert.equal(logos.label, 'Marketing › Brand › Logos');
  assert.equal(logos.depth, 2);
  assert.equal(logos.limited, false);
  const agro = findChoice(choices, { space_id: 3, folder_id: 30 });
  assert.equal(agro.limited, true);
  assert.equal(agro.people_count, 6);
  assert.equal(findChoice(choices, { space_id: 3, folder_id: 31 }), null);
  assert.equal(findChoice(choices, { space_id: 1, folder_id: 12 }), null);
  assert.equal(findChoice(choices, { space_id: 2 }), null);
});

test('folder paths carry privacy and archiving down', () => {
  const paths = folderPaths(SPACES[2].folders);
  assert.deepEqual(paths.get(32).names, ['Board', 'Minutes']);
  assert.equal(paths.get(32).private, true);
  assert.equal(folderPaths(SPACES[0].folders).get(12).archived, true);
});

test('place keys go there and back', () => {
  assert.equal(placeKey({ space_id: 4 }), 's:4');
  assert.equal(placeKey({ space_id: 4, folder_id: 12 }), 'f:4:12');
  assert.deepEqual(parsePlaceKey('f:4:12'), { space_id: 4, folder_id: 12 });
  assert.deepEqual(parsePlaceKey('s:4'), { space_id: 4, folder_id: null });
  assert.equal(parsePlaceKey('x:1'), null);
  assert.equal(placeKey(null), '');
});

// ---------------------------------------------------------------- Add

test('a title comes from the clipboard only when it carried one', () => {
  assert.deepEqual(fromClipboard(`<a href="${DECK}">Investor deck</a>`, DECK), { url: DECK, title: 'Investor deck', several: false });
  assert.deepEqual(fromClipboard('', `Investor deck - ${DECK}`), { url: DECK, title: 'Investor deck', several: false });
  assert.deepEqual(fromClipboard('', DECK), { url: DECK, title: '', several: false });
  assert.equal(fromClipboard('', 'a note with no link'), null);
  const several = fromClipboard('', `Deck - ${DECK}\nModel - ${SHEET}`);
  assert.equal(several.several, true);
  assert.equal(several.rows.length, 2);
});

test('the Paste button reads rich text where it may, plain text otherwise, and nothing where refused', async () => {
  const blob = (text) => ({ text: async () => text });
  const rich = { navigator: { clipboard: { read: async () => [{ types: ['text/html', 'text/plain'], getType: async (t) => blob(t === 'text/html' ? `<a href="${DECK}">Deck</a>` : DECK) }] } } };
  assert.deepEqual(await readClipboard(rich), { html: `<a href="${DECK}">Deck</a>`, text: DECK });
  const plainOnly = { navigator: { clipboard: { read: async () => { throw new Error('refused'); }, readText: async () => DECK } } };
  assert.deepEqual(await readClipboard(plainOnly), { html: '', text: DECK });
  assert.equal(await readClipboard({ navigator: { clipboard: { readText: async () => { throw new Error('refused'); } } } }), null);
  assert.equal(await readClipboard({ navigator: {} }), null);
});

test('the Add body leaves out what was not given and the owner when it is the person adding', () => {
  const body = addPayload({
    space_id: '3', folder_id: '30', title: '  Sample Agro MoU ', kind: 'MOU', url: ` ${DECK} `, status: 'CURRENT', version_label: ' ',
    source_sharing: 'UNKNOWN', description: '', counterparty: ' Sample Agro ', tags: 'mou, Agro, mou', owner_user_id: '7',
  }, { me: 7 });
  assert.deepEqual(body, { space_id: 3, folder_id: 30, title: 'Sample Agro MoU', kind: 'MOU', url: DECK, status: 'CURRENT', counterparty: 'Sample Agro', tags: ['mou', 'Agro'] });
  const other = addPayload({ space_id: 1, title: 'Deck', url: DECK, status: 'DRAFT', source_sharing: 'RESTRICTED', owner_user_id: '9', confirm_duplicate: true, version_label: 'v8' }, { me: 7 });
  assert.equal(other.owner_user_id, 9);
  assert.equal(other.status, 'DRAFT');
  assert.equal(other.source_sharing, 'RESTRICTED');
  assert.equal(other.confirm_duplicate, true);
  assert.equal(other.version_label, 'v8');
  assert.equal(other.kind, 'OTHER');
});

test('what stops Add from saving, in order', () => {
  assert.equal(addProblem({ url: '' }).field, 'url');
  assert.equal(addProblem({ url: 'not a link' }).field, 'url');
  assert.equal(addProblem({ url: DECK, title: ' ' }).field, 'title');
  assert.equal(addProblem({ url: DECK, title: 'Deck' }).field, 'place');
  assert.equal(addProblem({ url: DECK, title: 'Deck', space_id: 2 }), null);
});

test('tags: split on commas, no repeats, at most 20 of 40 characters', () => {
  assert.deepEqual(splitTags(' brand,  Brand , logo ,, '), ['brand', 'logo']);
  assert.equal(splitTags(Array.from({ length: 30 }, (_, i) => `t${i}`).join(',')).length, 20);
  assert.equal(splitTags('x'.repeat(60))[0].length, 40);
});

test('Edit sends only what changed', () => {
  const item = { title: 'Investor deck', kind: 'PITCH_DECK', status: 'CURRENT', owner: { id: 7 }, description: null, counterparty: 'Example Capital', tags: ['deck'] };
  assert.deepEqual(editPayload(item, { title: 'Investor deck', kind: 'PITCH_DECK', status: 'CURRENT', owner_user_id: '7', description: '', counterparty: 'Example Capital', tags: 'deck' }), {});
  assert.deepEqual(editPayload(item, { title: ' Investor deck 2026 ', status: 'DRAFT', owner_user_id: '', counterparty: '', tags: 'deck, seed' }), {
    title: 'Investor deck 2026', status: 'DRAFT', owner_user_id: null, counterparty: '', tags: ['deck', 'seed'],
  });
});

// ---------------------------------------------------------------- Add several

test('Add several: rows without a title wait, a match waits for an answer, skip and version are honoured', () => {
  const rows = bulkRows([{ url: SHEET, title: 'Financial model' }, { url: 'https://example.com/plan', title: '' }, { url: DECK, title: 'Deck' }]);
  assert.equal(rows[0].link_type, 'GOOGLE_SHEET');
  assert.equal(rows[0].kind, 'FINANCIAL_MODEL');
  const place = { space_id: 1, folder_id: null };
  assert.equal(rowAction(rows[0], place), 'save');
  assert.equal(rowAction(rows[1], place), 'blocked');
  assert.equal(rowProblem(rows[1]), 'Give it a title');
  const matched = { ...rows[2], check: { status: 'done', matches: [{ id: 5, title: 'Deck' }] } };
  assert.equal(rowAction(matched, place), 'blocked');
  assert.equal(rowAction({ ...matched, choice: 'skip' }, place), 'skip');
  assert.equal(rowAction({ ...matched, choice: 'anyway' }, place), 'save');
  assert.equal(rowAction({ ...matched, choice: 'version', versionOf: 5 }, place), 'version');
  assert.equal(rowAction(rows[0], null), 'blocked');
  assert.equal(saveCount([rows[0], rows[1], { ...matched, choice: 'version', versionOf: 5 }], place), 2);
});

test('Add several: one request per space, at most 100 rows each, new versions apart, refusals traceable', () => {
  const many = Array.from({ length: 130 }, (_, i) => ({ url: `https://example.com/doc/${i}`, title: `Doc ${i}` }));
  const rows = bulkRows(many);
  rows[3] = { ...rows[3], place: { space_id: 2, folder_id: 20 } };
  rows[4] = { ...rows[4], check: { status: 'done', matches: [{ id: 9 }] }, choice: 'anyway' };
  rows[5] = { ...rows[5], check: { status: 'done', matches: [{ id: 9 }] }, choice: 'version', versionOf: 9 };
  rows[6] = { ...rows[6], choice: 'skip' };
  const { bulk, versions } = bulkRequests(rows, { defaultPlace: { space_id: 1, folder_id: 10 }, sharing: 'DOMAIN' });
  assert.equal(bulk.length, 3);
  assert.deepEqual(bulk.map((b) => [b.body.space_id, b.body.rows.length]), [[1, 100], [1, 27], [2, 1]]);
  assert.ok(bulk.every((b) => b.body.rows.length === b.keys.length && b.body.source_sharing === 'DOMAIN'));
  assert.equal(bulk[0].body.rows[0].folder_id, 10);
  assert.equal(bulk[2].body.rows[0].folder_id, 20);
  assert.equal(bulk[0].body.rows.find((r) => r.url.endsWith('/4')).confirm_duplicate, true);
  assert.ok(!bulk.flatMap((b) => b.body.rows).some((r) => r.url.endsWith('/6') || r.url.endsWith('/5')));
  assert.deepEqual(versions, [{ key: 'r5', item_id: 9, body: { url: 'https://example.com/doc/5', source_sharing: 'DOMAIN' } }]);
  const none = bulkRequests(rows.slice(0, 1), { defaultPlace: { space_id: 1 }, sharing: 'UNKNOWN' });
  assert.equal('source_sharing' in none.bulk[0].body, false);
});

test('runLimited keeps to its limit, keeps the order and catches failures', async () => {
  let running = 0;
  let most = 0;
  const jobs = Array.from({ length: 10 }, (_, i) => async () => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 2));
    running -= 1;
    if (i === 3) throw new Error('refused');
    return i * 2;
  });
  const out = await runLimited(jobs, 4);
  assert.ok(most <= 4);
  assert.equal(out[2].value, 4);
  assert.equal(out[3].error.message, 'refused');
  assert.equal(out.length, 10);
  assert.deepEqual(await runLimited([], 4), []);
});

// ---------------------------------------------------------------- a space's people

const PEOPLE = {
  audience: 'LIMITED',
  people: [{ id: 1, full_name: 'Ana Example', role: 'MANAGE' }, { id: 2, full_name: 'Sam Example', role: 'VIEW' }],
  departments: [{ id: 5, name: 'Sales', role: 'ADD', people: [{ id: 2, full_name: 'Sam Example' }, { id: 3, full_name: 'Priya Sample' }, { id: 4, full_name: 'Ravi Sample' }, { id: 6, full_name: 'Meera Example', uses_library: false }] }],
};

test('grants as the screen edits them, and the body sent', () => {
  const g = grantsFrom(PEOPLE);
  assert.deepEqual(grantsBody(g), { people: [{ user_id: 1, role: 'MANAGE' }, { user_id: 2, role: 'VIEW' }], departments: [{ department_id: 5, role: 'ADD' }] });
  assert.equal(sameGrants(g, grantsFrom(PEOPLE)), true);
  assert.equal(sameGrants(g, { ...g, people: [...g.people].reverse() }), true);
  assert.equal(sameGrants(g, { ...g, people: g.people.slice(0, 1) }), false);
  assert.deepEqual(roleChoices({ kind: 'department' }), ['VIEW', 'ADD']);
  assert.ok(!roleChoices({ kind: 'department' }).includes('MANAGE'));
  assert.equal(ROLE_WORDS.MANAGE, 'Manages');
});

test('"Remove from this space": the department is replaced by its other people, so only that person loses access', () => {
  const plan = removePersonPlan(grantsFrom(PEOPLE), 3);
  assert.deepEqual(plan.converted, ['Sales']);
  assert.equal(plan.grants.departments.length, 0);
  const named = Object.fromEntries(plan.grants.people.map((p) => [p.user_id, p.role]));
  // Sam keeps the department's higher part; Ravi is named; Priya is gone; Meera (switched off) is not named
  assert.deepEqual(named, { 1: 'MANAGE', 2: 'ADD', 4: 'ADD' });
  assert.equal(plan.kept, 1);
  const direct = removePersonPlan(grantsFrom(PEOPLE), 1);
  assert.deepEqual(direct.converted, []);
  assert.ok(!direct.grants.people.some((p) => p.user_id === 1));
  assert.equal(direct.grants.departments.length, 1);
});

test('"Add back" names the person again with the part they had', () => {
  const g = addBackPlan(grantsFrom(PEOPLE), { userId: 9, fullName: 'Meera Example', role: 'ADD' });
  assert.deepEqual(g.people.find((p) => p.user_id === 9), { user_id: 9, role: 'ADD', full_name: 'Meera Example', uses_library: true });
  assert.equal(addBackPlan(grantsFrom(PEOPLE), { userId: 2, role: 'ADD' }).people.find((p) => p.user_id === 2).role, 'ADD');
  assert.equal(addBackPlan(grantsFrom(PEOPLE), { userId: 1, role: 'VIEW' }).people.find((p) => p.user_id === 1).role, 'MANAGE');
  assert.equal(addBackPlan(grantsFrom(PEOPLE), { userId: 8, role: 'FOLDER' }).people.find((p) => p.user_id === 8).role, 'VIEW');
});

test('Needs a look: the buttons a flag offers', () => {
  assert.deepEqual(flagButtons({ actions: ['REMOVE_FROM_SPACE', 'KEEP'], subject: { id: 3, active: true } }), ['REMOVE_FROM_SPACE', 'KEEP']);
  assert.deepEqual(flagButtons({ actions: ['ADD_BACK'], subject: { id: 3, active: true }, facts: { role: 'VIEW' } }), ['ADD_BACK']);
  assert.deepEqual(flagButtons({ actions: ['ADD_BACK'], subject: { id: 3, active: false } }), []);
  assert.deepEqual(flagButtons({ actions: ['ADD_BACK'], subject: { id: 3, active: true }, facts: { role: 'FOLDER' } }), []);
  assert.deepEqual(flagButtons({ actions: ['REMOVE_FROM_SPACE', 'KEEP'], subject: null }), ['KEEP']);
  assert.deepEqual(flagButtons({ actions: ['SOMETHING_NEW'] }), []);
  assert.equal(FLAG_ACTION_WORDS.REMOVE_FROM_SPACE, 'Remove from this space');
});

// ---------------------------------------------------------------- the set-up

test('the set-up checklist: the starters left, all ticked; the body names only renamed ones', () => {
  assert.equal(starterChecklist().length, STARTER_SPACES.length);
  assert.equal(STARTER_SPACES.length, 13);
  const left = starterChecklist([{ key: STARTER_SPACES[0].key }, { key: STARTER_SPACES[1].key }]);
  assert.deepEqual(left.map((r) => r.key), [STARTER_SPACES[0].key, STARTER_SPACES[1].key]);
  assert.ok(left.every((r) => r.ticked));
  const list = left.map((r, i) => (i === 0 ? { ...r, name: '  Our papers ' } : r));
  assert.deepEqual(starterPayload(list), { spaces: [{ key: STARTER_SPACES[0].key, name: 'Our papers' }, { key: STARTER_SPACES[1].key }] });
  assert.deepEqual(starterPayload(list.map((r) => ({ ...r, ticked: false }))), { spaces: [] });
  assert.equal(SETUP_PEOPLE_NOTE, "Limited spaces start with only you and the other super admins. Add people from each space's Manage.");
});

// ---------------------------------------------------------------- a space's history

test('history lines name people and visible places only, and never an address', () => {
  const nameOf = (id) => ({ 3: 'Priya Sample', 4: 'Ravi Sample' }[id] || null);
  const lines = [
    { action: 'PEOPLE_CHANGED', detail: { added: [{ user_id: 3, role: 'ADD' }], removed: [{ user_id: 4 }], gained: 1, lost: 1 } },
    { action: 'FOLDER_MOVED', folder: { id: null, name: "a place you can't see" }, detail: { to_parent: { id: null, name: "a place you can't see" } } },
    { action: 'SPACE_CHANGED', detail: { fields: ['audience', 'name'], audience: { from: 'LIMITED', to: 'EVERYONE' }, gained: 6 } },
    { action: 'ACCESS_GAINED_BY_DEPARTMENT', detail: { subject_user_id: 3, to_department: { name: 'Sales' } } },
    { action: 'LINK_FIXED', item: { id: 1, title: 'Investor deck' }, detail: { from_type: 'GOOGLE_SLIDES', host: 'docs.google.com' } },
    { action: 'FLAG_RESOLVED', detail: { note: 'Checked with Sam' } },
    { action: 'SOMETHING_ELSE' },
  ].map((e) => spaceEntryWords(e, { nameOf }));
  assert.equal(lines[0], 'Added Priya Sample (can add); removed Ravi Sample (1 more person can see it; 1 person can no longer see it)');
  assert.equal(lines[1], "Moved the folder a place you can't see to a place you can't see");
  assert.equal(lines[2], 'Changed who can see it from Limited to Everyone; the name (6 more people can see it)');
  assert.equal(lines[3], 'Priya Sample can now see this space through Sales');
  assert.equal(lines[4], 'Fixed the link of Investor deck');
  assert.equal(lines[5], 'Marked a Needs a look item as resolved: Checked with Sam');
  assert.equal(lines[6], 'Something else');
  assert.ok(lines.every((l) => !l.includes('http')));
  assert.equal(spaceEntryWords({ action: 'ITEM_ADDED', text: 'Added Deck (Google Slides)' }), 'Added Deck (Google Slides)');
  assert.deepEqual(historyRows({ entries: [{ id: 1 }], next_cursor: null }), [{ id: 1 }]);
  assert.deepEqual(historyRows([{ id: 2 }]), [{ id: 2 }]);
  assert.deepEqual(historyRows(null), []);
});

// ---------------------------------------------------------------- fixes after review

test('a move that widens names the spaces the server says need a manager', () => {
  const preview = {
    documents: 2, adds: 3, removes: 0, needs_manager: true, managers: ['Ana'],
    needs_manager_spaces: [{ id: 2, name: 'Sample Investors' }],
    from: [{ space: { id: 2, name: 'Sample Investors' }, documents: 1 }, { space: { id: 3, name: 'Sample Sales' }, documents: 1 }],
    to: { place: 'Marketing' },
  };
  assert.equal(moveWords(preview).text, 'Moving to Marketing would let 3 more people see them. Ask a manager of Sample Investors to move them (Ana).');
  // without the server's list, every space it comes from is named, as before
  const { needs_manager_spaces: _, ...older } = preview;
  assert.match(moveWords(older).text, /Ask a manager of Sample Investors and Sample Sales/);
});

test('a move preview counts only for the place it was asked about', () => {
  const preview = { to: { space: { id: 4, name: 'Sample Investors' }, path: [{ id: 40, name: 'Pitch decks' }], place: 'Sample Investors › Pitch decks' } };
  assert.equal(previewIsFor(preview, { space_id: 4, folder_id: 40 }), true);
  assert.equal(previewIsFor(preview, { space_id: '4', folder_id: '40' }), true);
  assert.equal(previewIsFor(preview, { space_id: 4, folder_id: null }), false, 'the top of the space is another place');
  assert.equal(previewIsFor(preview, { space_id: 5, folder_id: 40 }), false);
  const top = { to: { space: { id: 4 }, path: [] } };
  assert.equal(previewIsFor(top, { space_id: 4, folder_id: null }), true);
  assert.equal(previewIsFor(top, { space_id: 4, folder_id: 40 }), false);
  assert.equal(previewIsFor(null, { space_id: 4 }), false);
  assert.equal(previewIsFor(top, null), false);
});

test('Edit details asks about the owner from the document\'s real place', () => {
  // a more private folder in an open space: limited and private
  assert.deepEqual(ownerPlace({ limited: true, people_summary: { audience: 'EVERYONE', limited: true, private: true } }, { spaceLimited: false }), { limited: true, private: true });
  // the server says open: open, whatever the space cache thinks
  assert.deepEqual(ownerPlace({ people_summary: { audience: 'EVERYONE', limited: false, private: false } }, { spaceLimited: true }), { limited: false, private: false });
  // a limited space, not private
  assert.deepEqual(ownerPlace({ people_summary: { audience: 'LIMITED', limited: true, private: false } }), { limited: true, private: false });
  // nothing from the server: the row, then the space
  assert.deepEqual(ownerPlace({ limited: false }, { spaceLimited: true }), { limited: false, private: false });
  assert.deepEqual(ownerPlace({}, { spaceLimited: () => true }), { limited: true, private: false });
});

test('set-up says plainly when the spaces were already made', () => {
  assert.equal(starterMadeWords({ spaces: [] }), 'These spaces were already made');
  assert.equal(starterMadeWords({}), 'These spaces were already made');
  assert.equal(starterMadeWords({ spaces: [{ id: 1 }] }), 'Made 1 space');
  assert.equal(starterMadeWords({ spaces: [{ id: 1 }, { id: 2 }, { id: 3 }] }), 'Made 3 spaces');
});

test('history lines use the names the server sends, switched-off people too', () => {
  const nameOf = () => null; // the team list has only active people
  const ended = { action: 'GRANT_ENDED', detail: { role: 'VIEW', end_reason: 'SWITCHED_OFF', subject_user_id: 6 }, people: { 6: 'Meera Example' } };
  assert.equal(spaceEntryWords(ended, { nameOf }), 'Meera Example was switched off; their access was ended');
  const added = { action: 'PEOPLE_CHANGED', detail: { added: [{ user_id: 3, role: 'VIEW' }] }, people: { 3: 'Priya Sample' } };
  assert.equal(spaceEntryWords(added, { nameOf }), 'Added Priya Sample (can view)');
  assert.equal(spaceEntryWords({ action: 'GRANT_ENDED', detail: { subject_user_id: 9 } }, { nameOf }), "Someone's access was ended");
  const later = { action: 'ACCESS_GAINED_BY_DEPARTMENT', detail: { subject_user_id: 3, to_department: { name: 'Sales' }, uses_library: false }, people: { 3: 'Priya Sample' } };
  assert.equal(spaceEntryWords(later, { nameOf }), 'Priya Sample will see this space through Sales once they can use the Library again');
});

// ---------------------------------------------------------------- after the walks

test('Space settings lists folders as a tree reads: each under its own parent, in the server\'s order among sisters', () => {
  // as GET /spaces/:id sends them: top folders first, then by depth
  const folders = [
    { id: 42, parent_id: null, name: 'Proposal formats' },
    { id: 43, parent_id: null, name: 'Proposals sent' },
    { id: 44, parent_id: null, name: 'Price lists' },
    { id: 46, parent_id: null, name: 'Case studies' },
    { id: 71, parent_id: 43, name: 'Sample North region' },
    { id: 72, parent_id: 71, name: 'Sample Example Farms' },
  ];
  assert.deepEqual(folderTreeOrder(folders).map((f) => f.id), [42, 43, 71, 72, 44, 46], 'not under Case studies');
  // Investors: Board Q&A under Investor updates and Seed round under Pitch decks, never under the more private Cap table
  const investors = [
    { id: 6, parent_id: null, name: 'Pitch decks' }, { id: 7, parent_id: null, name: 'Investor updates' },
    { id: 11, parent_id: null, name: 'Cap table', is_private: true },
    { id: 70, parent_id: 7, name: 'Sample Board Q&A' }, { id: 69, parent_id: 6, name: 'Sample Seed round' },
  ];
  assert.deepEqual(folderTreeOrder(investors).map((f) => f.id), [6, 69, 7, 70, 11]);
  // every folder once, even one whose parent is not in the list, or a loop
  assert.deepEqual(folderTreeOrder([{ id: 5, parent_id: 99 }, { id: 1 }]).map((f) => f.id), [5, 1]);
  assert.deepEqual(folderTreeOrder([{ id: 1, parent_id: 2 }, { id: 2, parent_id: 1 }]).map((f) => f.id).sort(), [1, 2]);
  assert.deepEqual(folderTreeOrder(null), []);
});

test('a folder\'s count includes the folders inside it; an empty level says where the documents are', () => {
  const folders = [
    { id: 47, parent_id: null, name: 'Company decks', item_count: 0 },
    { id: 67, parent_id: 47, name: 'Sample 2026', item_count: 1 },
    { id: 68, parent_id: 67, name: 'Sample Q4 launch', item_count: 1 },
    { id: 48, parent_id: null, name: 'One-pagers & brochures', item_count: 2 },
    { id: 80, parent_id: 48, name: 'Sample Old', item_count: 4, archived: true },
  ];
  const totals = folderTotals(folders);
  assert.equal(totals.get(47), 2);
  assert.equal(totals.get(67), 2);
  assert.equal(totals.get(68), 1);
  assert.equal(totals.get(48), 2, 'archived folders inside count only when they are shown');
  assert.equal(folderTotals(folders, { archived: true }).get(48), 6);
  assert.equal(folderTotals([{ id: 1, parent_id: 2, item_count: 1 }, { id: 2, parent_id: 1, item_count: 1 }]).size, 2, 'a loop ends');

  assert.equal(emptyListWords({ folders: 2 }), 'No documents at the top of this space. They are in the folders above.');
  assert.equal(emptyListWords({ folder: true, folders: 1, canAdd: true }), 'No documents in this folder itself. They are in the folders above. Paste a link anywhere on this page, or press Add.');
  assert.equal(emptyListWords({ folder: true, archivedHidden: 1 }), 'Nothing current in this folder.', 'never "yet" beside "1 archived not shown"');
  assert.equal(emptyListWords({}), 'Nothing in this space yet.');
  assert.equal(emptyListWords({ folder: true, canAdd: true }), 'Nothing in this folder yet. Paste a link anywhere on this page, or press Add.');
  assert.equal(emptyListWords({ filtered: true, folders: 3 }), 'Nothing matches these filters.');
  assert.equal(MAX_FOLDER_DEPTH, 3);
});

test('a folder\'s archive words say it hides the folder from all but its managers', () => {
  assert.match(FOLDER_ARCHIVE_WORDS, /hides this folder, and everything inside it, from everyone except the space’s managers and the super admins/);
  assert.doesNotMatch(FOLDER_ARCHIVE_WORDS, /does not change who can see it|withdraw/);
});

test('Needs a look says when in the style of its sentences', () => {
  assert.equal(flagWhen('2026-12-18T04:24:00Z', { timeZone: 'Asia/Kolkata' }), '18 Dec, 09:54');
  assert.equal(flagWhen('2026-12-18T04:24:00Z', { timeZone: 'UTC' }), '18 Dec, 04:24');
  assert.equal(flagWhen(null), '');
  assert.equal(flagWhen('not a date'), '');
});

test('Add several offers "Add as a new version" only on a document they may change', () => {
  const keys = (m) => rowChoices(m).map(([k]) => k);
  assert.deepEqual(keys({ id: 15, archived: false, can_add_version: true }), ['skip', 'version', 'anyway']);
  assert.deepEqual(keys({ id: 15, archived: false, can_add_version: false }), ['skip', 'anyway']);
  assert.deepEqual(keys({ id: 15, archived: true, can_add_version: true }), ['skip', 'anyway']);
  assert.deepEqual(keys({ id: 15, archived: false }), ['skip', 'version', 'anyway'], 'an older answer without the field');
  assert.deepEqual(rowChoices({ id: 1 })[1], ['version', 'Add as a new version']);
});
