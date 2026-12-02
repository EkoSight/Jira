/**
 * A normal email: words typed like a letter, with no banner, logo or designed
 * sections. It looks like an email a person wrote, which is what some
 * messages need (a price list sent to dealers, a circular with a PDF).
 *
 * The same safety as a designed email: the text is escaped first, the small
 * formatting language (**bold**, *italic*, [label](https://link), "- " lists)
 * is applied to the template, and merge values go in last, escaped for where
 * they land. A web address typed on its own becomes a link. Links are
 * http(s), mailto or tel only.
 *
 * The same duties as a designed email: who it is from and their postal
 * address, why the person gets it, and the unsubscribe and preferences links,
 * in a small footer below a line. The footer cannot be left out.
 */

import { MERGE_TAGS, applyMerge, escapeHtml, formatText, mergeTagsIn, pick, plainText, safeUrl } from './emailRender.js';

const WORDS = {
  en: { why: 'You are receiving this because', unsubscribe: 'Unsubscribe', preferences: 'Update your preferences' },
  hi: { why: 'आपको यह ईमेल इसलिए मिला क्योंकि', unsubscribe: 'सदस्यता समाप्त करें', preferences: 'अपनी पसंद बदलें' },
};

const COLORS = { ink: '#1f2328', muted: '#5f6368', line: '#dadce0', link: '#1a56b8', ground: '#ffffff' };

