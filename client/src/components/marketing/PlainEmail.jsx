/**
 * A normal email in a campaign: the words, typed like a letter, with a few
 * formatting buttons and a preview rendered by the server exactly as it is
 * sent; and the files that go with a campaign.
 */
import { useEffect, useRef, useState } from 'react';
import { api, downloadFile } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { Icon } from '../ui.jsx';
import { MergeTagMenu, PreviewFrame } from './parts.jsx';
import { DEFAULT_LIMITS, attachmentProblem, fileKind, fileSize, insertAt, listLines, wrapSelection } from '../../lib/plainEmail.js';

export function PlainEmailEditor({ body, bodyHi, lang, onChange, subject = '', subjectHi = '', preheader = '', meta, readOnly = false }) {
  const toast = useToast();
  const box = useRef(null);
  const [view, setView] = useState('write');
  const [width, setWidth] = useState('desktop');
  const [sample, setSample] = useState('');
  const [preview, setPreview] = useState(null);
  const hi = lang === 'hi';
  const value = (hi ? bodyHi : body) || '';
  const field = hi ? 'plain_body_hi' : 'plain_body';

  const apply = (fn) => {
    const el = box.current;
    const start = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    const next = fn(value, start, end);
    onChange(field, next.text);
    requestAnimationFrame(() => {
      if (!box.current) return;
      box.current.focus();
      box.current.setSelectionRange(next.start, next.end);
    });
  };

  useEffect(() => {
    if (view !== 'preview') return undefined;
    let live = true;
    const words = (hi && bodyHi) || body || '';
    api.mkt.post('/plain-preview', { body: words, subject: (hi && subjectHi) || subject || '', preheader: preheader || '', lang, ...(sample ? { contact_id: Number(sample) } : {}) })
      .then((r) => live && setPreview(r)).catch((err) => live && toast.error(err));
    return () => { live = false; };
  }, [view, lang, body, bodyHi, subject, subjectHi, preheader, sample]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="card card-pad stack-sm">
      <div className="row-between wrap">
        <div className="tabs" role="tablist" style={{ borderBottom: 0 }}>
          {[['write', 'Write'], ['preview', 'Preview']].map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={view === k} className={`tab${view === k ? ' active' : ''}`} onClick={() => setView(k)}>{l}</button>
          ))}
        </div>
        {view === 'preview' && (
          <div className="row wrap">
            <div className="mkt-lang" role="group" aria-label="Screen size">
              {[['desktop', 'Computer'], ['phone', 'Phone']].map(([k, l]) => (
                <button key={k} type="button" className={`mkt-lang-btn${width === k ? ' active' : ''}`} aria-pressed={width === k} onClick={() => setWidth(k)}>{l}</button>
              ))}
            </div>
            <input className="input" style={{ width: 150, height: 30 }} aria-label="Contact id to preview as" placeholder="Contact id to preview as" value={sample} onChange={(e) => setSample(e.target.value.replace(/\D/g, ''))} />
          </div>
        )}
      </div>

      {view === 'write' ? (
        <>
          {!readOnly && (
            <div className="row wrap plain-tools" role="toolbar" aria-label="Formatting">
              <button type="button" className="btn btn-sm" title="Bold" onClick={() => apply((t, s, e) => wrapSelection(t, s, e, '**', '**', 'bold words'))}><strong>B</strong><span className="sr-only"> Bold</span></button>
              <button type="button" className="btn btn-sm" title="Italic" onClick={() => apply((t, s, e) => wrapSelection(t, s, e, '*', '*', 'words'))}><em>I</em><span className="sr-only"> Italic</span></button>
              <button type="button" className="btn btn-sm" onClick={() => apply((t, s, e) => wrapSelection(t, s, e, '[', '](https://)', 'link words'))}><Icon name="link" size={13} /> Link</button>
              <button type="button" className="btn btn-sm" onClick={() => apply(listLines)}>• List</button>
              <MergeTagMenu tags={meta?.merge_tags} customFields={meta?.custom_fields} onInsert={(tag) => apply((t, s, e) => insertAt(t, s, e, tag))} />
            </div>
          )}
          <textarea ref={box} className="textarea plain-body" dir="auto" rows={16} readOnly={readOnly}
            aria-label={hi ? 'Message in Hindi' : 'Message'} value={value}
            placeholder={hi ? 'हिंदी में संदेश (वैकल्पिक: न लिखें तो हिंदी पाठकों को अंग्रेज़ी संदेश मिलेगा)' : 'Dear {{first_name|Sir or Madam}},\n\nPlease find our new price list attached.\n\nRegards,\nYour name'}
            onChange={(e) => onChange(field, e.target.value)} />
          <div className="small muted">
            **bold**, *italic*, [words](https://link), and lines starting with “- ” for a list. A web address typed on its own becomes a link.
            {' '}Below your words, TaskFlow adds a short footer with your company’s name and postal address, why the person gets the email, and the unsubscribe link: the law and the big mailbox providers require it.
            {hi ? ' Hindi readers get this version; leave it empty and they get the English one.' : ''}
          </div>
        </>
      ) : (
        <div className="stack-sm">
          {preview?.contact && <div className="small muted">{preview.contact.id ? `Shown as ${preview.contact.first_name || preview.contact.email} would see it` : 'Shown with a made-up sample person'}, in {hi ? 'Hindi' : 'English'}. Links in the preview are not tracked.</div>}
          <PreviewFrame html={preview?.html} width={width} />
        </div>
      )}
    </div>
  );
}

