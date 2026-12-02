// What the Merge duplicates window shows for each product (supplier and latest price) and the
// plain message after a merge. Display only: nothing here changes data.

const money = (value) => `£${Number(value).toFixed(2)}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (iso) => {
  const [year, month, day] = String(iso || "").slice(0, 10).split("-").map(Number);
  return year && month && day ? `${day} ${MONTHS[month - 1]} ${year}` : "";
};
const positive = (value) => Number.isFinite(Number(value)) && Number(value) > 0 && value !== null && value !== "";

// row: a product, ideally with the price comparison (comparison.articles) from the invoices.
export function productPriceFacts(row = {}) {
  const dated = (row.comparison?.articles || [])
    .filter((item) => item?.date && positive(item.packPrice ?? item.netPackPrice))
    .sort((left, right) => String(right.date).localeCompare(String(left.date)));
  const latest = dated[0];
  if (latest) {
    return {
      supplier: latest.supplier || row.supplier || "",
      price: Number(latest.packPrice ?? latest.netPackPrice),
      per: latest.pack || latest.billingUnit || "",
      date: String(latest.date).slice(0, 10),
      source: "invoice",
    };
  }
  return {
    supplier: row.supplier || "",
    price: positive(row.unitCost) ? Number(row.unitCost) : null,
    per: row.packSize || "",
    date: "",
    source: "catalogue",
  };
}

export function priceFactsLabel(facts = {}) {
  const supplier = facts.supplier || "No supplier";
  if (facts.price === null || facts.price === undefined) return `${supplier} · no price yet`;
  const price = `${money(facts.price)}${facts.per ? ` per ${facts.per}` : ""}`;
  return `${supplier} · ${price} · ${facts.source === "invoice" ? shortDate(facts.date) : "catalogue price"}`;
}

const USAGE_LABELS = [
  ["invoiceLines", "invoice line", "invoice lines"],
  ["supplierMappings", "supplier rule", "supplier rules"],
  ["stocktakeLines", "stocktake line", "stocktake lines"],
  ["recipeIngredients", "recipe ingredient", "recipe ingredients"],
  ["menuComponents", "menu component", "menu components"],
  ["wasteEntries", "waste record", "waste records"],
];

// keep: product kept; merged: products archived into it; usageByProduct from analyzeProductMerge.
// aliasesAdded: names that became aliases of the kept product (analysis.aliasesToAdd).
export function mergeSummaryMessage({ keep = {}, merged = [], usageByProduct = {}, aliasesAdded = [] } = {}) {
  const names = merged.map((product) => `“${product.name}”`).join(", ");
  const counts = USAGE_LABELS
    .map(([key, one, many]) => {
      const total = merged.reduce((sum, product) => sum + Number(usageByProduct[product.id]?.[key] || 0), 0);
      return total ? `${total} ${total === 1 ? one : many}` : "";
    })
    .filter(Boolean);
  const moved = counts.length ? `Moved to “${keep.name}”: ${counts.join(", ")}.` : `Nothing else used ${merged.length === 1 ? "it" : "them"}.`;
  const aliases = aliasesAdded.length ? ` Invoices with ${aliasesAdded.map((name) => `“${name}”`).join(", ")} now match “${keep.name}”.` : "";
  return `Merged ${names} into “${keep.name}”. ${moved}${aliases}`;
}
