import { useMemo } from 'react';
import { api } from '../../api/client.js';
import { useToast } from '../../state/AppState.jsx';
import { formatDate } from '../../lib/format.js';
import {
  PLAIN_TEXT_NOTE, TASKFLOW_LINK_COPIED, copyForEmail, isPhoneLike, linkOf, rowIsLimited, shareData, sharingWords, taskflowAddress,
  writeClipboard,
} from '../../lib/library.js';
import { isLimitedSpace } from './spaceCache.js';
import { offerRecord } from './sentOffer.js';
import { variantCopied } from '../../lib/libraryDates.js';

const shortDate = (value) => formatDate(value);

/** Whether a document sits in a limited place: the row's own answer, else what is known of its space. */
export const itemIsLimited = (item) => rowIsLimited(item, () => isLimitedSpace(item?.space?.id ?? item?.space_id));

/** The words about a document's sharing, with the limited-place test applied. */
export function wordsFor(item, extra = {}) {
  return sharingWords(item?.sharing, {
    limited: extra.limited ?? itemIsLimited(item),
    count: extra.count ?? null,
    linkType: item?.version?.link_type,
    formatDate: shortDate,
    driveFolder: item?.version?.link_type === 'DRIVE_FOLDER',
  });
}

/** The TaskFlow address of a document, for colleagues: it opens only for people who can see it. */
export const taskflowLink = (item) => taskflowAddress(item.id, { origin: window.location.origin, base: import.meta.env?.BASE_URL });

/**
 * Open, Copy link, Copy for email and Share for any document row. Each says
 * what it did in a short message (read out by screen readers), records the
 * use for the person's own Recent without waiting for it, and never sends
 * anything anywhere.
 */
export function useItemActions() {
  const toast = useToast();
  return useMemo(() => {
    const say = ({ text, tone }) => (tone === 'warning' ? toast.warning(text) : toast.success(text));
    const used = (item, action) => { if (item?.id) api.library.used(item.id, action); };
    const noLink = () => toast.error('This document has no link right now');

    return {
      link: (item) => linkOf(item?.version),
      /** After an Open link was followed. */
      opened: (item) => used(item, 'OPEN'),
      /** After Gmail, Other email or mailto was opened ("Did you send it? Record it" follows). */
      emailed: (item) => { used(item, 'EMAIL'); offerRecord(item, 'EMAIL'); },
      /** After WhatsApp was opened. */
      shared: (item) => { used(item, 'SHARE'); offerRecord(item, 'WHATSAPP'); },

      /** Copy link: the clean address, as plain text only (as Drive and Canva do). */
      async copyLink(item) {
        const link = linkOf(item?.version);
        if (!link) { noLink(); return false; }
        try {
          await writeClipboard({ plain: link });
        } catch (err) {
          toast.error(err.message);
          return false;
        }
        used(item, 'COPY');
        say(wordsFor(item).copied('Link copied'));
        offerRecord(item, 'OTHER');
        return true;
      },

      /**
       * (1b) One of the Google variants from Copy link ▾ (a slideshow, Make a
       * copy, PDF, preview or download link), worked out from the saved address.
       */
      async copyVariant(item, variant) {
        if (!variant?.url) { noLink(); return false; }
        try {
          await writeClipboard({ plain: variant.url });
        } catch (err) {
          toast.error(err.message);
          return false;
        }
        used(item, 'COPY');
        toast.success(variantCopied(variant));
        offerRecord(item, 'OTHER');
        return true;
      },

      /** The TaskFlow link (for colleagues). */
      async copyTaskflowLink(item) {
        try {
          await writeClipboard({ plain: taskflowLink(item) });
        } catch (err) {
          toast.error(err.message);
          return false;
        }
        used(item, 'COPY');
        toast.success(TASKFLOW_LINK_COPIED);
        return true;
      },

      /** Copy for email: a titled link in rich and plain text; several give one block. */
      async copyForEmail(items) {
        const list = (Array.isArray(items) ? items : [items]).filter(Boolean);
        const block = copyForEmail(list);
        if (!block.count) { noLink(); return false; }
        let form;
        try {
          form = await writeClipboard(block);
        } catch (err) {
          toast.error(err.message);
          return false;
        }
        for (const item of list) if (linkOf(item.version)) used(item, 'EMAIL');
        const plain = form === 'plain' ? `. ${PLAIN_TEXT_NOTE}` : '';
        if (list.length === 1) {
          const words = wordsFor(list[0]).copied('Copied for email');
          say({ ...words, text: `${words.text}${plain}` });
          offerRecord(list[0], 'EMAIL');
        } else {
          const left = block.skipped ? ` · ${block.skipped} without a link left out` : '';
          toast.success(`Copied ${block.count} for email${left}${plain}`);
        }
        return true;
      },

      /**
       * The phone's own share sheet. Where there is none (the company's Android
       * app is a web view without it), the link is copied instead, and it says so.
       */
      async shareSheet(item) {
        const link = linkOf(item?.version);
        if (!link) { noLink(); return false; }
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
          try {
            await navigator.share(shareData({ title: item.title, link }));
            used(item, 'SHARE');
            offerRecord(item, 'OTHER');
            return true;
          } catch (err) {
            if (err?.name === 'AbortError') return false; // the person closed the sheet
          }
        }
        try {
          await writeClipboard({ plain: link });
        } catch (err) {
          toast.error(err.message);
          return false;
        }
        used(item, 'COPY');
        toast.info('This app has no share menu here, so the link was copied. Paste it where you want to send it.');
        offerRecord(item, 'OTHER');
        return true;
      },

      isPhone: () => isPhoneLike(),
    };
  }, [toast]);
}
