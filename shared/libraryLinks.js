/**
 * Company library: the one link detector, used by the server and the screens
 * (docs/LIBRARY_PLAN.md, "What a document is").
 *
 * A document's version stores the address AS PASTED, plus three things worked
 * out here when it is saved:
 *
 *   link_type   what it is ("Google Slides", "Canva design", "PDF", "Web link")
 *   match_key   the same file from its edit link, its view link or its Drive
 *               link: google:<id>, gfolder:<id>, canva:<id>, yt:<id>, loom:<id>,
 *               or the fallback key (host + path as typed + the query without
 *               tracking words)
 *   clean form  what Open, Copy and Share use: Google addresses lose /u/N/ and
 *               authuser= (they send the recipient to the wrong Google account);
 *               everything else, resourcekey and gid included, is kept
 *
 * TaskFlow never fetches a pasted address. Everything here reads the address
 * text only.
 *
 * isUsableAddress() refuses everything the server's assertUsableLink()
 * (server/src/services/resources.js) refuses, and a little more (user names and
 * passwords in the address, IPv6 loopback and private ranges, bare intranet
 * names), so the screens can warn before the server refuses. The server still
 * calls assertUsableLink(), and detectLink() answers null for anything refused
 * here.
 */

/** Longest address accepted (a longer one is refused, so keys and rows stay small). */
export const MAX_ADDRESS_LENGTH = 2048;

/** Longest match key ever produced; longer fallback keys are shortened with a hash. */
export const MAX_KEY_LENGTH = 400;

/**
 * The tile colours a type may use. Each is a plain coloured square with a
 * short mark (not the provider's logo); the screens map each name to a CSS
 * colour that works in light and dark mode.
 */
export const TILE_TONES = Object.freeze({
  blue: 'Google Docs and Word blue',
  green: 'Google Sheets green',
  yellow: 'Google Slides yellow',
  violet: 'Google Forms violet',
  canva: 'Canva, teal to violet',
  excel: 'Excel dark green',
  orange: 'PowerPoint orange',
  red: 'PDF red',
  rose: 'video rose',
  slate: 'Notion and web links, slate',
  grey: 'Drive files and folders grey',
});

const tile = (mark, tone) => Object.freeze({ mark, tone });
const type = (label, mark, tone) => Object.freeze({ label, tile: tile(mark, tone) });

/**
 * Every link type, keyed by the code stored in library_versions.link_type.
 * label is the name written beside the tile; tile.mark is 1 to 3 characters.
 */
export const LINK_TYPES = Object.freeze({
  GOOGLE_DOC: type('Google Doc', 'Doc', 'blue'),
  GOOGLE_SHEET: type('Google Sheet', 'Sh', 'green'),
  GOOGLE_SLIDES: type('Google Slides', 'Sl', 'yellow'),
  WORD_IN_DRIVE: type('Word in Drive', 'W', 'blue'),
  EXCEL_IN_DRIVE: type('Excel in Drive', 'X', 'excel'),
  POWERPOINT_IN_DRIVE: type('PowerPoint in Drive', 'P', 'orange'),
  GOOGLE_FORM: type('Google Form', 'Fm', 'violet'),
  GOOGLE_DRAWING: type('Google Drawing', 'Dw', 'red'),
  DRIVE_FILE: type('Drive file', 'Drv', 'grey'),
  DRIVE_FOLDER: type('Drive folder', 'Fld', 'grey'),
  CANVA_DESIGN: type('Canva design', 'Cv', 'canva'),
  CANVA_LINK: type('Canva link (short)', 'Cv', 'canva'),
  ONEDRIVE_EXCEL: type('Excel on OneDrive', 'X', 'excel'),
  ONEDRIVE_POWERPOINT: type('PowerPoint on OneDrive', 'P', 'orange'),
  ONEDRIVE_WORD: type('Word on OneDrive', 'W', 'blue'),
  ONEDRIVE_PDF: type('PDF on OneDrive', 'PDF', 'red'),
  ONEDRIVE_FOLDER: type('Folder on OneDrive', 'Fld', 'grey'),
  ONEDRIVE: type('OneDrive', 'OD', 'blue'),
  DROPBOX: type('Dropbox', 'Db', 'blue'),
  NOTION: type('Notion', 'N', 'slate'),
  FIGMA: type('Figma', 'Fg', 'violet'),
  VIDEO: type('Video', 'Vid', 'rose'),
  PDF: type('PDF', 'PDF', 'red'),
  WEB: type('Web link', 'Web', 'slate'),
});

