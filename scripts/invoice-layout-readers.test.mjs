// The endpoint reads known supplier layouts without the AI when the rows add up, and falls back to
// the AI when they do not. Synthetic text only; the AI is a fake that records whether it was called.
import test from "node:test";
import assert from "node:assert/strict";
import { handleReadInvoiceAi } from "../api/read-invoice-ai.js";

const env = { SUPABASE_URL: "https://example.supabase.test", SUPABASE_ANON_KEY: "anon-test-key" };
const COMPANY = "11111111-2222-3333-4444-555555555555";

const TG = (net) => `
                                                       Invoice Number:                     900111
                                                                                  TG Fruits Ltd Units 1,23
                                                                        Date/Tax Point:             14/11/26
    Date      Product                         Size                          QTY     Price     VAT       Total
    14-NOV    CHIVES                          X100G BAG                       3      1.00     0.00       3.00
    14-NOV    WILD ROCKET                     X250G BAG                       8      2.70     0.00      21.60
    Ticket: 900111            Ref: .                                    Handling:              0.20
                                                                     Net Value             £ ${net}
                                                                     VAT                    £ 0.00
                                                                     Invoice Total         £ ${net}`;

async function read(invoiceText, aiExtraction = null) {
  const previous = { anthropic: process.env.ANTHROPIC_API_KEY, openai: process.env.OPENAI_API_KEY, fallback: process.env.INVOICE_AI_FALLBACK_ENABLED };
  process.env.ANTHROPIC_API_KEY = "test-not-a-real-key";
  delete process.env.OPENAI_API_KEY;
  process.env.INVOICE_AI_FALLBACK_ENABLED = "false";
  let aiCalls = 0;
  const fetchImpl = async (url) => {
    if (url.endsWith("/auth/v1/user")) return { ok: true, json: async () => ({ id: "user-1" }) };
    if (url.endsWith("/rest/v1/rpc/is_active_company_member")) return { ok: true, json: async () => true };
    if (url.startsWith("https://api.anthropic.com/")) {
      aiCalls += 1;
      if (!aiExtraction) throw new Error("the AI must not be called");
      const body = JSON.stringify({ content: [{ type: "tool_use", name: "record_invoice", input: aiExtraction }] });
      return { ok: true, status: 200, text: async () => body };
    }
    throw new Error(`unexpected ${url}`);
  };
  try {
    const result = await handleReadInvoiceAi({
      httpMethod: "POST",
      headers: { authorization: "Bearer ok" },
      body: JSON.stringify({ invoiceText, companyId: COMPANY }),
      env, fetchImpl, rateLimiter: () => true,
    });
    return { status: result.statusCode, body: JSON.parse(result.body), aiCalls };
  } finally {
    for (const [name, value] of [["ANTHROPIC_API_KEY", previous.anthropic], ["OPENAI_API_KEY", previous.openai], ["INVOICE_AI_FALLBACK_ENABLED", previous.fallback]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

test("a TG Fruits invoice that adds up is read by its layout reader without calling the AI", async () => {
  const result = await read(TG("24.80"));
  assert.equal(result.status, 200);
  assert.equal(result.aiCalls, 0);
  assert.equal(result.body.extractionModel, "layout:tg-fruits");
  assert.equal(result.body.supplier, "TG Fruits");
  assert.equal(result.body.invoiceNumber, "900111");
  assert.equal(result.body.invoiceDate, "2026-11-14");
  assert.deepEqual(result.body.lines.map((line) => [line.productName, line.quantity, line.unitCost, line.lineTotal]), [["CHIVES", 3, 1, 3], ["WILD ROCKET", 8, 2.7, 21.6]]);
  assert.equal(result.body.invoiceReviewReasons.includes("lines_do_not_add_up"), false);
});

test("when the layout rows do not add up, the AI reads the invoice instead", async () => {
  const ai = {
    supplier: "TG Fruits", document_type: "invoice", document_number: "900111", invoiceDate: "2026-11-14", currency: "GBP",
    lines: [{ productName: "CHIVES", rawDescription: "CHIVES", quantity: 3, unitCost: 1, lineTotal: 3, confidence: 0.9 }, { productName: "WILD ROCKET", rawDescription: "WILD ROCKET", quantity: 8, unitCost: 2.7, lineTotal: 21.6, confidence: 0.9 }, { productName: "LEMON", rawDescription: "LEMON", quantity: 10, unitCost: 0.3, lineTotal: 3, confidence: 0.9 }],
    adjustments: [{ type: "handling", description: "Handling", amount: 0.2 }], net_total: 27.8, vat_total: 0, gross_total: 27.8,
  };
  const result = await read(TG("27.80"), ai);
  assert.equal(result.aiCalls, 1);
  assert.notEqual(result.body.extractionModel, "layout:tg-fruits");
  assert.equal(result.body.lines.length, 3);
});

test("text from an unknown supplier goes to the AI as before", async () => {
  const ai = { supplier: "Other Ltd", document_type: "invoice", document_number: "1", invoiceDate: "2026-11-14", currency: "GBP", lines: [{ productName: "Tomatoes", rawDescription: "Tomatoes", quantity: 1, unitCost: 10, lineTotal: 10, confidence: 0.9 }], adjustments: [], net_total: 10, vat_total: 0, gross_total: 10 };
  const result = await read("Other Ltd\nINVOICE 1\nTomatoes  1  10.00  10.00\nNet 10.00", ai);
  assert.equal(result.aiCalls, 1);
  assert.equal(result.body.lines.length, 1);
});

test("AI path: Albion due date is replaced by the invoice date, and a weight line read as 1 x total is restored", async () => {
  const text = `
     Albion Fine Food Ltd
           Invoice Date               Due Date                    Invoice No.
             22/11/26                  29/11/26                   90001234
     VINE TOMATOES                       KILO          2.10      2.20       0.00       4.62
                                                                    Net Total     4.62`;
  const ai = {
    supplier: "Albion Fine Foods", document_type: "invoice", document_number: "90001234", invoiceDate: "2026-11-29", currency: "GBP",
    lines: [{ productName: "VINE TOMATOES", rawDescription: "VINE TOMATOES", quantity: 1, unitCost: 4.62, lineTotal: 4.62, confidence: 0.9 }],
    adjustments: [], net_total: 4.62, vat_total: 0, gross_total: 4.62,
  };
  const result = await read(text, ai);
  assert.equal(result.aiCalls, 1);
  assert.equal(result.body.invoiceDate, "2026-11-22");
  assert.equal(result.body.lines[0].quantity, 2.1);
  assert.equal(result.body.lines[0].unitCost, 2.2);
  assert.equal(result.body.lines[0].lineTotal, 4.62);
});

test("a layout reading 2p off the printed net is not used: the AI reads it and the invoice is flagged for review", async () => {
  // Rows 3.00 + 21.60 + handling 0.20 = 24.80; the page prints 24.82.
  const ai = {
    supplier: "TG Fruits", document_type: "invoice", document_number: "900111", invoiceDate: "2026-11-14", currency: "GBP",
    lines: [{ productName: "CHIVES", rawDescription: "CHIVES", quantity: 3, unitCost: 1, lineTotal: 3, confidence: 0.9 }, { productName: "WILD ROCKET", rawDescription: "WILD ROCKET", quantity: 8, unitCost: 2.7, lineTotal: 21.6, confidence: 0.9 }],
    adjustments: [{ type: "handling", description: "Handling", amount: 0.2 }], net_total: 24.82, vat_total: 0, gross_total: 24.82,
  };
  const result = await read(TG("24.82"), ai);
  assert.equal(result.aiCalls, 1);
  assert.notEqual(result.body.extractionModel, "layout:tg-fruits");
  assert.ok(result.body.invoiceReviewReasons.includes("layout_totals_differ"));
  assert.equal(result.body.invoiceNeedsReview, true);
});

test("a layout reading exact to the penny is used and has no inferred adjustment", async () => {
  const result = await read(TG("24.80"));
  assert.equal(result.aiCalls, 0);
  assert.equal((result.body.adjustments || []).some((adjustment) => adjustment.inferred || /inferred/i.test(adjustment.description || "")), false);
  assert.equal(result.body.invoiceReviewReasons.includes("layout_totals_differ"), false);
});
