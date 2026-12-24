import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { Badge, Field, Spinner } from '../ui.jsx';
import { CopyButton } from '../marketing/parts.jsx';
import { when } from '../../lib/sales.js';

/**
 * Settings → Google Sheets. A script pasted into the sheet sends its new rows
 * here (docs/CRM_GUIDE.md, "Google Sheets"). The script holds the sheet's key,
 * so it is shown once, when the link is made.
 */
export default function SheetLinks({ meta }) {
  const toast = useToast();
  const [sheets, setSheets] = useState(null);
  const [name, setName] = useState('');
  const [campaign, setCampaign] = useState('');
  const [made, setMade] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api.sales.get('/capture/sheets').then((r) => setSheets(r.sheets)).catch((err) => { toast.error(err); setSheets([]); }); }, [toast]);
  useEffect(load, [load]);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      setMade(await api.sales.post('/capture/sheets', { name: name.trim(), campaign_id: campaign ? Number(campaign) : null }));
      setName('');
      setCampaign('');
      load();
    } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  const revoke = async (s) => {
    if (!window.confirm(`Stop taking rows from “${s.name}”? Leads already here stay. To link it again you will need a new script.`)) return;
    try {
      await api.sales.post(`/capture/keys/${s.id}/revoke`);
      if (made?.sheet.id === s.id) setMade(null);
      toast.success('Link stopped');
      load();
    } catch (err) { toast.error(err); }
  };

  return (
    <div className="stack">
      <div className="card card-pad stack-sm">
        <h3>Google Sheets</h3>
        <div className="small muted">Every new row in a linked sheet becomes a lead. If TaskFlow already has the mobile number, that lead gets a note instead. The sheet sends its rows to TaskFlow, so a quiet sheet costs nothing.</div>
        {!sheets ? <Spinner /> : sheets.map((s) => (
          <div key={s.id} className="sales-row small">
            <strong>{s.name}</strong>
            <span className="grow muted">{[s.campaign_name, s.revoked_at ? null : s.last_used_at ? `last heard from ${when(s.last_used_at)}` : 'nothing received yet'].filter(Boolean).join(' · ')}</span>
            {s.revoked_at ? <Badge>stopped</Badge> : <button type="button" className="btn btn-sm btn-ghost" aria-label={`Stop the link to ${s.name}`} onClick={() => revoke(s)}>Stop</button>}
          </div>
        ))}
        {sheets?.length === 0 && <div className="small">No sheet is linked yet.</div>}
      </div>

      <form className="card card-pad stack-sm" onSubmit={create}>
        <h3>Link a sheet</h3>
        <div className="grid-2">
          <Field label="Name" hint="Shown on the leads that come from it"><input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Website enquiries" /></Field>
          <Field label="Campaign (optional)" hint="For rows that do not name one"><select className="select" value={campaign} onChange={(e) => setCampaign(e.target.value)}><option value="">None</option>{(meta.campaigns || []).filter((c) => c.status !== 'ENDED').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        </div>
        <div><button type="submit" className="btn btn-sm btn-primary" disabled={busy || name.trim().length < 2}>Create link</button></div>
      </form>

      {made && (
        <div className="card card-pad stack-sm">
          <h3>Put the script in “{made.sheet.name}”</h3>
          <div className="mkt-callout small">Copy it now: it is not shown again. Anyone who can edit the sheet can see it. It can only add leads, not read them.</div>
          <div><CopyButton text={made.script} label="Copy script" /></div>
          <textarea className="textarea mkt-code" rows={6} readOnly value={made.script} aria-label="Script to paste into the sheet" onFocus={(e) => e.target.select()} />
          <ol className="small mkt-notes">
            <li>Open the sheet on a computer. Choose <strong>Extensions → Apps Script</strong>.</li>
            <li>Delete what is there, paste the script and press <strong>Save</strong>.</li>
            <li>Go back to the sheet and reload the page. A <strong>TaskFlow</strong> menu appears after a few seconds.</li>
            <li>On the tab with the answers, choose <strong>TaskFlow → Link this tab</strong>. Google asks for permission the first time; allow it, then choose <strong>Link this tab</strong> again if nothing opens.</li>
            <li>Check the columns it lists, and press OK.</li>
          </ol>
          <div className="small muted">Rows already in the sheet are not sent. To bring some in, choose <strong>TaskFlow → Import old rows…</strong> and pick the dates.</div>
        </div>
      )}
    </div>
  );
}
