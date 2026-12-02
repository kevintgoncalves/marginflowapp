// Product merge after a cloud revision conflict.
//
// The merge writes whole snapshot modules and is refused when the cloud moved on since this
// browser last read or saved them (usually this browser's own automatic save, or another
// device). Then the cloud version is read again and the merge is applied on top of it, so the
// newer cloud work is kept, and saved again. This is only done when this browser has nothing
// unsaved in those modules; otherwise it stops and nothing is replaced.

// Snapshot modules the merge writes. Invoices are not written (the server relinks invoice lines).
export const MERGE_WRITTEN_MODULES = Object.freeze([
  "products",
  "supplierProductMappings",
  "invoiceLineCorrections",
  "stocktakes",
  "recipes",
  "menus",
  "wasteItems",
]);

export const isRevisionConflict = (error) => /cloud_revision_conflict/i.test(String(error?.message || ""));

// fingerprints: JSON of each module as last loaded from or saved to the cloud.
export function unsavedMergeModules(snapshot = {}, fingerprints = {}) {
  return MERGE_WRITTEN_MODULES.filter((key) => JSON.stringify(snapshot[key] ?? []) !== (fingerprints[key] ?? JSON.stringify([])));
}

export function rebaseOnCloud(local = {}, cloud = {}) {
  const next = { ...local };
  MERGE_WRITTEN_MODULES.forEach((key) => { if (Array.isArray(cloud[key])) next[key] = cloud[key]; });
  return next;
}

function mergeError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  error.cause = cause;
  return error;
}

// apply(snapshot) -> { snapshot, analysis } (throws when the merge is not possible);
// persist(merged, revisions) -> server result; reload() -> { snapshot, revisions } from the cloud.
export async function mergeWithConflictRetry({ snapshot, revisions = {}, fingerprints = {}, apply, persist, reload, maxAttempts = 3 }) {
  let base = snapshot;
  let expected = { ...revisions };
  for (let attempt = 1; ; attempt += 1) {
    const merged = apply(base);
    try {
      const result = await persist(merged, expected);
      return { merged, result, retries: attempt - 1, base };
    } catch (error) {
      if (!isRevisionConflict(error)) throw error;
      if (attempt === 1) {
        const unsaved = unsavedMergeModules(snapshot, fingerprints);
        if (unsaved.length) {
          throw mergeError("unsaved_changes", `Nothing was merged: this browser has changes not saved yet (${unsaved.join(", ")}) and the cloud was changed elsewhere meanwhile. Wait until the status shows synced, then merge again.`, error);
        }
      }
      if (attempt >= maxAttempts) {
        throw mergeError("still_changing", "Nothing was merged: the products kept changing in the cloud while merging (another open MarginFlow tab or device). Reload the page and merge again.", error);
      }
      const fresh = await reload();
      base = rebaseOnCloud(base, fresh.snapshot);
      expected = { ...expected, ...fresh.revisions };
    }
  }
}
