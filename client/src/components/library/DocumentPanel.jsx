import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useRefData, useToast } from '../../state/AppState.jsx';
import { formatDate } from '../../lib/format.js';
import { useLoad } from '../../lib/useLoad.js';
import {
  HIDDEN_DOCUMENT, activityWords, isNotFound, isSwitchedOff, linkOf, placeNames, typeName, versionStateWords, versionWords,
} from '../../lib/library.js';
import { clearLibraryAccess } from '../../lib/libraryAccessCache.js';
import { kindLabel } from '../../../../shared/libraryKinds.js';
import { daysWords, detailRows } from '../../lib/libraryDates.js';
import { DateBadge } from './KindFields.jsx';
import DocumentWork from './DocumentWork.jsx';
import SendDialog from './SendDialog.jsx';
import { historyRows } from '../../lib/libraryManage.js';
import { featureToast } from '../../lib/libraryCare.js';
import { Badge, Icon, Modal, Spinner, Who } from '../ui.jsx';
import ArchiveDialog, { ARCHIVE_WORDS } from './ArchiveDialog.jsx';
import CopyLinkButton from './CopyLinkButton.jsx';
import { useLibraryActions } from './LibraryActions.jsx';
import Locks, { SharingFlags } from './Locks.jsx';
import MenuButton from './MenuButton.jsx';
import ShareMenu, { GMAIL_WORDS } from './ShareMenu.jsx';
import { InlineSentLine } from './RecordSent.jsx';
import ReportDialog from './ReportDialog.jsx';
import SentRecorded from './SentRecorded.jsx';
import { useRecordedCount } from './sentOffer.js';
import TypeTile from './TypeTile.jsx';
import { FeaturedBadge, StarButton, StatusBadge } from './DocRow.jsx';
import { rememberSpaces } from './spaceCache.js';
import { useItemActions } from './useItemActions.js';
import useReturnFocus from './useReturnFocus.js';

