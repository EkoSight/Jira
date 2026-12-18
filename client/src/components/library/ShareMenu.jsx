import { useEffect, useRef } from 'react';
import { Icon, Modal } from '../ui.jsx';
import { gmailComposeUrl, isPhoneLike, linkOf, mailtoUrl, whatsappUrl } from '../../lib/library.js';
import { useItemActions, wordsFor } from './useItemActions.js';
import useReturnFocus from './useReturnFocus.js';

/** The words beside the copy buttons (plan, "What happens when you paste into Gmail"). */
export const GMAIL_WORDS = 'Copy link gives the bare address, which Gmail is most likely to show as a file chip for Google files. Copy for email gives a neat clickable title. Nothing is attached by pasting.';

/**
 * Share…: every way to hand a document's link to someone, from the person's
 * own Gmail, email app or WhatsApp. In a limited place it first says what
 * will happen for people outside, from the recorded sharing. TaskFlow sends
 * nothing; each button opens the person's own app with the link filled in.
 */
export default function ShareMenu({ item, count = null, onClose }) {
  const actions = useItemActions();
  const first = useRef(null);
  const phone = isPhoneLike();
  const link = linkOf(item?.version);
  const words = wordsFor(item, { count });
  const title = item?.title || '';
  const canShareSheet = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  useReturnFocus();

  useEffect(() => { requestAnimationFrame(() => first.current?.focus()); }, []);

  if (!link) {
    return (
      <Modal title="Share" onClose={onClose} size="sheet">
        <p className="small">This document has no link right now, so there is nothing to share.</p>
      </Modal>
    );
  }

  const done = (fn) => async () => { if (await fn()) onClose(); };

  return (
    <Modal title={`Share “${title}”`} onClose={onClose} size="sheet">
      <div className="stack">
        {words.outside && (
          <div className={`lib-callout ${words.warn ? 'is-warning' : ''}`} role="note">
            <Icon name={words.warn ? 'alert' : 'lock'} size={15} />
            <span>{words.outside}</span>
          </div>
        )}

        <div className="lib-share-list">
          {phone ? (
            <>
              <button ref={first} type="button" className="lib-share-option" onClick={done(() => actions.shareSheet(item))}>
                <Icon name="share" size={18} />
                <span className="grow">
                  <span className="lib-share-name">Share…</span>
                  <span className="lib-share-hint">{canShareSheet ? 'Opens your phone’s share menu' : 'Copies the link, because this app has no share menu'}</span>
                </span>
              </button>
              <a className="lib-share-option" href={mailtoUrl({ title, link })} onClick={() => { actions.emailed(item); onClose(); }}>
                <Icon name="mail" size={18} />
                <span className="grow">
                  <span className="lib-share-name">Email</span>
                  <span className="lib-share-hint">Opens your email app with the title and link</span>
                </span>
              </a>
              <a className="lib-share-option" href={whatsappUrl({ title, link, phone: true })} target="_blank" rel="noopener noreferrer"
                onClick={() => { actions.shared(item); onClose(); }}>
                <Icon name="phone" size={18} />
                <span className="grow">
                  <span className="lib-share-name">WhatsApp</span>
                  <span className="lib-share-hint">Opens your own WhatsApp. TaskFlow sends nothing.</span>
                </span>
              </a>
            </>
          ) : (
            <>
              <a ref={first} className="lib-share-option" href={gmailComposeUrl({ title, link })} target="_blank" rel="noopener noreferrer"
                onClick={() => { actions.emailed(item); onClose(); }}>
                <Icon name="mail" size={18} />
                <span className="grow">
                  <span className="lib-share-name">Open in Gmail <Icon name="external" size={12} /></span>
                  <span className="lib-share-hint">Opens Gmail in this browser, in the account you last used here</span>
                </span>
              </a>
              <a className="lib-share-option" href={mailtoUrl({ title, link })} onClick={() => { actions.emailed(item); onClose(); }}>
                <Icon name="send" size={18} />
                <span className="grow">
                  <span className="lib-share-name">Other email</span>
                  <span className="lib-share-hint">Opens this computer’s email app</span>
                </span>
              </a>
              <a className="lib-share-option" href={whatsappUrl({ title, link })} target="_blank" rel="noopener noreferrer"
                onClick={() => { actions.shared(item); onClose(); }}>
                <Icon name="phone" size={18} />
                <span className="grow">
                  <span className="lib-share-name">WhatsApp <Icon name="external" size={12} /></span>
                  <span className="lib-share-hint">Opens your own WhatsApp. TaskFlow sends nothing.</span>
                </span>
              </a>
            </>
          )}
          <button type="button" className="lib-share-option" onClick={done(() => actions.copyForEmail(item))}>
            <Icon name="copy" size={18} />
            <span className="grow">
              <span className="lib-share-name">Copy for email</span>
              <span className="lib-share-hint">A clickable title, ready to paste into Gmail</span>
            </span>
          </button>
          <button type="button" className="lib-share-option" onClick={done(() => actions.copyLink(item))}>
            <Icon name="link" size={18} />
            <span className="grow">
              <span className="lib-share-name">Copy link</span>
              <span className="lib-share-hint">The bare address</span>
            </span>
          </button>
        </div>

        <p className="small muted">{GMAIL_WORDS}</p>
      </div>
    </Modal>
  );
}
