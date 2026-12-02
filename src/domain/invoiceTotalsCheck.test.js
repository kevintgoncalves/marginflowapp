import test from "node:test";
import assert from "node:assert/strict";
import { validateInvoiceExtraction, getBlockingInvoiceIssues } from "./invoiceValidation.js";

// Synthetic invoices. Lines already matched so only the totals decide.
const line = (productName, quantity, unitCost, lineTotal) => ({
  productName, rawDescription: productName, quantity, unitCost, lineTotal,
  matchedProductId: `p-${productName}`, productResolution: "exact_match", productMatchSource: "exact_name", department: "Kitchen Made",
});
const invoice = (lines, extra = {}) => ({ supplier: "Test Fruits", invoiceNumber: "T1", invoiceDate: "2026-11-14", documentType: "invoice", lines, ...extra });

test("a new reading whose lines do not add up to the printed net total is blocked", () => {
  // The quantity read as the line total: 21.6 x 2.70 instead of 8 x 2.70.
  const read = invoice([line("Wild rocket", 21.6, 2.7, 58.32), line("Lemon", 15, 0.3, 4.5)], { invoiceSubtotal: 26.1, invoiceTotal: 26.1 });
  const validated = validateInvoiceExtraction({ invoice: read });
  assert.ok(validated.invoiceReviewReasons.includes("lines_do_not_add_up"));
  assert.equal(validated.invoiceHasBlockingReview, true);
  assert.ok(getBlockingInvoiceIssues(validated).some((issue) => issue.reason === "lines_do_not_add_up"));
});

test("a reading that adds up, with its handling charge, is not blocked", () => {
  const read = invoice([line("Wild rocket", 8, 2.7, 21.6), line("Lemon", 15, 0.3, 4.5)], {
    invoiceSubtotal: 26.3, invoiceTotal: 26.3, adjustments: [{ type: "handling", description: "Handling", amount: 0.2 }],
  });
  const validated = validateInvoiceExtraction({ invoice: read });
  assert.equal(validated.invoiceReviewReasons.includes("lines_do_not_add_up"), false);
});

test("an invoice already saved in the database keeps its old warnings and is not newly blocked", () => {
  const saved = invoice([line("Wild rocket", 21.6, 2.7, 58.32)], { invoiceSubtotal: 21.6, invoiceTotal: 21.6, relationalId: "00000000-0000-4000-8000-000000000001" });
  const validated = validateInvoiceExtraction({ invoice: saved });
  assert.equal(validated.invoiceReviewReasons.includes("lines_do_not_add_up"), false);
  assert.ok(validated.invoiceReviewReasons.includes("invoice_subtotal_mismatch"));
});

test("once the lines are corrected the block goes away", () => {
  const read = invoice([line("Wild rocket", 21.6, 2.7, 58.32)], { invoiceSubtotal: 21.6, invoiceTotal: 21.6 });
  const first = validateInvoiceExtraction({ invoice: read });
  assert.ok(first.invoiceReviewReasons.includes("lines_do_not_add_up"));
  const corrected = validateInvoiceExtraction({ invoice: { ...first, lines: [line("Wild rocket", 8, 2.7, 21.6)] } });
  assert.equal(corrected.invoiceReviewReasons.includes("lines_do_not_add_up"), false);
});

test("marking the invoice as checked and correct clears the block", () => {
  const read = invoice([line("Wild rocket", 21.6, 2.7, 58.32)], { invoiceSubtotal: 21.6, invoiceTotal: 21.6, reviewResolution: { status: "confirmed_correct" } });
  const validated = validateInvoiceExtraction({ invoice: read });
  assert.equal(validated.invoiceHasBlockingReview, false);
});

test("without a printed net total, the gross total is checked instead", () => {
  const read = invoice([line("Pears", 2, 1.65, 3.3)], { invoiceTotal: 33 });
  assert.ok(validateInvoiceExtraction({ invoice: read }).invoiceReviewReasons.includes("lines_do_not_add_up"));
});

test("a printed net total that matches is enough even if the gross total differs by unread VAT", () => {
  const read = invoice([line("Pears", 2, 1.65, 3.3)], { invoiceSubtotal: 3.3, invoiceTotal: 4 });
  assert.equal(validateInvoiceExtraction({ invoice: read }).invoiceReviewReasons.includes("lines_do_not_add_up"), false);
});
