import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { formatDate } from '../../lib/format.js';
import { claimLine } from '../../lib/libraryCare.js';
import { Icon } from '../ui.jsx';

const PAGE = 50;

/**
 * Sent (recorded): the "I sent it" records, newest first, with channel,
 * person and date. Who it went to, and the note, show only when the server
 * sends them: to the person who recorded it, the document's owner and the
 * space's managers. TaskFlow sent none of these.
 *
 * Props: { itemId, claims (the newest, from GET /items/:id) }
 */
export default function SentRecorded({ itemId, claims = [] }) {
  const [older, setOlder] = useState({ rows: [], cursor: null, loading: false, error: null, done: false });
  const asked = useRef(itemId);
  asked.current = itemId;
  // a fresh list (a new record, another document) starts again
  useEffect(() => { setOlder({ rows: [], cursor: null, loading: false, error: null, done: false }); }, [itemId, claims]);

  // the panel's answer holds the newest 50; older ones come a page at a time
  const maybeMore = claims.length >= PAGE && !older.done;
  const showMore = async () => {
    if (older.loading) return;
    const forItem = itemId;
    setOlder((o) => ({ ...o, loading: true, error: null }));
    try {
      let cursor = older.cursor;
      let page;
      if (!cursor) {
        // the first page is the one already shown: it only gives the place to go on from
        const first = await api.library.claims(itemId, { limit: PAGE });
        cursor = first?.next_cursor || null;
        if (!cursor) {
          if (asked.current === forItem) setOlder((o) => ({ ...o, loading: false, done: true }));
          return;
        }
      }
      page = await api.library.claims(itemId, { limit: PAGE, cursor });
      if (asked.current !== forItem) return;
      const seen = new Set([...claims, ...older.rows].map((c) => c.id));
      setOlder((o) => ({
        rows: [...o.rows, ...(page?.claims || []).filter((c) => !seen.has(c.id))],
        cursor: page?.next_cursor || null,
        loading: false,
        error: null,
        done: !page?.next_cursor,
      }));
    } catch (err) {
      if (asked.current === forItem) setOlder((o) => ({ ...o, loading: false, error: err.message }));
    }
  };

  const rows = [...claims, ...older.rows];
  return (
    <section className="lib-section" aria-labelledby="lib-sent-head">
      <h3 id="lib-sent-head" className="lib-subhead"><Icon name="send" size={13} /> Sent (recorded)</h3>
      {!rows.length ? (
        <p className="small muted">Nobody has recorded sending this yet. After you copy or share it, “Did you send it? Record it” lets you note it here.</p>
      ) : (
        <ol className="lib-sent-list">
          {rows.map((c) => {
            const line = claimLine(c, { formatDate });
            return (
              <li key={c.id} className="lib-sent-row">
                <span>{line.text}</span>
                {line.version && <span className="small muted"> · {line.version}</span>}
                {line.to && <div className="small">To {line.to}</div>}
                {line.note && <div className="small muted">{line.note}</div>}
              </li>
            );
          })}
        </ol>
      )}
      {rows.length > 0 && <p className="small muted">Recorded by people who sent it. TaskFlow did not send anything.</p>}
      {maybeMore && (older.cursor || !older.rows.length) && (
        <div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={showMore} disabled={older.loading}>
            {older.loading ? 'Loading…' : 'Show older records'}
          </button>
        </div>
      )}
      {older.error && <p className="small">Could not load more. {older.error}</p>}
    </section>
  );
}
