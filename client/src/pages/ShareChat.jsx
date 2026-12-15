import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { EmptyState, Icon, Spinner } from '../components/ui.jsx';
import { AddChatDialog, LeadSearch } from '../components/sales/WaChats.jsx';
import { waChat } from '../lib/waChat.js';
import { readChatFile } from '../lib/waChatZip.js';
import { dropSharedChat, readSharedChat } from '../lib/sharedFiles.js';
import { phoneBridge } from '../lib/phoneBridge.js';

/** What the Android app says went wrong with a shared chat file, in words. */
const PROBLEM = {
  EMPTY: 'The chat file is empty. Export the chat again from WhatsApp.',
  TOO_BIG: 'This chat file is larger than 5 MB. Export the chat again without media, or export a shorter part.',
  TOO_MANY: 'This .zip holds more than 2,000 files. Export the chat again without media.',
  NO_TEXT: 'This .zip has no chat text in it. Export the chat again from WhatsApp.',
  NOT_ZIP: 'This .zip cannot be opened. Export the chat again from WhatsApp.',
  UNREADABLE: 'The phone could not read the shared file. Share it again from WhatsApp.',
};

/**
 * The held chat file, read on this device: in the Android app the app holds
 * its text; in the installed web app the browser holds the file. Nothing is
 * sent anywhere here.
 */
async function readHeld(bridge, sharedId) {
  if (bridge) {
    const s = await bridge.sharedChat?.();
    if (!s?.waiting) return null;
    if (s.problem || !s.text) return { problem: PROBLEM[s.problem] || PROBLEM.UNREADABLE, fileName: s.name };
    return { text: s.text, fileName: s.name || 'WhatsApp chat.txt' };
  }
  const held = await readSharedChat(sharedId);
  if (!held) return null;
  try {
    return await readChatFile(held.file);
  } catch (err) {
    return { problem: err.message, fileName: held.file.name };
  }
}

/**
 * "Which lead is this chat with?": a WhatsApp chat exported and shared to
 * TaskFlow from the phone. Nothing reaches the server before the person
 * picks the lead and asks for the preview; the held file is removed on save,
 * on cancel, on sign-out and after an hour.
 */
export default function ShareChat() {
  const [params] = useSearchParams();
  const sharedId = params.get('shared');
  const bridge = params.get('native') === '1' ? phoneBridge() : null;
  const navigate = useNavigate();
  const [held, setHeld] = useState(undefined);
  const [on, setOn] = useState(undefined);
  const [lead, setLead] = useState(null);
  const [numbers, setNumbers] = useState(null);
  const [error, setError] = useState(null);

  const drop = () => (bridge ? Promise.resolve(bridge.dropSharedChat?.()) : dropSharedChat(sharedId)).catch(() => {});

  useEffect(() => {
    let gone = false;
    waChat.mine().then((r) => { if (!gone) setOn(Boolean(r?.enabled)); }).catch(() => { if (!gone) setOn(false); });
    readHeld(bridge, sharedId).then((h) => { if (!gone) setHeld(h); }).catch(() => { if (!gone) setHeld(null); });
    return () => { gone = true; };
  }, [sharedId, bridge]);

  // with chat sync off, the held file is not kept
  useEffect(() => { if (on === false && held) drop(); }, [on, held]); // eslint-disable-line react-hooks/exhaustive-deps

  const chooseLead = async (l) => {
    setError(null);
    setNumbers(null);
    setLead({ id: l.id, name: l.display_name, ref: l.ref });
    try {
      const r = await waChat.leadChats(l.id);
      if (!r.enabled) { setOn(false); return; }
      setNumbers(r.my_numbers || []);
    } catch (err) { setError(err.message); setLead(null); }
  };
  const cancel = async () => { await drop(); navigate('/sales'); };

  if (held === undefined || on === undefined) return <Spinner label="Opening the shared chat" />;
  if (on === false) {
    return (
      <EmptyState title="WhatsApp chat sync is switched off" action={<Link className="btn btn-sm" to="/sales">Back to sales</Link>}>
        Chats cannot be added to leads while it is off, so the shared file was not kept on this phone.
      </EmptyState>
    );
  }
  if (!held) {
    return (
      <EmptyState title="Nothing to add" action={<Link className="btn btn-sm" to="/sales">Back to sales</Link>}>
        The shared chat is no longer held on this phone: it may have been added already, or it was shared more than an hour ago. Share it again from WhatsApp, or use “Add a WhatsApp chat” on the lead.
      </EmptyState>
    );
  }

  return (
    <div className="stack page-narrow">
      <div className="stack-xs">
        <h1>Which lead is this chat with?</h1>
        <p className="small muted">Choose the lead, then check the preview. Nothing is sent to TaskFlow before you ask for the preview, and nothing is saved before you press Save.</p>
      </div>
      <section className="card card-pad stack-sm" aria-label="The shared chat">
        <div className="row wrap" style={{ gap: 8 }}>
          <Icon name="paperclip" size={16} />
          <strong className="truncate grow">{held.fileName || 'WhatsApp chat'}</strong>
        </div>
        {held.problem && <div className="field-error" role="alert">{held.problem}</div>}
      </section>
      {!held.problem && (
        <section className="card card-pad stack-sm" aria-label="Choose the lead">
          <LeadSearch autoFocus onPick={chooseLead} />
          {error && <div className="field-error" role="alert">{error}</div>}
          {lead && numbers === null && !error && <Spinner label="Checking your WhatsApp numbers" />}
          {lead && numbers && numbers.length === 0 && (
            <div className="small">You have no WhatsApp number switched on, so the chat cannot be added. Open <Link to="/sales?tab=my-whatsapp">My WhatsApp</Link> first; then share the chat again.</div>
          )}
        </section>
      )}
      <div><button type="button" className="btn" onClick={cancel}>Cancel and remove the shared file</button></div>
      {lead && numbers?.length > 0 && (
        <AddChatDialog lead={lead} myNumbers={numbers} held={held}
          onClose={() => { setLead(null); setNumbers(null); }}
          onSaved={async () => { await drop(); navigate(`/sales/leads/${lead.id}`); }} />
      )}
    </div>
  );
}
