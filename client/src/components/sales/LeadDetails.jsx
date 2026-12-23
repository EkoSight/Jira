import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../ui.jsx';
import { phoneLabel } from '../../lib/sales.js';
import { detailsToShow, isEmpty, leadDetails } from '../../lib/leadDetails.js';
import { CallAction } from './PhoneCall.jsx';

const dateTime = (at) => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

const VIEW_KEY = 'taskflow.lead-details';
const savedView = () => { try { return JSON.parse(localStorage.getItem(VIEW_KEY)) || {}; } catch { return {}; } };

/** Which colour a chosen answer gets: one per question, so the eye finds it in the same colour on every lead. */
const TONE = { agri_role: 'brand', service_needed: 'accent', state: 'blue', source: 'brand', campaign: 'accent', event_name: 'blue' };

function Value({ d, lead, target, onWhatsApp }) {
  if (isEmpty(d)) return <span className="lead-detail-empty">Empty</span>;
  if (d.tags) return <span className="row wrap" style={{ gap: 6 }}>{d.tags.map((t) => <span key={t} className={`lead-tag is-${TONE[d.key] || 'plain'}`}>{t}</span>)}</span>;
  if (d.key === 'phone') {
    return (
      <span className="row wrap" style={{ gap: 8 }}>
        <span className="tnum">{phoneLabel(d.text)}</span>
        {target && <CallAction phone={d.text} target={target} label={lead.display_name} primary showNumber={false} />}
        {onWhatsApp && <button type="button" className="btn btn-sm" onClick={onWhatsApp}>WhatsApp</button>}
      </span>
    );
  }
  if (d.key === 'organization' && lead.account_id) return <Link to={`/accounts/${lead.account_id}`}>{d.text}</Link>;
  if (d.key === 'email') return <a href={`mailto:${d.text}`}>{d.text}</a>;
  if (d.link) return <a href={d.text} target="_blank" rel="noreferrer noopener">{d.text}</a>;
  if (d.at) return <>{d.text} <span className="small muted">· {dateTime(d.at)}{d.by ? ` · by ${d.by}` : ''}</span></>;
  return d.text;
}

/**
 * Every detail of the lead at a glance, as TeleCRM shows it: the ones asked on
 * the New lead form in the same order, blank ones too, then whatever else is
 * filled in. How much is shown is remembered on this device. Changing a detail
 * is done through Edit.
 */
export function LeadDetails({ lead, fields, timeline, target, onWhatsApp }) {
  const [view, setView] = useState(savedView);
  const change = (patch) => {
    const next = { ...view, ...patch };
    setView(next);
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(next)); } catch { /* private window: it lasts until the page closes */ }
  };
  const folded = view.folded === true;
  const hideEmpty = view.hideEmpty === true;
  const { main, rest } = detailsToShow(leadDetails(lead, { fields, timeline }), { folded, hideEmpty });
  const list = (rows, id) => (
    <dl className="lead-details" id={id}>
      {rows.map((d) => <div key={d.key}><dt>{d.label}</dt><dd><Value d={d} lead={lead} target={target} onWhatsApp={onWhatsApp} /></dd></div>)}
    </dl>
  );
  return (
    <section className="card" aria-label="Lead details">
      {list(main)}
      <div className={`lead-details-fold${folded ? ' is-folded' : ''}`}>
        <button type="button" className="btn-link small" onClick={() => change({ hideEmpty: !hideEmpty })}>{hideEmpty ? 'Show empty fields' : 'Hide empty fields'}</button>
        <i aria-hidden="true" />
        <button type="button" className="btn btn-sm" aria-expanded={!folded} aria-controls="lead-details-rest" onClick={() => change({ folded: !folded })}>
          {folded ? 'Show more' : 'Show less'} <Icon name="chevron" size={12} style={{ transform: `rotate(${folded ? 90 : -90}deg)` }} />
        </button>
        <i aria-hidden="true" />
      </div>
      {!folded && list(rest, 'lead-details-rest')}
    </section>
  );
}