/**
 * The files sent with a campaign, to every recipient. They are saved as soon
 * as they are added; adding or removing one sends an approved campaign back
 * for approval.
 */
export function CampaignAttachments({ campaign, readOnly, limits = DEFAULT_LIMITS, beforeChange, onChanged }) {
  const toast = useToast();
  const input = useRef(null);
  const [busy, setBusy] = useState(null);
  const [over, setOver] = useState(false);
  const [armed, setArmed] = useState(null);
  useEffect(() => {
    if (!armed) return undefined;
    const t = setTimeout(() => setArmed(null), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  const files = campaign.attachments || [];
  const used = files.reduce((n, f) => n + Number(f.size || 0), 0);
  const waiting = ['IN_REVIEW', 'APPROVED', 'SCHEDULED'].includes(campaign.status);

  const add = async (picked) => {
    if (readOnly || !picked.length) return;
    if (beforeChange && !(await beforeChange())) return;
    const accepted = [];
    for (const file of picked) {
      const problem = attachmentProblem(file, [...files, ...accepted], limits);
      if (problem) toast.error(problem); else accepted.push(file);
    }
    let latest = null;
    for (const file of accepted) {
      setBusy(file.name);
      try {
        const r = await api.mkt.send(`/campaigns/${campaign.id}/attachments`, file, 'application/octet-stream', { filename: file.name });
        latest = r.campaign;
        toast.success(`${r.attachment.filename} attached`);
      } catch (err) { toast.error(err); }
    }
    setBusy(null);
    if (latest) onChanged(latest);
    if (input.current) input.current.value = '';
  };
  const remove = async (file) => {
    if (armed !== file.id) { setArmed(file.id); return; }
    setArmed(null);
    if (beforeChange && !(await beforeChange())) return;
    try {
      const r = await api.mkt.del(`/campaigns/${campaign.id}/attachments/${file.id}`);
      toast.success(`${file.filename} removed`);
      onChanged(r.campaign);
    } catch (err) { toast.error(err); }
  };
  const download = (file) => downloadFile(api.mkt.url(`/campaigns/${campaign.id}/attachments/${file.id}`), file.filename).catch((err) => toast.error(err));

  return (
    <div className="card card-pad stack-sm">
      <div className="row-between wrap">
        <h3 className="row" style={{ gap: 6 }}><Icon name="paperclip" size={15} /> Attachments</h3>
        <span className="small muted tnum">{files.length} of {limits.max_files} files · {fileSize(used)} of {fileSize(limits.max_bytes)}</span>
      </div>
      <div className="small muted">
        Every recipient gets these files. PDF, Word, Excel, PowerPoint (.pptx), CSV, text and pictures (JPG, PNG, GIF), up to {fileSize(limits.max_bytes)} together.
        Files with macros or scripts, archives and programs are refused: mail servers block them.
        {!readOnly && ' Files are saved as soon as you add them.'}
        {!readOnly && waiting && ' Adding or removing one sends the campaign back for approval.'}
      </div>
      {files.length > 0 && (
        <ul className="attach-list">
          {files.map((f) => (
            <li key={f.id} className="attach-item">
              <Icon name="paperclip" size={14} />
              <span className="grow truncate" title={f.filename}>{f.filename}</span>
              <span className="small muted tnum">{fileKind(f.filename)} · {fileSize(f.size)}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => download(f)}><Icon name="download" size={13} /><span className="sr-only"> Download {f.filename}</span></button>
              {!readOnly && (
                <button type="button" className={`btn btn-sm ${armed === f.id ? 'btn-danger' : 'btn-ghost'}`} onClick={() => remove(f)}>
                  {armed === f.id ? 'Remove?' : <Icon name="trash" size={13} />}<span className="sr-only"> {armed === f.id ? 'Press again to remove' : 'Remove'} {f.filename}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && files.length < limits.max_files && (
        <div className={`attach-drop${over ? ' is-over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); add([...e.dataTransfer.files]); }}>
          <input ref={input} id={`attach-${campaign.id}`} type="file" className="sr-only" multiple accept={limits.accept}
            onChange={(e) => add([...e.target.files])} disabled={Boolean(busy)} />
          <label htmlFor={`attach-${campaign.id}`} className="btn btn-sm"><Icon name="upload" size={13} /> {busy ? `Attaching ${busy}…` : 'Attach files'}</label>
          <span className="small muted">or drop them here</span>
        </div>
      )}
      {readOnly && !files.length && <div className="small muted">No files are attached.</div>}
    </div>
  );
}
