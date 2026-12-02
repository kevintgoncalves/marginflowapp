import test from "node:test";
import assert from "node:assert/strict";
import { splitBatchInvoiceDocuments } from "./invoiceBatchUpload.js";
import { readInvoiceFromLayoutText } from "./supplierLayoutReaders.js";
import { invoiceReadingStatus } from "./invoiceAiRequest.js";

// Synthetic page text in the TG Fruits printed layout; products and numbers are invented.
const TG_PAGE = `
                                                       Invoice Number:                     900222
                                                                                  TG Fruits Ltd Units 1,23
                                                                        Date/Tax Point:             14/11/26
    Date      Product                         Size                          QTY     Price     VAT       Total
    14-NOV    CHIVES                          X100G BAG                       3      1.00     0.00       3.00
    14-NOV    WILD ROCKET                     X250G BAG                       8      2.70     0.00      21.60
    Ticket: 900222            Ref: .                                    Handling:              0.20
                                                                     Net Value             £ 24.80
                                                                     VAT                    £ 0.00
                                                                     Invoice Total         £ 24.80`;

const suppliers = [{ id: "s-tg", name: "TG Fruits" }, { id: "s-other", name: "Other Foods" }];

test("1) an uploaded page keeps its rows and columns, so the supplier layout can be read", () => {
  const [document] = splitBatchInvoiceDocuments([{ sourceFileId: "f1", sourceFileName: "tg.pdf", pageNumber: 1, pageCount: 1, text: TG_PAGE }], { suppliers, idFactory: () => "d1" });
  assert.ok(document.invoiceText.includes("\n"), "one line per printed row");
  const read = readInvoiceFromLayoutText(document.invoiceText);
  assert.equal(read?.reader, "tg-fruits");
  assert.equal(read.lines.length, 2);
  // Each line keeps a clean description (product and size), not the whole printed row with its
  // date and prices, so learned supplier rules can recognise it.
  assert.deepEqual(read.lines.map((line) => line.rawDescription), ["CHIVES X100G BAG", "WILD ROCKET X250G BAG"]);
  // Detection of the document still works on the same page.
  assert.equal(document.signature.documentNumber, "900222");
});

test("2) a reading from the supplier layout says so, not 'AI extracted'", () => {
  assert.equal(invoiceReadingStatus({ extractionModel: "layout:tg-fruits" }, 2, "invoice"), "Read 2 invoice line(s) from the supplier layout (no AI). Please review before approving.");
  assert.equal(invoiceReadingStatus({ extractionModel: "claude-haiku-5-5" }, 2, "invoice"), "AI extracted 2 invoice line(s). Please review before approving.");
  assert.equal(invoiceReadingStatus({ extractionModel: "x", fallbackModelUsed: true }, 1, "credit note"), "AI extracted 1 credit note line(s) using fallback review. Please review before approving.");
});
