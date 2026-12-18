/**
 * Who each visible space is for ('EVERYONE' or 'LIMITED'), remembered from
 * the answers that carry it (GET /home, GET /spaces/:id) for the copy
 * messages, which differ in a limited place. A space not seen yet counts as
 * limited, so a message never says less than it should. Cleared with the
 * sign-in (a new token starts empty).
 */
import { tokenStore } from '../../api/client.js';

let owner = null;
const audiences = new Map();

function mine() {
  const token = tokenStore.get();
  if (token !== owner) {
    owner = token;
    audiences.clear();
  }
  return audiences;
}

/** Remembers spaces from any answer that lists them. */
export function rememberSpaces(spaces) {
  const map = mine();
  for (const s of spaces || []) if (s?.id && s.audience) map.set(Number(s.id), s.audience);
}

/** True unless the space is known to be open to everyone. */
export function isLimitedSpace(spaceId) {
  return mine().get(Number(spaceId)) !== 'EVERYONE';
}
