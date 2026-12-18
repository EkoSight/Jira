import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASKED_TOAST, ASK_OFFER, CLAIM_CHANNELS, CLAIM_WORDS, PRIVATE_FOLDER_WORDS, REASON_ACTION_WORDS, REPORTED_TOAST, REPORT_REASONS,
  askPrefill, askProblem, askRefusal, channelFor, channelLabel, claimBody, claimLine, claimProblem, clearedWords, deepestPrivate,
  effectiveWords, featureToast, folderChangeWords, folderListBody, folderListFrom, folderPickable, folderSavedWords, needsLookCount,
  privateFolderLabel, reasonButtons, removeDepartmentPlan, reportBody, reportLabel, reportProblem, sameFolderList,
} from '../src/lib/libraryCare.js';

// Made-up people and places only (Ana Example, Priya Sample, Meera Sample, Ravi Example; Sample data room).

// ---------------------------------------------------------------- a more private folder

test('a more private folder says so on its card, with how many people', () => {
  assert.equal(privateFolderLabel({ is_private: true, people_count: 3 }), 'More private · 3 people');
  assert.equal(privateFolderLabel({ is_private: true, people_count: 1 }), 'More private · 1 person');
  assert.equal(privateFolderLabel({ is_private: true, people_count: null }), 'More private');
  assert.equal(privateFolderLabel({ is_private: false, people_count: null }), null);
  assert.equal(privateFolderLabel(null), null);
});

test('the nearest more private folder above, from the top-down chain', () => {
  const chain = [{ id: 1, is_private: true }, { id: 2, is_private: false }, { id: 3, is_private: true }, { id: 4 }];
  assert.equal(deepestPrivate(chain).id, 3);
  assert.equal(deepestPrivate([{ id: 1 }, { id: 2 }]), null);
  assert.equal(deepestPrivate(undefined), null);
});

test('the effective list by name, with the managers apart, in the plan words', () => {
  const data = {
    is_private: true,
    effective: [
      { id: 5, full_name: 'Ana Example', role: 'VIEW' },
      { id: 3, full_name: 'Priya Sample', role: 'MANAGE' },
      { id: 9, full_name: 'Ravi Example', role: 'ADD' },
    ],
    managers: [{ id: 3, full_name: 'Priya Sample' }, { id: 7, full_name: 'Sam Sample' }],
    super_admins: 2,
  };
  const words = effectiveWords(data);
  assert.deepEqual(words.people, ['Ana Example', 'Ravi Example']);
  assert.equal(words.managers, "Also visible to the space's managers: Priya Sample, Sam Sample");
  assert.equal(words.superAdmins, 'and super admins, who see every space (2)');
  const none = effectiveWords({ effective: [], managers: [], super_admins: 1 });
  assert.equal(none.managers, null);
  assert.equal(none.superAdmins, 'Super admins, who see every space (1)');
  assert.match(PRIVATE_FOLDER_WORDS, /Departments are never used here, so no department move can open a private folder\./);
});

test('the list a manager edits, and the body it sends: named people only, off sends an empty list', () => {
  const list = folderListFrom({ is_private: true, people: [{ id: 5, full_name: 'Ana Example', can_see: true }, { id: 6, full_name: 'Meera Sample', can_see: false }] });
  assert.deepEqual(list, { on: true, people: [{ user_id: 5, full_name: 'Ana Example', can_see: true }, { user_id: 6, full_name: 'Meera Sample', can_see: false }] });
  assert.deepEqual(folderListFrom({ is_private: false, people: null }), { on: false, people: [] });
  assert.deepEqual(folderListBody({ on: true, people: [{ user_id: 5 }, { user_id: '5' }, { user_id: 7 }, { user_id: 'x' }] }), { is_private: true, people: [5, 7] });
  assert.deepEqual(folderListBody({ on: false, people: [{ user_id: 5 }] }), { is_private: false, people: [] });
  assert.equal(sameFolderList({ on: true, people: [{ user_id: 7 }, { user_id: 5 }] }, { on: true, people: [{ user_id: 5 }, { user_id: 7 }] }), true);
  assert.equal(sameFolderList({ on: true, people: [{ user_id: 5 }] }, { on: false, people: [{ user_id: 5 }] }), false);
  // off is off, whoever was listed
  assert.equal(sameFolderList({ on: false, people: [{ user_id: 5 }] }, { on: false, people: [] }), true);
});

