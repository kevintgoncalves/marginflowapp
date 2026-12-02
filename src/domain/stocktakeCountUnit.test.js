import test from "node:test";
import assert from "node:assert/strict";
import {
  COUNT_UNIT_ISSUES,
  applyCountUnit,
  applyPriceBasis,
  multipackPriceBasis,
  stocktakeCountUnitOptions,
  stocktakeLineUnitIssue,
  stocktakeLinesNeedingUnit,
  stocktakeRecountBasis,
} from "./stocktakeCountUnit.js";
import { applyStocktakeEntries, confirmedStocktakeImportEntries, stocktakeEntryFromProduct, stocktakeTemplateRows } from "./stocktakeImport.js";

// Synthetic products only.
const applewood = { id: "p-apple", name: "Vegan Applewood", packSize: "x200G", unit: "kg", unitCost: 3.02, supplier: "Test Foods" };
const barley = { id: "p-barley", name: "Pearl Barley", packSize: "x3KG", unit: "", unitCost: 3.77 };
const beef = { id: "p-beef", name: "Beef Mince", packSize: "PER KG", unit: "kg", unitCost: 9.5 };
const caseCheese = { id: "p-case", name: "Applewood Sliced", packSize: "8x750G", unit: "kg", unitCost: 8.74 };
const lemons = { id: "p-lemon", name: "Lemons", packSize: "Box", unit: "box", unitCost: 18 };
const mystery = { id: "p-mystery", name: "Mystery item", packSize: "", unit: "", unitCost: 4 };

test("a 200 g pack is counted in packs by default, with kg as a converted option", () => {
  const result = stocktakeCountUnitOptions(applewood);
  assert.equal(result.needsChoice, false);
  assert.equal(result.defaultCountUnit, "pack");
  assert.deepEqual(result.options.map((option) => [option.countUnit, option.label, option.factor]), [
    ["pack", "pack (200 g)", 1],
    ["kg", "kg", 0.2],
  ]);
});

test("a 3 kg bag without unit gets a pack unit instead of nothing", () => {
  const result = stocktakeCountUnitOptions(barley);
  assert.equal(result.defaultCountUnit, "pack");
  assert.equal(result.options[0].label, "pack (3 kg)");
  assert.equal(result.options[1].factor, 3);
});

test("a price per kg is counted in kg only", () => {
  const result = stocktakeCountUnitOptions(beef);
  assert.equal(result.defaultCountUnit, "kg");
  assert.deepEqual(result.options.map((option) => option.countUnit), ["kg"]);
});

test("an N x size case stays a case and offers no kg conversion until case/item is answered", () => {
  const result = stocktakeCountUnitOptions(caseCheese);
  assert.equal(result.defaultCountUnit, "case");
  assert.equal(result.basisPending, true);
  assert.deepEqual(result.options.map((option) => [option.countUnit, option.label, option.factor]), [["case", "case (8 x 750 g)", 1]]);
});

test("price per case: case, item and kg are offered from the case price", () => {
  const result = stocktakeCountUnitOptions({ ...caseCheese, priceBasis: "case" });
  assert.equal(result.defaultCountUnit, "case");
  assert.deepEqual(result.options.map((option) => [option.countUnit, option.label, option.factor]), [
    ["case", "case (8 x 750 g)", 1],
    ["item", "item (750 g)", 8],
    ["kg", "kg", 6],
  ]);
});

test("price per item: item, case and kg are offered from the item price", () => {
  const result = stocktakeCountUnitOptions({ ...caseCheese, priceBasis: "item" });
  assert.equal(result.defaultCountUnit, "item");
  assert.deepEqual(result.options.map((option) => [option.countUnit, option.label, option.factor]), [
    ["item", "item (750 g)", 1],
    ["case", "case (8 x 750 g)", 0.125],
    ["kg", "kg", 0.75],
  ]);
});

test("a container pack is counted as that container", () => {
  const result = stocktakeCountUnitOptions(lemons);
  assert.equal(result.defaultCountUnit, "box");
  assert.equal(result.options[0].label, "box");
});

test("a measure with the pack name keeps the name and offers kg", () => {
  const sack = stocktakeCountUnitOptions({ packSize: "5kg sack", unit: "kg" });
  assert.deepEqual(sack.options.map((option) => [option.countUnit, option.label, option.factor]), [["pack", "sack (5 kg)", 1], ["kg", "kg", 5]]);
  const bag = stocktakeCountUnitOptions({ packSize: "1kg bag" });
  assert.deepEqual(bag.options.map((option) => [option.countUnit, option.label, option.factor]), [["pack", "bag (1 kg)", 1], ["kg", "kg", 1]]);
});

