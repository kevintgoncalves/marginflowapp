import assert from "node:assert/strict";
import test from "node:test";
import { applyProductMergeToSnapshot } from "./productMerge.js";
import {
  MERGE_WRITTEN_MODULES,
  isRevisionConflict,
  mergeWithConflictRetry,
  rebaseOnCloud,
  unsavedMergeModules,
} from "./productMergeRetry.js";

// Invented workspace: no customer data.
const keep = { id: "keep", companyId: "c1", name: "Orange Juice 1L", packSize: "1L", aliases: [], active: true };
const duplicate = { id: "dup", companyId: "c1", name: "Orange Juice", packSize: "1L", aliases: [], active: true };
const other = { id: "other", companyId: "c1", name: "Milk", packSize: "2L", aliases: [], active: true };

function snapshot(extra = {}) {
  return {
    products: [keep, duplicate],
    supplierProductMappings: [{ id: "m1", productId: "dup", supplierId: "s1" }],
    invoiceLineCorrections: [],
    invoices: [{ id: "i1", items: [{ id: "l1", matchedProductId: "dup", quantity: 1, unitCost: 2, lineTotal: 2 }] }],
    stocktakes: [],
    recipes: [],
    menus: [],
    wasteItems: [],
    ...extra,
  };
}
const fingerprintsOf = (value) => Object.fromEntries(MERGE_WRITTEN_MODULES.map((key) => [key, JSON.stringify(value[key])]));
const conflict = (key = "products") => new Error(`cloud_revision_conflict:${key}:expected_5:actual_6`);
const apply = (base) => applyProductMergeToSnapshot(base, { companyId: "c1", keepProductId: "keep", mergeProductIds: ["dup"] });

test("revision conflicts are recognised; other errors are not", () => {
  assert.equal(isRevisionConflict(conflict()), true);
  assert.equal(isRevisionConflict(new Error("Not authorised")), false);
  assert.equal(isRevisionConflict(null), false);
});

test("modules that differ from what was last saved count as unsaved", () => {
  const local = snapshot();
  assert.deepEqual(unsavedMergeModules(local, fingerprintsOf(local)), []);
  const edited = { ...local, recipes: [{ id: "r1", name: "New" }] };
  assert.deepEqual(unsavedMergeModules(edited, fingerprintsOf(local)), ["recipes"]);
});

test("rebase takes the cloud's written modules and keeps the rest of this browser's snapshot", () => {
  const local = snapshot();
  const cloud = snapshot({ products: [keep, duplicate, other], invoices: [] });
  const rebased = rebaseOnCloud(local, cloud);
  assert.deepEqual(rebased.products.map((row) => row.id), ["keep", "dup", "other"]);
  assert.equal(rebased.invoices, local.invoices);
});

test("no conflict: saved at the first try with this browser's revisions", async () => {
  const calls = [];
  const outcome = await mergeWithConflictRetry({
    snapshot: snapshot(), revisions: { products: 5 }, fingerprints: fingerprintsOf(snapshot()), apply,
    persist: async (merged, revisions) => { calls.push(revisions); return { module_revisions: { products: 6 } }; },
    reload: async () => assert.fail("must not reload"),
  });
  assert.equal(outcome.retries, 0);
  assert.deepEqual(calls, [{ products: 5 }]);
  assert.equal(outcome.merged.snapshot.products.find((row) => row.id === "dup").mergedIntoProductId, "keep");
});

test("conflict from a save elsewhere: reloads, merges on top of the newer cloud version and saves without an error", async () => {
  const local = snapshot();
  const cloud = snapshot({ products: [keep, duplicate, other], supplierProductMappings: [{ id: "m1", productId: "dup", supplierId: "s1" }, { id: "m2", productId: "other", supplierId: "s2" }] });
  const sent = [];
  const outcome = await mergeWithConflictRetry({
    snapshot: local, revisions: { products: 5, supplierProductMappings: 9 }, fingerprints: fingerprintsOf(local), apply,
    persist: async (merged, revisions) => {
      sent.push({ revisions, products: merged.snapshot.products.map((row) => row.id) });
      if (sent.length === 1) throw conflict("supplierProductMappings");
      return { module_revisions: { products: 7, supplierProductMappings: 11 } };
    },
    reload: async () => ({ snapshot: cloud, revisions: { products: 6, supplierProductMappings: 10 } }),
  });
  assert.equal(outcome.retries, 1);
  assert.deepEqual(sent[1].revisions, { products: 6, supplierProductMappings: 10 });
  // The other device's product and rule are kept, and the merge is applied on top of them.
  assert.deepEqual(sent[1].products, ["keep", "dup", "other"]);
  assert.deepEqual(outcome.merged.snapshot.supplierProductMappings.map((row) => [row.id, row.productId]), [["m1", "keep"], ["m2", "other"]]);
  // Invoices stay this browser's (the server relinks invoice lines itself).
  assert.equal(outcome.merged.snapshot.invoices[0].items[0].matchedProductId, "keep");
});

test("conflict while this browser has unsaved changes: stops, nothing is replaced", async () => {
  const saved = snapshot();
  const local = { ...saved, recipes: [{ id: "r1", name: "Unsaved recipe" }] };
  await assert.rejects(
    mergeWithConflictRetry({
      snapshot: local, revisions: {}, fingerprints: fingerprintsOf(saved), apply,
      persist: async () => { throw conflict(); },
      reload: async () => assert.fail("must not reload over unsaved work"),
    }),
    (error) => error.code === "unsaved_changes" && /not saved yet/.test(error.message) && !/cloud_revision_conflict/.test(error.message),
  );
});

test("conflict every time: gives up after three tries with a plain message", async () => {
  let tries = 0;
  await assert.rejects(
    mergeWithConflictRetry({
      snapshot: snapshot(), revisions: {}, fingerprints: fingerprintsOf(snapshot()), apply,
      persist: async () => { tries += 1; throw conflict(); },
      reload: async () => ({ snapshot: snapshot(), revisions: { products: tries + 5 } }),
    }),
    (error) => error.code === "still_changing" && /Nothing was merged/.test(error.message),
  );
  assert.equal(tries, 3);
});

test("other errors are passed on unchanged and are not retried", async () => {
  let tries = 0;
  await assert.rejects(
    mergeWithConflictRetry({
      snapshot: snapshot(), revisions: {}, fingerprints: fingerprintsOf(snapshot()), apply,
      persist: async () => { tries += 1; throw new Error("Not authorised"); },
      reload: async () => assert.fail("must not reload"),
    }),
    /Not authorised/,
  );
  assert.equal(tries, 1);
});

test("a product already merged on the other device: the error from the merge itself is shown", async () => {
  const cloud = snapshot({ products: [keep, { ...duplicate, active: false, mergedIntoProductId: "keep" }] });
  let tries = 0;
  await assert.rejects(mergeWithConflictRetry({
    snapshot: snapshot(), revisions: {}, fingerprints: fingerprintsOf(snapshot()), apply,
    persist: async () => { tries += 1; throw conflict(); },
    reload: async () => ({ snapshot: cloud, revisions: { products: 6 } }),
  }));
  assert.equal(tries, 1);
});
