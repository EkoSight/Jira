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
 */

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