/** The link type codes, in the order of LINK_TYPES. */
export const LINK_TYPE_CODES = Object.freeze(Object.keys(LINK_TYPES));

/** True for a known link type code. isLinkType('GOOGLE_DOC') → true */
export const isLinkType = (code) => Object.prototype.hasOwnProperty.call(LINK_TYPES, code);

/**
 * The name shown beside the tile. A web link carries the site's name.
 * linkLabel('GOOGLE_SLIDES') → 'Google Slides'; linkLabel('WEB', 'example.com') → 'Web link · example.com'
 */
export function linkLabel(code, site = null) {
  const known = isLinkType(code) ? code : 'WEB';
  if (known === 'WEB' && site) return `${LINK_TYPES.WEB.label} · ${site}`;
  return LINK_TYPES[known].label;
}

/** The tile for a type; an unknown code gets the web link's tile. linkTile('PDF') → { mark: 'PDF', tone: 'red' } */
export const linkTile = (code) => (isLinkType(code) ? LINK_TYPES[code] : LINK_TYPES.WEB).tile;

// ---------------------------------------------------------------- the address check

// The server's own check (assertUsableLink) refuses any host that STARTS with
// these, so this check does too, word for word.
const SERVER_REFUSED_PREFIX = /^(10\.|127\.|0\.|169\.254\.|192\.168\.)/;
const SERVER_REFUSED_172 = /^172\.(1[6-9]|2\d|3[01])\./;
// names that only mean something inside a private network
const PRIVATE_SUFFIXES = ['.local', '.localhost', '.localdomain', '.internal', '.intranet', '.lan', '.corp', '.home.arpa'];

function prepare(url) {
  if (typeof url !== 'string') return null;
  // a browser drops tabs and line breaks inside an address; so do we
  return url.trim().replace(/[\t\n\r]/g, '');
}

function privateIPv4(host) {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b, c] = m.slice(1).map(Number);
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127) // shared address space
    || (a === 169 && b === 254) // link-local
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 0)
    || (a === 198 && (b === 18 || b === 19)) // benchmarking
    || a >= 224; // multicast, reserved, broadcast
}

function privateIPv6(host) {
  if (!host.startsWith('[')) return false;
  const ip = host.slice(1, -1).toLowerCase();
  return ip.startsWith('::') // unspecified, loopback, IPv4-mapped and -compatible
    || /^f[cd]/.test(ip) // unique local fc00::/7
    || /^fe[89a-f]/.test(ip) // link-local fe80::/10 and old site-local fec0::/10
    || ip.startsWith('ff') // multicast
    || ip.startsWith('64:ff9b:') // IPv4 translation
    || ip.startsWith('2001:db8:'); // documentation
}

function privateHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (host === 'localhost' || PRIVATE_SUFFIXES.some((s) => host.endsWith(s))) return true;
  if (SERVER_REFUSED_PREFIX.test(host) || SERVER_REFUSED_172.test(host)) return true;
  if (host.startsWith('[')) return privateIPv6(host);
  if (privateIPv4(host)) return true;
  return !host.includes('.'); // a bare intranet name such as http://fileserver/
}

/**
 * Why an address cannot be saved, in plain words, or null when it can.
 * addressProblem('http://localhost/x') → 'That address is not reachable outside this machine'
 */
