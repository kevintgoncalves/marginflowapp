import test from "node:test";
import assert from "node:assert/strict";
import { normalizeExtractedLineQuantities, quantityFromSourceText } from "./invoiceParsing.js";
import { albionInvoiceDate } from "./supplierLayoutReaders.js";

// Synthetic lines and page text.

test("a line with 0 cases but a weight and a value is the weight, not Missing", () => {
  const line = normalizeExtractedLineQuantities({ productName: "MACKEREL FILLET (KG)", quantity: 0, unitCost: 20, lineTotal: 43 });
  assert.equal(line.quantity, 2.15);
  assert.equal(line.lineStatus, undefined);
  // A line printed with value 0.00 is still Missing.
  const missing = normalizeExtractedLineQuantities({ productName: "HAKE", quantity: 0, unitCost: 20, lineTotal: 0 });
  assert.equal(missing.lineStatus, "Missing");
});

test("a weight line read as 1 x total gets its printed weight and price back from the page text", () => {
  const text = `
    VINE TOMATOES                       KILO          2.10      2.20       0.00       4.62
    SUGAR CASTER 1KG                    BAG              4      3.99       0.00      15.96`;
  assert.deepEqual(quantityFromSourceText({ productName: "VINE TOMATOES", quantity: 1, unitCost: 4.62, lineTotal: 4.62 }, text), { quantity: 2.1, unitCost: 2.2 });
  assert.deepEqual(quantityFromSourceText({ productName: "Sugar Caster 1kg", quantity: 1, unitCost: 15.96, lineTotal: 15.96 }, text), { quantity: 4, unitCost: 3.99 });
});

test("the page text is only used when it clearly says so", () => {
  const text = "    VINE TOMATOES        2.10      2.20      4.62";
  // Already consistent with a quantity other than 1: unchanged.
  assert.equal(quantityFromSourceText({ productName: "VINE TOMATOES", quantity: 2.1, unitCost: 2.2, lineTotal: 4.62 }, text), null);
  // Product not on the page, or the total not on its row.
  assert.equal(quantityFromSourceText({ productName: "LEEKS", quantity: 1, unitCost: 4.62, lineTotal: 4.62 }, text), null);
  assert.equal(quantityFromSourceText({ productName: "VINE TOMATOES", quantity: 1, unitCost: 9.99, lineTotal: 9.99 }, text), null);
  // A case row that prints quantity 1 is a real "1 x total", even if pack numbers multiply to it.
  assert.equal(quantityFromSourceText({ productName: "Soya Milk Barista", quantity: 1, unitCost: 14.82, lineTotal: 14.82 }, "   1.00  Case   6.00  Unit   MILKSOYA   Soya Milk Barista 1ltr   2.47   0.00   0.00   14.82   14.82"), null);
  // Two different readings fit the row: left alone.
  assert.equal(quantityFromSourceText({ productName: "MIXED", quantity: 1, unitCost: 12, lineTotal: 12 }, "MIXED   2   6.00   3   4.00   12.00"), null);
});

test("Albion: the invoice date is the value under Invoice Date, never Due Date", () => {
  const text = `
           Invoice Date               Due Date                    Invoice No.
             22/11/26                  29/11/26                   90001234`;
  assert.equal(albionInvoiceDate(text), "2026-11-22");
  assert.equal(albionInvoiceDate("no dates here"), "");
});
