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