test("a bunch is counted in bunches", () => {
  const result = stocktakeCountUnitOptions({ packSize: "bunch" });
  assert.equal(result.options[0].label, "bunch");
});

test("no pack and no unit needs a choice", () => {
  const result = stocktakeCountUnitOptions(mystery);
  assert.equal(result.needsChoice, true);
  assert.equal(result.defaultCountUnit, "");
  assert.ok(result.options.length >= 2);
  assert.ok(result.options.every((option) => option.factor === 1));
});

test("new entries carry a unit that matches the price", () => {
  const entry = stocktakeEntryFromProduct(applewood, 13);
  assert.equal(entry.unit, "pack (200 g)");
  assert.equal(entry.countUnit, "pack");
  assert.equal(entry.unitCost, 3.02);
  assert.equal(entry.packUnitCost, 3.02);
  assert.equal(entry.countUnitConfirmed, true);
  assert.ok(Math.abs(entry.stockValue - 39.26) < 1e-9);
  assert.equal(stocktakeLineUnitIssue(entry), null);
});

test("counting in kg converts the pack price without touching the product", () => {
  const before = JSON.stringify(applewood);
  const entry = stocktakeEntryFromProduct(applewood, 2.6, { countUnit: "kg" });
  assert.equal(entry.unit, "kg");
  assert.ok(Math.abs(entry.unitCost - 15.1) < 1e-9);
  assert.ok(Math.abs(entry.stockValue - 39.26) < 1e-9);
  assert.equal(JSON.stringify(applewood), before);
});

test("switching a line between pack and kg keeps the pack price as the source", () => {
  const entry = stocktakeEntryFromProduct(applewood, 13);
  const kg = applyCountUnit(entry, "kg");
  assert.ok(Math.abs(kg.unitCost - 15.1) < 1e-9);
  assert.equal(kg.quantity, 13);
  const back = applyCountUnit(kg, "pack");
  assert.equal(back.unitCost, 3.02);
  assert.equal(back.unit, "pack (200 g)");
});

test("an unknown unit is not invented: the line keeps its value and must be confirmed", () => {
  const entry = stocktakeEntryFromProduct(mystery, 5);
  assert.equal(entry.unit, "");
  assert.equal(entry.countUnitConfirmed, false);
  assert.equal(entry.stockValue, 20);
  assert.equal(stocktakeLineUnitIssue(entry).kind, COUNT_UNIT_ISSUES.MISSING);
  const chosen = applyCountUnit(entry, "each");
  assert.equal(chosen.unit, "each");
  assert.equal(chosen.unitCost, 4);
  assert.equal(stocktakeLineUnitIssue(chosen), null);
});

test("an old saved line labelled kg for a 200 g pack is flagged, not changed", () => {
  const old = { id: "old-1", productName: "Vegan Applewood x200G", matchedProductId: "p-apple", unit: "kg", packSize: "x200G", quantity: 13, unitCost: 3.02, stockValue: 39.26 };
  const issue = stocktakeLineUnitIssue(old);
  assert.equal(issue.kind, COUNT_UNIT_ISSUES.MISMATCH);
  assert.match(issue.message, /200 g/);
  assert.equal(old.unit, "kg");
  assert.equal(old.stockValue, 39.26);
});

test("an old line saved with the pack itself as its unit is fine", () => {
  const old = { id: "old-4", productName: "Vine tomatoes", unit: "6kg case", packSize: "6kg case", quantity: 2, unitCost: 18.4 };
  assert.equal(stocktakeLineUnitIssue(old), null);
});

test("an old line in kg for a per-kg price is fine", () => {
  const old = { id: "old-2", productName: "Beef Mince", unit: "kg", packSize: "PER KG", quantity: 4, unitCost: 9.5 };
  assert.equal(stocktakeLineUnitIssue(old), null);
});

test("an old line without any unit is flagged as missing", () => {
  const old = { id: "old-3", productName: "Pearl Barley x3KG", unit: "", packSize: "x3KG", quantity: 1.25, unitCost: 3.77 };
  assert.equal(stocktakeLineUnitIssue(old).kind, COUNT_UNIT_ISSUES.MISSING);
});

test("finalising lists every line whose unit still needs a decision", () => {
  const lines = [
    stocktakeEntryFromProduct(applewood, 1),
    stocktakeEntryFromProduct(mystery, 1),
    { id: "old", unit: "kg", packSize: "x200G", quantity: 1, unitCost: 3 },
  ];
  assert.deepEqual(stocktakeLinesNeedingUnit(lines).map((line) => line.id), [lines[1].id, "old"]);
});

