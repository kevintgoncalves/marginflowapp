// The app's product catalogue (cloud snapshot module "products") and the products table can drift
// apart: an invoice save writes its new product to the table, and the catalogue is saved separately
// afterwards. If that second save is lost, the product exists only in the database, invoice lines
// and supplier learning point at it, and the app cannot find or select it.
//
// These helpers compare the two and add database-only products to the catalogue. They only ever
// append: nothing in the catalogue is changed, archived or removed, and the database is not written.
import { numberValue } from "./numberUtils.js";
import { findProductDuplicateCandidates } from "./productMatching.js";

const text = (value) => String(value ?? "").trim();

function rowIsActive(row = {}) {
  return row.active !== false && !row.archived_at && !row.merged_into_product_id;
}

function productIsActive(product = {}) {
  return product.active !== false && !product.archivedAt && !product.mergedIntoProductId;
}

function relationName(value) {
  if (Array.isArray(value)) return text(value[0]?.name);
  return text(value?.name);
}

// A catalogue product built from a products table row (with supplier and department names joined).
export function productFromDatabaseRow(row = {}, { now = new Date().toISOString() } = {}) {
  const name = text(row.name);
  return {
    id: row.id,
    name,
    productName: name,
    supplier: relationName(row.supplier),
    supplierId: row.supplier_id || "",
    department: relationName(row.department),
    departmentId: row.department_id || "",
    departmentSplits: [],
    packSize: text(row.pack_size),
    quantity: numberValue(row.quantity, 1) || 1,
    unitCost: numberValue(row.unit_cost, 0),
    aliases: Array.isArray(row.aliases) ? row.aliases.filter((alias) => text(alias)) : [],
    active: true,
    companyId: row.company_id || "",
    // No invented price history: the next invoice adds real entries.
    priceHistory: [],
    supplierPrices: [],
    supplierFormats: [],
    relationalId: row.id,
    persistenceSource: "relational",
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || "",
    restoredFromDatabaseAt: now,
  };
}

// { databaseOnly: rows, catalogueOnly: products, stateDiffers: rows } for one company.
export function compareCatalogueWithDatabase(catalogue = [], rows = []) {
  const byId = new Map(catalogue.filter((product) => product?.id).map((product) => [String(product.id), product]));
  const rowIds = new Set(rows.map((row) => String(row.id)));
  const databaseOnly = [];
  const stateDiffers = [];
  rows.forEach((row) => {
    if (!rowIsActive(row)) return;
    const product = byId.get(String(row.id));
    if (!product) databaseOnly.push(row);
    else if (!productIsActive(product)) stateDiffers.push(row);
  });
  const catalogueOnly = catalogue.filter((product) => product?.id && productIsActive(product) && !rowIds.has(String(product.id)));
  const byName = (left, right) => text(left.name).localeCompare(text(right.name));
  return {
    databaseOnly: databaseOnly.sort(byName),
    catalogueOnly: [...catalogueOnly].sort(byName),
    stateDiffers: stateDiffers.sort(byName),
  };
}

// The catalogue with the database-only products appended (all of them, or only `ids`).
export function addDatabaseProductsToCatalogue(catalogue = [], rows = [], { ids = null, now = new Date().toISOString() } = {}) {
  const wanted = ids ? new Set(ids.map(String)) : null;
  const { databaseOnly } = compareCatalogueWithDatabase(catalogue, rows);
  const additions = databaseOnly
    .filter((row) => !wanted || wanted.has(String(row.id)))
    .map((row) => productFromDatabaseRow(row, { now }));
  return { products: [...catalogue, ...additions], added: additions.map((product) => product.id) };
}

// "Use existing product": the product from the catalogue, or else read from the database with
// loadRow(productId). { product, fromDatabase, error } — never throws; error is a message to show.
export async function productForExistingChoice(catalogue = [], productId = "", loadRow = async () => null, { now = new Date().toISOString() } = {}) {
  const known = catalogue.find((product) => product?.id === productId);
  if (known) return { product: known, fromDatabase: false, error: "" };
  try {
    const row = await loadRow(productId);
    if (!row) {
      return { product: null, fromDatabase: false, error: "This product is not in the catalogue or the database (it may have been archived or merged). The line was not changed; choose another product." };
    }
    return { product: productFromDatabaseRow(row, { now }), fromDatabase: true, error: "" };
  } catch (error) {
    return { product: null, fromDatabase: false, error: `Could not load this product from the database (${error?.message || "unknown error"}). The line was not changed.` };
  }
}