// a stored date (YYYY-MM-DD) shown as the same day wherever the device is, always
// with its year: "Signed on Jan 7" next to "Ends on Jan 7, 2027" reads as the same day
const day = (value) => (value && /^\d{4}-\d{2}-\d{2}/.test(value)
  ? new Date(`${String(value).slice(0, 10)}T12:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
  : formatDate(value));
const nameOf = (person, fallback) => person?.full_name || fallback || null;

/**
 * The folders from the top of the space down to the document's own, as
 * crumbs: [{ id, name }] from the path when it carries ids, else its names
 * with only the document's own folder linked.
 */
function folderCrumbs(doc) {
  const path = Array.isArray(doc.path) ? doc.path.filter((p) => p && typeof p === 'object' && p.name) : [];
  if (path.length && path.every((p) => p.id)) return path;
  const names = placeNames(doc).slice(1);
  return names.map((name, i) => ({ id: i === names.length - 1 ? doc.folder?.id : null, name }));
}

const byCurrentFirst = (a, b) => {
  const rank = (v) => (v.withdrawn_at ? 2 : v.superseded_at ? 1 : 0);
  return rank(a) - rank(b) || (Number(b.no ?? b.version_no) || 0) - (Number(a.no ?? a.version_no) || 0);
};

function Versions({ versions, actions, item, onRestore }) {
  const list = [...(versions || [])].sort(byCurrentFirst);
  if (!list.length) return <p className="small muted">No versions yet.</p>;
  const current = list.find((v) => !v.superseded_at && !v.withdrawn_at) || null;
  return (
    <ol className="lib-versions">
      {list.map((v) => {
        const link = v.withdrawn_at ? null : linkOf(v);
        const label = versionWords({ ...v, no: v.no ?? v.version_no }) || `Version ${v.no ?? v.version_no ?? ''}`.trim();
        const addedBy = nameOf(v.added_by, v.added_by_name);
        return (
          <li key={v.id} className={`lib-version ${v.withdrawn_at ? 'is-withdrawn' : ''}`}>
            <TypeTile version={v.withdrawn_at ? null : v} size={24} />
            <div className="grow">
              <div className="row wrap" style={{ gap: 6 }}>
                <strong>{label}</strong>
                {!v.superseded_at && !v.withdrawn_at && <Badge tone="brand">Current</Badge>}
                <span className="small muted">{v.withdrawn_at ? 'Withdrawn' : typeName(v)}</span>
              </div>
              {v.note && <div className="small">{v.note}</div>}
              <div className="small muted">
                Added{addedBy ? ` by ${addedBy}` : ''} on {formatDate(v.added_at)}
                {versionStateWords(v, current, { formatDate })}
              </div>
              {v.withdrawn_at && (
                <div className="small muted">
                  Withdrawn{nameOf(v.withdrawn_by, v.withdrawn_by_name) ? ` by ${nameOf(v.withdrawn_by, v.withdrawn_by_name)}` : ''} on {formatDate(v.withdrawn_at)}
                  {v.withdrawn_reason ? `: ${v.withdrawn_reason}` : ''}
                </div>
              )}
            </div>
            {v.withdrawn_at && onRestore && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onRestore(v)} aria-label={`Restore ${label}`}>Restore</button>
            )}
            {link && (
              <a className="btn btn-ghost btn-sm" href={link} target="_blank" rel="noopener noreferrer" onClick={() => actions.opened(item)}
                aria-label={`Open ${label} (new tab)`}>
                Open <Icon name="external" size={12} />
              </a>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function History({ itemId }) {
  const [open, setOpen] = useState(false);
  const load = useLoad((signal) => api.library.itemActivity(itemId), [itemId, open], { enabled: open });
  // older entries, a page at a time (the server sends 50 at once)
  const [older, setOlder] = useState({ rows: [], cursor: null, loading: false, error: null });
  useEffect(() => { setOlder({ rows: [], cursor: load.data?.next_cursor ?? null, loading: false, error: null }); }, [load.data]);
  const asked = useRef(itemId);
  asked.current = itemId;
  const showMore = async () => {
    if (!older.cursor || older.loading) return;
    const forItem = itemId;
    setOlder((o) => ({ ...o, loading: true, error: null }));
    try {
      const page = await api.library.itemActivity(itemId, { cursor: older.cursor });
      if (asked.current !== forItem) return;
      setOlder((o) => ({ rows: [...o.rows, ...historyRows(page)], cursor: page?.next_cursor ?? null, loading: false, error: null }));
    } catch (err) {
      if (asked.current === forItem) setOlder((o) => ({ ...o, loading: false, error: err.message }));
    }
  };
  const rows = [...historyRows(load.data), ...older.rows];
  return (
    <details className="lib-section" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><h3 className="lib-subhead">History</h3></summary>
      {open && load.status === 'loading' && <Spinner label="Loading the history" />}
      {open && load.status === 'error' && (
        <div className="small">Could not load the history. <button type="button" className="btn-link" onClick={load.retry}>Try again</button></div>
      )}
      {open && load.status === 'ready' && !rows.length && <p className="small muted">Nothing recorded yet.</p>}
      {open && rows.length > 0 && (
        <ol className="lib-history">
          {rows.map((r) => (
            <li key={r.id ?? `${r.action}-${r.at ?? r.created_at}`}>
              <span>{activityWords(r)}</span>
              <span className="small muted">
                {nameOf(r.actor, r.actor_name) ? ` · ${nameOf(r.actor, r.actor_name)}` : ''} · {formatDate(r.at ?? r.created_at, { withTime: true })}
              </span>
            </li>
          ))}
        </ol>
      )}
      {open && older.cursor && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={showMore} disabled={older.loading}>
          {older.loading ? 'Loading…' : 'Show older entries'}
        </button>
      )}
      {open && older.error && <p className="small">Could not load more. {older.error}</p>}
    </details>
  );
}

function Details({ item }) {
  const rows = [];
  rows.push(['Kind', kindLabel(item.kind)]);
  if (item.owner) rows.push(['Owner', <Who key="o" id={item.owner.id} name={item.owner.full_name} color={item.owner.avatar_color} />]);
  // (1b) the kind's own fields, under its labels, with the worked-out "Renew or give notice by"
  for (const r of detailRows(item)) {
    const value = r.type === 'date' ? day(r.value) : r.type === 'days' ? daysWords(r.value) : r.value;
    rows.push([r.label === 'Notice period (days)' ? 'Notice period' : r.label, value]);
  }
  if ((item.tags || []).length) {
    rows.push(['Tags', <span key="t" className="row wrap" style={{ gap: 4 }}>{item.tags.map((t) => <Badge key={t}>{t}</Badge>)}</span>]);
  }
  if (item.created_at) rows.push(['Added to the library', formatDate(item.created_at)]);
  return (
    <section className="lib-section" aria-labelledby="lib-details-head">
      <h3 id="lib-details-head" className="lib-subhead">Details</h3>
      <DateBadge item={item} />
      <dl className="lib-details">
        {rows.map(([k, v]) => (
          <div key={k} className="lib-detail"><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      {item.description && <p className="lib-description">{item.description}</p>}
    </section>
  );
}

/**
 * A document: a panel on a computer, a full sheet on a phone, at
 * /library/d/:id. The address names the document, never a version, so the
 * TaskFlow link always opens the current one. A hidden document and a missing
 * one get the same words.
 */
export default function DocumentPanel({ id, onClose }) {
  useReturnFocus();
  const toast = useToast();
  const lib = useLibraryActions();
  const actions = useItemActions();
  const heading = useRef(null);
  const [sharing, setSharing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [sending, setSending] = useState(false);
  const load = useLoad((signal) => api.library.item(id, { signal }), [id]);
  const data = load.data;
  const { refresh } = useRefData() || {};
  // the Library switched off from another tab: say so (Library.jsx) and take the menu item away
  useEffect(() => {
    if (!isSwitchedOff(load.error)) return;
    refresh?.();
    clearLibraryAccess();
  }, [load.error]); // eslint-disable-line react-hooks/exhaustive-deps
  // after a change (a star, a new version), load again and keep the panel on screen meanwhile
  const seenChanges = useRef(lib.changes);
  useEffect(() => {
    if (seenChanges.current === lib.changes) return;
    seenChanges.current = lib.changes;
    load.reload();
  }, [lib.changes]); // eslint-disable-line react-hooks/exhaustive-deps
  // after "Record it" (saved from this panel, or from the line outside it), the Sent list loads again
  const recorded = useRecordedCount();
  const seenRecorded = useRef(recorded);
  useEffect(() => {
    if (seenRecorded.current === recorded) return;
    seenRecorded.current = recorded;
    load.reload();
  }, [recorded]); // eslint-disable-line react-hooks/exhaustive-deps
  const item = data?.item;
  const can = data?.can || {};

  useEffect(() => {
    if (item?.space?.id && data?.people_summary?.audience) rememberSpaces([{ id: item.space.id, audience: data.people_summary.audience }]);
  }, [item?.space?.id, data?.people_summary?.audience]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (load.status !== 'loading') requestAnimationFrame(() => heading.current?.focus());
  }, [load.status]);

  const hidden = load.status === 'error' && isNotFound(load.error);
  const current = (data?.versions || []).find((v) => !v.superseded_at && !v.withdrawn_at) || null;
  const version = item?.version || current;
  const doc = item ? { ...item, version } : null;
  const link = doc ? linkOf(doc.version) : null;
  const places = doc ? placeNames(doc) : [];

  const restore = async () => {
    try {
      await api.library.restoreItem(item.id);
      toast.success('Restored. It shows in lists again.');
      lib.changed();
    } catch (err) {
      toast.error(err);
    }
  };

  const restoreVersion = async (v) => {
    try {
      await api.library.restoreVersion(item.id, v.id);
      toast.success('Version restored. Everyone who can see this document can see it again.');
      lib.changed();
    } catch (err) {
      toast.error(err);
    }
  };

  // Feature / Unfeature (the space's managers and super admins)
  const feature = async (next) => {
    try {
      await api.library.feature(item.id, { featured: next });
      toast.success(featureToast(next, item.space?.name));
      lib.changed();
    } catch (err) {
      toast.error(err);
    }
  };

  const editorMenu = item ? [
    // the Owner list follows where it sits: a more private folder takes its space's managers only
    can.edit && { label: 'Edit', icon: 'edit', onSelect: () => lib.onEdit({ ...doc, people_summary: data?.people_summary }) },
    can.add_version && { label: 'New version…', icon: 'upload', onSelect: () => lib.onNewVersion(doc) },
    can.fix && current && { label: 'Fix this link', icon: 'link', onSelect: () => lib.onFixLink(doc, current) },
    can.move && { label: 'Move…', icon: 'folder', onSelect: () => lib.onMove([doc]) },
    can.archive && !item.archived && { label: 'Archive', icon: 'trash', onSelect: () => setArchiving(true) },
    can.archive && item.archived && { label: 'Restore', icon: 'up', onSelect: restore },
    can.feature && !item.archived && !item.featured && { label: 'Feature', icon: 'star', hint: 'Shown first, for everyone who can see it', onSelect: () => feature(true) },
    can.feature && item.featured && { label: 'Unfeature', icon: 'star-filled', onSelect: () => feature(false) },
    can.withdraw && current && { label: 'Withdraw this version', icon: 'close', tone: 'danger', onSelect: () => lib.onWithdraw(doc, current) },
  ] : [];

  const title = (
    <div className="lib-panel-title">
      {doc && <TypeTile version={doc.version} size={36} />}
      <div className="grow" style={{ minWidth: 0 }}>
        <h2 ref={heading} tabIndex={-1} className="lib-panel-h">{doc ? doc.title : hidden ? 'Not available' : 'Document'}</h2>
        {doc && (
          <div className="small muted lib-panel-sub">
            <span className="lib-type-name">{typeName(doc.version)}</span>
            {versionWords(doc.version) && <> · {versionWords(doc.version)}</>}
            {' '}<StatusBadge item={doc} />
            {doc.featured && <FeaturedBadge />}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <Modal title={title} label={doc ? doc.title : 'Document'} onClose={onClose} size="libpanel">
      {load.status === 'loading' && <Spinner label="Opening the document" />}
      {load.status === 'error' && (
        hidden ? (
          <div className="empty"><div className="small">{HIDDEN_DOCUMENT}</div></div>
        ) : (
          <div className="stack-sm">
            <p className="small">Could not open it just now. {load.error?.message}</p>
            <div><button type="button" className="btn btn-sm" onClick={load.retry}>Try again</button></div>
          </div>
        )
      )}

      {doc && (
        <div className="stack lib-panel-body">
          {places.length > 0 && (
            <nav className="small lib-crumbs" aria-label="Where it sits">
              <Link to={`/library/s/${doc.space.id}`} className="crumb-link">{places[0]}</Link>
              {/* every folder on the way is a link (the path carries their ids) */}
              {doc.folder && folderCrumbs(doc).map((f) => (
                <span key={f.id ?? f.name}>
                  <span aria-hidden="true"> › </span>
                  {f.id ? <Link to={`/library/s/${doc.space.id}/f/${f.id}`} className="crumb-link">{f.name}</Link> : <span>{f.name}</span>}
                </span>
              ))}
            </nav>
          )}

          <div className="lib-panel-actions">
            {link ? (
              <a className="btn btn-primary btn-sm" href={link} target="_blank" rel="noopener noreferrer" onClick={() => actions.opened(doc)}>
                Open <Icon name="external" size={13} /><span className="lib-sr-only"> (new tab)</span>
              </a>
            ) : (
              <span className="badge">No link</span>
            )}
            <CopyLinkButton item={doc} />
            <button type="button" className="btn btn-sm" onClick={() => actions.copyForEmail(doc)} disabled={!link}>
              <Icon name="copy" size={14} /> Copy for email
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setSharing(true)} disabled={!link} aria-haspopup="dialog">
              <Icon name="share" size={14} /> Share…
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setSending(true)} aria-haspopup="dialog">
              <Icon name="send" size={14} /> Send to a colleague
            </button>
            <StarButton item={doc} className="btn btn-sm" onChange={() => lib.changed()} />
            {editorMenu.some(Boolean) && <MenuButton label="Change this document" items={editorMenu} className="btn btn-sm btn-icon" />}
            <button type="button" className="btn btn-ghost btn-sm lib-report-btn" onClick={() => setReporting(true)} aria-haspopup="dialog">
              <Icon name="flag" size={14} /> Report a problem
            </button>
          </div>
          <InlineSentLine itemId={doc.id} />
          <p className="small muted lib-gmail-words">{GMAIL_WORDS}</p>
          {item.archived && <p className="small lib-callout"><Icon name="alert" size={14} /> <span>Archived. {ARCHIVE_WORDS}</span></p>}

          <Locks item={doc} peopleSummary={data.people_summary} canChange={Boolean(can.edit)} onChanged={() => lib.changed()} />
          <SharingFlags item={doc} />

          <Details item={doc} />

          {/* phase 3: key dates, follow and Remind me, Where it's used */}
          <DocumentWork doc={doc} />

          <section className="lib-section" aria-labelledby="lib-versions-head">
            <h3 id="lib-versions-head" className="lib-subhead">Versions</h3>
            <Versions versions={data.versions} actions={actions} item={doc} onRestore={can.withdraw ? restoreVersion : null} />
          </section>

          <SentRecorded itemId={doc.id} claims={data.claims || []} />

          {/* the history of a document is for its owner and the space's managers */}
          {can.history && <History itemId={doc.id} />}
        </div>
      )}

      {sharing && doc && <ShareMenu item={doc} count={data?.people_summary?.count ?? null} onClose={() => setSharing(false)} />}
      {reporting && doc && <ReportDialog item={doc} onClose={() => setReporting(false)} />}
      {sending && doc && <SendDialog item={doc} onClose={() => setSending(false)} onDone={() => setSending(false)} />}
      {archiving && doc && (
        <ArchiveDialog items={[doc]} onClose={() => setArchiving(false)} onDone={() => { setArchiving(false); lib.changed(); }} />
      )}
    </Modal>
  );
}