export function addressProblem(url) {
  const raw = prepare(url);
  if (!raw) return 'That does not look like a web address';
  if (raw.length > MAX_ADDRESS_LENGTH) return 'That address is too long to save';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return 'That does not look like a web address';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'Only http and https links can be saved';
  if (parsed.username || parsed.password) {
    return 'That address has a user name or password in it. Copy the link again without them';
  }
  if (privateHost(parsed.hostname)) return 'That address is not reachable outside this machine';
  return null;
}

/** True when the address may be saved. isUsableAddress('javascript:alert(1)') → false */
export const isUsableAddress = (url) => addressProblem(url) === null;

/** The address's host in lower case (no port), or null. hostOf('https://Docs.Google.com/x') → 'docs.google.com' */
export function hostOf(url) {
  const raw = prepare(url);
  if (!raw) return null;
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/\.$/, '');
    return host || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the clean form

const isGoogleHost = (host) => host === 'google.com' || host.endsWith('.google.com');
const U_SEGMENT = /\/u\/\d+(?=\/|$)/g;

/**
 * What Open, Copy and Share use. Google addresses lose /u/N/ and authuser=;
 * resourcekey, gid, the #gid fragment and everything else stay as typed.
 * Other addresses are returned as pasted, trimmed. null when refused.
 * cleanUrl('https://docs.google.com/document/u/1/d/ID/edit?authuser=1&usp=sharing') → 'https://docs.google.com/document/d/ID/edit?usp=sharing'
 */
export function cleanUrl(url) {
  if (!isUsableAddress(url)) return null;
  const raw = prepare(url);
  const parsed = new URL(raw);
  if (!isGoogleHost(parsed.hostname.toLowerCase().replace(/\.$/, ''))) return raw;

  const hashAt = raw.indexOf('#');
  const fragment = hashAt >= 0 ? raw.slice(hashAt) : '';
  const beforeHash = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
  const queryAt = beforeHash.indexOf('?');
  const head = queryAt >= 0 ? beforeHash.slice(0, queryAt) : beforeHash;
  const query = queryAt >= 0 ? beforeHash.slice(queryAt + 1) : null;

  const authority = head.match(/^(https?:\/\/[^/\\]*)(\/[^\\]*)?$/i);
  if (!authority) {
    // an unusual spelling (backslashes and the like): rebuild from the parsed form
    parsed.pathname = parsed.pathname.replace(U_SEGMENT, '');
    parsed.searchParams.delete('authuser');
    return parsed.toString();
  }
  const path = (authority[2] || '').replace(U_SEGMENT, '');
  const kept = query === null ? [] : query.split('&').filter((part) => part && !/^authuser(=|$)/i.test(part));
  return `${authority[1]}${path}${kept.length ? `?${kept.join('&')}` : ''}${fragment}`;
}

// ---------------------------------------------------------------- match keys

const DROPPED_PARAMS = (name) => /^utm_/i.test(name) || ['usp', 'fbclid', 'gclid'].includes(name.toLowerCase());

// a small, stable hash (two 32-bit FNV-1a passes) so an over-long key stays unique enough
function shortHash(text) {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x01000193 + 2) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

const capKey = (key) => (key.length <= MAX_KEY_LENGTH ? key : `${key.slice(0, MAX_KEY_LENGTH - 17)}~${shortHash(key)}`);

/**
 * The fallback key: host in lower case, the path exactly as typed (short links
 * are case-sensitive), and the query without utm_*, usp, fbclid and gclid,
 * sorted. Pages told apart only by ?id= stay apart. No scheme, no fragment.
 */
function fallbackKey(parsed) {
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const google = isGoogleHost(host);
  const params = [...parsed.searchParams]
    .filter(([name]) => !DROPPED_PARAMS(name) && !(google && name.toLowerCase() === 'authuser'))
    .sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  const query = new URLSearchParams(params).toString();
  const path = google ? parsed.pathname.replace(U_SEGMENT, '') : parsed.pathname;
  return capKey(`${host}${parsed.port ? `:${parsed.port}` : ''}${path}${query ? `?${query}` : ''}`);
}

// ---------------------------------------------------------------- the detector