test("a template file whose unit column disagrees asks for confirmation instead of converting", () => {
  const rows = [{ id: "r1", rowNumber: 2, confirmed: true, matchedProductId: "p-apple", quantity: 13, unit: "kg" }];
  const [entry] = confirmedStocktakeImportEntries(rows, [applewood]);
  assert.equal(entry.countUnit, "pack");
  assert.equal(entry.unitCost, 3.02);
  assert.equal(entry.countUnitConfirmed, false);
  assert.equal(stocktakeLineUnitIssue(entry).kind, COUNT_UNIT_ISSUES.FILE_UNIT);
});

test("a template file that repeats the count unit is accepted", () => {
  const rows = [{ id: "r1", rowNumber: 2, confirmed: true, matchedProductId: "p-apple", quantity: 13, unit: "pack (200 g)" }];
  const [entry] = confirmedStocktakeImportEntries(rows, [applewood]);
  assert.equal(entry.countUnitConfirmed, true);
});

test("the downloaded template shows the count unit, not the base unit", () => {
  const rows = stocktakeTemplateRows([applewood]);
  const unitColumn = rows[0].indexOf("Unit");
  assert.equal(rows[1][unitColumn], "pack (200 g)");
});

// ---------- A2: case or item ----------

test("a multipack with no answer is pending; an answer from Check prices is used", () => {
  assert.deepEqual(multipackPriceBasis(caseCheese), { basis: "", source: "" });
  assert.equal(multipackPriceBasis(applewood), null);
  const checked = { ...caseCheese, supplierFormats: [{ source: "price_check", packSize: "8x750G", baseQuantity: 0.75, baseUnit: "kg" }] };
  assert.deepEqual(multipackPriceBasis(checked), { basis: "item", source: "confirmed" });
  const recipe = { ...caseCheese, recipeConversion: { packSize: "8x750G", baseQuantity: 6, baseUnit: "kg" } };
  assert.deepEqual(multipackPriceBasis(recipe), { basis: "case", source: "confirmed" });
});

test("a new multipack line asks case or item and shows the price per kg both ways", () => {
  const entry = stocktakeEntryFromProduct(caseCheese, 2);
  assert.equal(entry.priceBasis, "");
  assert.equal(entry.unit, "case (8 x 750 g)");
  assert.equal(entry.stockValue, 2 * 8.74);
  const issue = stocktakeLineUnitIssue(entry);
  assert.equal(issue.kind, COUNT_UNIT_ISSUES.CASE_OR_ITEM);
  assert.deepEqual(issue.basisChoices.map((choice) => [choice.basis, choice.label, Number(choice.perBase.toFixed(2))]), [
    ["case", "the case (8 x 750 g)", 1.46],
    ["item", "one item (750 g)", 11.65],
  ]);
});

test("a confirmed answer on the product is used for new lines without asking", () => {
  const checked = { ...caseCheese, supplierFormats: [{ source: "price_check", packSize: "8x750G", baseQuantity: 0.75, baseUnit: "kg" }] };
  const entry = stocktakeEntryFromProduct(checked, 3);
  assert.equal(entry.priceBasis, "item");
  assert.equal(entry.unit, "item (750 g)");
  assert.equal(entry.unitCost, 8.74);
  assert.equal(stocktakeLineUnitIssue(entry), null);
});

test("answering on the line keeps the counted cases and values them from the item price", () => {
  const entry = stocktakeEntryFromProduct(caseCheese, 2);
  const before = JSON.stringify(caseCheese);
  const item = applyPriceBasis(entry, "item");
  assert.equal(item.priceBasis, "item");
  assert.equal(item.priceBasisSource, "stocktake");
  assert.equal(item.countUnit, "case");
  assert.ok(Math.abs(item.unitCost - 69.92) < 1e-9);
  assert.ok(Math.abs(item.stockValue - 139.84) < 1e-9);
  assert.equal(stocktakeLineUnitIssue(item), null);
  const byItem = applyCountUnit(item, "item");
  assert.equal(byItem.unitCost, 8.74);
  assert.equal(JSON.stringify(caseCheese), before);
});

test("answering per case keeps the value of a case count", () => {
  const entry = stocktakeEntryFromProduct(caseCheese, 2);
  const whole = applyPriceBasis(entry, "case");
  assert.equal(whole.unitCost, 8.74);
  assert.equal(whole.stockValue, 2 * 8.74);
  const kg = applyCountUnit(whole, "kg");
  assert.ok(Math.abs(kg.unitCost - 8.74 / 6) < 1e-5);
});