test('only people who can see the space are offered, never a super admin, someone switched off or already listed', () => {
  const spacePeople = {
    people: [
      { id: 5, full_name: 'Ana Example', role: 'VIEW' },
      { id: 1, full_name: 'Sample Founder', role: 'MANAGE', super_admin: true },
      { id: 8, full_name: 'Meera Sample', role: 'VIEW', uses_library: false },
    ],
    departments: [{ id: 2, name: 'Sample Sales', people: [{ id: 9, full_name: 'Ravi Example' }, { id: 5, full_name: 'Ana Example' }] }],
  };
  const limited = folderPickable({ audience: 'LIMITED', spacePeople, chosen: [{ user_id: 9 }] });
  assert.deepEqual(limited.map((p) => p.id), [5]);
  // a limited space whose people are not loaded yet offers nobody (never the whole team)
  assert.deepEqual(folderPickable({ audience: 'LIMITED', spacePeople: null, users: [{ id: 5, full_name: 'Ana Example' }] }), []);
  const users = [
    { id: 5, full_name: 'Ana Example', role: 'member' },
    { id: 1, full_name: 'Sample Founder', role: 'super_admin' },
    { id: 4, full_name: 'Ravi Demo Example', role: 'member', is_active: false },
  ];
  assert.deepEqual(folderPickable({ audience: 'EVERYONE', users }).map((p) => p.id), [5]);
});

test('a change to a folder list says who gains it (asked first) and who loses it', () => {
  const widen = folderChangeWords({ adds: 1, removes: 0, sample_adds: ['Meera Sample'], documents: 3 }, 'Sample data room');
  assert.equal(widen.widens, true);
  assert.equal(widen.text, '1 more person will be able to see Sample data room and what is in it: Meera Sample. Save?');
  assert.equal(widen.documents, 'It holds 3 documents.');
  // the 409 WIDENS_ACCESS carries `sample`
  assert.equal(folderChangeWords({ adds: 2, sample: ['Meera Sample', 'Ravi Example'] }, 'X').text, '2 more people will be able to see X and what is in it: Meera Sample and Ravi Example. Save?');
  const narrow = folderChangeWords({ adds: 0, removes: 1, sample_removes: ['Meera Sample'], documents: 0 }, 'Sample data room');
  assert.equal(narrow.widens, false);
  assert.equal(narrow.narrows, true);
  assert.equal(narrow.text, '1 person will no longer be able to see Sample data room and what is in it: Meera Sample. Save?');
  assert.equal(narrow.documents, null);
  const both = folderChangeWords({ adds: 1, removes: 1, sample_adds: ['Ana Example'], sample_removes: ['Meera Sample'] }, 'X');
  assert.equal(both.text, '1 more person will be able to see X and what is in it: Ana Example. 1 person will no longer see it: Meera Sample. Save?');
  assert.equal(folderChangeWords({ adds: 0, removes: 0 }, 'X').widens, false);
  assert.equal(folderSavedWords({ is_private: false }, 'X'), 'More private is off. Everyone in the space can see X.');
});

// ---------------------------------------------------------------- Needs a look

test('a reason offers only the buttons this screen knows, once each', () => {
  assert.deepEqual(reasonButtons({ actions: ['GIVE_TO', 'SOMETHING_NEW', 'GIVE_TO'] }), ['GIVE_TO']);
  assert.deepEqual(reasonButtons({ actions: ['NEW_VERSION', 'EDIT', 'ARCHIVE'] }), ['NEW_VERSION', 'EDIT', 'ARCHIVE']);
  // a department's removal needs the department
  assert.deepEqual(reasonButtons({ actions: ['REMOVE_FROM_SPACE'], facts: {} }), []);
  assert.deepEqual(reasonButtons({ actions: ['REMOVE_FROM_SPACE'], facts: { department: { id: 2, name: 'Sample Sales' } } }), ['REMOVE_FROM_SPACE']);
  assert.equal(REASON_ACTION_WORDS.GIVE_TO, 'Give to…');
  assert.equal(REASON_ACTION_WORDS.FIX_LINK, 'Fix this link');
});

