/**
 * Company library: the fixed list of kinds (docs/LIBRARY_PLAN.md, "Kinds").
 *
 * The kind says what a document is (Pitch deck, MOU, Trademark…); the space
 * and folder say where it lives and who sees it. The server checks
 * library_items.kind against KIND_CODES (the column defaults to 'OTHER'), and
 * the screens read the same labels, groups, search words and extra fields.
 *
 * The extra fields are shown by the form from 1b; the columns exist from 1a.
 * "Ends on" for an MOU and "Valid until" for a trademark are both expires_on;
 * only the label changes. "Renew or give notice by" is worked out by
 * noticeDate(), never typed.
 */

/** The groups, in the order the kind picker shows them. Each lists its kind codes. */
export const KIND_GROUPS = Object.freeze([
  { code: 'DOCUMENTS', label: 'Decks and documents' },
  { code: 'POLICIES', label: 'Policies' },
  { code: 'AGREEMENTS', label: 'Agreements' },
  { code: 'COMPANY_IP', label: 'Company and IP' },
  { code: 'OTHER', label: 'Other' },
].map((group) => ({ ...group, kinds: [] })));

/** The default label of each extra field (a kind may rename a date, see KINDS[code].dateLabels). */
export const FIELD_LABELS = Object.freeze({
  counterparty: 'Other party',
  reference_no: 'Reference no.',
  jurisdiction: 'Office or jurisdiction',
  signed_on: 'Signed on',
  filed_on: 'Filed on',
  effective_on: 'Starts on',
  granted_on: 'Granted or registered on',
  expires_on: 'Ends on',
  review_on: 'Review by',
  notice_days: 'Notice period (days)',
  'details.class': 'Class',
  'details.next_fee_due': 'Next fee due',
});

/** What each extra field holds: a date (YYYY-MM-DD), a whole number, or a short text. */
export const FIELD_TYPES = Object.freeze({
  counterparty: 'text',
  reference_no: 'text',
  jurisdiction: 'text',
  signed_on: 'date',
  filed_on: 'date',
  effective_on: 'date',
  granted_on: 'date',
  expires_on: 'date',
  review_on: 'date',
  notice_days: 'number',
  'details.class': 'text',
  'details.next_fee_due': 'date',
});

/** The longest text each text field takes (the server refuses longer, in plain words). */
export const FIELD_MAX = Object.freeze({
  counterparty: 200,
  reference_no: 120,
  jurisdiction: 120,
  'details.class': 40,
});

/** The notice period, in days: 0 to 3650, as the column allows. */
export const NOTICE_DAYS_MAX = 3650;

/** The worked-out date's label. It is never typed: noticeDate() works it out from Ends on and the notice period. */
export const NOTICE_LABEL = 'Renew or give notice by';

/** The fields that hold a date (YYYY-MM-DD). */
export const DATE_FIELDS = Object.freeze([
  'signed_on', 'filed_on', 'effective_on', 'granted_on', 'expires_on', 'review_on', 'details.next_fee_due',
]);

const POLICY_FIELDS = ['review_on'];
const AGREEMENT_FIELDS = ['counterparty', 'reference_no', 'signed_on', 'effective_on', 'expires_on', 'notice_days'];
const AGREEMENT_DATES = { signed_on: 'Signed on', effective_on: 'Starts on', expires_on: 'Ends on' };
const IP_FIELDS = ['reference_no', 'jurisdiction', 'filed_on', 'granted_on', 'expires_on'];
const IP_DATES = { filed_on: 'Filed on', granted_on: 'Granted or registered on', expires_on: 'Valid until' };
const ALL_FIELDS = [
  'counterparty', 'reference_no', 'jurisdiction', 'signed_on', 'filed_on', 'effective_on',
  'granted_on', 'expires_on', 'review_on', 'notice_days',
];