test("an old multipack line saved in kg asks case or item first, then the unit", () => {
  const old = { id: "old-m", productName: "Applewood Sliced 8x750G", unit: "kg", packSize: "8x750G", quantity: 3, unitCost: 8.74, stockValue: 26.22 };
  assert.equal(stocktakeLineUnitIssue(old).kind, COUNT_UNIT_ISSUES.CASE_OR_ITEM);
  const answered = applyPriceBasis(old, "item");
  assert.equal(answered.stockValue, 26.22);
  const issue = stocktakeLineUnitIssue(answered);
  assert.equal(issue.kind, COUNT_UNIT_ISSUES.MISMATCH);
  const kg = applyCountUnit(answered, "kg");
  assert.ok(Math.abs(kg.unitCost - 8.74 / 0.75) < 1e-5);
  assert.equal(stocktakeLineUnitIssue(kg), null);
});

test("free import rows keep the case/item reading they were valued with", async () => {
  const { freeImportResult } = await import("./stocktakeFreeImport.js");
  const rows = [{ confirmed: true, rowNumber: 2, target: { type: "product", id: "p-case" }, packs: 5, productText: "applewood", quantityText: "5", conversion: { content: { quantity: 0.75, base: "kg", items: 1 } } }];
  const [entry] = freeImportResult(rows, { products: [caseCheese] }).entries;
  assert.equal(entry.priceBasis, "item");
  assert.equal(entry.countUnit, "item");
  assert.equal(entry.unitCost, 8.74);
  assert.equal(stocktakeLineUnitIssue(entry), null);
});

test("recounting a line keeps the case/item answer given on this stocktake", () => {
  const answered = applyPriceBasis(stocktakeEntryFromProduct(caseCheese, 2), "item");
  const [recounted] = applyStocktakeEntries([answered], [stocktakeEntryFromProduct(caseCheese, 3)]);
  assert.equal(recounted.quantity, 3);
  assert.equal(recounted.priceBasis, "item");
  assert.equal(recounted.priceBasisSource, "stocktake");
  assert.ok(Math.abs(recounted.stockValue - 3 * 69.92) < 1e-6);
});

test("a live recount of a line answered per item is counted in items, not cases", () => {
  // Free import: 2 items of an 8 x 750 g case at 8.74 per item.
  const imported = stocktakeEntryFromProduct(caseCheese, 2, { source: "external_import", priceBasis: "item", priceBasisSource: "stocktake" });
  assert.equal(imported.countUnit, "item");
  assert.ok(Math.abs(imported.stockValue - 17.48) < 1e-6);
  // The live screen uses the answer on the line, so "item" is offered and is the default.
  const answer = stocktakeRecountBasis(caseCheese, imported);
  assert.deepEqual(answer, { priceBasis: "item", priceBasisSource: "stocktake" });
  const choice = stocktakeCountUnitOptions({ ...caseCheese, ...answer });
  assert.equal(choice.defaultCountUnit, "item");
  assert.ok(choice.options.some((option) => option.countUnit === "case"));
  const live = stocktakeEntryFromProduct(caseCheese, 3, { source: "live", countUnit: imported.countUnit, ...answer });
  const [recounted] = applyStocktakeEntries([imported], [live]);
  assert.equal(recounted.countUnit, "item");
  assert.equal(recounted.priceBasis, "item");
  assert.ok(Math.abs(recounted.stockValue - 3 * 8.74) < 1e-6);
});

test("the answer of another pack or of the product is not reused as a stocktake answer", () => {
  const imported = stocktakeEntryFromProduct(caseCheese, 2, { source: "external_import", priceBasis: "item", priceBasisSource: "stocktake" });
  assert.equal(stocktakeRecountBasis({ ...caseCheese, packSize: "6x1KG" }, imported), null);
  assert.equal(stocktakeRecountBasis(caseCheese, { ...imported, priceBasisSource: "import" }), null);
  assert.equal(stocktakeRecountBasis(caseCheese, null), null);
});

test("a count unit the line cannot price is never silently turned into another unit", () => {
  // Asked for items while the product's basis is still pending: the line stays in cases but is
  // marked for review, so it cannot be finalised as 3 cases without someone checking it.
  const asked = stocktakeEntryFromProduct(caseCheese, 3, { source: "live", countUnit: "item" });
  assert.equal(asked.countUnitConfirmed, false);
  const answered = stocktakeEntryFromProduct(caseCheese, 2, { source: "external_import", priceBasis: "item", priceBasisSource: "stocktake" });
  const [merged] = applyStocktakeEntries([answered], [asked]);
  assert.ok(stocktakeLineUnitIssue(merged), "the recount must be flagged in the final review");
});
