/**
 * Adds people already in TaskFlow to a running automation: everyone in a
 * segment, an audience, or with a tag. Shows first who would be added and who
 * would be left out (already in it, cannot be emailed, not subscribed to the
 * automation's audience), then adds them on one click.
 */

import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { Field, Modal, Spinner } from '../ui.jsx';
import { personName } from '../../lib/marketing.js';

const KINDS = [
  ['segment', 'A segment'],
  ['audience', 'An audience'],
  ['tag', 'A tag'],
];

const plural = (n, one, many) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

export default function EnrollPeople({ automation, audiences, onClose, onAdded }) {
  const toast = useToast();
  const [kind, setKind] = useState('segment');
  const [value, setValue] = useState('');
  const [lists, setLists] = useState(null);
  const [preview, setPreview] = useState(null);
  const [checking, setChecking] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    Promise.all([api.mkt.get('/segments'), api.mkt.get('/tags')])
      .then(([s, t]) => setLists({ segments: s.segments, tags: t.tags }))
      .catch((err) => { toast.error(err); setLists({ segments: [], tags: [] }); });
  }, []);

  const source = !value ? null
    : kind === 'segment' ? { segment_id: Number(value) }
      : kind === 'audience' ? { audience_id: Number(value) }
        : { tag: value };

  useEffect(() => {
    setPreview(null);
    if (!source) return undefined;
    let current = true;
    setChecking(true);
    api.mkt.post(`/automations/${automation.id}/enroll/preview`, source)
      .then((r) => { if (current) setPreview(r); })
      .catch((err) => { if (current) toast.error(err); })
      .finally(() => { if (current) setChecking(false); });
    return () => { current = false; };
  }, [kind, value, automation.id]);

  const running = automation.status === 'ACTIVE';
  const toAdd = preview?.counts.ADD || 0;
  const canAdd = running && preview && !preview.too_many && toAdd > 0 && !adding;
  const audienceName = audiences.find((a) => a.id === automation.audience_id)?.name;

  const add = async () => {
    setAdding(true);
    try {
      const r = await api.mkt.post(`/automations/${automation.id}/enroll`, source);
      const left = r.matched - r.added;
      toast.success(`Added ${plural(r.added, 'person', 'people')}${left ? `; ${left.toLocaleString('en-IN')} left out` : ''}`);
      onAdded();
      onClose();
    } catch (err) {
      toast.error(err);
      setAdding(false);
    }
  };

  return (
    <Modal
      title="Add people to this automation"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!canAdd} onClick={add}>
            {adding ? 'Adding…' : toAdd ? `Add ${plural(toAdd, 'person', 'people')}` : 'Add people'}
          </button>
        </>
      )}
    >
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          They start at the first step now, as if the trigger had just happened for them. Nobody is added twice, and people who cannot be emailed are left out.
        </p>
        {!running && (
          <div className="callout is-warning small">
            The automation is not running. Switch it on first; you can still check who would be added.
          </div>
        )}

        <div className="seg" role="radiogroup" aria-label="Add people from">
          {KINDS.map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'is-on' : ''}
              onClick={() => { setKind(k); setValue(''); }}>{label}</button>
          ))}
        </div>

        {!lists ? <Spinner /> : (
          <Field label={kind === 'segment' ? 'Segment' : kind === 'audience' ? 'Audience' : 'Tag'}>
            <select id="enroll-source" className="select" value={value} onChange={(e) => setValue(e.target.value)}>
              <option value="">Choose…</option>
              {kind === 'segment' && lists.segments.map((s) => <option key={s.id} value={s.id}>{s.name}{s.audience_name ? ` (${s.audience_name})` : ''}</option>)}
              {kind === 'audience' && audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              {kind === 'tag' && lists.tags.map((t) => <option key={t.tag} value={t.tag}>{t.tag} · {t.contacts}</option>)}
            </select>
          </Field>
        )}
        {kind === 'segment' && lists && lists.segments.length === 0 && (
          <div className="small muted">No segments yet. Make one under Audiences &amp; segments, or add people by audience or tag.</div>
        )}

        {checking && <Spinner label="Checking who would be added" />}
        {preview && !checking && (
          <div className="card stack" style={{ padding: 14, gap: 8 }} aria-live="polite">
            <div><strong>{plural(preview.matched, 'person matches', 'people match')}</strong> the {preview.label}.</div>
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
              <li><strong>{plural(toAdd, 'will be added', 'will be added')}</strong></li>
              {preview.counts.ALREADY > 0 && <li>{plural(preview.counts.ALREADY, 'is', 'are')} already in it, or {preview.counts.ALREADY === 1 ? 'has' : 'have'} been through it</li>}
              {preview.counts.CANNOT_EMAIL > 0 && <li>{plural(preview.counts.CANNOT_EMAIL, 'cannot', 'cannot')} be emailed (unsubscribed, bounced or blocked)</li>}
              {preview.counts.NOT_IN_AUDIENCE > 0 && <li>{plural(preview.counts.NOT_IN_AUDIENCE, 'is', 'are')} not subscribed to {audienceName || 'the automation’s audience'}</li>}
            </ul>
            {preview.too_many && (
              <div className="callout is-warning small">More than {preview.limit.toLocaleString('en-IN')} people. Add them in smaller groups, for example with a segment.</div>
            )}
            {preview.sample.length > 0 && (
              <div className="small muted">
                For example: {preview.sample.map((c) => personName(c)).join(', ')}{toAdd > preview.sample.length ? '…' : ''}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