const kind = (label, group, words, fields = [], dateLabels = {}) => ({ label, group, words, fields, dateLabels });
const doc = (label, words) => kind(label, 'DOCUMENTS', words);
const agreement = (label, words) => kind(label, 'AGREEMENTS', words, AGREEMENT_FIELDS, AGREEMENT_DATES);
const companyIp = (label, words, extra = [], extraDates = {}) => kind(label, 'COMPANY_IP', words, [...IP_FIELDS, ...extra], { ...IP_DATES, ...extraDates });

/**
 * Every kind: code → { label, group, words (lower-case search words beside the
 * label: "MOU" also finds "memorandum of understanding"), fields (the extra
 * fields the form shows from 1b), dateLabels (a date field's label for this kind) }.
 */
export const KINDS = Object.freeze({
  // Decks and documents: no extra fields
  PITCH_DECK: doc('Pitch deck', ['pitch deck', 'investor deck', 'investor presentation', 'deck', 'pitch']),
  INVESTOR_UPDATE: doc('Investor update', ['investor update', 'monthly update', 'quarterly update', 'investor letter', 'update']),
  COMPANY_DECK: doc('Company deck', ['company deck', 'company presentation', 'company profile', 'corporate deck', 'intro deck', 'deck']),
  ONE_PAGER: doc('One-pager', ['one-pager', 'one pager', 'onepager', 'fact sheet', 'factsheet', 'datasheet', 'flyer', 'leaflet']),
  BROCHURE: doc('Brochure', ['brochure', 'catalogue', 'catalog', 'leaflet', 'pamphlet']),
  PRESENTATION: doc('Presentation', ['presentation', 'slides', 'deck', 'ppt']),
  REPORT: doc('Report', ['report', 'annual report', 'lab report', 'field trial', 'market research', 'findings', 'audited accounts']),
  CASE_STUDY: doc('Case study', ['case study', 'success story', 'testimonial']),
  RESEARCH_PAPER: doc('Research paper', ['research paper', 'paper', 'white paper', 'whitepaper', 'publication', 'journal', 'study']),
  BUSINESS_PLAN: doc('Business plan', ['business plan', 'annual plan', 'strategy', 'plan']),
  FINANCIAL_MODEL: doc('Financial model', ['financial model', 'model', 'projections', 'forecast', 'financials']),
  SPREADSHEET: doc('Spreadsheet', ['spreadsheet', 'sheet', 'excel', 'tracker', 'cap table', 'budget']),
  PROPOSAL: doc('Proposal', ['proposal', 'offer', 'quotation', 'quote', 'tender', 'rfp', 'bid']),
  PRICE_LIST: doc('Price list', ['price list', 'pricing', 'rate card', 'tariff']),
  VIDEO: doc('Video', ['video', 'film', 'recording', 'youtube', 'reel']),
  IMAGE: doc('Image or logo', ['image', 'logo', 'photo', 'picture', 'graphic']),
  BRAND_GUIDELINES: doc('Brand guidelines', ['brand guidelines', 'brand guide', 'brand book', 'style guide', 'brand kit']),
  FORM: doc('Form or format', ['form', 'format', 'template', 'letterhead']),
  DESIGN: doc('Design', ['design', 'canva', 'artwork', 'creative', 'poster', 'banner', 'social media']),
  FOLDER: doc('Folder', ['folder', 'drive folder', 'collection']),

  // Policies: review by
  POLICY: kind('Policy', 'POLICIES', ['policy', 'rules', 'code of conduct', 'posh'], POLICY_FIELDS),
  PROCEDURE: kind('Procedure (SOP)', 'POLICIES', ['procedure', 'sop', 'standard operating procedure', 'process', 'manual', 'checklist', 'how to'], POLICY_FIELDS),

  // Agreements: other party, reference no., signed, starts, ends, notice period
  MOU: agreement('MOU', ['mou', 'memorandum of understanding']),
  NDA: agreement('NDA', ['nda', 'non disclosure', 'non-disclosure', 'confidentiality agreement']),
  CONTRACT: agreement('Contract', ['contract', 'agreement', 'service agreement', 'purchase order', 'work order', 'statement of work', 'sow']),
  TERM_SHEET: agreement('Term sheet', ['term sheet', 'termsheet', 'shareholders agreement', 'share subscription agreement', 'sha', 'ssa']),
  LETTER_OF_INTENT: agreement('Letter of intent', ['letter of intent', 'loi', 'expression of interest', 'eoi']),
  LEASE: agreement('Lease', ['lease', 'rent agreement', 'rental agreement', 'leave and licence', 'tenancy']),

  // Company and IP: reference no., office, filed, granted, valid until
  CERTIFICATE: companyIp('Certificate or registration', [
    'certificate', 'registration', 'certificate of incorporation', 'incorporation', 'memorandum of association',
    'articles of association', 'moa', 'aoa', 'pan', 'tan', 'gst', 'udyam', 'msme', 'dpiit', 'startup india',
  ]),
  LICENCE: companyIp('Licence', ['licence', 'license', 'permit', 'approval']),
  BOARD_RESOLUTION: companyIp('Board resolution or minutes', ['board resolution', 'resolution', 'minutes', 'board meeting', 'agm', 'egm']),
  STATUTORY_FILING: companyIp('Statutory filing', ['statutory filing', 'filing', 'annual return', 'return', 'roc']),
  TRADEMARK: companyIp('Trademark', ['trademark', 'trade mark', 'tm', 'brand registration'], ['details.class']),
  PATENT: companyIp('Patent', ['patent', 'patent application', 'invention', 'pct'], ['details.next_fee_due']),
  DESIGN_REGISTRATION: companyIp('Design registration', ['design registration', 'registered design', 'industrial design']),
  COPYRIGHT: companyIp('Copyright', ['copyright']),
  DOMAIN: companyIp('Domain', ['domain', 'domain name', 'website address', 'dns']),

  // Other: every field, all optional
  OTHER: kind('Other', 'OTHER', ['other'], ALL_FIELDS),
});