test('the Needs a look count adds the open flags and the worked-out reasons', () => {
  assert.equal(needsLookCount({ needs_look: 2, needs_look_reasons: 1 }), 3);
  assert.equal(needsLookCount({ needs_look: 0, needs_look_reasons: null }), 0);
  assert.equal(needsLookCount({ needs_look: null, needs_look_reasons: null }), null);
  assert.equal(needsLookCount({ needs_look: { count: 4 } }), 4);
});

test('how a resolved report was cleared', () => {
  assert.equal(clearedWords({ cleared: 'NEW_VERSION' }), 'Cleared when a new version was added');
  assert.equal(clearedWords({ cleared: 'LINK_FIXED' }), 'Cleared when the link was fixed');
  assert.equal(clearedWords({ cleared: 'RESOLVED' }), null);
});

test('Remove from this space takes off only the switched-off department', () => {
  const grants = {
    people: [{ user_id: 5, role: 'VIEW' }],
    departments: [{ department_id: 2, role: 'VIEW', name: 'Sample Sales' }, { department_id: 3, role: 'ADD', name: 'Sample Ops' }],
  };
  const plan = removeDepartmentPlan(grants, 2);
  assert.deepEqual(plan.departments.map((d) => d.department_id), [3]);
  assert.deepEqual(plan.people, grants.people);
  assert.notEqual(plan.people[0], grants.people[0]);
});

// ---------------------------------------------------------------- Report a problem

test('a report: the four reasons in the plan words, an optional note without web addresses', () => {
  assert.deepEqual(REPORT_REASONS.map((r) => r.label), ["Doesn't open", 'Asks for access', 'Out of date', 'Wrong place']);
  assert.equal(reportLabel('ASKS_FOR_ACCESS'), 'Asks for access');
  assert.equal(reportProblem({ reason: '' }), 'Choose what is wrong');
  assert.equal(reportProblem({ reason: 'OUT_OF_DATE', note: 'see https://example.com/x' }), 'Leave web addresses out of the note');
  assert.equal(reportProblem({ reason: 'OUT_OF_DATE', note: 'x'.repeat(501) }), 'Keep the note to 500 characters');
  assert.equal(reportProblem({ reason: 'WRONG_PLACE', note: 'Belongs in Sample Agreements' }), null);
  assert.deepEqual(reportBody({ reason: 'DOESNT_OPEN', note: '  ' }), { reason: 'DOESNT_OPEN' });
  assert.deepEqual(reportBody({ reason: 'DOESNT_OPEN', note: ' Asks me to sign in ' }), { reason: 'DOESNT_OPEN', note: 'Asks me to sign in' });
  assert.equal(REPORTED_TOAST, "Reported. The space's managers will see it in Needs a look.");
});

// ---------------------------------------------------------------- Did you send it? Record it

test('the form starts on the channel of what was just done', () => {
  assert.equal(channelFor('EMAIL'), 'EMAIL');
  assert.equal(channelFor('COPY_EMAIL'), 'EMAIL');
  assert.equal(channelFor('WHATSAPP'), 'WHATSAPP');
  assert.equal(channelFor('COPY_LINK'), 'OTHER');
  assert.equal(channelFor('SHARE'), 'OTHER');
  assert.deepEqual(CLAIM_CHANNELS.map((c) => c.value), ['EMAIL', 'WHATSAPP', 'LINKEDIN', 'IN_PERSON', 'CALL', 'OTHER']);
  assert.equal(channelLabel('IN_PERSON'), 'In person');
  assert.equal(CLAIM_WORDS, 'Recorded as sent by you. TaskFlow did not send anything.');
});

