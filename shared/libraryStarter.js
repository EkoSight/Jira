/**
 * Company library: the starter spaces offered at first run
 * (docs/LIBRARY_PLAN.md, "Starter spaces").
 *
 * The migration creates nothing. No space exists until a super admin ticks
 * these on "Set up your library" and presses "Create these spaces"
 * (POST /library/spaces/starter). Limited spaces then hold only the super
 * admins; people are added from each space's Manage. The list holds space and
 * folder names only: no people, no departments granted.
 *
 * Kept out on purpose: personnel files and payroll. They hold personal data
 * and already have their own permissions; a library space would be a second
 * way in.
 *
 * (1b) suggestPlace() offers a place for a new document from words in its
 * title, among the places the person may add to.
 */

import { FILLER_WORDS, foldWord } from './librarySearch.js';

/** Who can see a space: everyone who can use the Library, or named people (and some departments). */
export const SPACE_AUDIENCES = Object.freeze(['EVERYONE', 'LIMITED']);

/** The words for each audience. */
export const AUDIENCE_LABELS = Object.freeze({ EVERYONE: 'Everyone', LIMITED: 'Limited' });

/** How a space expects its documents to be shared at Google or Canva. */
export const EXPECTED_SHARING = Object.freeze(['RESTRICTED', 'DOMAIN', 'ANYONE_WITH_LINK']);

/** The words for each expected setting. */
export const EXPECTED_SHARING_LABELS = Object.freeze({
  RESTRICTED: 'Restricted',
  DOMAIN: 'Within the company',
  ANYONE_WITH_LINK: 'Anyone with the link',
});

/** The colour names a space may have (the screens map each to a theme colour that works in dark mode). Never a hex value. */
export const SPACE_COLORS = Object.freeze(['blue', 'green', 'teal', 'amber', 'orange', 'rose', 'violet', 'slate']);

/** The icon names a space may have, all drawn by Icon in client/src/components/ui.jsx ('folder' arrives with the Library). */
export const SPACE_ICONS = Object.freeze([
  'folder', 'note', 'target', 'bulb', 'wallet', 'edit', 'sparkle', 'search', 'flag', 'pipeline',
  'sound', 'image', 'list', 'copy', 'team', 'trophy', 'zap', 'calendar', 'mail', 'link',
]);

const folder = (name, { description = null, privateHint = false } = {}) => Object.freeze({
  name, description, private_hint: privateHint,
});

const space = (fields) => Object.freeze({
  everyone_can_add: false,
  departments_hint: null,
  ...fields,
  folders: Object.freeze(fields.folders.map((f) => (typeof f === 'string' ? folder(f) : f))),
});

/**
 * The 13 starter spaces, in the plan's order. Each is
 * { key, name, description, icon, color, audience, expected_sharing,
 *   everyone_can_add, departments_hint, access_hint, folders[{ name, description, private_hint }] }.
 *
 * - key is stable (it becomes library_spaces.starter_key);
 * - departments_hint names the department the plan suggests ('R&D', 'Sales',
 *   'Marketing'), for the set-up screen's words only: no department is granted
 *   until someone grants it, and only in spaces that do not expect Restricted;
 * - access_hint is the plan's "Who sees it (suggested)", in plain words;
 * - private_hint marks a folder the plan suggests making more private (1b).
 */
