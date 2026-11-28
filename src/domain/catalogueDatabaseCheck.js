// The app's product catalogue (cloud snapshot module "products") and the products table can drift
// apart: an invoice save writes its new product to the table, and the catalogue is saved separately
// afterwards. If that second save is lost, the product exists only in the database, invoice lines
// and supplier learning point at it, and the app cannot find or select it.
//
// These helpers compare the two and add database-only products to the catalogue. They only ever
// append: nothing in the catalogue is changed, archived or removed, and the database is not written.
import { numberValue } from "./numberUtils.js";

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