/** Every kind code, grouped and in picker order. */
export const KIND_CODES = Object.freeze(Object.keys(KINDS));

for (const code of KIND_CODES) KIND_GROUPS.find((group) => group.code === KINDS[code].group).kinds.push(code);
for (const group of KIND_GROUPS) {
  Object.freeze(group.kinds);
  Object.freeze(group);
}
for (const code of KIND_CODES) {
  Object.freeze(KINDS[code].words);
  Object.freeze(KINDS[code].fields);
  Object.freeze(KINDS[code].dateLabels);
  Object.freeze(KINDS[code]);
}

/** True for a known kind code. isKind('MOU') → true; isKind('mou') → false */
export const isKind = (code) => typeof code === 'string' && Object.prototype.hasOwnProperty.call(KINDS, code);

/** A kind's label; an unknown code reads as Other. kindLabel('PROCEDURE') → 'Procedure (SOP)' */
export const kindLabel = (code) => (isKind(code) ? KINDS[code] : KINDS.OTHER).label;

/** A field's label for a kind. fieldLabel('TRADEMARK', 'expires_on') → 'Valid until' */
export function fieldLabel(code, field) {
  const own = isKind(code) ? KINDS[code].dateLabels[field] : null;
  return own || FIELD_LABELS[field] || field;
}

// ---------------------------------------------------------------- suggestions

