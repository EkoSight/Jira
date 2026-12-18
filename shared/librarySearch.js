/**
 * Company library: how a search is read (docs/LIBRARY_PLAN.md, "Search").
 *
 * What a person types is split into words. Filler words ("latest", "the",
 * "our"…) are dropped while another word remains, simple plurals are folded
 * ("MOUs" → mou, "policies" → policy), and every remaining word must match
 * one of: title, tags, kind (with its search words), space name, folder path,
 * other party, reference no., description. The server matches each word with
 * ILIKE (likePatterns), and a word's kinds with kindsMatching. Only titles,
 * kinds, tags and places are searched, never the words inside documents.
 */

import { KINDS, KIND_CODES } from './libraryKinds.js';

/** Words dropped while at least one other word remains. */
export const FILLER_WORDS = Object.freeze(['latest', 'current', 'new', 'final', 'the', 'our', 'a', 'an', 'of', 'for', 'and']);

/** At most this many words are used from one search. */
export const MAX_WORDS = 8;

const FILLER = new Set(FILLER_WORDS);
// a word is letters and digits, kept together across & ("R&D", "P&L")
const WORD = /[\p{L}\p{N}]+(?:&[\p{L}\p{N}]+)*/gu;

function splitWords(text) {
  if (typeof text !== 'string') return [];
  return text.normalize('NFKC').toLowerCase().replace(/[’']/g, '').match(WORD) || [];
}

/**
 * A simple plural folded to its singular. Words of 3 letters or fewer, and
 * words ending in "ss", stay as they are.
 * foldWord('policies') → 'policy'; foldWord('mous') → 'mou'; foldWord('branches') → 'branch'; foldWord('business') → 'business'
 */
export function foldWord(word) {
  const w = String(word || '').toLowerCase();
  if (w.length <= 3 || w.endsWith('ss') || !w.endsWith('s')) return w;
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (/(ches|shes|xes|sses)$/.test(w)) return w.slice(0, -2);
  return w.slice(0, -1);
}

/**
 * The words of a search: lower case, split on spaces and punctuation, filler
 * dropped while another word remains, plurals folded, no repeats, at most 8.
 * searchWords('latest investor deck') → ['investor', 'deck']; searchWords('MOUs') → ['mou']
 */
export function searchWords(q) {
  const words = splitWords(q);
  const isFiller = (w) => FILLER.has(w) || (w.length === 1 && !/\d/.test(w));
  const meaningful = words.filter((w) => !isFiller(w));
  const kept = meaningful.length ? meaningful : words;
  const out = [];
  for (const word of kept) {
    const folded = foldWord(word);
    if (!out.includes(folded)) out.push(folded);
    if (out.length === MAX_WORDS) break;
  }
  return out;
}

/**
 * The spellings a folded word is found by: a word whose plural ends in "ies"
 * also matches that plural, because "policies" does not contain "policy".
 * wordForms('policy') → ['policy', 'policies']; wordForms('deck') → ['deck']
 */
export function wordForms(word) {
  const w = String(word || '').toLowerCase();
  if (/[^aeiou]y$/.test(w) && w.length > 2) return [w, `${w.slice(0, -1)}ies`];
  return [w];
}

/**
 * A word made safe for ILIKE: % and _ and the backslash are escaped with a
 * backslash (PostgreSQL's default escape character for LIKE).
 * likeEscape('50%_off') → '50\\%\\_off'
 */
export const likeEscape = (word) => String(word ?? '').replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The ILIKE patterns for one word, any of which may match (col ILIKE ANY($n)).
 * likePatterns('policy') → ['%policy%', '%policies%']
 */
export const likePatterns = (word) => wordForms(word).map((form) => `%${likeEscape(form)}%`);

// each kind's label and search words, split into folded words once
const KIND_INDEX = KIND_CODES.map((code) => {
  const tokens = new Set();
  for (const phrase of [KINDS[code].label, ...KINDS[code].words]) {
    for (const token of splitWords(phrase)) if (!FILLER.has(token)) tokens.add(foldWord(token));
  }
  return [code, [...tokens]];
});

/**
 * The kind codes whose label or search words contain the word, as a whole word
 * or the start of one. A word of 1 or 2 letters must match a whole word, so
 * "po" does not find Proposal.
 * kindsMatching('mou') → ['MOU']; kindsMatching('deck') → ['PITCH_DECK', 'COMPANY_DECK', 'PRESENTATION']
 */
export function kindsMatching(word) {
  const w = foldWord(String(word || '').toLowerCase().replace(/[’']/g, ''));
  if (!w) return [];
  const hit = w.length <= 2 ? (token) => token === w : (token) => token.startsWith(w);
  return KIND_INDEX.filter(([, tokens]) => tokens.some(hit)).map(([code]) => code);
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A text split into parts so the screens can bold the matching words.
 * highlightParts('Pitch deck v7', ['deck']) → [{ text: 'Pitch ', hit: false }, { text: 'deck', hit: true }, { text: ' v7', hit: false }]
 */
export function highlightParts(text, words) {
  const value = text === null || text === undefined ? '' : String(text);
  if (!value) return [];
  const forms = [...new Set((words || []).flatMap((w) => wordForms(w)).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!forms.length) return [{ text: value, hit: false }];
  const pattern = new RegExp(forms.map(escapeRegExp).join('|'), 'giu');
  const parts = [];
  let at = 0;
  for (const match of value.matchAll(pattern)) {
    if (!match[0]) continue;
    if (match.index > at) parts.push({ text: value.slice(at, match.index), hit: false });
    const last = parts[parts.length - 1];
    if (last && last.hit && match.index === at) last.text += match[0];
    else parts.push({ text: match[0], hit: true });
    at = match.index + match[0].length;
  }
  if (at < value.length) parts.push({ text: value.slice(at), hit: false });
  return parts;
}