export const STARTER_SPACES = Object.freeze([
  space({
    key: 'company_papers',
    name: 'Company papers',
    description: 'Incorporation papers, registrations, licences, board papers and bank papers.',
    icon: 'note',
    color: 'slate',
    audience: 'LIMITED',
    expected_sharing: 'RESTRICTED',
    access_hint: 'Limited: named people',
    folders: [
      folder('Incorporation', { description: 'Certificate, MoA, AoA' }),
      folder('Registrations', { description: 'PAN, TAN, GST, Udyam, DPIIT' }),
      'Licences & certificates',
      'Board & shareholders',
      'Bank & insurance',
    ],
  }),
  space({
    key: 'investors_fundraising',
    name: 'Investors & fundraising',
    description: 'Pitch decks, investor updates, the data room, the financial model, term sheets and the cap table.',
    icon: 'target',
    color: 'violet',
    audience: 'LIMITED',
    expected_sharing: 'RESTRICTED',
    access_hint: 'Limited: named people',
    folders: [
      'Pitch decks',
      'Investor updates',
      'Data room',
      'Financial model',
      folder('Term sheets & agreements', { privateHint: true }),
      folder('Cap table', { privateHint: true }),
    ],
  }),
  space({
    key: 'business_plan_strategy',
    name: 'Business plan & strategy',
    description: 'The business plan, projections, market research, annual plans and board decks.',
    icon: 'bulb',
    color: 'blue',
    audience: 'LIMITED',
    expected_sharing: 'RESTRICTED',
    access_hint: 'Limited: named people',
    folders: ['Business plan', 'Projections', 'Market research', 'Annual plans', 'Board decks'],
  }),
  space({
    key: 'finance_tax',
    name: 'Finance & tax',
    description: 'Audited accounts, tax and GST returns, budgets and banking papers.',
    icon: 'wallet',
    color: 'green',
    audience: 'LIMITED',
    expected_sharing: 'RESTRICTED',
    access_hint: 'Limited: named people',
    folders: ['Audited accounts', 'Tax & GST returns', 'Budgets', 'Banking'],
  }),
  space({
    key: 'agreements_mous',
    name: 'Agreements & MOUs',
    description: 'MOUs, NDAs, contracts with customers, partners and vendors, and leases.',
    icon: 'edit',
    color: 'amber',
    audience: 'LIMITED',
    expected_sharing: 'RESTRICTED',
    access_hint: 'Limited: named people, more private folders where needed',
    folders: [
      'MOUs', 'NDAs', 'Customer contracts', 'Partner & distributor agreements',
      'Vendor & service agreements', 'Leases',
    ],
  }),
  space({
    key: 'patents_trademarks',
    name: 'Patents & trademarks',
    description: 'Trademarks, patents, design and copyright papers, office actions and domain names.',
    icon: 'sparkle',
    color: 'rose',
    audience: 'LIMITED',
    expected_sharing: 'RESTRICTED',
    access_hint: 'Limited: named people',
    folders: ['Trademarks', 'Patents', 'Designs & copyright', 'Office actions & letters', 'Domain names'],
  }),
  space({
    key: 'research_product',
    name: 'Research & product',
    description: 'Field trials, lab reports, research papers, product specs and manuals.',
    icon: 'search',
    color: 'teal',
    audience: 'LIMITED',
    expected_sharing: 'DOMAIN',
    departments_hint: 'R&D',
    access_hint: 'Limited: the R&D department and named people',
    folders: ['Field trials & data', 'Lab reports', 'Research papers', 'Product specs & datasheets', 'Manuals & SOPs'],
  }),
  space({
    key: 'grants_schemes',
    name: 'Grants & schemes',
    description: 'Grant applications, incubator and government scheme papers, sanction letters and reports to funders.',
    icon: 'flag',
    color: 'orange',
    audience: 'LIMITED',
    expected_sharing: 'RESTRICTED',
    access_hint: 'Limited: named people',
    folders: ['Applications', 'Incubators & accelerators', 'Government schemes', 'Sanction letters', 'Reports to funders'],
  }),
  space({
    key: 'sales_proposals',
    name: 'Sales & proposals',
    description: 'Proposal formats, proposals sent, price lists, tenders and case studies.',
    icon: 'pipeline',
    color: 'blue',
    audience: 'LIMITED',
    expected_sharing: 'DOMAIN',
    departments_hint: 'Sales',
    access_hint: 'Limited: the Sales department and named managers',
    folders: ['Proposal formats', 'Proposals sent', 'Price lists', 'Tenders & RFPs', 'Case studies'],
  }),
  space({
    key: 'marketing',
    name: 'Marketing',
    description: 'Company decks, brochures, social media kits, videos and press material for everyone, added by the Marketing department.',
    icon: 'sound',
    color: 'rose',
    audience: 'EVERYONE',
    expected_sharing: 'ANYONE_WITH_LINK',
    departments_hint: 'Marketing',
    access_hint: 'Everyone; the Marketing department can add',
    folders: ['Company decks', 'One-pagers & brochures', 'Social media kits', 'Videos', 'Press & media', 'Events'],
  }),
  space({
    key: 'brand_kit',
    name: 'Brand kit',
    description: 'Logos, brand guidelines, photos and presentation formats for everyone to use.',
    icon: 'image',
    color: 'violet',
    audience: 'EVERYONE',
    expected_sharing: 'ANYONE_WITH_LINK',
    access_hint: 'Everyone; named people manage',
    folders: ['Logos', 'Brand guidelines', 'Photos', 'Presentation formats'],
  }),
  space({
    key: 'policies_handbook',
    name: 'Policies & handbook',
    description: 'Company policies and standard procedures that everyone can read.',
    icon: 'list',
    color: 'teal',
    audience: 'EVERYONE',
    expected_sharing: 'DOMAIN',
    access_hint: 'Everyone; named people in HR manage',
    folders: ['Leave & attendance', 'Code of conduct', 'POSH', 'IT & data', 'Travel & expenses', 'Standard procedures'],
  }),
  space({
    key: 'forms_letterheads',
    name: 'Forms & letterheads',
    description: 'Letterheads, invoice and quotation formats, the NDA format and onboarding forms.',
    icon: 'copy',
    color: 'slate',
    audience: 'EVERYONE',
    expected_sharing: 'DOMAIN',
    access_hint: 'Everyone; named people manage',
    folders: ['Letterheads', 'Invoice & quotation formats', 'NDA format', 'Onboarding forms'],
  }),
]);

