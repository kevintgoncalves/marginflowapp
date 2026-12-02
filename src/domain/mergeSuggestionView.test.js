import assert from "node:assert/strict";
import test from "node:test";
import { mergeSummaryMessage, productPriceFacts, priceFactsLabel } from "./mergeSuggestionView.js";

// Invented products and prices: no customer data.
const article = (extra) => ({ supplier: "Fresh Veg Ltd", date: "2026-11-20", packPrice: 12.5, netPackPrice: 12.5, pack: "2.5kg", billingUnit: "case", ...extra });

test("price: the article on the most recent invoice wins", () => {
  const row = { id: "p1", supplier: "Old Supplier", unitCost: 3, comparison: { articles: [article({ date: "2026-10-01", packPrice: 11 }), article({ supplier: "Veg Direct", date: "2026-11-28", packPrice: 13.2, pack: "2.5kg" }), article({ date: "", packPrice: null })] } };
  const facts = productPriceFacts(row);
  assert.deepEqual(facts, { supplier: "Veg Direct", price: 13.2, per: "2.5kg", date: "2026-11-28", source: "invoice" });
  assert.equal(priceFactsLabel(facts), "Veg Direct · £13.20 per 2.5kg · 28 Nov 2026");
});

test("price: without invoices the catalogue supplier and cost are shown", () => {
  const facts = productPriceFacts({ id: "p1", supplier: "Fresh Veg Ltd", unitCost: 4.1, packSize: "1kg", comparison: { articles: [] } });
  assert.deepEqual(facts, { supplier: "Fresh Veg Ltd", price: 4.1, per: "1kg", date: "", source: "catalogue" });
  assert.equal(priceFactsLabel(facts), "Fresh Veg Ltd · £4.10 per 1kg · catalogue price");
});

test("price: nothing known", () => {
  const facts = productPriceFacts({ id: "p1" });
  assert.equal(priceFactsLabel(facts), "No supplier · no price yet");
});

test("summary: names what was merged into what, and only the counts that moved", () => {
  const message = mergeSummaryMessage({
    keep: { id: "k", name: "Chestnut Mushrooms" },
    merged: [{ id: "d", name: "Chestnut Mushroom" }],
    usageByProduct: { k: { invoiceLines: 40 }, d: { invoiceLines: 12, supplierMappings: 3, stocktakeLines: 1, recipeIngredients: 0, menuComponents: 0, wasteEntries: 0 } },
    aliasesAdded: ["Chestnut Mushroom"],
  });
  assert.equal(message, "Merged “Chestnut Mushroom” into “Chestnut Mushrooms”. Moved to “Chestnut Mushrooms”: 12 invoice lines, 3 supplier rules, 1 stocktake line. Invoices with “Chestnut Mushroom” now match “Chestnut Mushrooms”.");
});

test("summary: nothing to move", () => {
  const message = mergeSummaryMessage({ keep: { id: "k", name: "A" }, merged: [{ id: "d", name: "B" }, { id: "e", name: "C" }], usageByProduct: {} });
  assert.equal(message, "Merged “B”, “C” into “A”. Nothing else used them.");
});
