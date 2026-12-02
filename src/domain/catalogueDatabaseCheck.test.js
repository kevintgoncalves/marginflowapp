import test from "node:test";
import assert from "node:assert/strict";
import {
  addDatabaseProductsToCatalogue,
  compareCatalogueWithDatabase,
  productFromDatabaseRow,
} from "./catalogueDatabaseCheck.js";
import { loadDatabaseProduct, loadDatabaseProducts } from "../lib/catalogueDatabaseRepository.js";

// Synthetic data only.
const company = "00000000-0000-4000-8000-0000000000c1";
const scope = { companyId: company, locationId: "" };
const row = (id, name, extra = {}) => ({
  id, company_id: company, location_id: null, supplier_id: "00000000-0000-4000-8000-0000000000s1".replace("s", "a"),
  department_id: "00000000-0000-4000-8000-0000000000d1", name, pack_size: "2kg", quantity: 1, unit_cost: 12.5,
  aliases: ["COD FILLET 2KG"], active: true, archived_at: null, merged_into_product_id: null,
  created_at: "2026-11-28T10:00:00Z", updated_at: "2026-11-28T10:00:00Z",
  supplier: { name: "Test Seafood" }, department: { name: "Kitchen Made" }, ...extra,
});
const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;

test("a database row becomes a catalogue product with its supplier, department, pack and price", () => {
  const product = productFromDatabaseRow(row(id(1), "Fish, Cod Fillet"), { now: "2026-11-29T09:00:00Z" });
  assert.equal(product.id, id(1));
  assert.equal(product.name, "Fish, Cod Fillet");
  assert.equal(product.productName, "Fish, Cod Fillet");
  assert.equal(product.supplier, "Test Seafood");
  assert.equal(product.department, "Kitchen Made");
  assert.equal(product.packSize, "2kg");
  assert.equal(product.unitCost, 12.5);
  assert.deepEqual(product.aliases, ["COD FILLET 2KG"]);
  assert.equal(product.active, true);
  assert.equal(product.relationalId, id(1));
  assert.equal(product.restoredFromDatabaseAt, "2026-11-29T09:00:00Z");
  assert.deepEqual(product.priceHistory, []);
});

test("compare lists database-only, catalogue-only and different-state products", () => {
  const catalogue = [
    { id: id(1), name: "In both" },
    { id: id(2), name: "Archived in the app", active: false, archivedAt: "2026-10-01" },
    { id: id(3), name: "Only in the app" },
    { id: id(4), name: "Merged in the app", mergedIntoProductId: id(1) },
  ];
  const rows = [
    row(id(1), "In both"),
    row(id(2), "Archived in the app"),
    row(id(5), "Only in the database"),
    row(id(6), "Inactive in the database", { active: false }),
    row(id(7), "Merged in the database", { merged_into_product_id: id(1) }),
  ];
  const result = compareCatalogueWithDatabase(catalogue, rows);
  assert.deepEqual(result.databaseOnly.map((entry) => entry.id), [id(5)]);
  assert.deepEqual(result.catalogueOnly.map((entry) => entry.id), [id(3)]);
  assert.deepEqual(result.stateDiffers.map((entry) => entry.id), [id(2)]);
});

test("adding database products only appends missing ones and never changes or removes existing ones", () => {
  const catalogue = [{ id: id(1), name: "Kept as it is", unitCost: 1 }, { id: id(2), name: "Archived", active: false }];
  const before = JSON.stringify(catalogue);
  const rows = [row(id(1), "Different name in database"), row(id(2), "Archived"), row(id(5), "New from database")];
  const result = addDatabaseProductsToCatalogue(catalogue, rows, { now: "2026-11-29T09:00:00Z" });
  assert.equal(JSON.stringify(catalogue), before);
  assert.deepEqual(result.added, [id(5)]);
  assert.equal(result.products.length, 3);
  assert.deepEqual(result.products.slice(0, 2), catalogue);
  assert.equal(result.products[2].name, "New from database");
  // Running it again adds nothing.
  assert.deepEqual(addDatabaseProductsToCatalogue(result.products, rows).added, []);
});

test("only the chosen ids are added when a selection is given", () => {
  const rows = [row(id(5), "A"), row(id(6), "B")];
  const result = addDatabaseProductsToCatalogue([], rows, { ids: [id(6)] });
  assert.deepEqual(result.added, [id(6)]);
});

// ---------- repository with a fake Supabase client ----------

