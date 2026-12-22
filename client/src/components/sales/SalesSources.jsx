import { useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { Badge } from '../ui.jsx';
import { money } from '../../lib/sales.js';

/** A name in a list, with Rename and a button that takes it off (or puts it back on) the forms. */
function ListRow({ name, note, off, offWord, takeOff, bringBack, onRename, onFlip }) {
  const [draft, setDraft] = useState(null);
  const rename = async () => { if (await onRename(draft.trim())) setDraft(null); };
  if (draft !== null) {
    return (
      <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); if (draft.trim().length >= 2) rename(); }}>
        <input className="input" autoFocus value={draft} aria-label={`New name for ${name}`} onChange={(e) => setDraft(e.target.value)} />
        <button type="submit" className="btn btn-sm btn-primary" disabled={draft.trim().length < 2}>Save</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDraft(null)}>Cancel</button>
      </form>
    );
  }
  return (
    <div className="row-between small" style={{ gap: 6 }}>
      <span className={off ? 'muted' : ''} style={{ minWidth: 0 }}>{name} <span className="muted">· {note}</span>{off && <> <Badge>{offWord}</Badge></>}</span>
      <span className="row" style={{ gap: 4, flexShrink: 0 }}>
        <button type="button" className="btn btn-sm btn-ghost" aria-label={`Rename ${name}`} onClick={() => setDraft(name)}>Rename</button>
        <button type="button" className="btn btn-sm btn-ghost" aria-label={`${off ? bringBack : takeOff} ${name}`} onClick={onFlip}>{off ? bringBack : takeOff}</button>
      </span>
    </div>
  );
}

function useSave(onSaved) {
  const toast = useToast();
  return async (request) => {
    try { await request; toast.success('Saved'); onSaved(); return true; } catch (err) { toast.error(err); return false; }
  };
}

/** Where enquiries come from ("How did you hear about us"). A hidden one is not offered, and stays on its leads. */
export function Sources({ meta, onSaved }) {
  const save = useSave(onSaved);
  const [name, setName] = useState('');
  return (
    <div className="card card-pad stack-sm">
      <h3>Sources</h3>
      <div className="small muted">Where enquiries come from. “Imported” or “entered by hand” is how a lead came in, not its source. Hiding one takes it off the New lead form; leads that have it keep it.</div>
      {meta.sources.map((s) => (
        <ListRow key={s.id} name={s.name} note={s.channel.toLowerCase()} off={!s.is_active} offWord="hidden" takeOff="Hide" bringBack="Show"
          onRename={(v) => save(api.sales.patch(`/sources/${s.id}`, { name: v }))} onFlip={() => save(api.sales.patch(`/sources/${s.id}`, { is_active: !s.is_active }))} />
      ))}
      <div className="row" style={{ gap: 6 }}><input className="input" value={name} aria-label="New source" onChange={(e) => setName(e.target.value)} placeholder="Krishi expo 2026" /><button type="button" className="btn btn-sm" disabled={name.trim().length < 2} onClick={async () => { if (await save(api.sales.post('/sources', { name: name.trim() }))) setName(''); }}>Add</button></div>
    </div>
  );
}

const EMPTY = { name: '', source_id: '', utm_campaign: '', starts_on: '', ends_on: '', spend: '' };

/** Campaigns. An ended one is not offered on the New lead form, and stays on its leads. */
export function Campaigns({ meta, onSaved }) {
  const save = useSave(onSaved);
  const [camp, setCamp] = useState(EMPTY);
  const add = async () => {
    const body = { ...Object.fromEntries(Object.entries(camp).filter(([, v]) => v !== '')), source_id: camp.source_id ? Number(camp.source_id) : null, spend: camp.spend ? Number(camp.spend) : null };
    if (await save(api.sales.post('/campaigns', body))) setCamp(EMPTY);
  };
  return (
    <div className="card card-pad stack-sm">
      <h3>Campaigns</h3>
      <div className="small muted">Ending one takes it off the New lead form; leads that have it keep it.</div>
      {meta.campaigns.map((c) => (
        <ListRow key={c.id} name={c.name} note={`${c.source_name || 'no source'}${c.utm_campaign ? ` · utm ${c.utm_campaign}` : ''}${c.spend ? ` · spend ${money(c.spend, c.spend_currency)}` : ''}`}
          off={c.status === 'ENDED'} offWord="ended" takeOff="End" bringBack="Reopen"
          onRename={(v) => save(api.sales.patch(`/campaigns/${c.id}`, { name: v }))} onFlip={() => save(api.sales.patch(`/campaigns/${c.id}`, { status: c.status === 'ENDED' ? 'ACTIVE' : 'ENDED' }))} />
      ))}
      <div className="grid-2">
        <input className="input" value={camp.name} onChange={(e) => setCamp({ ...camp, name: e.target.value })} placeholder="Kharif 2026 Google Ads" aria-label="Campaign name" />
        <select className="select" value={camp.source_id} onChange={(e) => setCamp({ ...camp, source_id: e.target.value })} aria-label="Source"><option value="">Source…</option>{meta.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <input className="input" value={camp.utm_campaign} onChange={(e) => setCamp({ ...camp, utm_campaign: e.target.value })} placeholder="utm_campaign value" aria-label="UTM campaign" />
        <input className="input" type="number" min="0" value={camp.spend} onChange={(e) => setCamp({ ...camp, spend: e.target.value })} placeholder="Spend (optional)" aria-label="Spend" />
      </div>
      <div><button type="button" className="btn btn-sm" disabled={camp.name.trim().length < 2} onClick={add}>Add campaign</button></div>
    </div>
  );
}
