import test from "node:test";
import assert from "node:assert/strict";
import { layoutTextFromItems } from "./pdfLayoutText.js";

// Synthetic pdf.js text items: { str, transform: [a, b, c, d, x, y], width }. A4 page, y grows upwards.
const item = (str, x, y, width = str.length * 5) => ({ str, transform: [10, 0, 0, 10, x, y], width, height: 10 });

test("rows come out top to bottom and cells left to right, whatever the item order", () => {
  // pdf.js often lists a row's quantity before its date and the total before the price.
  const items = [
    item("6", 430, 600), item("14-NOV", 40, 600), item("MIXED BABY LEAF", 90, 600), item("X500G BAG", 260, 600),
    item("0.00", 520, 600), item("21.60", 570, 600), item("3.60", 470, 600),
    item("Date", 40, 620), item("Product", 90, 620), item("Size", 260, 620), item("QTY", 430, 620), item("Price", 470, 620), item("VAT", 520, 620), item("Total", 570, 620),
  ];
  const lines = layoutTextFromItems(items).split("\n").map((line) => line.trim().split(/\s{2,}/));
  assert.deepEqual(lines[0], ["Date", "Product", "Size", "QTY", "Price", "VAT", "Total"]);
  assert.deepEqual(lines[1], ["14-NOV", "MIXED BABY LEAF", "X500G BAG", "6", "3.60", "0.00", "21.60"]);
});

test("items a point or two apart vertically stay on one row", () => {
  const text = layoutTextFromItems([item("Net Total", 400, 100.4), item("85.29", 500, 99.2)]);
  assert.equal(text.trim().split(/\s{2,}/).join("|"), "Net Total|85.29");
});

test("an empty cell keeps its column position, so cases and splits can be told apart", () => {
  const header = [item("Pack Size", 300, 500), item("Cases", 380, 500), item("Splits", 430, 500), item("Unit Price", 480, 500)];
  const splitRow = [item("3 x 5LTR", 300, 480), item("1", 435, 480), item("85.04", 485, 480)];
  const caseRow = [item("20 x 250G", 300, 460), item("1", 385, 460), item("22.60", 485, 460)];
  const lines = layoutTextFromItems([...header, ...splitRow, ...caseRow]).split("\n");
  const column = (line, text) => line.indexOf(text);
  assert.ok(Math.abs(column(lines[1], "1") - column(lines[0], "Splits")) <= 2, "split under Splits");
  assert.ok(Math.abs(column(lines[2], "1") - column(lines[0], "Cases")) <= 2, "case under Cases");
});

test("words of one cell are joined with a single space and blank items are ignored", () => {
  const text = layoutTextFromItems([item("MIXED", 90, 600, 30), item("BABY", 122, 600, 22), item(" ", 150, 600, 3), item("LEAF", 147, 600, 22)]);
  assert.equal(text.trim(), "MIXED BABY LEAF");
});

test("no items gives an empty string", () => {
  assert.equal(layoutTextFromItems([]), "");
  assert.equal(layoutTextFromItems(null), "");
});