test('a record is checked before it is sent, and sends only what was filled in', () => {
  assert.equal(claimProblem({ channel: 'FAX' }), 'Choose how you sent it');
  assert.equal(claimProblem({ channel: 'EMAIL', recipient: 'https://example.com' }), 'Leave web addresses out of the recipient');
  assert.equal(claimProblem({ channel: 'EMAIL', note: 'ftp://example.com' }), 'Leave web addresses out of the note');
  assert.equal(claimProblem({ channel: 'EMAIL', recipient: 'x'.repeat(201) }), 'Keep the recipient to 200 characters');
  assert.equal(claimProblem({ channel: 'CALL', recipient: 'Sample Buyer Example', note: 'After the call' }), null);
  assert.deepEqual(claimBody({ channel: 'EMAIL', recipient: ' Sample Buyer Example ', note: '' }, { id: 4 }), { channel: 'EMAIL', recipient: 'Sample Buyer Example', version_id: 4 });
  assert.deepEqual(claimBody({ channel: 'OTHER' }, null), { channel: 'OTHER' });
  assert.deepEqual(claimBody({ channel: 'OTHER' }, { id: null }), { channel: 'OTHER' });
});

test('Sent (recorded) shows the recipient and the note only when the server sent them', () => {
  const formatDate = () => '18 Dec';
  const hidden = claimLine({
    id: 3, channel: 'IN_PERSON', channel_label: 'In person', shared_by: { id: 7, full_name: 'Sam Sample' }, shared_at: '2026-12-18T07:16:31Z',
    version: { id: 4, no: 1, label: 'v1' }, recipient: null, note: null, details_shown: false, mine: false,
  }, { formatDate });
  assert.deepEqual(hidden, { text: 'In person · Sam Sample · 18 Dec', to: null, note: null, version: 'v1' });
  // even if a recipient came with details_shown false, it is not shown
  assert.equal(claimLine({ channel: 'EMAIL', recipient: 'Sample Buyer', details_shown: false, shared_by: { full_name: 'Ana Example' } }, { formatDate }).to, null);
  const mine = claimLine({
    channel: 'EMAIL', shared_by: { id: 4, full_name: 'Ravi Example' }, shared_at: 'x', version: { no: 2, label: null },
    recipient: 'Sample Buyer Example', note: 'Sent after the call', details_shown: true, mine: true,
  }, { formatDate });
  assert.deepEqual(mine, { text: 'Email · You · 18 Dec', to: 'Sample Buyer Example', note: 'Sent after the call', version: 'v2' });
  // a withdrawn version shows as null to people who are not managers
  assert.equal(claimLine({ channel: 'OTHER', channel_label: 'Another way', version: null, shared_by: { full_name: 'Ana Example' } }, { formatDate }).version, null);
});

// ---------------------------------------------------------------- Ask for it

test('Ask for it starts with the words searched for, and says a refusal plainly', () => {
  assert.equal(ASK_OFFER, "Can't find it? Ask for it");
  assert.equal(ASKED_TOAST, 'Asked. People who manage the Library will see your note.');
  assert.equal(askPrefill('  MOU   Sample Agro '), 'MOU Sample Agro');
  assert.equal(askPrefill('x'.repeat(400)).length, 300);
  assert.equal(askProblem('a'), 'Say what you are looking for');
  assert.equal(askProblem('x'.repeat(301)), 'Keep it to 300 characters');
  assert.equal(askProblem('MOU Sample Agro'), null);
  const limited = { status: 429, message: 'You have asked 5 times in the last hour. Try again in 60 minutes.' };
  assert.equal(askRefusal(limited), 'You have asked 5 times in the last hour. Try again in 60 minutes.');
  assert.equal(askRefusal({ status: 429, message: 'Request failed (429)' }), 'You have asked several times in the last hour. Try again later.');
  assert.equal(askRefusal({ status: 400, message: 'Say what you are looking for' }), 'Say what you are looking for');
});

// ---------------------------------------------------------------- Featured

test('the toast after Feature and Unfeature', () => {
  assert.equal(featureToast(true, 'Sample Brand kit'), 'Featured in Sample Brand kit');
  assert.equal(featureToast(false, 'Sample Brand kit'), 'No longer featured');
});

