import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useRefData, useToast } from '../../state/AppState.jsx';
import { useLoad } from '../../lib/useLoad.js';
import { deadlineClock, formatDate } from '../../lib/format.js';
import { HIDDEN_PLACE, isNotFound, problemOf } from '../../lib/library.js';
import {
  FLAG_ACTION_WORDS, addBackPlan, flagButtons, flagWhen, foldersForWords, grantsBody, grantsFrom, narrowSpaceWords, removePersonPlan,
  resetNote, widenSpaceWords,
} from '../../lib/libraryManage.js';
import { Avatar, EmptyState, Field, Icon, Spinner } from '../../components/ui.jsx';
import { ConfirmDialog } from '../../components/library/FormParts.jsx';
import { useLibraryActions } from '../../components/library/LibraryActions.jsx';
import ReasonCard, { OpenDocumentLink, useDocumentLoader } from '../../components/library/ReasonCard.jsx';
import { REASON_ACTION_WORDS, clearedWords } from '../../lib/libraryCare.js';

const RESETTABLE = new Set(['manager', 'member', 'viewer']);
const andJoin = (list) => (list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

/**
 * Needs a look (/library/s/:spaceId/needs-look; the space's managers): the
 * changes to who can see the space that happened elsewhere (a department
 * move, a switch-off, a password reset) and the problems people reported,
 * each in the server's own words, with what can be done about it; then the
 * reasons worked out from the data (wider at Google, past its end date, an
 * owner who can no longer see it, an old draft, a switched-off department).
 * Remove from this space and Add back go through the same preview and
 * confirmation as Space settings.
 */
export default function NeedsLook() {
  const { spaceId } = useParams();
  const lib = useLibraryActions();
  const [resolved, setResolved] = useState(false);
  const heading = useRef(null);
  const spaceLoad = useLoad((signal) => api.library.space(spaceId, { signal }), [spaceId]);
  const flagsLoad = useLoad(() => api.library.needsLook(spaceId, resolved ? { resolved: 1 } : undefined), [spaceId, resolved, lib.changes]);
  useEffect(() => { if (spaceLoad.status === 'ready') requestAnimationFrame(() => heading.current?.focus()); }, [spaceLoad.status]);

  if (spaceLoad.status === 'loading') return <Spinner label="Opening Needs a look" />;
  if (spaceLoad.status === 'error') {
    if (isNotFound(spaceLoad.error)) {
      return <EmptyState title="Not available" action={<Link className="btn btn-sm" to="/library">Back to the Library</Link>}>{HIDDEN_PLACE}</EmptyState>;
    }
    return <EmptyState title="Could not open it" action={<button type="button" className="btn btn-sm" onClick={spaceLoad.retry}>Try again</button>}>{spaceLoad.error?.message}</EmptyState>;
  }
  const { space, can } = spaceLoad.data;
  if (!can?.manage) {
    return (
      <EmptyState title="Needs a look is for the managers of this space" action={<Link className="btn btn-sm" to={`/library/s/${space.id}`}>Back to the space</Link>}>
        Ask one of its managers or a super admin.
      </EmptyState>
    );
  }
  const flags = flagsLoad.data?.flags || [];
  // worked out each time, so there are none among the resolved
  const reasons = resolved ? [] : (flagsLoad.data?.reasons || []);

  return (
    <div className={`lib-page lib-needs lib-color-${space.color || 'slate'}`}>
      <nav className="lib-crumbs small" aria-label="Breadcrumb">
        <Link to="/library" className="crumb-link">Library</Link>
        <span aria-hidden="true"> › </span>
        <Link to={`/library/s/${space.id}`} className="crumb-link">{space.name}</Link>
        <span aria-hidden="true"> › </span>
        <span aria-current="page">Needs a look</span>
      </nav>
      <header className="lib-space-head">
        <span className="lib-space-icon" aria-hidden="true"><Icon name="flag" size={20} /></span>
        <div className="grow">
          <h1 ref={heading} tabIndex={-1} className="lib-space-title">Needs a look: {space.name}</h1>
          <p className="small muted">Changes to who can see this space made elsewhere, like a move on the Team page; problems people reported; and documents that may need care.</p>
        </div>
        <div className="lib-space-tools">
          <Link className="btn btn-sm" to={`/library/s/${space.id}/manage`}>Manage</Link>
        </div>
      </header>

      <div className="lib-tabs" role="tablist" aria-label="Which items">
        <button type="button" role="tab" aria-selected={!resolved} className={`lib-chip ${!resolved ? 'is-on' : ''}`} onClick={() => setResolved(false)}>Open</button>
        <button type="button" role="tab" aria-selected={resolved} className={`lib-chip ${resolved ? 'is-on' : ''}`} onClick={() => setResolved(true)}>Resolved</button>
      </div>

      {flagsLoad.status === 'loading' && <Spinner label="Loading" />}
      {flagsLoad.status === 'error' && (
        <p className="small">Could not load the list. <button type="button" className="btn-link" onClick={flagsLoad.retry}>Try again</button></p>
      )}
      {flagsLoad.status === 'ready' && !flags.length && !reasons.length && (
        <EmptyState title={resolved ? 'Nothing resolved yet' : 'Nothing needs a look'}>
          {resolved
            ? 'Items you resolve show here, with any note.'
            : 'When someone gains or loses access to this space from elsewhere, reports a problem, or a document needs care, it shows here.'}
        </EmptyState>
      )}
      {flags.length > 0 && (
        <ul className="lib-flag-list" aria-label={resolved ? 'Resolved' : 'To look at'}>
          {flags.map((f) => <FlagCard key={f.id} flag={f} space={space} resolvedList={resolved} onChanged={() => lib.changed()} />)}
        </ul>
      )}
      {reasons.length > 0 && (
        <section className="stack-sm" aria-labelledby="lib-reasons-head">
          <h2 id="lib-reasons-head" className="lib-part-head"><Icon name="note" size={15} /> Worked out from the documents ({reasons.length})</h2>
          <ul className="lib-flag-list">
            {reasons.map((r) => (
              <ReasonCard key={`${r.code}-${r.item?.id ?? r.facts?.department?.id ?? ''}`} reason={r} space={space} onChanged={() => lib.changed()} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function FlagCard({ flag, space, resolvedList, onChanged }) {
  const toast = useToast();
  const lib = useLibraryActions();
  const loadDocument = useDocumentLoader();
  const { userById } = useRefData();
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [ask, setAsk] = useState(null); // { action, grants, preview, converted, kept }
  const noteBox = useRef(null);
  const buttons = flagButtons(flag);
  const who = flag.subject?.full_name || 'Someone';

  const resolve = async (text) => {
    await api.library.resolveFlag(flag.id, text ? text.slice(0, 500) : undefined);
  };

  const markResolved = async (e) => {
    e?.preventDefault();
    if (note.includes('://')) { setError('Leave web addresses out of the note'); return; }
    setBusy(true);
    setError(null);
    try {
      await resolve(note.trim());
      toast.success('Marked as resolved');
      onChanged();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const keep = async () => {
    setBusy(true);
    setError(null);
    try {
      await resolve(note.trim() ? `Kept: ${note.trim()}` : 'Kept');
      toast.success(`Kept. ${who} still sees ${space.name}.`);
      onChanged();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  // Remove from this space and Add back: the change is worked out, previewed and confirmed like any other
  const prepare = async (action) => {
    setBusy(true);
    setError(null);
    try {
      const people = await api.library.spacePeople(space.id);
      const now = grantsFrom(people);
      let plan;
      if (action === 'REMOVE_FROM_SPACE') plan = removePersonPlan(now, flag.subject.id);
      else plan = { grants: addBackPlan(now, { userId: flag.subject.id, fullName: who, role: flag.facts?.role }), converted: [], kept: 0 };
      const preview = await api.library.previewSpacePeople(space.id, grantsBody(plan.grants));
      setAsk({ action, ...plan, preview });
    } catch (err) {
      setError(problemOf(err)?.code === 'NAMED_PEOPLE_ONLY' ? 'This space takes named people only. Change it from Manage.' : err.message);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.library.setSpacePeople(space.id, { ...grantsBody(ask.grants), ...(ask.preview.adds > 0 ? { confirm_widen: true } : {}) });
      await resolve(ask.action === 'REMOVE_FROM_SPACE' ? 'Removed from this space' : 'Added back');
      toast.success(ask.action === 'REMOVE_FROM_SPACE' ? `${who} no longer sees ${space.name}` : `${who} is back in ${space.name}`);
      setAsk(null);
      onChanged();
    } catch (err) {
      setAsk(null);
      setError(problemOf(err)?.code === 'WIDENS_ACCESS' ? 'Who can see it changed since you looked. Try again to see the numbers now.' : err.message);
      setBusy(false);
    }
  };

  // a report: Fix this link opens the document's own dialog; the report clears once the link is fixed
  const fixLink = async () => {
    setBusy(true);
    setError(null);
    try {
      const { doc, current } = await loadDocument(flag.item.id);
      setBusy(false);
      if (current) lib.onFixLink(doc, current);
      else setError('This document has no current version to fix.');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  // a report also clears when an editor adds a new version
  const newVersion = async () => {
    setBusy(true);
    setError(null);
    try {
      const { doc } = await loadDocument(flag.item.id);
      setBusy(false);
      lib.onNewVersion(doc);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  const canFix = (flag.actions || []).includes('FIX_LINK') && flag.item?.id;
  const canAddVersion = (flag.actions || []).includes('NEW_VERSION') && flag.item?.id;
  const cleared = clearedWords(flag);

  const p = ask?.preview;
  return (
    <li className={`lib-flag ${flag.tone === 'amber' ? 'is-amber' : ''}`}>
      <div className="lib-flag-main">
        {flag.subject ? <Avatar name={flag.subject.full_name} color={flag.subject.avatar_color} size={28} userId={flag.subject.id} /> : <Icon name="alert" size={18} />}
        <div className="grow stack-sm">
          <p className="lib-flag-text">{flag.text}</p>
          <p className="small muted">
            {flagWhen(flag.raised_at, { timeZone: deadlineClock().timezone })}
            {flag.raised_by?.full_name ? ` · by ${flag.raised_by.full_name}` : ''}
            {flag.folder?.name ? ` · ${flag.folder.name}` : ''}
            {flag.item?.title ? ` · ${flag.item.title}` : ''}
          </p>
          {flag.subject && flag.subject.active === false && (flag.actions || []).includes('ADD_BACK') && (
            <p className="small muted">{who} is switched off. Switch them on from the Team page first; switching back on restores nothing by itself.</p>
          )}
          {flag.report?.note && <blockquote className="small lib-flag-quote">{flag.report.note}</blockquote>}
          {resolvedList && (
            <p className="small">
              {cleared
                ? `${cleared}${flag.resolved_at ? ` on ${formatDate(flag.resolved_at)}` : ''}`
                : <>Resolved{flag.resolved_by?.full_name ? ` by ${flag.resolved_by.full_name}` : ''}{flag.resolved_at ? ` on ${formatDate(flag.resolved_at)}` : ''}</>}
              {!cleared && typeof flag.resolution === 'string' && flag.resolution ? `: ${flag.resolution}` : ''}
            </p>
          )}
          {error && <div className="lib-error" role="alert">{error}</div>}
          {!resolvedList && (
            <div className="lib-flag-actions">
              {buttons.map((a) => (
                <button
                  key={a}
                  type="button"
                  className={`btn btn-sm ${a === 'REMOVE_FROM_SPACE' ? 'btn-danger' : ''}`}
                  disabled={busy}
                  onClick={() => (a === 'KEEP' ? keep() : prepare(a))}
                >
                  {FLAG_ACTION_WORDS[a]}
                </button>
              ))}
              {canFix && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={fixLink} aria-haspopup="dialog">{REASON_ACTION_WORDS.FIX_LINK}</button>
              )}
              {canAddVersion && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={newVersion} aria-haspopup="dialog">{REASON_ACTION_WORDS.NEW_VERSION}</button>
              )}
              <button type="button" className="btn btn-sm" disabled={busy} aria-expanded={noting} onClick={() => { setNoting((n) => !n); requestAnimationFrame(() => noteBox.current?.focus()); }}>
                Resolved…
              </button>
              {flag.item?.id && <OpenDocumentLink item={flag.item} />}
            </div>
          )}
          {resolvedList && flag.item?.id && <div><OpenDocumentLink item={flag.item} /></div>}
          {noting && !resolvedList && (
            <form className="stack-sm lib-flag-note" onSubmit={markResolved}>
              <Field label="Note (optional)" hint="Recorded in the space’s history. Leave links out.">
                <input ref={noteBox} className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
              </Field>
              <div className="row">
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Mark resolved</button>
                <button type="button" className="btn btn-sm" onClick={() => setNoting(false)} disabled={busy}>Cancel</button>
              </div>
            </form>
          )}
        </div>
      </div>

      {ask && (
        <ConfirmDialog
          title={ask.action === 'REMOVE_FROM_SPACE' ? `Remove ${who} from ${space.name}?` : `Add ${who} back to ${space.name}?`}
          confirmLabel={FLAG_ACTION_WORDS[ask.action]}
          tone={ask.action === 'REMOVE_FROM_SPACE' ? 'danger' : 'primary'}
          busy={busy}
          onCancel={() => setAsk(null)}
          onConfirm={apply}
        >
          {p.removes > 0 && <p>{narrowSpaceWords(p, space.name, { verb: 'Remove' })}</p>}
          {p.adds > 0 && <p>{widenSpaceWords({ adds: p.adds, sample: p.sample_adds }, space.name, { verb: 'Add back' })}</p>}
          {!p.adds && !p.removes && <p>Nobody gains or loses sight of {space.name}. Save the change?</p>}
          {ask.converted.length > 0 && (
            <p className="small">
              {ask.converted.length === 1 ? `The ${ask.converted[0]} department is` : `The ${andJoin(ask.converted)} departments are`} taken off the list
              {ask.kept > 0 ? ` and ${ask.kept === 1 ? '1 other person is' : `${ask.kept} other people are`} named one by one instead` : ''}, so nobody else loses access.
            </p>
          )}
          {(p.folders_for || []).slice(0, 3).map((f) => <p key={f.user_id} className="small">{foldersForWords(f, space.name)}</p>)}
          {space.audience !== 'EVERYONE' && Number(p.can_be_reset_by) > 0 && RESETTABLE.has(userById?.[flag.subject?.id]?.role) && ask.action === 'ADD_BACK' && (
            <p className="small muted">{resetNote([who])}</p>
          )}
        </ConfirmDialog>
      )}
    </li>
  );
}
