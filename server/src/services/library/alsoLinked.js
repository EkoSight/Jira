/**
 * Company library, phase 4: "Also linked from" (docs/LIBRARY.md). Where a
 * document's address already appears elsewhere in TaskFlow, read-only and
 * worked out when asked: nothing is stored.
 *
 * Only places that keep a link in a column of their own are read (a task's
 * attached links and its outcome evidence, an organization's links, a
 * deal's or application's agreement, proposals, orders, invoices, payments,
 * requirement evidence and application pages, a meeting's link). Free-text
 * bodies (notes, comments, descriptions) are not.
 *
 * The same file is found by its match key (shared/libraryLinks.js), never by
 * the raw address: each place is first narrowed in SQL by a short piece of
 * text every such address holds (matchNeedle), at most CANDIDATES rows per
 * place, then each candidate's own match key is worked out and compared.
 *
 * Each hit is shown as its record, through that record's own rule
 * (canSeeRecord, services/workspace/access.js), and an organization's
 * restricted link only to people who may see restricted links in the CRM
 * (crm.manage.any, the links library's own rule). A record the reader cannot
 * see is left out and never counted. The caller has already checked that the
 * reader can see the document.
 */
import { pool } from '../../db/pool.js';
import { hasPermission } from '../../lib/permissions.js';
import { getSettings } from '../settings.js';
import { matchKey, matchNeedle } from '../../../../shared/libraryLinks.js';
import { RECORD_WORDS } from '../../../../shared/libraryWork.js';
import { alsoLinkedWhere } from '../../../../shared/libraryCollections.js';
import { canSeeRecord, recordLabel } from '../workspace/access.js';

const runner = (c) => c || pool;
/** Candidate rows read per place, newest first. */
export const CANDIDATES = 200;
/** Records checked against their own rule at most, and hits answered at most. */
export const RECORDS_CHECKED = 60;
export const HITS_MAX = 30;
/** The versions of a document whose addresses are looked for (newest first, never a withdrawn one). */
const VERSIONS = 5;

const DEAL_TYPE = "CASE WHEN p.category = 'APPLICATIONS' THEN 'APPLICATION' ELSE 'DEAL' END";
const DEAL_JOIN = 'JOIN opportunities o ON o.id = x.opportunity_id LEFT JOIN crm_pipelines p ON p.id = o.pipeline_id';

/**
 * The places read, each a query on one link column: $1 is the needle (lower
 * case), $2 the limit. Each row is { record_type, record_id, url, restricted }.
 */
export const PLACES = Object.freeze([
  ['TASK_ATTACHMENT', `SELECT 'TASK' AS record_type, a.task_id AS record_id, a.url, FALSE AS restricted
                         FROM task_attachments a
                        WHERE a.kind = 'link' AND a.url IS NOT NULL AND strpos(lower(a.url), $1) > 0
                        ORDER BY a.id DESC LIMIT $2`],
  ['TASK_EVIDENCE', `SELECT 'TASK' AS record_type, t.id AS record_id, t.outcome_evidence_url AS url, FALSE AS restricted
                       FROM tasks t
                      WHERE t.outcome_evidence_url IS NOT NULL AND strpos(lower(t.outcome_evidence_url), $1) > 0
                      ORDER BY t.id DESC LIMIT $2`],
  ['ORG_LINKS', `SELECT 'ACCOUNT' AS record_type, r.account_id AS record_id, r.url, r.is_restricted AS restricted
                   FROM crm_resources r
                  WHERE r.account_id IS NOT NULL AND r.url IS NOT NULL AND strpos(lower(r.url), $1) > 0
                  ORDER BY r.id DESC LIMIT $2`],
  // a link in the CRM's shared library, referenced into an organization's links
  ['ORG_SHARED_LINKS', `SELECT 'ACCOUNT' AS record_type, ref.account_id AS record_id, r.url, r.is_restricted AS restricted
                          FROM crm_resources r JOIN crm_resource_references ref ON ref.resource_id = r.id
                         WHERE r.account_id IS NULL AND r.url IS NOT NULL AND strpos(lower(r.url), $1) > 0
                         ORDER BY ref.id DESC LIMIT $2`],
  ['AGREEMENT', `SELECT ${DEAL_TYPE} AS record_type, o.id AS record_id, o.agreement_link AS url, FALSE AS restricted
                   FROM opportunities o LEFT JOIN crm_pipelines p ON p.id = o.pipeline_id
                  WHERE o.agreement_link IS NOT NULL AND strpos(lower(o.agreement_link), $1) > 0
                  ORDER BY o.id DESC LIMIT $2`],
  ['PROPOSAL', `SELECT ${DEAL_TYPE} AS record_type, o.id AS record_id, x.link AS url, FALSE AS restricted
                  FROM opportunity_proposals x ${DEAL_JOIN}
                 WHERE x.link IS NOT NULL AND strpos(lower(x.link), $1) > 0 ORDER BY x.id DESC LIMIT $2`],
  ['ORDER', `SELECT ${DEAL_TYPE} AS record_type, o.id AS record_id, x.link AS url, FALSE AS restricted
               FROM opportunity_orders x ${DEAL_JOIN}
              WHERE x.link IS NOT NULL AND strpos(lower(x.link), $1) > 0 ORDER BY x.id DESC LIMIT $2`],
  ['INVOICE', `SELECT ${DEAL_TYPE} AS record_type, o.id AS record_id, x.link AS url, FALSE AS restricted
                 FROM opportunity_invoices x ${DEAL_JOIN}
                WHERE x.link IS NOT NULL AND strpos(lower(x.link), $1) > 0 ORDER BY x.id DESC LIMIT $2`],
  ['PAYMENT', `SELECT ${DEAL_TYPE} AS record_type, o.id AS record_id, x.link AS url, FALSE AS restricted
                 FROM opportunity_payments x ${DEAL_JOIN}
                WHERE x.link IS NOT NULL AND strpos(lower(x.link), $1) > 0 ORDER BY x.id DESC LIMIT $2`],
  ['REQUIREMENT', `SELECT ${DEAL_TYPE} AS record_type, o.id AS record_id, x.evidence_url AS url, FALSE AS restricted
                     FROM opportunity_requirements x ${DEAL_JOIN}
                    WHERE x.evidence_url IS NOT NULL AND strpos(lower(x.evidence_url), $1) > 0 ORDER BY x.id DESC LIMIT $2`],
  ['APPLICATION_PAGE', `SELECT 'APPLICATION' AS record_type, x.opportunity_id AS record_id, x.opportunity_url AS url, FALSE AS restricted
                          FROM opportunity_applications x
                         WHERE x.opportunity_url IS NOT NULL AND strpos(lower(x.opportunity_url), $1) > 0
                         ORDER BY x.opportunity_id DESC LIMIT $2`],
  ['APPLICATION_SUBMITTED', `SELECT 'APPLICATION' AS record_type, x.opportunity_id AS record_id, x.submitted_link AS url, FALSE AS restricted
                               FROM opportunity_applications x
                              WHERE x.submitted_link IS NOT NULL AND strpos(lower(x.submitted_link), $1) > 0
                              ORDER BY x.opportunity_id DESC LIMIT $2`],
  ['MEETING', `SELECT 'MEETING' AS record_type, m.id AS record_id, m.meeting_url AS url, FALSE AS restricted
                 FROM crm_meetings m
                WHERE m.meeting_url IS NOT NULL AND strpos(lower(m.meeting_url), $1) > 0
                ORDER BY m.id DESC LIMIT $2`],
]);

