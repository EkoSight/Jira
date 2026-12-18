import { api } from '../../api/client.js';
import { useLoad } from '../../lib/useLoad.js';
import { audienceWords, countedPeople } from '../../lib/library.js';
import { Avatar, Icon, Modal, Spinner } from '../ui.jsx';
import useReturnFocus from './useReturnFocus.js';

const ROLE_WORDS = { MANAGE: 'Manages', ADD: 'Can add', VIEW: 'Can view' };

/**
 * "Sales department + 2", from the people list (GET /spaces/:id/people).
 * Named super admins and people who cannot use the Library are not counted,
 * as the space's card and the document's lock count them.
 */
export function peopleWords(data) {
  if (!data) return null;
  if (data.audience === 'EVERYONE') return 'Everyone';
  const departments = (data.departments || []).map((d) => d.name).filter(Boolean);
  const people = countedPeople(data);
  if (departments.length) return audienceWords({ audience: 'LIMITED', departments, people });
  return audienceWords({ audience: 'LIMITED', count: people });
}

/**
 * Who can see a space: everyone in it can read this, as in Drive. It ends with
 * the super admins, who see every space.
 */
export default function PeopleList({ space, onClose }) {
  useReturnFocus();
  const load = useLoad((signal) => api.library.spacePeople(space.id, { signal }), [space.id]);
  const data = load.data;

  return (
    <Modal title={`Who can see ${space.name}`} onClose={onClose} size="sheet">
      {load.status === 'loading' && <Spinner label="Loading who can see it" />}
      {load.status === 'error' && (
        <div className="stack-sm">
          <p className="small">Could not load the list. {load.error?.message}</p>
          <div><button type="button" className="btn btn-sm" onClick={load.retry}>Try again</button></div>
        </div>
      )}
      {data && (
        <div className="stack">
          {data.audience === 'EVERYONE' ? (
            <p className="small"><Icon name="globe" size={14} /> Everyone who uses the Library can see this space.</p>
          ) : (
            <p className="small"><Icon name="lock" size={14} /> Only the people and departments below can see this space.</p>
          )}

          {(data.people || []).length > 0 && (
            <section aria-label="People">
              <h3 className="lib-subhead">People</h3>
              <ul className="lib-people">
                {data.people.map((p) => (
                  <li key={p.id ?? p.user_id} className="lib-person">
                    <Avatar userId={p.id ?? p.user_id} name={p.full_name} color={p.avatar_color} size={26} />
                    <span className="grow truncate">{p.full_name}</span>
                    {ROLE_WORDS[p.role] && <span className="small muted">{ROLE_WORDS[p.role]}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(data.departments || []).map((d) => (
            <section key={d.id ?? d.department_id ?? d.name} aria-label={`${d.name} department`}>
              <h3 className="lib-subhead">
                {d.name} department{d.switched_off ? ' (department switched off)' : ''}
                {ROLE_WORDS[d.role] && <span className="small muted"> · {ROLE_WORDS[d.role]}</span>}
              </h3>
              {(d.people || []).length ? (
                <ul className="lib-people">
                  {d.people.map((p) => (
                    <li key={p.id ?? p.user_id} className="lib-person">
                      <Avatar userId={p.id ?? p.user_id} name={p.full_name} color={p.avatar_color} size={26} />
                      <span className="grow truncate">{p.full_name}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="small muted">Nobody is in this department now.</p>}
            </section>
          ))}

          {data.audience !== 'EVERYONE' && !(data.people || []).length && !(data.departments || []).length && (
            <p className="small muted">Nobody is named on this space.</p>
          )}

          <p className="small muted">
            {data.audience === 'EVERYONE' || (data.people || []).length || (data.departments || []).length ? 'and super admins' : 'Super admins'}
            , who see every space ({Number(data.super_admins) || 0})
          </p>
        </div>
      )}
    </Modal>
  );
}
