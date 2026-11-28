// Charges, discounts, charge-only documents and credit notes must not trip "lines do not add up".
// The AI is replaced by a fake Claude response; every value below is synthetic, shaped like the
// supplier layouts (TG Fruits handling, Coburn 10% discount, Albion fuel surcharge, Elite credit).
import test from "node:test";
import assert from "node:assert/strict";
import { handleReadInvoiceAi } from "../api/read-invoice-ai.js";

const env = { SUPABASE_URL: "https://example.supabase.test", SUPABASE_ANON_KEY: "anon-test-key" };
const COMPANY = "11111111-2222-3333-4444-555555555555";

async function readWith(extraction) {
  const previous = { anthropic: process.env.ANTHROPIC_API_KEY, openai: process.env.OPENAI_API_KEY, fallback: process.env.INVOICE_AI_FALLBACK_ENABLED };
  process.env.ANTHROPIC_API_KEY = "test-not-a-real-key";
  delete process.env.OPENAI_API_KEY;
  process.env.INVOICE_AI_FALLBACK_ENABLED = "false";
  const fetchImpl = async (url) => {
    if (url.endsWith("/auth/v1/user")) return { ok: true, json: async () => ({ id: "user-1" }) };
    if (url.endsWith("/rest/v1/rpc/is_active_company_member")) return { ok: true, json: async () => true };
    if (url.startsWith("https://api.anthropic.com/")) {
      const body = JSON.stringify({ content: [{ type: "tool_use", name: "record_invoice", input: extraction }] });
      return { ok: true, status: 200, text: async () => body };
    }
    throw new Error(`unexpected ${url}`);
  };
  try {
    const result = await handleReadInvoiceAi({
      httpMethod: "POST",
      headers: { authorization: "Bearer ok" },
      body: JSON.stringify({ invoiceText: "synthetic invoice text", companyId: COMPANY }),
      env,
      fetchImpl,
      rateLimiter: () => true,
    });
    return { status: result.statusCode, body: JSON.parse(result.body) };
  } finally {
    for (const [name, value] of [["ANTHROPIC_API_KEY", previous.anthropic], ["OPENAI_API_KEY", previous.openai], ["INVOICE_AI_FALLBACK_ENABLED", previous.fallback]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

const line = (productName, quantity, unitCost, lineTotal, extra = {}) => ({ productName, rawDescription: productName, packSize: "", quantity, unitCost, lineTotal, vat: 0, confidence: 0.95, ...extra });
const base = (extra) => ({ supplier: "Synthetic Supplier", document_type: "invoice", document_number: "S-1", invoiceDate: "2026-11-14", currency: "GBP", ...extra });
const notBlocked = (body) => assert.equal((body.invoiceReviewReasons || []).includes("lines_do_not_add_up"), false, JSON.stringify(body.invoiceReviewReasons));

test("TG Fruits style: lines plus a handling charge equal the printed total", async () => {
  const lines = [line("Basil", 2, 1.5, 3), line("Mixed baby leaf", 6, 3.6, 21.6), line("Red onions", 5, 1.2, 6)];
  const withCharge = await readWith(base({ lines, adjustments: [{ type: "handling", description: "Handling", amount: 0.3 }], net_total: 30.9, gross_total: 30.9, vat_total: 0 }));
  assert.equal(withCharge.status, 200);
  notBlocked(withCharge.body);
  // The reader left the handling charge out: it is inferred, not blocked.
  const withoutCharge = await readWith(base({ lines, adjustments: [], net_total: 30.9, gross_total: 30.9, vat_total: 0 }));
  notBlocked(withoutCharge.body);
});

test("Coburn style: lines less a printed 10% discount equal the nett total", async () => {
  // 438.45 less 10% (43.845, printed with three decimals) = 394.60 nett.
  const lines = [line("Croissant", 120, 1.2, 144), line("Sourdough", 60, 3.15, 189), line("Brownie", 37, 2.85, 105.45)];
  const discount = await readWith(base({ lines, adjustments: [{ type: "discount", description: "Less Discount of 10%", amount: 43.845 }], net_total: 394.6, gross_total: 394.6, vat_total: 0 }));
  notBlocked(discount.body);
  // Discount not returned: the 10% is inferred from the totals.
  const inferred = await readWith(base({ lines, adjustments: [], net_total: 394.6, gross_total: 394.6, vat_total: 0 }));
  notBlocked(inferred.body);
  // Goods total read as the net total and the nett total as the invoice total.
  const goodsAsNet = await readWith(base({ lines, adjustments: [], net_total: 438.45, gross_total: 394.6, vat_total: 0 }));
  notBlocked(goodsAsNet.body);
});

test("Albion style: net total without VAT, VAT shown separately", async () => {
  const lines = [line("Oat milk", 1, 15, 15), line("Spinach", 4, 2.5, 10), line("Orange juice", 3, 5, 15, { vat: 3 })];
  const read = await readWith(base({ lines, adjustments: [], net_total: 40, vat_total: 3, gross_total: 43 }));
  notBlocked(read.body);
});

test("Albion style: a document with only a fuel surcharge is read, not refused", async () => {
  // Read as a table row (quantity 2, unit 3.10, line total 3.10).
  const asLine = await readWith(base({ lines: [line("Fuel Surcharge W/E 08.11.26", 2, 3.1, 3.1, { vat: 0.62 })], adjustments: [], net_total: 3.1, vat_total: 0.62, gross_total: 3.72 }));
  assert.equal(asLine.status, 200);
  notBlocked(asLine.body);
  // Read as a charge only, with no product lines: it must not come back as "no lines found".
  const asCharge = await readWith(base({ lines: [], adjustments: [{ type: "other", description: "Fuel Surcharge W/E 08.11.26", amount: 3.1 }], net_total: 3.1, vat_total: 0.62, gross_total: 3.72 }));
  assert.equal(asCharge.status, 200, JSON.stringify(asCharge.body));
  notBlocked(asCharge.body);
  assert.equal(asCharge.body.lines.length, 1);
  assert.equal(asCharge.body.lines[0].lineType, "charge");
  assert.equal(asCharge.body.lines[0].lineTotal, 3.1);
});

test("Elite style: a credit note for one split is not blocked", async () => {
  const lines = [line("Whole barista milk", 1, 2, 2, { packSize: "6 x 2LTR" })];
  const credit = await readWith(base({ document_type: "credit_note", document_number: "C-1", original_invoice_number: "S-0", credit_reason: "damaged_goods", lines, adjustments: [], net_total: 2, vat_total: 0, gross_total: 2 }));
  assert.equal(credit.status, 200);
  notBlocked(credit.body);
  // Printed with minus signs.
  const negative = await readWith(base({ document_type: "credit_note", document_number: "C-1", credit_reason: "damaged_goods", lines: [line("Whole barista milk", 1, -2, -2)], adjustments: [], net_total: -2, vat_total: 0, gross_total: -2 }));
  notBlocked(negative.body);
});

test("a real misreading is still blocked", async () => {
  const lines = [line("Mixed baby leaf", 21.6, 3.6, 77.76), line("Basil", 2, 1.5, 3)];
  const read = await readWith(base({ lines, adjustments: [{ type: "handling", description: "Handling", amount: 0.2 }], net_total: 24.8, gross_total: 24.8, vat_total: 0 }));
  assert.ok(read.body.invoiceReviewReasons.includes("lines_do_not_add_up"));
});