const GOOGLE_ID = /^[A-Za-z0-9_-]{10,}$/;
const SHORT_ID = /^[A-Za-z0-9_-]{6,}$/;
const DOCS_TYPES = {
  document: 'GOOGLE_DOC', spreadsheets: 'GOOGLE_SHEET', presentation: 'GOOGLE_SLIDES',
  forms: 'GOOGLE_FORM', drawings: 'GOOGLE_DRAWING',
};
const AS_OFFICE = { GOOGLE_DOC: 'WORD_IN_DRIVE', GOOGLE_SHEET: 'EXCEL_IN_DRIVE', GOOGLE_SLIDES: 'POWERPOINT_IN_DRIVE' };
const SHAREPOINT_MARKS = { x: 'ONEDRIVE_EXCEL', p: 'ONEDRIVE_POWERPOINT', w: 'ONEDRIVE_WORD', b: 'ONEDRIVE_PDF', f: 'ONEDRIVE_FOLDER' };
const OFFICE_EXTENSIONS = [
  [/\.(xlsx|xlsm|xls|csv)$/i, 'ONEDRIVE_EXCEL'],
  [/\.(pptx|ppt)$/i, 'ONEDRIVE_POWERPOINT'],
  [/\.(docx|doc)$/i, 'ONEDRIVE_WORD'],
  [/\.pdf$/i, 'ONEDRIVE_PDF'],
];

const onHost = (host, domain) => host === domain || host.endsWith(`.${domain}`);
const googleKey = (id) => (id && GOOGLE_ID.test(id) ? `google:${id}` : null);

// path segments of a Google address, without /a/<domain>/ and /u/N/
function googleSegments(parsed) {
  const segs = parsed.pathname.split('/').filter(Boolean);
  if (segs[0] === 'a' && segs.length > 1) segs.splice(0, 2);
  for (let i = 0; i < segs.length - 1;) {
    if (segs[i] === 'u' && /^\d+$/.test(segs[i + 1])) segs.splice(i, 2);
    else i += 1;
  }
  return segs;
}

function docsGoogle(parsed) {
  const segs = googleSegments(parsed);
  const id = parsed.searchParams.get('id');
  if ((segs[0] === 'open' || segs[0] === 'uc') && id) return { link_type: 'DRIVE_FILE', key: googleKey(id) };
  if (segs[0] === 'file' && segs[1] === 'd') return { link_type: 'DRIVE_FILE', key: googleKey(segs[2]) };

  let linkType = DOCS_TYPES[segs[0]];
  if (!linkType) return { link_type: 'WEB', key: null };
  if (AS_OFFICE[linkType] && parsed.searchParams.get('rtpof') === 'true') linkType = AS_OFFICE[linkType];
  if (segs[1] !== 'd') return { link_type: linkType, key: null };

  if (segs[2] === 'e') {
    // /d/e/<id>/viewform is a form's normal answer link; for the others /d/e/
    // is "Published on the web", whose id is not the file's id
    if (linkType === 'GOOGLE_FORM') return { link_type: linkType, key: googleKey(segs[3]) };
    return { link_type: linkType, key: null, published: true };
  }
  const published = /^pub/i.test(segs[3] || ''); // an older published link keeps the file's id
  return { link_type: linkType, key: googleKey(segs[2]), published };
}

function driveGoogle(parsed) {
  const segs = googleSegments(parsed);
  const id = parsed.searchParams.get('id');
  if (segs[0] === 'file' && segs[1] === 'd') return { link_type: 'DRIVE_FILE', key: googleKey(segs[2]) };
  if (['open', 'uc', 'thumbnail', 'download'].includes(segs[0]) && id) return { link_type: 'DRIVE_FILE', key: googleKey(id) };
  if (['folderview', 'embeddedfolderview'].includes(segs[0]) && id) {
    return { link_type: 'DRIVE_FOLDER', key: googleKey(id) && `gfolder:${id}` };
  }
  if (segs[0] === 'drive') {
    const rest = segs[1] === 'mobile' ? segs.slice(2) : segs.slice(1);
    if (rest[0] === 'folders' && rest[1] && GOOGLE_ID.test(rest[1])) return { link_type: 'DRIVE_FOLDER', key: `gfolder:${rest[1]}` };
    return { link_type: 'DRIVE_FOLDER', key: null };
  }
  return { link_type: 'DRIVE_FILE', key: null };
}

