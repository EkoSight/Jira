import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { HIDDEN_DOCUMENT, isNotFound } from '../../lib/library.js';
import {
  CLAIM_CHANNELS, CLAIM_WORDS, RECIPIENT_HINT, RECORD_BUTTON, RECORD_OFFER, claimBody, claimProblem,
} from '../../lib/libraryCare.js';
import { Field, Icon, Modal } from '../ui.jsx';
import { ChoiceChips } from './FormParts.jsx';
import { clearOffer, clearOfferFor, recordedOne, useInlineOffer, useOutsideOffer, useSentOffer } from './sentOffer.js';
import useReturnFocus from './useReturnFocus.js';

/**
 * The small form behind "Record it": how it was sent (chosen from what was
 * just done), who it went to (optional), when (now) and a note (optional).
 * TaskFlow sends nothing; this only keeps a line under Sent (recorded).
 *
 * Props: { item: { id, title, version? }, channel, onClose, onDone? }
 */
export function RecordSentDialog({ item, channel = 'OTHER', onClose, onDone }) {
  useReturnFocus();
  const toast = useToast();
  const [form, setForm] = useState({ channel, recipient: '', note: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const first = useRef(null);
  useEffect(() => { requestAnimationFrame(() => first.current?.querySelector('input:checked, input')?.focus()); }, []);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const save = async (e) => {
    e?.preventDefault();
    const problem = claimProblem(form);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await api.library.addClaim(item.id, claimBody(form, item.version));
      toast.success(result?.message || CLAIM_WORDS);
      recordedOne();
      onDone?.(result);
      onClose();
    } catch (err) {
      setError(isNotFound(err) ? HIDDEN_DOCUMENT : err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Record that you sent it"
      onClose={busy ? () => {} : onClose}
      size="sheet"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="lib-record-sent" className="btn btn-primary" disabled={busy}>{busy ? 'Recording…' : RECORD_BUTTON}</button>
        </>
      )}
    >
      <form id="lib-record-sent" className="stack lib-dialog" onSubmit={save} noValidate>
        <p className="small lib-record-title"><Icon name="send" size={14} /> <strong>{item.title}</strong></p>
        <p className="small lib-callout" role="note"><Icon name="alert" size={14} /> <span>{CLAIM_WORDS}</span></p>
        {error && <div className="lib-error" role="alert">{error}</div>}
        <div ref={first}>
          <ChoiceChips name="lib-claim-channel" legend="How did you send it?" value={form.channel} options={CLAIM_CHANNELS} onChange={(v) => set({ channel: v })} />
        </div>
        <Field label="Who did you send it to? (optional)" hint={RECIPIENT_HINT}>
          <input className="input" value={form.recipient} maxLength={200} onChange={(e) => set({ recipient: e.target.value })} autoComplete="off"
            placeholder="A name or a company" />
        </Field>
        <p className="small"><span className="muted">When:</span> now</p>
        <Field label="Note (optional)" hint="Leave web addresses out.">
          <input className="input" value={form.note} maxLength={500} onChange={(e) => set({ note: e.target.value })} autoComplete="off" />
        </Field>
      </form>
    </Modal>
  );
}

/** The line itself: "Did you send it? Record it", and a way to put it away. */
function SentLine({ offer, onRecord, onDismiss, floating = false, onHold }) {
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); onDismiss(); }
  };
  return (
    <div className={`lib-sent-line ${floating ? 'is-floating' : ''}`} role="status" onKeyDown={onKey}
      onPointerEnter={() => onHold?.(true)} onPointerLeave={() => onHold?.(false)}
      onFocus={() => onHold?.(true)} onBlur={() => onHold?.(false)}>
      <Icon name="send" size={14} />
      <span className="grow lib-sent-words">
        {RECORD_OFFER}
        {floating && offer.item.title && <span className="lib-sr-only"> ({offer.item.title})</span>}
      </span>
      <button type="button" className="btn btn-sm" onClick={onRecord} aria-label={`${RECORD_BUTTON}: ${offer.item.title || 'this document'}`}>{RECORD_BUTTON}</button>
      <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onDismiss} aria-label="No, put this away">
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

/**
 * The line in a document's panel, under its buttons, while the offer is for
 * this document. The panel keeps Tab inside it, so the line sits there too.
 */
export function InlineSentLine({ itemId }) {
  useInlineOffer(itemId);
  const offer = useSentOffer();
  const [recording, setRecording] = useState(null);
  const mine = offer && String(offer.item.id) === String(itemId) ? offer : null;
  // closing the panel takes its offer away with it
  useEffect(() => () => clearOfferFor(itemId), [itemId]);
  if (!mine && !recording) return null;
  return (
    <>
      {mine && <SentLine offer={mine} onRecord={() => setRecording(mine)} onDismiss={() => clearOffer(mine.key)} />}
      {recording && (
        <RecordSentDialog item={recording.item} channel={recording.channel} onClose={() => setRecording(null)} onDone={() => clearOffer(recording.key)} />
      )}
    </>
  );
}

const SHOW_MS = 20_000;

/**
 * The line anywhere else (a list, the search, the finder after it closed):
 * at the bottom of the screen, for 20 seconds unless the pointer or the focus
 * is on it. Layout shows it while the Library shows for the person.
 */
export default function SentOfferBar() {
  const offer = useOutsideOffer();
  const [recording, setRecording] = useState(null);
  const [hold, setHold] = useState(false);
  useEffect(() => {
    if (!offer || hold || recording) return undefined;
    const key = offer.key;
    const t = setTimeout(() => clearOffer(key), SHOW_MS);
    return () => clearTimeout(t);
  }, [offer, hold, recording]);
  return (
    <>
      {/* kept while the form is open, so the focus comes back to Record it if it is cancelled */}
      {offer && (
        <SentLine floating offer={offer} onHold={setHold} onRecord={() => setRecording(offer)} onDismiss={() => clearOffer(offer.key)} />
      )}
      {recording && (
        <RecordSentDialog item={recording.item} channel={recording.channel}
          onClose={() => { setRecording(null); setHold(false); }} onDone={() => clearOffer(recording.key)} />
      )}
    </>
  );
}
