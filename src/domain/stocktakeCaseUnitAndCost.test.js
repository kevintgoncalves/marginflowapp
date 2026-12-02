import test from "node:test";
import assert from "node:assert/strict";
import { multipackPriceBasis, stocktakeLineUnitIssue } from "./stocktakeCountUnit.js";
import { productCreationFormFromSeed, stocktakeEntryFromProduct } from "./stocktakeImport.js";
import { parseFreeStocktakeImport, productPackContent } from "./stocktakeFreeImport.js";

// Synthetic products only.
const tins = { id: "p-tins", name: "Test Tomatoes Tin", packSize: "24 x 400g", unit: "case", unitCost: 24, supplier: "Test Wholesale", department: "Kitchen" };

test("b) a product whose unit is a case is priced per case: no case-or-item question", () => {
  assert.deepEqual(multipackPriceBasis(tins), { basis: "case", source: "unit" });
  for (const unit of ["Case", "box", "BX", "crate", "tray", "outer", "cs"]) {
    assert.equal(multipackPriceBasis({ ...tins, unit }).basis, "case", unit);
  }
  const line = stocktakeEntryFromProduct(tins, 2, { source: "live" });
  assert.equal(line.priceBasis, "case");
  assert.equal(line.countUnit, "case");
  assert.equal(line.stockValue, 48);
  assert.equal(stocktakeLineUnitIssue(line), null);
  const content = productPackContent(tins);
  assert.equal(content.basis, "case");
  assert.equal(content.basisPending, undefined);
});

test("b) without a case unit the question is still asked, as before", () => {
  for (const unit of ["", "kg", "each", "item", "tin"]) {
    assert.equal(multipackPriceBasis({ ...tins, unit }).basis, "", unit || "(empty)");
    assert.equal(productPackContent({ ...tins, unit }).basisPending, true, unit || "(empty)");
  }
});

test("b) the free import counts cases of such a product at the case price", () => {
  const result = parseFreeStocktakeImport([["Product", "Qty", "Unit"], ["Test Tomatoes Tin", "2", "case"]], { products: [tins], department: "Kitchen", date: "2026-12-02" });
  const row = result.reviewRows[0];
  assert.equal(row.basisPending, false);
  assert.equal(row.packs, 2);
  assert.equal(row.value, 48);
});

test("c) Create product starts with the unit and cost of the import row", () => {
  // Template import row.
  assert.deepEqual(
    productCreationFormFromSeed({ id: "r1", productName: "Test Flour 16kg", unit: "sack", packSize: "16kg", sourceUnitCost: "12.50" }, { supplier: "Test Wholesale", department: "Kitchen" }),
    { name: "Test Flour 16kg", supplier: "Test Wholesale", unit: "sack", packSize: "16kg", quantity: 1, unitCost: 12.5, department: "Kitchen", aliases: "" },
  );
  // Free import row: unit text and a cost in pounds.
  const form = productCreationFormFromSeed({ id: "r2", productName: "Test Tomatoes Tin", unitText: "case", sourceUnitCost: "£24" }, { supplier: "Test Wholesale", department: "Kitchen" });
  assert.equal(form.unit, "case");
  assert.equal(form.unitCost, 24);
  // No cost or an unreadable one: 0, as before.
  assert.equal(productCreationFormFromSeed({ productName: "X" }, {}).unitCost, 0);
  assert.equal(productCreationFormFromSeed({ productName: "X", sourceUnitCost: "n/a" }, {}).unitCost, 0);
  assert.equal(productCreationFormFromSeed({ productName: "X", sourceUnitCost: "12,50" }, {}).unitCost, 12.5);
  assert.equal(productCreationFormFromSeed({ productName: "X", sourceUnitCost: "1,250.00" }, {}).unitCost, 1250);
  assert.equal(productCreationFormFromSeed({ productName: "X", sourceUnitCost: 7 }, {}).unitCost, 7);
});

test("c) the free import reads a Cost column when there is one", () => {
  const result = parseFreeStocktakeImport([["Product", "Qty", "Unit", "Unit cost"], ["Unknown Test Item", "3", "case", "24.00"]], { products: [], department: "Kitchen", date: "2026-12-02" });
  assert.equal(result.reviewRows[0].sourceUnitCost, 24);
  const without = parseFreeStocktakeImport([["Product", "Qty", "Unit"], ["Unknown Test Item", "3", "case"]], { products: [], department: "Kitchen", date: "2026-12-02" });
  assert.equal(without.reviewRows[0].sourceUnitCost, undefined);
});