function youtube(parsed, host) {
  const segs = parsed.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') id = segs[0];
  else if (segs[0] === 'watch') id = parsed.searchParams.get('v');
  else if (['shorts', 'embed', 'live', 'v'].includes(segs[0])) id = segs[1];
  return { link_type: 'VIDEO', key: id && SHORT_ID.test(id) ? `yt:${id}` : null };
}

function classify(parsed) {
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const path = parsed.pathname;

  if (host === 'docs.google.com') return docsGoogle(parsed);
  if (host === 'drive.google.com' || host === 'drive.usercontent.google.com') return driveGoogle(parsed);
  if (host === 'forms.gle') return { link_type: 'GOOGLE_FORM', key: null };

  if (onHost(host, 'canva.com')) {
    const segs = path.split('/').filter(Boolean);
    if (segs[0] === 'design' && segs[1] && SHORT_ID.test(segs[1])) {
      return { link_type: 'CANVA_DESIGN', key: `canva:${segs[1]}`, canva_edit: segs.length >= 3 && segs[segs.length - 1] === 'edit' };
    }
    return { link_type: 'WEB', key: null };
  }
  if (host === 'canva.link') return { link_type: 'CANVA_LINK', key: null };

  if (onHost(host, 'sharepoint.com')) {
    const mark = path.match(/^\/:([a-z]):\//i);
    if (mark) return { link_type: SHAREPOINT_MARKS[mark[1].toLowerCase()] || 'ONEDRIVE', key: null };
    const byExtension = OFFICE_EXTENSIONS.find(([pattern]) => pattern.test(path));
    return { link_type: byExtension ? byExtension[1] : 'ONEDRIVE', key: null };
  }
  if (host === '1drv.ms') {
    const mark = path.match(/^\/([a-z])\//i);
    return { link_type: (mark && SHAREPOINT_MARKS[mark[1].toLowerCase()]) || 'ONEDRIVE', key: null };
  }
  if (onHost(host, 'onedrive.live.com') || onHost(host, 'onedrive.com')) return { link_type: 'ONEDRIVE', key: null };

  if (onHost(host, 'dropbox.com') || onHost(host, 'dropboxusercontent.com') || host === 'db.tt') return { link_type: 'DROPBOX', key: null };
  if (onHost(host, 'notion.so') || onHost(host, 'notion.site')) return { link_type: 'NOTION', key: null };
  if (onHost(host, 'figma.com')) return { link_type: 'FIGMA', key: null };

  if (host === 'youtu.be' || onHost(host, 'youtube.com') || onHost(host, 'youtube-nocookie.com')) return youtube(parsed, host);
  if (onHost(host, 'loom.com')) {
    const segs = path.split('/').filter(Boolean);
    const id = ['share', 'embed'].includes(segs[0]) ? segs[1] : null;
    return { link_type: 'VIDEO', key: id && SHORT_ID.test(id) ? `loom:${id}` : null };
  }
  if (onHost(host, 'vimeo.com')) return { link_type: 'VIDEO', key: null };

  if (/\.pdf$/i.test(path)) return { link_type: 'PDF', key: null };
  return { link_type: 'WEB', key: null };
}

/**
 * Everything the Library works out from a pasted address, or null when the
 * address is refused (see addressProblem for the reason).
 *
 *   link_type   a LINK_TYPES code
 *   label       the type's name (a web link carries the site's name)
 *   match_key   google:<id> | gfolder:<id> | canva:<id> | yt:<id> | loom:<id> | the fallback key
 *   clean_url   the address Open, Copy and Share use
 *   published   true for a Google "Published on the web" link (/d/e/2PACX…/pub)
 *   site        the host without www., for "Web link · example.com"
 *   host        the host in lower case, as history rows keep it (never the address)
 *   canva_edit  true for a Canva /design/<id>/…/edit link
 *
 * detectLink('https://docs.google.com/presentation/d/1AbCdEfGhIjK/edit') →
 *   { link_type: 'GOOGLE_SLIDES', label: 'Google Slides', match_key: 'google:1AbCdEfGhIjK',
 *     clean_url: 'https://docs.google.com/presentation/d/1AbCdEfGhIjK/edit', published: false,
 *     site: 'docs.google.com', host: 'docs.google.com', canva_edit: false }
 */
export function detectLink(url) {
  if (!isUsableAddress(url)) return null;
  const raw = prepare(url);
  const parsed = new URL(raw);
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const site = host.replace(/^www\./, '');
  const found = classify(parsed);
  return {
    link_type: found.link_type,
    label: linkLabel(found.link_type, site),
    match_key: found.key || fallbackKey(parsed),
    clean_url: cleanUrl(raw),
    published: Boolean(found.published),
    site,
    host,
    canva_edit: Boolean(found.canva_edit),
  };
}

/** The match key alone, or null when refused. matchKey('https://youtu.be/AbC123xyz_0') → 'yt:AbC123xyz_0' */
export const matchKey = (url) => detectLink(url)?.match_key ?? null;

// ---------------------------------------------------------------- (1b) Google link variants

/** The words for each variant in the Copy link ▾ menu. */
export const VARIANT_LABELS = Object.freeze({
  PRESENT: 'Link that opens as a slideshow',
  COPY: 'Link that offers "Make a copy"',
  PDF: 'PDF download link',
  PREVIEW: 'Preview link',
  DOWNLOAD: 'Direct download link',
});

const NATIVE_PATHS = { GOOGLE_DOC: 'document', GOOGLE_SHEET: 'spreadsheets', GOOGLE_SLIDES: 'presentation' };
const DRIVE_FILE_TYPES = new Set(['DRIVE_FILE', 'WORD_IN_DRIVE', 'EXCEL_IN_DRIVE', 'POWERPOINT_IN_DRIVE']);

/** The first value of a query parameter, also when it sits in the fragment (#gid=0), or null. */
function paramOf(parsed, name) {
  const inQuery = parsed.searchParams.get(name);
  if (inQuery) return inQuery;
  const hash = parsed.hash.replace(/^#/, '');
  return hash ? new URLSearchParams(hash).get(name) : null;
}

const variant = (key, url) => Object.freeze({ key, label: VARIANT_LABELS[key], url });
const withQuery = (base, pairs) => {
  const kept = pairs.filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (!kept.length) return base;
  return `${base}${base.includes('?') ? '&' : '?'}${kept.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
};

/**
 * The well-known Google variants of a link, for the document's Copy link ▾
 * menu (docs/LIBRARY_PLAN.md, "A document"). They are not formally
 * documented by Google, and open only for people Google already lets open the
 * file; hand check 3 tries each once.
 *
 *   Google Slides                 PRESENT   /presentation/d/<id>/present
 *   Google Docs, Sheets, Slides   COPY      /…/d/<id>/copy
 *                                 PDF       Docs and Sheets /…/d/<id>/export?format=pdf (a Sheet's gid kept,
 *                                           so the PDF is of that tab), Slides /presentation/d/<id>/export/pdf
 *   Drive files (and Word, Excel  PREVIEW   https://drive.google.com/file/d/<id>/preview
 *   or PowerPoint kept in Drive)  DOWNLOAD  https://drive.google.com/uc?export=download&id=<id>
 *
 * Every variant keeps resourcekey (older shared files need it), and Docs
 * links keep a /a/<domain>/ part. Nothing for published links, folders,
 * forms, drawings or anything that is not Google; nothing for an address
 * that is refused. Pure: it reads the address only, and fetches nothing.
 *
 * `input` is an address, or a detected link / version row ({ clean_url } or
 * { url }). → [{ key, label, url }]
 * linkVariants('https://docs.google.com/presentation/d/1AbCdEfGhIjK/edit?usp=sharing') → [
 *   { key: 'PRESENT', label: 'Link that opens as a slideshow', url: 'https://docs.google.com/presentation/d/1AbCdEfGhIjK/present' },
 *   { key: 'COPY', label: 'Link that offers "Make a copy"', url: 'https://docs.google.com/presentation/d/1AbCdEfGhIjK/copy' },
 *   { key: 'PDF', label: 'PDF download link', url: 'https://docs.google.com/presentation/d/1AbCdEfGhIjK/export/pdf' },
 * ]
 */
export function linkVariants(input) {
  const address = typeof input === 'string' ? input : (input && (input.clean_url || input.url)) || null;
  const d = address ? detectLink(address) : null;
  if (!d || d.published) return [];
  const id = d.match_key.startsWith('google:') ? d.match_key.slice('google:'.length) : null;
  if (!id || !GOOGLE_ID.test(id)) return [];
  const parsed = new URL(d.clean_url);
  const resourcekey = paramOf(parsed, 'resourcekey');
  const rk = [['resourcekey', resourcekey]];

  const native = NATIVE_PATHS[d.link_type];
  if (native && parsed.hostname.toLowerCase() === 'docs.google.com') {
    const segs = parsed.pathname.split('/').filter(Boolean);
    const domain = segs[0] === 'a' && segs[1] ? `/a/${segs[1]}` : '';
    const base = `https://docs.google.com${domain}/${native}/d/${id}`;
    const out = [];
    if (d.link_type === 'GOOGLE_SLIDES') out.push(variant('PRESENT', withQuery(`${base}/present`, rk)));
    out.push(variant('COPY', withQuery(`${base}/copy`, rk)));
    if (d.link_type === 'GOOGLE_SLIDES') out.push(variant('PDF', withQuery(`${base}/export/pdf`, rk)));
    else {
      const gid = d.link_type === 'GOOGLE_SHEET' ? paramOf(parsed, 'gid') : null;
      out.push(variant('PDF', withQuery(`${base}/export?format=pdf`, [['gid', gid && /^\d{1,12}$/.test(gid) ? gid : null], ...rk])));
    }
    return out;
  }
  if (DRIVE_FILE_TYPES.has(d.link_type)) {
    return [
      variant('PREVIEW', withQuery(`https://drive.google.com/file/d/${id}/preview`, rk)),
      variant('DOWNLOAD', withQuery(`https://drive.google.com/uc?export=download&id=${id}`, rk)),
    ];
  }
  return [];
}

// ---------------------------------------------------------------- (4) Also linked from

/**
 * A short piece of text that every address with this match key holds, so a
 * query can pick out a few candidate rows by a plain substring test before
 * each candidate's own match key is worked out and compared. Lower case
 * (the query compares lower case); null for a key too short to be useful.
 *
 *   google:<id>, gfolder:<id>, canva:<id>, yt:<id>, loom:<id>  the id
 *   the fallback key (host + path + query)                    the path, else the host
 *
 * It only narrows: a candidate counts only when matchKey(its address) equals
 * the key.
 * matchNeedle('google:1AbCdEfGhIjK') → '1abcdefghijk'; matchNeedle('example.com/price-list') → '/price-list'
 */
export function matchNeedle(key) {
  if (typeof key !== 'string' || !key) return null;
  const prefixed = /^(google|gfolder|canva|yt|loom):(.+)$/.exec(key);
  if (prefixed) return prefixed[2].length >= 6 ? prefixed[2].toLowerCase() : null;
  // a key shortened with a hash keeps its start, which every such address holds
  const text = key.replace(/~[0-9a-f]{16}$/, '');
  const slash = text.indexOf('/');
  const host = slash >= 0 ? text.slice(0, slash) : text.split('?')[0];
  const path = slash >= 0 ? text.slice(slash).split('?')[0] : '';
  // a path is kept as the address shows it only when it needs no escaping
  const needle = path.length > 1 && /^[\w\-./~]+$/.test(path) ? path : host;
  return needle && needle.length >= 4 ? needle.toLowerCase() : null;
}
