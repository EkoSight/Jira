import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client.js';

/**
 * "Give a task": the TaskDialog defaults for a person. The person and their
 * department always; the project when the page is filtered by one; the key
 * result when the page is filtered by a goal that has exactly one (with more
 * than one, the dialog leaves the choice to the person giving the task).
 */
export function useGiveDefaults({ projectId, objectiveId, okrOn }) {
  const [keyResult, setKeyResult] = useState(null);

  useEffect(() => {
    setKeyResult(null);
    if (!objectiveId || !okrOn) return undefined;
    let live = true;
    api.keyResults({ objective_id: objectiveId })
      .then((r) => {
        const open = (r.key_results || []).filter((k) => !k.is_archived);
        if (live) setKeyResult(open.length === 1 ? open[0] : null);
      })
      .catch(() => live && setKeyResult(null));
    return () => { live = false; };
  }, [objectiveId, okrOn]);

  return useCallback((person) => ({
    assignee_id: person.id,
    department_id: person.department_id || undefined,
    project_id: projectId ? Number(projectId) : undefined,
    key_result: keyResult || undefined,
  }), [projectId, keyResult]);
}