/** The starter keys, in order. */
export const STARTER_KEYS = Object.freeze(STARTER_SPACES.map((s) => s.key));

/** One starter by its key, or null. starterByKey('marketing').name → 'Marketing' */
export const starterByKey = (key) => STARTER_SPACES.find((s) => s.key === key) || null;

// ---------------------------------------------------------------- (1b) a place from the title's words

// Word rules, tried in order on the title. Each names the starter spaces it
// points to (in order of preference) and, for spaces that carry no starter
// mark, the words of a space or folder name that mean the same place. The
// narrower rule comes first ("NDA format" is a format, "term sheet" belongs
// with the investors, "board deck" with the business plan).
const PLACE_RULES = [
  { pattern: /\b(formats?|templates?|letterheads?)\b/, starters: ['forms_letterheads'], names: ['format', 'letterhead', 'template'] },
  {
    pattern: /\b(term ?sheets?|cap table|data room|investor (updates?|letters?)|shareholders'? agreements?|share subscription)\b/,
    starters: ['investors_fundraising'], names: ['investor', 'fundraising'],
  },
  {
    pattern: /\b(mous?|memorandum of understanding|ndas?|non[- ]?disclosure|agreements?|contracts?|leases?|lois?|letters? of intent)\b/,
    starters: ['agreements_mous'], names: ['agreement', 'mou', 'contract'],
  },
  {
    pattern: /\b(trade ?marks?|patents?|copyrights?|design registrations?|domain names?|office actions?)\b/,
    starters: ['patents_trademarks'], names: ['patent', 'trademark'],
  },
  {
    pattern: /\b(business plans?|projections?|market research|annual plans?|board decks?|strateg(y|ies))\b/,
    starters: ['business_plan_strategy'], names: ['business plan', 'strategy'],
  },
  { pattern: /\b(pitch|investors?)\b/, starters: ['investors_fundraising', 'marketing'], names: ['investor', 'fundraising', 'pitch'] },
  { pattern: /\bdecks?\b/, starters: ['marketing', 'investors_fundraising'], names: ['marketing', 'deck', 'investor'] },
  {
    pattern: /\b(audited accounts?|balance sheets?|profit and loss|tax(es)?|gst returns?|itr|tds|budgets?|bank statements?)\b/,
    starters: ['finance_tax'], names: ['finance', 'tax', 'account'],
  },
  {
    pattern: /\b(incorporation|moa|aoa|pan|tan|gst|udyam|msme|dpiit|licen[cs]es?|certificates?|registrations?|board resolutions?|minutes|insurance)\b/,
    starters: ['company_papers'], names: ['company paper', 'incorporation', 'registration', 'compliance'],
  },
  {
    pattern: /\b(field trials?|trials?|lab reports?|research|white ?papers?|specs?|specifications?|data ?sheets?|manuals?|sops?)\b/,
    starters: ['research_product'], names: ['research', 'product'],
  },
  { pattern: /\b(grants?|schemes?|incubators?|accelerators?|sanction letters?|funders?)\b/, starters: ['grants_schemes'], names: ['grant', 'scheme'] },
  {
    pattern: /\b(proposals?|quotations?|quotes?|price ?lists?|pricing|rate cards?|tenders?|rfps?|case stud(y|ies))\b/,
    starters: ['sales_proposals'], names: ['sales', 'proposal'],
  },
  { pattern: /\b(logos?|brand (guidelines?|guides?|books?|kits?)|photos?|fonts?)\b/, starters: ['brand_kit'], names: ['brand'] },
  {
    pattern: /\b(brochures?|one[- ]?pagers?|flyers?|social media|posts?|videos?|reels?|press|events?|campaigns?|catalog(ue)?s?)\b/,
    starters: ['marketing'], names: ['marketing'],
  },
  {
    pattern: /\b(polic(y|ies)|handbooks?|code of conduct|posh|leave|attendance|travel|expenses?|procedures?)\b/,
    starters: ['policies_handbook'], names: ['policy', 'handbook'],
  },
];

const PLACE_FILLER = new Set([...FILLER_WORDS, 'with', 'to', 'in', 'on', 'by', 'v', 'copy', 'draft', 'signed']);
const plainText = (text) => (typeof text === 'string' ? text.normalize('NFKC').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ') : '');
const wordsOf = (text) => (plainText(text).match(/[\p{L}\p{N}]+(?:&[\p{L}\p{N}]+)*/gu) || [])
  .filter((w) => !PLACE_FILLER.has(w) && !/^v?\d+$/.test(w))
  .map(foldWord);
const nameHas = (name, phrase) => ` ${wordsOf(name).join(' ')} `.includes(` ${wordsOf(phrase).join(' ')} `);

/**
 * The place to offer first for a new document, from words in its title, or
 * null. Only places in `places` can come back (the screens pass only the
 * places the person may add to), and the one returned is the very object
 * given.
 *
 *   places: [{ space_id, folder_id|null, space_name, folder_name|null, starter_key|null }]
 *
 * The title's words pick a kind of place by simple rules ("MOU", "NDA",
 * "agreement" → Agreements & MOUs; "pitch" → Investors, else Marketing;
 * "deck" → Marketing, else Investors; "trademark", "patent" → Patents &
 * trademarks; and more from the starter list). A place is matched by its
 * starter mark first, then by the words of its space or folder name (spaces
 * made by hand carry no starter mark, and the screens see the mark only for
 * super admins). Within the space, the folder whose name shares the most
 * words with the title wins ("Sample Agro MOU" → MOUs), else the top of the
 * space. Ties keep the order given.
 * suggestPlace('Sample Agro MOU', [
 *   { space_id: 5, folder_id: null, space_name: 'Agreements & MOUs', folder_name: null, starter_key: 'agreements_mous' },
 *   { space_id: 5, folder_id: 9, space_name: 'Agreements & MOUs', folder_name: 'MOUs', starter_key: 'agreements_mous' },
 * ]) → the second place (MOUs)
 */
export function suggestPlace(title, places) {
  const list = Array.isArray(places) ? places.filter((p) => p && p.space_id !== undefined && p.space_id !== null) : [];
  const text = plainText(title);
  if (!text || !list.length) return null;
  const titleWords = new Set(wordsOf(text));
  for (const rule of PLACE_RULES) {
    if (!rule.pattern.test(text)) continue;
    let spaceId = null;
    for (const key of rule.starters) {
      const found = list.find((p) => p.starter_key === key);
      if (found) { spaceId = found.space_id; break; }
    }
    if (spaceId === null) {
      const byName = list.find((p) => rule.names.some((n) => nameHas(p.space_name, n) || nameHas(p.folder_name, n)));
      if (byName) spaceId = byName.space_id;
    }
    if (spaceId === null) continue;
    const inSpace = list.filter((p) => p.space_id === spaceId);
    let best = null;
    let bestScore = 0;
    for (const p of inSpace) {
      if (p.folder_id === null || p.folder_id === undefined) continue;
      const score = wordsOf(p.folder_name).filter((w) => titleWords.has(w)).length
        + (rule.names.some((n) => nameHas(p.folder_name, n)) ? 0.5 : 0);
      if (score > bestScore) { best = p; bestScore = score; }
    }
    if (best && bestScore >= 1) return best;
    return inSpace.find((p) => p.folder_id === null || p.folder_id === undefined) || best || inSpace[0];
  }
  return null;
}