function fakeClient(tableRows, { failAt = null } = {}) {
  const calls = [];
  const client = {
    calls,
    from(table) {
      const state = { table, filters: [], range: null, head: false, single: false };
      const query = {
        select(columns, options = {}) { state.columns = columns; state.head = Boolean(options.head); return query; },
        eq(column, value) { state.filters.push(["eq", column, value]); return query; },
        or(text) { state.filters.push(["or", text]); return query; },
        order() { return query; },
        range(start, end) { state.range = [start, end]; return query; },
        maybeSingle() { state.single = true; return query; },
        then(resolve, reject) {
          calls.push(state);
          if (failAt !== null && calls.length === failAt) return Promise.resolve({ data: null, error: new Error("network down"), count: null }).then(resolve, reject);
          let rows = tableRows.filter((candidate) => state.filters.every(([kind, column, value]) => kind !== "eq" || String(candidate[column]) === String(value)));
          if (state.single) return Promise.resolve({ data: rows[0] || null, error: null }).then(resolve, reject);
          const count = rows.length;
          if (state.head) return Promise.resolve({ data: null, error: null, count }).then(resolve, reject);
          if (state.range) rows = rows.slice(state.range[0], state.range[1] + 1);
          return Promise.resolve({ data: rows, error: null, count }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  return client;
}

test("loading all products reads every page of the company and checks the count", async () => {
  const many = Array.from({ length: 1203 }, (_, index) => row(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, `P${index}`));
  const other = row(id(9), "Other company", { company_id: "00000000-0000-4000-8000-0000000000c2" });
  const client = fakeClient([...many, other]);
  const rows = await loadDatabaseProducts(client, scope);
  assert.equal(rows.length, 1203);
  assert.ok(client.calls.every((call) => call.table === "products" && call.filters.some(([kind, column, value]) => kind === "eq" && column === "company_id" && value === company)));
});

test("a failed read rejects instead of returning an empty list", async () => {
  const client = fakeClient([row(id(1), "A")], { failAt: 1 });
  await assert.rejects(() => loadDatabaseProducts(client, scope), /network down/);
});

test("a product read by id must be active and in the company", async () => {
  const client = fakeClient([row(id(1), "Active"), row(id(2), "Inactive", { active: false }), row(id(3), "Other", { company_id: "00000000-0000-4000-8000-0000000000c2" })]);
  assert.equal((await loadDatabaseProduct(client, scope, id(1))).name, "Active");
  assert.equal(await loadDatabaseProduct(client, scope, id(2)), null);
  assert.equal(await loadDatabaseProduct(client, scope, id(3)), null);
  await assert.rejects(() => loadDatabaseProduct(client, scope, "not-a-uuid"), /product/i);
});

test("the repository refuses to read without a valid company", async () => {
  await assert.rejects(() => loadDatabaseProducts(fakeClient([]), { companyId: "" }), /company/i);
});

// ---------- "Use existing product" for a product missing from the catalogue ----------
import { productForExistingChoice } from "./catalogueDatabaseCheck.js";

test("a product in the catalogue is used without reading the database", async () => {
  let reads = 0;
  const result = await productForExistingChoice([{ id: id(1), name: "Carrots" }], id(1), async () => { reads += 1; return null; });
  assert.equal(result.product.name, "Carrots");
  assert.equal(result.fromDatabase, false);
  assert.equal(reads, 0);
});

test("a product only in the database is loaded and marked to add to the catalogue", async () => {
  const result = await productForExistingChoice([], id(5), async (productId) => row(productId, "Fish, Cod Fillet"));
  assert.equal(result.product.id, id(5));
  assert.equal(result.product.name, "Fish, Cod Fillet");
  assert.equal(result.fromDatabase, true);
  assert.equal(result.error, "");
});

test("a product missing everywhere, or a failed read, gives a message and no product", async () => {
  const missing = await productForExistingChoice([], id(5), async () => null);
  assert.equal(missing.product, null);
  assert.match(missing.error, /not in the catalogue or the database/);
  const failed = await productForExistingChoice([], id(5), async () => { throw new Error("network down"); });
  assert.equal(failed.product, null);
  assert.match(failed.error, /network down.*not changed/);
});

// ---------- "Link to existing": a database-only product merged into a catalogue product ----------
import { existingProductChoices, linkedDatabaseProductSnapshot } from "./catalogueDatabaseCheck.js";

test("link: catalogue products most like the database product are offered first, active ones only", () => {
  const catalogue = [
    { id: id(1), name: "Chestnut Mushrooms", packSize: "2.5kg", active: true },
    { id: id(2), name: "Button Mushrooms", packSize: "2.5kg", active: true },
    { id: id(3), name: "Chestnut Mushroom old", packSize: "2.5kg", active: false, mergedIntoProductId: id(1) },
    { id: id(4), name: "Milk", packSize: "2L", active: true },
  ];
  const choices = existingProductChoices(catalogue, row(id(9), "Chestnut Mushroom", { pack_size: "2.5kg" }));
  assert.equal(choices[0].id, id(1));
  assert.ok(!choices.some((product) => product.id === id(3)));
  assert.ok(!choices.some((product) => product.id === id(4)));
});

test("link: the database product is added to the snapshot once, then merged like any duplicate", () => {
  const snapshot = { products: [{ id: id(1), name: "Chestnut Mushrooms", active: true }], supplierProductMappings: [] };
  const databaseRow = row(id(9), "Chestnut Mushroom");
  const once = linkedDatabaseProductSnapshot(snapshot, databaseRow, { now: "2026-12-02T00:00:00Z" });
  assert.deepEqual(once.products.map((product) => product.id), [id(1), id(9)]);
  assert.equal(once.supplierProductMappings, snapshot.supplierProductMappings);
  // Again on a snapshot that already has it (e.g. after reading the cloud again): not duplicated.
  assert.equal(linkedDatabaseProductSnapshot(once, databaseRow).products.length, 2);
});