// ================================================================ Client B: dates, kinds, home lists, link variants, place suggestion
import {
  ALSO_IN_DRIVE, DATE_BADGE_DAYS, DATE_WITHIN_CHOICES, PHONE_TAB_OF, VARIANT_NOTE, dateBadge, dateWithinLabel, daysBetween, detailRows,
  driveFolderChange, driveFolderProblem, droppedDetails, kindFieldParts, kindFieldsBody, kindFieldsProblem, kindValuesFrom, newsLine,
  noticeShown, refusalText, suggestedChoice, todayOn, variantChoices, variantCopied,
} from '../src/lib/libraryDates.js';

const TODAY = '2026-12-18';

test('the date badge: amber within 30 days, the critical tone once a date has gone by, nothing further away', () => {
  assert.equal(DATE_BADGE_DAYS, 30);
  const mou = { kind: 'MOU', status: 'CURRENT', expires_on: '2027-01-27', notice_days: 30, notice_on: '2026-12-28', next_date: '2026-12-28', next_date_label: 'Renew or give notice by' };
  assert.deepEqual(dateBadge(mou, { today: TODAY }), {
    tone: 'warning', text: 'Renew or give notice by 2026-12-28', title: 'Renew or give notice by 2026-12-28 · in 10 days', days: 10,
  });
  // today and tomorrow in words
  assert.equal(dateBadge({ kind: 'POLICY', status: 'CURRENT', review_on: TODAY, next_date: TODAY, next_date_label: 'Review by' }, { today: TODAY }).text, 'Review by today');
  assert.match(dateBadge({ kind: 'POLICY', status: 'CURRENT', next_date: '2026-12-19', next_date_label: 'Review by' }, { today: TODAY }).title, /tomorrow$/);
  // 31 days away: none, unless always (Coming up), then a plain badge
  const far = { kind: 'TRADEMARK', status: 'CURRENT', expires_on: '2027-01-18', next_date: '2027-01-18', next_date_label: 'Valid until' };
  assert.equal(dateBadge(far, { today: TODAY }), null);
  assert.equal(dateBadge(far, { today: TODAY, always: true }).tone, 'neutral');
  // the end date gone by: Ended on / Expired on, in the kind's words
  assert.deepEqual(dateBadge({ kind: 'MOU', status: 'CURRENT', expires_on: '2026-12-03', next_date: null }, { today: TODAY, formatDay: () => '3 Dec' }),
    { tone: 'critical', text: 'Ended on 3 Dec', title: 'Ended on 3 Dec', days: -15 });
  assert.equal(dateBadge({ kind: 'TRADEMARK', status: 'CURRENT', expires_on: '2026-11-30' }, { today: TODAY }).text, 'Expired on 2026-11-30');
  assert.equal(dateBadge({ kind: 'POLICY', status: 'CURRENT', review_on: '2026-10-01' }, { today: TODAY }).text, 'Review was due on 2026-10-01');
  // the notice date gone by while it has not ended
  const late = dateBadge({ kind: 'LEASE', status: 'CURRENT', expires_on: '2027-01-17', notice_days: 60, notice_on: '2026-11-18', next_date: '2027-01-17', next_date_label: 'Ends on' }, { today: TODAY });
  assert.equal(late.tone, 'critical');
  assert.equal(late.text, 'Notice date passed');
  assert.match(late.title, /^Renew or give notice by 2026-11-18 has passed · Ends on 2027-01-17$/);
  // a patent's fee gone by but due again: only an end date outranks the next date
  const patent = { kind: 'PATENT', status: 'CURRENT', expires_on: '2037-11-30', details: { next_fee_due: '2026-12-01' }, next_date: '2037-11-30', next_date_label: 'Valid until' };
  assert.equal(dateBadge(patent, { today: TODAY }), null);
  // a deck's dates never count; drafts and archived documents get none
  assert.equal(dateBadge({ kind: 'PITCH_DECK', status: 'CURRENT', expires_on: '2026-12-01' }, { today: TODAY }), null);
  assert.equal(dateBadge({ ...mou, status: 'DRAFT' }, { today: TODAY }), null);
  assert.equal(dateBadge({ ...mou, archived: true }, { today: TODAY }), null);
  assert.equal(dateBadge(null), null);
  // Coming up's own in_days wins
  assert.equal(dateBadge({ kind: 'POLICY', status: 'CURRENT', coming: { date: '2026-12-20', label: 'Review by', in_days: 2 } }, { today: TODAY }).days, 2);
});