/** The match keys of a document's versions that are not withdrawn, newest first: [{ key, version_no, current }]. */
export async function documentKeys(itemId, c) {
  const { rows } = await runner(c).query(
    `SELECT match_key, version_no, superseded_at IS NULL AS current FROM library_versions
      WHERE item_id = $1 AND withdrawn_at IS NULL AND match_key IS NOT NULL
      ORDER BY superseded_at IS NULL DESC, version_no DESC LIMIT ${VERSIONS}`,
    [itemId],
  );
  const seen = new Set();
  return rows.filter((r) => !seen.has(r.match_key) && seen.add(r.match_key))
    .map((r) => ({ key: r.match_key, version_no: r.version_no, current: r.current }));
}

/**
 * Where else the document's addresses appear, for this reader:
 * → { hits[{ type, id, word, label, url, where[codes], where_words[], current }] }
 * `type` is a record type (TASK, ACCOUNT, DEAL, APPLICATION, MEETING); `label`
 * reads "Task LB-1 Sample filing follow-up"; `current` says whether the
 * current link (not only an older version's) is the one found. At most
 * HITS_MAX hits, from at most RECORDS_CHECKED records; nothing says whether
 * more were found, since those could be records the reader cannot see.
 */
export async function alsoLinkedFrom(viewer, item, c) {
  const db = runner(c);
  const keys = await documentKeys(item.id, db);
  // record key → { type, id, where:Set, current, restricted }
  const found = new Map();
  for (const k of keys) {
    const needle = matchNeedle(k.key);
    if (!needle) continue;
    for (const [code, sql] of PLACES) {
      const { rows } = await db.query(sql, [needle, CANDIDATES]);
      for (const r of rows) {
        if (!r.record_id || matchKey(r.url) !== k.key) continue;
        const at = `${r.record_type}:${r.record_id}`;
        const hit = found.get(at) || { type: r.record_type, id: r.record_id, where: new Set(), current: false, open: false };
        hit.where.add(code);
        hit.current = hit.current || k.current;
        // an organization's restricted link counts only for those who may see restricted links
        hit.open = hit.open || !r.restricted;
        found.set(at, hit);
      }
    }
  }
  if (!found.size) return { hits: [] };
  const settings = await getSettings();
  const seesRestricted = hasPermission(viewer, 'crm.manage.any');
  const hits = [];
  let checked = 0;
  for (const hit of found.values()) {
    if (!hit.open && !seesRestricted) continue;
    if (checked >= RECORDS_CHECKED || hits.length >= HITS_MAX) break;
    checked += 1;
    if (!(await canSeeRecord(viewer, hit.type, hit.id, settings))) continue;
    const label = await recordLabel(hit.type, hit.id);
    if (!label) continue;
    const where = [...hit.where];
    hits.push({
      type: hit.type,
      id: hit.id,
      word: RECORD_WORDS[hit.type] || 'Record',
      label: `${RECORD_WORDS[hit.type] || 'Record'} ${label.label}`,
      url: label.url,
      where,
      where_words: where.map(alsoLinkedWhere),
      current: hit.current,
    });
  }
  return { hits };
}
