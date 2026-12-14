// Dedicated v2 draft slot. All cooperating writers use the same origin-wide lock.
export const nativeDraftKey = "pcbwb.native-four-layer.draft.v2";
const limit = 4 * 1024 * 1024;
export function createNativeDraftStore(storage, locks) {
  let base, pending = 0, blocked = true, tail = Promise.resolve();
  const read = () => storage().getItem(nativeDraftKey);
  function begin(raw) {
    if (pending) throw Error("Draft save pending");
    base = raw;
    blocked = raw === undefined;
  }
  function save(project) {
    if (blocked || typeof locks?.request !== "function") return Promise.reject(Error("Automatic draft storage unavailable; export JSON"));
    if (project?.schemaVersion !== 2 || project.board?.copperLayerCount !== 4) return Promise.reject(Error("Native schema version 2 required"));
    const raw = JSON.stringify(project);
    if (new TextEncoder().encode(raw).length > limit) return Promise.reject(Error("Draft exceeds 4 MiB"));
    pending++;
    const result = tail.then(async () => {
      if (blocked) throw Error("Draft save blocked; restore or export JSON");
      try {
        await locks.request(nativeDraftKey, {mode:"exclusive"}, () => {
          const target = storage();
          if (target.getItem(nativeDraftKey) !== base) throw Error("Draft changed in another tab; restore or export JSON");
          target.setItem(nativeDraftKey, raw);
          base = raw;
        });
      } catch (error) {
        blocked = true;
        throw error;
      }
    });
    tail = result.catch(() => {});
    return result.finally(() => {pending--});
  }
  return {read, begin, save, get pending(){return pending}};
}

// Named projects are independent from the single shared draft and the ordinary v1 slot.
export const nativeProjectsKey = "pcbwb.native-four-layer.projects.v1";
const validId = id => typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const validProject = p => p?.schemaVersion === 2 && p.board?.copperLayerCount === 4 &&
  typeof p.name === "string" && p.name.trim().length > 0 && p.name.length <= 100;
export function createNativeProjectStore(storage, locks) {
  return createNamedProjectStore(storage, locks, nativeProjectsKey, validProject);
}

// Separate namespace and schema; actual mixed geometry/evidence is revalidated by the caller.
export const mixedProjectsKey = "pcbwb.mixed-review.projects.v1";
const validMixedDocument = d => d?.format === "pcbwb-persistent-mixed-review" &&
  d.version === 1 && d.project?.schemaVersion === 3 && Array.isArray(d.evidence) &&
  typeof d.project.name === "string" && d.project.name.trim().length > 0 && d.project.name.length <= 100;
export function createMixedProjectStore(storage, locks) {
  return createNamedProjectStore(storage, locks, mixedProjectsKey, validMixedDocument);
}
function createNamedProjectStore(storage, locks, key, validProject) {
  function read() {
    const raw = storage().getItem(key);
    if (raw === null) return [];
    if (new TextEncoder().encode(raw).length > limit) throw Error("Project archive exceeds 4 MiB");
    const data = JSON.parse(raw);
    if (data?.version !== 1 || !Array.isArray(data.entries) || data.entries.length > 20)
      throw Error("Invalid project archive");
    const ids = new Set();
    for (const e of data.entries) {
      if (!validId(e?.id) || ids.has(e.id) || !Number.isSafeInteger(e.revision) ||
          e.revision < 1 || !validProject(e.project)) throw Error("Invalid project archive entry");
      ids.add(e.id);
    }
    return data.entries;
  }
  async function save(id, expectedRevision, project) {
    if (typeof locks?.request !== "function") throw Error("Project storage unavailable; export JSON");
    if (!validId(id) || !validProject(project) ||
        !(expectedRevision === null || (Number.isSafeInteger(expectedRevision) && expectedRevision > 0)))
      throw Error("Invalid project save");
    const snapshot = JSON.stringify(project);
    if (new TextEncoder().encode(snapshot).length > limit) throw Error("Project exceeds 4 MiB");
    return locks.request(key, {mode:"exclusive"}, () => {
      const entries = read(), index = entries.findIndex(e => e.id === id);
      const previous = entries[index];
      if ((previous?.revision ?? null) !== expectedRevision)
        throw Error("Project changed in another tab; reopen or save a copy");
      if (index < 0 && entries.length >= 20) throw Error("Project archive limit: 20");
      const revision = (expectedRevision ?? 0) + 1;
      if (!Number.isSafeInteger(revision)) throw Error("Project revision limit");
      const entry = {id, revision, project:JSON.parse(snapshot)};
      if (index < 0) entries.push(entry); else entries[index] = entry;
      const raw = JSON.stringify({version:1,entries});
      if (new TextEncoder().encode(raw).length > limit) throw Error("Project archive exceeds 4 MiB; export JSON");
      storage().setItem(key,raw);
      return {id,revision};
    });
  }
  // Delete only the exact revision reviewed/backed up by the caller.
  async function remove(id, expectedRevision) {
    if (typeof locks?.request !== "function") throw Error("Project storage unavailable; export JSON");
    if (!validId(id) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1)
      throw Error("Invalid project deletion");
    return locks.request(key, {mode:"exclusive"}, () => {
      const entries = read(), index = entries.findIndex(e => e.id === id);
      if (index < 0 || entries[index].revision !== expectedRevision)
        throw Error("Project changed in another tab; refresh and back up again");
      entries.splice(index,1);
      storage().setItem(key,JSON.stringify({version:1,entries}));
    });
  }
  return {read,save,remove};
}