test('days and the date filter words', () => {
  assert.equal(daysBetween('2026-12-18', '2026-12-28'), 10);
  assert.equal(daysBetween('2026-12-18', 'nope'), null);
  assert.match(todayOn(new Date(2026, 11, 18, 23, 30)), /^2026-12-18$/);
  assert.deepEqual([...DATE_WITHIN_CHOICES], [30, 60, 90]);
  assert.equal(dateWithinLabel(60), 'Has a date in the next 60 days');
});

test('the form shows each kind its own fields: the dates up front, the short texts under More details', () => {
  const mou = kindFieldParts('MOU');
  assert.deepEqual(mou.dates.map((f) => f.label), ['Signed on', 'Starts on', 'Ends on', 'Notice period (days)']);
  assert.deepEqual(mou.texts.map((f) => f.label), ['Other party', 'Reference no.']);
  const tm = kindFieldParts('TRADEMARK');
  assert.deepEqual(tm.dates.map((f) => f.label), ['Filed on', 'Granted or registered on', 'Valid until']);
  assert.deepEqual(tm.texts.map((f) => f.key), ['reference_no', 'jurisdiction', 'class']);
  assert.deepEqual(kindFieldParts('PATENT').dates.map((f) => f.key), ['filed_on', 'granted_on', 'expires_on', 'next_fee_due']);
  assert.deepEqual(kindFieldParts('POLICY').dates.map((f) => f.label), ['Review by']);
  assert.deepEqual(kindFieldParts('PITCH_DECK'), { dates: [], texts: [] });
  assert.equal(kindFieldParts('NOT_A_KIND').dates.length + kindFieldParts('NOT_A_KIND').texts.length, 10);
});

test('the notice date is worked out for the form, never typed', () => {
  assert.equal(noticeShown('MOU', { expires_on: '2027-03-31', notice_days: '30' }), '2027-03-01');
  assert.equal(noticeShown('MOU', { expires_on: '2027-03-31', notice_days: '' }), null);
  assert.equal(noticeShown('MOU', { expires_on: '', notice_days: '30' }), null);
  assert.equal(noticeShown('TRADEMARK', { expires_on: '2027-03-31', notice_days: '30' }), null);
});

test('the kind fields body: Add sends what was filled in, Edit only what changed, only the kind’s own fields', () => {
  const values = { ...kindValuesFrom(null), counterparty: ' Sample Agro ', expires_on: '2027-01-27', notice_days: '30', review_on: '2027-05-01', class: '9' };
  // review_on and class are not an MOU's: never sent
  assert.deepEqual(kindFieldsBody('MOU', values), { counterparty: 'Sample Agro', expires_on: '2027-01-27', notice_days: 30 });
  assert.deepEqual(kindFieldsBody('TRADEMARK', values), { expires_on: '2027-01-27', details: { class: '9' } });
  assert.deepEqual(kindFieldsBody('PITCH_DECK', values), {});

  const saved = { kind: 'PATENT', reference_no: 'IN 2026 0001', expires_on: '2037-11-30T00:00:00.000Z', details: { next_fee_due: '2027-01-12' } };
  const start = kindValuesFrom(saved);
  assert.equal(start.expires_on, '2037-11-30');
  assert.equal(start.next_fee_due, '2027-01-12');
  assert.deepEqual(kindFieldsBody('PATENT', start, saved), {});
  assert.deepEqual(kindFieldsBody('PATENT', { ...start, reference_no: '' }, saved), { reference_no: null });
  assert.deepEqual(kindFieldsBody('PATENT', { ...start, next_fee_due: '2028-01-12' }, saved), { details: { next_fee_due: '2028-01-12' } });
  assert.deepEqual(kindFieldsBody('PATENT', { ...start, next_fee_due: '' }, saved), { details: {} });
});