// Word rules, tried in order on the title and then on the folder's name. The
// first that matches wins, so the narrower rule comes first ("NDA format" is a
// format, "Lease agreement" is a lease, "GST return" is a filing).
const WORD_RULES = [
  ['FORM', /\b(formats?|templates?|letterheads?)\b/],
  ['MOU', /\b(mous?|memorandum of understanding)\b/],
  ['NDA', /\b(ndas?|non[- ]?disclosure|confidentiality agreements?)\b/],
  ['TERM_SHEET', /\b(term ?sheets?|shareholders'? agreements?|share subscription|investment agreements?|convertible notes?|sha|ssa)\b/],
  ['LETTER_OF_INTENT', /\b(lois?|letters? of intent|expression of interest)\b/],
  ['LEASE', /\b(leases?|rent(al)? agreements?|leave and licen[cs]e)\b/],
  ['CONTRACT', /\b(contracts?|agreements?|sow|purchase orders?|work orders?|slas?|service level|msas?|master services?|deeds?|addend(um|a)|amendments?)\b/],
  ['TRADEMARK', /\b(trade ?marks?|tm (applications?|registrations?|filings?))\b/],
  ['PATENT', /\b(patents?|pct|provisional (applications?|specifications?)|complete specifications?)\b/],
  ['DESIGN_REGISTRATION', /\b(design registrations?|registered designs?)\b/],
  ['COPYRIGHT', /\b(copyrights?)\b/],
  ['DOMAIN', /\b(domains?)\b/],
  ['BRAND_GUIDELINES', /\b(brand (guidelines?|guides?|books?)|style guides?)\b/],
  ['PITCH_DECK', /\b(pitch ?decks?|investor (decks?|presentations?))\b/],
  ['INVESTOR_UPDATE', /\b(investor updates?|investor letters?|(monthly|quarterly) updates?)\b/],
  ['COMPANY_DECK', /\b(company (decks?|profiles?|presentations?)|corporate (decks?|presentations?)|intro decks?)\b/],
  ['BUSINESS_PLAN', /\b(business plans?|annual plans?)\b/],
  ['FINANCIAL_MODEL', /\b(financial models?|projections?|forecasts?)\b/],
  ['PRICE_LIST', /\b(price ?lists?|rate cards?|pricing|tariffs?)\b/],
  ['PROPOSAL', /\b(proposals?|quotations?|quotes?|tenders?|rfps?)\b/],
  ['CASE_STUDY', /\b(case stud(y|ies)|success stor(y|ies))\b/],
  ['RESEARCH_PAPER', /\b(research papers?|white ?papers?|journals?|publications?)\b/],
  ['ONE_PAGER', /\b(one[- ]?pagers?|fact ?sheets?|data ?sheets?|flyers?)\b/],
  ['BROCHURE', /\b(brochures?|catalog(ue)?s?|leaflets?)\b/],
  ['OTHER', /\binsurance polic(y|ies)\b/], // a bank or insurance paper, not a company policy
  ['POLICY', /\b(polic(y|ies)|code of (conduct|ethics)|posh|handbooks?|whistle ?blower|guidelines)\b/],
  ['PROCEDURE', /\b(sops?|standard (operating )?procedures?|procedures?|manuals?|work instructions?|checklists?|how to)\b/],
  ['BOARD_RESOLUTION', /\b(board resolutions?|resolutions?|minutes|board meetings?|agm|egm)\b/],
  ['STATUTORY_FILING', /\b(statutory filings?|annual returns?|returns?|roc)\b/],
  ['LICENCE', /\b(licen[cs]es?|permits?)\b/],
  ['CERTIFICATE', /\b(certificates?|registrations?|incorporation|gst|pan|tan|udyam|dpiit|moa|aoa)\b/],
  ['REPORT', /\b(reports?|market research|field trials?|audited accounts)\b/],
  ['VIDEO', /\b(videos?|reels?)\b/],
  ['IMAGE', /\b(logos?|photos?|images?)\b/],
  ['SPREADSHEET', /\b(spreadsheets?|trackers?|cap table|budgets?)\b/],
  ['DESIGN', /\b(social media|posters?|banners?|artwork)\b/],
  ['PRESENTATION', /\b(presentations?|slides|decks?)\b/],
  ['FORM', /\bforms?\b/],
];

// a folder, a video or a Google Form is that whatever it is called
const STRONG_TYPES = {
  DRIVE_FOLDER: 'FOLDER', ONEDRIVE_FOLDER: 'FOLDER', VIDEO: 'VIDEO', GOOGLE_FORM: 'FORM',
};
// used only when neither the title nor the folder says anything
const WEAK_TYPES = {
  GOOGLE_SHEET: 'SPREADSHEET', EXCEL_IN_DRIVE: 'SPREADSHEET', ONEDRIVE_EXCEL: 'SPREADSHEET',
  GOOGLE_SLIDES: 'PRESENTATION', POWERPOINT_IN_DRIVE: 'PRESENTATION', ONEDRIVE_POWERPOINT: 'PRESENTATION',
  CANVA_DESIGN: 'DESIGN', CANVA_LINK: 'DESIGN', FIGMA: 'DESIGN', GOOGLE_DRAWING: 'DESIGN',
};

const plain = (text) => (typeof text === 'string' ? text.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ') : '');
const byWords = (text) => (text ? WORD_RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? null : null);

/**
 * The kind to offer first, from simple word rules: the link type when it
 * settles it (a Drive folder is a Folder, a video a Video), then the title,
 * then the folder's name, then the link type's usual kind, else OTHER.
 * suggestKind({ link_type: 'GOOGLE_DOC', title: 'Sample Agro MOU' }) → 'MOU'
 */
export function suggestKind({ link_type: linkType = null, title = '', folderName = '' } = {}) {
  if (STRONG_TYPES[linkType]) return STRONG_TYPES[linkType];
  return byWords(plain(title)) || byWords(plain(folderName)) || WEAK_TYPES[linkType] || 'OTHER';
}

// ---------------------------------------------------------------- dates

const DAY_MS = 86_400_000;

function isoDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.toISOString().slice(0, 10) === `${m[1]}-${m[2]}-${m[3]}` ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/**
 * "Renew or give notice by": the end date minus the notice period, as
 * YYYY-MM-DD, or null when either is missing or not valid (notice 0 to 3650
 * days, as the column allows).
 * noticeDate({ expires_on: '2027-03-31', notice_days: 30 }) → '2027-03-01'
 */
export function noticeDate({ expires_on: expiresOn, notice_days: noticeDays } = {}) {
  const end = isoDate(expiresOn);
  if (!end || noticeDays === null || noticeDays === undefined || noticeDays === '') return null;
  const days = Number(noticeDays);
  if (!Number.isInteger(days) || days < 0 || days > 3650) return null;
  return new Date(Date.parse(`${end}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- (1b) the form's fields, in order

/**
 * The extra fields the Add and Edit forms show for a kind, in the order the
 * plan's "Kinds" table gives them. An unknown kind reads as Other.
 *
 *   key    the column (expires_on…) or, with in: 'details', the key inside
 *          details (class, next_fee_due)
 *   label  the kind's own label ("Ends on" for an MOU, "Valid until" for a trademark)
 *   type   'date' (YYYY-MM-DD) | 'text' | 'number' (notice_days: 0 to 3650)
 *   in     'column' | 'details'
 *   max    the longest text it takes (text fields only)
 *
 * "Renew or give notice by" is not a field: it is worked out (noticeDate).
 * kindFields('PATENT') → [
 *   { key: 'reference_no', label: 'Reference no.', type: 'text', in: 'column', max: 120 },
 *   { key: 'jurisdiction', label: 'Office or jurisdiction', type: 'text', in: 'column', max: 120 },
 *   { key: 'filed_on', label: 'Filed on', type: 'date', in: 'column' },
 *   { key: 'granted_on', label: 'Granted or registered on', type: 'date', in: 'column' },
 *   { key: 'expires_on', label: 'Valid until', type: 'date', in: 'column' },
 *   { key: 'next_fee_due', label: 'Next fee due', type: 'date', in: 'details' },
 * ]
 * kindFields('PITCH_DECK') → []
 */
export function kindFields(code) {
  const k = isKind(code) ? code : 'OTHER';
  return KINDS[k].fields.map((field) => {
    const inDetails = field.startsWith('details.');
    const out = {
      key: inDetails ? field.slice('details.'.length) : field,
      label: fieldLabel(k, field),
      type: FIELD_TYPES[field],
      in: inDetails ? 'details' : 'column',
    };
    if (FIELD_MAX[field]) out.max = FIELD_MAX[field];
    return out;
  });
}

/** The keys a kind keeps inside details. detailKeys('TRADEMARK') → ['class']; detailKeys('MOU') → [] */
export const detailKeys = (code) => kindFields(code).filter((f) => f.in === 'details').map((f) => f.key);

/**
 * Why a kind's dates cannot be saved together, in plain words, or null. One
 * rule: it cannot end before it starts (Ends on / Valid until before Starts on).
 * kindDateProblem({ kind: 'MOU', effective_on: '2027-04-01', expires_on: '2027-03-31' })
 *   → "Ends on can't be before Starts on"
 */
export function kindDateProblem({ kind: code, effective_on: starts, expires_on: ends } = {}) {
  const s = isoDate(starts);
  const e = isoDate(ends);
  if (!s || !e || e >= s) return null;
  return `${fieldLabel(code, 'expires_on')} can't be before ${fieldLabel(code, 'effective_on')}`;
}

// ---------------------------------------------------------------- (1b) the next date that matters

/**
 * The dates that can make a document's next date, and the kinds each one
 * counts for. A date counts only where the kind's form shows it:
 *   notice_on     "Renew or give notice by" (Ends on minus the notice period): kinds with a notice period
 *   expires_on    Ends on / Valid until: agreements, company and IP papers, Other
 *   review_on     Review by: policies, procedures, Other
 *   next_fee_due  Next fee due (details): patents
 * Decks and documents have none, so a date typed on one through the API
 * never makes a next date. The server builds its SQL from this same map, so
 * lists, Coming up, has_date_within and sort=date all agree with nextDate().
 */
export const DATE_SOURCES = Object.freeze(['notice_on', 'expires_on', 'review_on', 'next_fee_due']);
const SOURCE_FIELDS = { notice_on: 'notice_days', expires_on: 'expires_on', review_on: 'review_on', next_fee_due: 'details.next_fee_due' };
export const DATE_SOURCE_KINDS = Object.freeze(Object.fromEntries(DATE_SOURCES.map((source) => [
  source,
  Object.freeze(KIND_CODES.filter((code) => KINDS[code].fields.includes(SOURCE_FIELDS[source])
    && (source !== 'notice_on' || KINDS[code].fields.includes('expires_on')))),
])));

const sourceLabel = (code, source) => {
  if (source === 'notice_on') return NOTICE_LABEL;
  if (source === 'next_fee_due') return fieldLabel(code, 'details.next_fee_due');
  return fieldLabel(code, source);
};

/**
 * Every date that matters for the document's kind, today or later, nearest
 * first: [{ key, label, date }]. `today` is 'YYYY-MM-DD' (the server passes
 * the company's day; the default is today in UTC). Two on the same day keep
 * the DATE_SOURCES order (the notice date before the end date).
 * datesAhead({ kind: 'MOU', expires_on: '2027-03-31', notice_days: 30 }, '2027-01-10') →
 *   [{ key: 'notice_on', label: 'Renew or give notice by', date: '2027-03-01' },
 *    { key: 'expires_on', label: 'Ends on', date: '2027-03-31' }]
 */
export function datesAhead(item = {}, today = new Date().toISOString().slice(0, 10)) {
  const code = isKind(item.kind) ? item.kind : 'OTHER';
  const on = isoDate(today) || new Date().toISOString().slice(0, 10);
  const value = {
    notice_on: noticeDate(item),
    expires_on: isoDate(item.expires_on),
    review_on: isoDate(item.review_on),
    next_fee_due: isoDate(item.details?.next_fee_due),
  };
  return DATE_SOURCES
    .filter((source) => DATE_SOURCE_KINDS[source].includes(code) && value[source] && value[source] >= on)
    .map((source) => ({ key: source, label: sourceLabel(code, source), date: value[source] }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : DATE_SOURCES.indexOf(a.key) - DATE_SOURCES.indexOf(b.key)));
}

/**
 * The document's next date: the nearest date that matters for its kind,
 * today or later, as 'YYYY-MM-DD', or null (see DATE_SOURCES).
 * nextDate({ kind: 'MOU', expires_on: '2027-03-31', notice_days: 30 }, '2027-03-05') → '2027-03-31'
 * nextDate({ kind: 'PITCH_DECK', expires_on: '2027-03-31' }, '2027-03-05') → null
 */
export const nextDate = (item, today) => datesAhead(item, today)[0]?.date ?? null;