// a web address on its own, not already the target of a [label](link)
const BARE_URL = /(^|[^[(\w"'=/])(https?:\/\/[^\s<>"()[\]]+[^\s<>"()[\].,;:!?'])/g;

const MD_LINK = /\[[^\]]+\]\([^)\s]+\)/g;

/** Turns web addresses typed on their own into [address](address) links; written links are left alone. */
export function linkBareUrls(body) {
  return String(body ?? '').split('\n').map((line) => {
    let out = '';
    let at = 0;
    for (const m of line.matchAll(MD_LINK)) {
      out += line.slice(at, m.index).replace(BARE_URL, (whole, before, url) => `${before}[${url}](${url})`) + m[0];
      at = m.index + m[0].length;
    }
    return out + line.slice(at).replace(BARE_URL, (whole, before, url) => `${before}[${url}](${url})`);
  }).join('\n');
}

/** Every link in a normal email's words, as the renderer will see them (for click tracking). */
export function plainLinks(body) {
  const found = new Set();
  for (const m of linkBareUrls(body).matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    const safe = safeUrl(m[2]);
    if (safe && /^https?:/i.test(safe)) found.add(safe);
  }
  return [...found];
}

/**
 * Renders a normal email for one person. The options are those of renderEmail:
 *   person, lang, data, track { openPixel, href }, footer { company, address, reason }, preheader, subject
 */
export function renderPlainEmail(body, {
  person = {}, lang = 'en', data = {}, track = {}, footer = {}, preheader = '', subject = '',
} = {}) {
  const hi = lang === 'hi';
  const words = WORDS[lang] || WORDS.en;
  const merged = { ...person, ...data };
  const href = (url) => (track.href ? track.href(url) : url);
  const source = linkBareUrls(pick(body, lang));
  const font = hi ? "'Noto Sans Devanagari','Nirmala UI',Mangal,Arial,sans-serif" : 'Arial,Helvetica,sans-serif';

  const bodyHtml = formatText(source, { href, data: merged, linkColor: COLORS.link, strong: COLORS.ink, gap: 14 });
  const bodyText = plainText(source, { href, data: merged });

  const unsubscribe = data.unsubscribe_url || '#';
  const preferences = data.preferences_url || '#';
  const company = escapeHtml(footer.company || '');
  const address = escapeHtml(footer.address || '');
  const reason = escapeHtml(pick(footer.reason, lang) || '');
  const small = `font-family:${font};font-size:12px;line-height:1.6;color:${COLORS.muted}`;
  const link = `color:${COLORS.muted};text-decoration:underline`;

  const pre = preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${COLORS.ground};opacity:0">${applyMerge(escapeHtml(preheader), merged)}${'&#847;&zwnj;&nbsp;'.repeat(30)}</div>`
    : '';
  const pixel = track.openPixel
    ? `<img src="${escapeHtml(track.openPixel)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0">`
    : '';

  const html = `<!DOCTYPE html>
<html lang="${hi ? 'hi' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>${escapeHtml(applyMerge(subject, merged, { mode: 'text' }))}</title>
<style>
  body{margin:0;padding:0;-webkit-text-size-adjust:100%}
  @media (max-width:660px){ .pe-wrap{width:100%!important} }
</style>
</head>
<body style="margin:0;padding:0;background:${COLORS.ground}">
${pre}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.ground}">
<tr><td style="padding:20px 16px 28px">
<table role="presentation" class="pe-wrap" width="640" cellpadding="0" cellspacing="0" border="0" style="width:640px;max-width:100%">
<tr><td style="font-family:${font};font-size:15px;line-height:1.6;color:${COLORS.ink};word-break:break-word;overflow-wrap:anywhere">
${bodyHtml}
</td></tr>
<tr><td style="padding-top:22px">
<div style="border-top:1px solid ${COLORS.line};padding-top:12px;${small}">
${company || address ? `<div>${company}${company && address ? ' · ' : ''}${address}</div>` : ''}
${reason ? `<div>${words.why} ${reason}</div>` : ''}
<div style="padding-top:4px"><a href="${escapeHtml(unsubscribe)}" style="${link}">${words.unsubscribe}</a> · <a href="${escapeHtml(preferences)}" style="${link}">${words.preferences}</a></div>
</div>
</td></tr>
</table>
${pixel}
</td></tr>
</table>
</body>
</html>`;

  const text = [bodyText.trim(), '', '--', [footer.company, footer.address].filter(Boolean).join(', ')];
  if (footer.reason) text.push(`${words.why} ${pick(footer.reason, lang)}`);
  text.push(`${words.unsubscribe}: ${unsubscribe}`, `${words.preferences}: ${preferences}`);
  return { html, text: text.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
}

/** What to fix or think about before a normal email goes out. */
export function checkPlain({ body = '', bodyHi = '', subject = '', subjectHi = '', languages = ['en'], customKeys = [] } = {}) {
  const problems = [];
  const warnings = [];
  if (!String(body || '').trim()) problems.push('The email has no words: write the message');
  if (!String(subject).trim()) problems.push('The subject line is empty');
  if (languages.includes('hi') && !String(subjectHi || '').trim()) warnings.push('No Hindi subject line: Hindi readers will get the English one');
  if (languages.includes('hi') && !String(bodyHi || '').trim()) warnings.push('No Hindi message: Hindi readers will get the English words');
  const known = new Set([...MERGE_TAGS, ...customKeys.map((k) => `custom.${k}`)]);
  for (const text of [body, bodyHi, subject, subjectHi]) for (const tag of mergeTagsIn(text)) if (!known.has(tag)) problems.push(`Unknown merge tag {{${tag}}}`);
  for (const m of String(`${body}\n${bodyHi}`).matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    if (!safeUrl(m[2])) problems.push(`The link “${m[1]}” does not start with https://, mailto: or tel:`);
  }
  for (const url of plainLinks(`${body}\n${bodyHi}`)) if (/^http:\/\//i.test(url)) warnings.push(`A link is not secure (http): ${url}`);
  if (/[A-Z]{6,}/.test(subject) && subject === subject.toUpperCase()) warnings.push('A subject in capitals is more likely to be filtered as spam');
  if (/!{2,}/.test(subject)) warnings.push('Several exclamation marks make spam filtering more likely');
  if (String(subject).length > 90) warnings.push('The subject is long; phones show about the first 40 characters');
  return { problems: [...new Set(problems)], warnings: [...new Set(warnings)] };
}