// After an invoice save: the lines whose product the server stored under another id than the one
// the app sent (the app's id was not in the products table, and the server matched the line by
// supplier and name to the product it already had). [{ lineId, requestedProductId, productId }].
export function productIdChangesFromStoredLines(sentLines = [], storedRows = []) {
  const storedById = new Map(storedRows.filter((row) => row?.id).map((row) => [String(row.id), text(row.product_id)]));
  const changes = [];
  sentLines.forEach((line) => {
    const requestedProductId = text(line?.matchedProductId || line?.productId);
    const productId = storedById.get(String(line?.id || ""));
    if (requestedProductId && productId && requestedProductId !== productId) {
      changes.push({ lineId: String(line.id), requestedProductId, productId });
    }
  });
  return changes;
}

function entryKey(entry = {}) {
  return text(entry.lineId) || JSON.stringify(entry);
}

function appendMissing(current = [], extra = []) {
  const keys = new Set((current || []).map(entryKey));
  return [...(current || []), ...(extra || []).filter((entry) => !keys.has(entryKey(entry)))];
}

// The catalogue adopting the server's product ids from productIdChangesFromStoredLines. The app
// product is never removed: it is kept, inactive, pointing to the server's product
// (mergedIntoProductId, as a product merge does), so recipes and older references still resolve.
// The server's product gets the app product's details when the catalogue did not have it, or its
// missing price entries and aliases when it did. Returns { products, adopted: [{ from, to }] }.
export function adoptServerProductIds(catalogue = [], changes = [], { now = new Date().toISOString() } = {}) {
  let products = [...catalogue];
  const adopted = [];
  const seen = new Set();
  (changes || []).forEach(({ requestedProductId: from, productId: to } = {}) => {
    if (!from || !to || from === to || seen.has(`${from}>${to}`)) return;
    seen.add(`${from}>${to}`);
    const source = products.find((product) => product?.id === from);
    if (!source || source.mergedIntoProductId === to) return;
    const target = products.find((product) => product?.id === to);
    if (target && (target.mergedIntoProductId || target.active === false)) return;
    const merged = target
      ? {
        ...target,
        aliases: [...new Set([...(target.aliases || []), ...(source.aliases || [])])],
        priceHistory: appendMissing(target.priceHistory, source.priceHistory),
        supplierPrices: appendMissing(target.supplierPrices, source.supplierPrices),
        supplierFormats: appendMissing(target.supplierFormats, source.supplierFormats),
        legacyIds: [...new Set([...(target.legacyIds || []), from])],
      }
      : {
        ...source,
        id: to,
        relationalId: to,
        persistenceSource: "relational",
        active: true,
        legacyIds: [...new Set([...(source.legacyIds || []), from])],
        adoptedFromAppProductAt: now,
      };
    const retired = {
      ...source,
      active: false,
      archivedAt: source.archivedAt || now,
      mergedAt: now,
      mergedIntoProductId: to,
      mergeMetadata: { ...(source.mergeMetadata || {}), canonicalProductId: to, mergedAt: now, reason: "server_product_id" },
    };
    products = products.map((product) => (product?.id === from ? retired : product?.id === to ? merged : product));
    if (!target) products.push(merged);
    adopted.push({ from, to });
  });
  return { products: adopted.length ? products : catalogue, adopted };
}

// "Link to existing": active catalogue products whose name is like the database product, best
// first. Only suggestions: any other catalogue product can still be chosen.
export function existingProductChoices(catalogue = [], row = {}, { limit = 5, threshold = 0.45 } = {}) {
  const active = catalogue.filter((product) => product?.id && productIsActive(product) && String(product.id) !== String(row.id));
  return findProductDuplicateCandidates(active, productFromDatabaseRow(row), { threshold })
    .slice(0, limit)
    .map((entry) => entry.product);
}

// The snapshot with the database product appended to the catalogue (when it is not there yet),
// so it can be merged into the chosen product in the same save.
export function linkedDatabaseProductSnapshot(snapshot = {}, row = {}, { now = new Date().toISOString() } = {}) {
  return { ...snapshot, products: addDatabaseProductsToCatalogue(snapshot.products || [], [row], { ids: [row.id], now }).products };
}