test('a kind change that sends details says which saved detail goes', () => {
  const item = { kind: 'TRADEMARK', details: { class: '9' } };
  assert.deepEqual(droppedDetails(item, 'PATENT', { details: { next_fee_due: '2027-01-12' } }), ['Class']);
  assert.deepEqual(droppedDetails(item, 'PATENT', {}), []);
  assert.deepEqual(droppedDetails(item, 'TRADEMARK', { details: { class: '10' } }), []);
});

test('refused fields in plain words, the same rules as the server', () => {
  assert.deepEqual(kindFieldsProblem('MOU', { effective_on: '2027-04-01', expires_on: '2027-03-31' }), { field: 'expires_on', text: "Ends on can't be before Starts on" });
  assert.deepEqual(kindFieldsProblem('LICENCE', { effective_on: '2027-04-01', expires_on: '2027-03-31' }), null); // a licence has no Starts on
  assert.equal(kindFieldsProblem('OTHER', { effective_on: '2027-04-01', expires_on: '2027-03-31' }).text, "Ends on can't be before Starts on");
  assert.deepEqual(kindFieldsProblem('MOU', { notice_days: '3651' }), { field: 'notice_days', text: 'A notice period is 0 to 3650 days' });
  assert.equal(kindFieldsProblem('MOU', { notice_days: '1.5' }).field, 'notice_days');
  assert.equal(kindFieldsProblem('MOU', { signed_on: '2027-02-30' }).text, 'Signed on: that date does not exist');
  assert.equal(kindFieldsProblem('TRADEMARK', { class: 'x'.repeat(41) }).text, 'Keep class to 40 characters');
  assert.equal(kindFieldsProblem('MOU', { notice_days: '0', expires_on: '2027-03-31' }), null);
  assert.equal(kindFieldsProblem('PITCH_DECK', { notice_days: '99999' }), null); // not its field: not sent, not checked
  assert.equal(refusalText({ message: 'Validation failed', details: [{ field: 'expires_on', message: 'That date does not exist' }] }), 'That date does not exist');
  assert.equal(refusalText({ message: 'Class is kept only for the kind Trademark' }), 'Class is kept only for the kind Trademark');
});

test('Details lists the kind’s fields with the worked-out notice date after the notice period', () => {
  const rows = detailRows({
    kind: 'MOU', counterparty: 'Sample Agro', reference_no: 'MOU-2026-07', signed_on: '2026-02-21', effective_on: '2026-03-03',
    expires_on: '2027-01-27', notice_days: 30, notice_on: '2026-12-28', review_on: '2027-05-01', details: {},
  });
  assert.deepEqual(rows.map((r) => [r.label, r.value]), [
    ['Other party', 'Sample Agro'], ['Reference no.', 'MOU-2026-07'], ['Signed on', '2026-02-21'], ['Starts on', '2026-03-03'],
    ['Ends on', '2027-01-27'], ['Notice period (days)', '30'], ['Renew or give notice by', '2026-12-28'],
  ]);
  assert.deepEqual(detailRows({ kind: 'TRADEMARK', expires_on: '2028-05-01', details: { class: '9' } }).map((r) => r.label), ['Valid until', 'Class']);
  assert.deepEqual(detailRows({ kind: 'PITCH_DECK', expires_on: '2027-01-01' }), []);
  // a notice period of 0 still works out a date
  assert.equal(detailRows({ kind: 'NDA', expires_on: '2027-01-27', notice_days: 0 }).find((r) => r.key === 'notice_on').value, '2027-01-27');
});

