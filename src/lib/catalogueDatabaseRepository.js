// Read-only access to the products table for the catalogue check. Never writes.
import { isCanonicalUuid } from "./invoiceRepository.js";
import { readAllPages } from "./paginatedRead.js";

export const DATABASE_PRODUCT_COLUMNS = [
  "id", "company_id", "location_id", "supplier_id", "department_id", "name", "pack_size", "quantity", "unit_cost",
  "aliases", "active", "archived_at", "merged_into_product_id", "created_at", "updated_at",
  "supplier:suppliers(name)", "department:departments(name)",
].join(",");

function checkedScope(scope = {}) {
  if (!isCanonicalUuid(scope.companyId || "") || (scope.locationId && !isCanonicalUuid(scope.locationId))) {
    throw new Error("Reading the product database needs a verified company.");
  }
  return scope;
}

function scoped(query, scope) {
  const withCompany = query.eq("company_id", scope.companyId);
  return scope.locationId ? withCompany.or(`location_id.is.null,location_id.eq.${scope.locationId}`) : withCompany;
}

// Every product row of the company (active or not), count-checked. A failed or incomplete read
// rejects; callers keep what they had.
export async function loadDatabaseProducts(client, scope = {}) {
  checkedScope(scope);
  return readAllPages((head = false) => scoped(client.from("products").select(DATABASE_PRODUCT_COLUMNS, { count: "exact", head }), scope),
    { label: "products", pageSize: 500 });
}

// One active product of the company, or null when it is missing, inactive or another company's.
export async function loadDatabaseProduct(client, scope = {}, productId = "") {
  checkedScope(scope);
  if (!isCanonicalUuid(productId || "")) throw new Error("This product reference is not a database product.");
  const { data, error } = await scoped(client.from("products").select(DATABASE_PRODUCT_COLUMNS).eq("id", productId), scope)
    .eq("active", true)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.company_id !== scope.companyId || data.archived_at || data.merged_into_product_id) return null;
  return data;
}
