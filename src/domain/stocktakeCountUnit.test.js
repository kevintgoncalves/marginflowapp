import test from "node:test";
import assert from "node:assert/strict";
import {
  COUNT_UNIT_ISSUES,
  applyCountUnit,
  stocktakeCountUnitOptions,
  stocktakeLineUnitIssue,
  stocktakeLinesNeedingUnit,
} from "./stocktakeCountUnit.js";
import { confirmedStocktakeImportEntries, stocktakeEntryFromProduct, stocktakeTemplateRows } from "./stocktakeImport.js";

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
  assert.deepEqual(result.options.map((option) => [option.countUnit, option.label, option.factor]), [["case", "case (8 x 750 g)", 1]]);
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