test('Copy link ▾ offers the Google variants from the saved address only', () => {
  const slides = variantChoices({ url: 'https://docs.google.com/presentation/d/1SampleDeckAbCdEf/edit#slide=id.p' });
  assert.deepEqual(slides.map((v) => v.label), ['Link that opens as a slideshow', 'Link that offers "Make a copy"', 'PDF download link']);
  assert.equal(slides[0].url, 'https://docs.google.com/presentation/d/1SampleDeckAbCdEf/present');
  const pdf = variantChoices({ url: 'https://drive.google.com/file/d/1SamplePdfAbCdEf/view' });
  assert.deepEqual(pdf.map((v) => v.key), ['PREVIEW', 'DOWNLOAD']);
  assert.deepEqual(variantChoices({ url: 'https://www.canva.com/design/DAFSample/view' }), []);
  assert.deepEqual(variantChoices({ url: 'https://drive.google.com/drive/folders/1SampleFolderAbCd' }), []);
  assert.deepEqual(variantChoices({ url: 'https://docs.google.com/document/d/1SampleDocAbCdEf/edit', withdrawn_at: '2026-12-01' }), []);
  assert.deepEqual(variantChoices(null), []);
  assert.equal(VARIANT_NOTE, 'Opens only for people Google already lets open the file');
  assert.equal(variantCopied(slides[2]), 'PDF download link copied · Opens only for people Google already lets open the file');
});

test('the place suggestion picks among the Where picker’s own choices only', () => {
  const choices = [
    { key: 's1', space_id: 1, folder_id: null, space_name: 'Agreements and MOUs', short: 'Agreements and MOUs' },
    { key: 's1/f4', space_id: 1, folder_id: 4, space_name: 'Agreements and MOUs', short: 'MOUs' },
    { key: 's2', space_id: 2, folder_id: null, space_name: 'Investors', short: 'Investors' },
  ];
  const spaces = [{ id: 1, starter_key: 'agreements_mous' }, { id: 2, starter_key: 'investors_fundraising' }];
  assert.equal(suggestedChoice('Sample Agro MOU', choices, spaces).key, 's1/f4');
  assert.equal(suggestedChoice('Example Capital term sheet', choices, spaces).key, 's2');
  assert.equal(suggestedChoice('Lunch menu', choices, spaces), null);
  assert.equal(suggestedChoice('', choices, spaces), null);
  // without starter marks, the space's name still finds it
  assert.equal(suggestedChoice('Sample NDA with Lotus', choices, []).space_id, 1);
  // a place they may not add to is never offered: it is not among the choices
  assert.equal(suggestedChoice('Example Capital pitch deck', choices.slice(0, 2), spaces), null);
});

test('Also in Drive takes only a Drive folder address', () => {
  assert.equal(driveFolderProblem(''), null);
  assert.equal(driveFolderProblem('https://drive.google.com/drive/folders/1SampleDriveFolderAbCdEf?usp=sharing'), null);
  assert.equal(driveFolderProblem('https://docs.google.com/document/d/1SampleDocAbCdEf/edit'),
    'Also in Drive takes the link of a Google Drive folder, and this is a Google Doc. Open the folder in Drive and copy its address.');
  assert.ok(driveFolderProblem('javascript:alert(1)'));
  assert.equal(driveFolderChange('https://drive.google.com/drive/folders/1SampleAb', 'https://drive.google.com/drive/folders/1SampleAb'), undefined);
  assert.equal(driveFolderChange('https://drive.google.com/drive/folders/1SampleAb', ' '), null);
  assert.equal(driveFolderChange(null, ''), undefined);
  assert.equal(driveFolderChange(null, 'https://drive.google.com/drive/folders/1SampleCd'), 'https://drive.google.com/drive/folders/1SampleCd');
  assert.equal(ALSO_IN_DRIVE, 'Also in Drive');
});

test('the home lists: where they sit on a phone, and the New in your spaces line', () => {
  assert.deepEqual({ ...PHONE_TAB_OF }, { featured: 'starred', new_in_spaces: 'recent' });
  assert.equal(newsLine({ news: { label: 'New version (v2)', by: { full_name: 'Priya Sample' }, at: '2026-12-18T07:42:30Z' } }, { formatDate: () => '18 Dec' }),
    'New version (v2) · Priya Sample · 18 Dec');
  assert.equal(newsLine({ news: { label: 'Added', by: null, at: null } }), 'Added');
  assert.equal(newsLine({}), '');
});
