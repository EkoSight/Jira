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
  ['TERM_SHEET', /\b(term ?sheets?|shareholders'? agreements?|share subscription)\b/],
  ['LETTER_OF_INTENT', /\b(lois?|letters? of intent|expression of interest)\b/],
  ['LEASE', /\b(leases?|rent(al)? agreements?|leave and licen[cs]e)\b/],
  ['CONTRACT', /\b(contracts?|agreements?|sow|purchase orders?|work orders?)\b/],
  ['TRADEMARK', /\b(trade ?marks?)\b/],
  ['PATENT', /\b(patents?)\b/],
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
  ['POLICY', /\b(polic(y|ies)|code of conduct|posh)\b/],
  ['PROCEDURE', /\b(sops?|standard (operating )?procedures?|procedures?|manuals?)\b/],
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
