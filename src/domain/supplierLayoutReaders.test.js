import test from "node:test";
import assert from "node:assert/strict";
import { layoutReadingAddsUp, readInvoiceFromLayoutText } from "./supplierLayoutReaders.js";

// Synthetic page texts in each supplier's printed layout (as layoutTextFromItems produces them).
// Customer, numbers and products are invented.

const TG = `
                                                       Invoice Number:                     900111
                                                                                     orders@tgfruits.com
                                                                                  TG Fruits Ltd Units 1,23
            Test Kitchen
                                                                        Date/Tax Point:             14/11/26
    Date      Product                         Size                          QTY     Price     VAT       Total
    14-NOV    CHIVES                          X100G BAG                       3      1.00     0.00       3.00
    14-NOV    WILD ROCKET                     X250G BAG                       8      2.70     0.00      21.60
    14-NOV    AUBERGINES                      KILO                         1.28      2.50     0.00       3.20
    14-NOV    >>>>>>>>>>>>>>>>>>>             BURRATA 200G                    3     10.00     0.00      30.00
    Ticket: 900111            Ref: .                                    Handling:              0.20
    Rep: TEST                 Taken By:     Email                       Ticket Total          58.00
                                                                     Net Value             £ 58.00
                                                                     VAT                    £ 0.00
                                                                     Invoice Total         £ 58.00`;

const ALBION = `
     INVOICE:
        Test Kitchen
           Invoice Date               Due Date                    Invoice No.                    Your PO Ref          A/C No.     Page
             22/11/26                  29/11/26                   90001234                                            TEST01      1
     Based On Sales Orders 70000001.
        Qty Del. Unit     Qty Per Unit Delivered Item Code                 Item Description                              BUoMPrice  Weight KG    Line VAT  Unit Price Line Total
          1.00  Case          6.00  Unit      MILKOAT1.5                    Oat Milk Barista 1.5ltr                          2.50        0.00       0.00       15.00     15.00
          4.00  Each          1.00  Each      SPINACH500                    500g Fresh Baby Spinach Bag                      2.50        0.00       0.00       2.50      10.00
          0.10  kg            1.00  kg        MINTBUNCH                     Mint Bunch 100g                                  1.20        0.00       0.00       12.00      1.20
          3.00  Unit          1.00  Manual    JUICEORANGE                   Cold Press Orange Juice 1lt                      4.00        0.00       2.40       4.00      12.00
                                                                                                                                             Net Total            38.20
                                                                                                                                            VAT Content           2.40
                                                                                                                                            Total                 40.60
                                                     Albion Fine Food Ltd - Reg. No. 00000001.`;

const ALBION_FUEL = `
     INVOICE:
           Invoice Date               Due Date                    Invoice No.                    Your PO Ref          A/C No.     Page
             15/11/26                  22/11/26                   90001300                                            TEST01      1
        Qty Del. Unit     Qty Per Unit Delivered Item Code                 Item Description                              BUoMPrice  Weight KG    Line VAT  Unit Price Line Total
          3.00             0.00                                             Fuel Surcharge W/E 15.11.26                      0.00        0.00       0.62       3.10      3.10
                                                                                                                                             Net Total             3.10
                                                                                                                                            VAT Content           0.62
                                                                                                                                            Total                  3.72
                                                     Albion Fine Food Ltd - Reg. No. 00000001.`;

// Older Albion layout: no BUoMPrice column.
const ALBION_OLD = `
     Invoice Date          Due Date              Invoice No.                              Your PO Ref                              A/C No.          Page
       15/11/26            22/11/26              90001100                                                                         TEST01              1
   Qty Del.  Unit  Qty Per Unit Delivered  Item Code        Item Description                                                Weight KG  Line VAT  Price  Line Total
    2.00  Unit       1.00  Unit    GRATEDCHEESE             Grated Cheese 1kg                                                  0.00     0.00     15.00    30.00
    3.00  Unit       1.00  Manual  JUICEAPPLE               Cold Press Apple Juice 1lt                                         0.00     2.10      3.50    10.50
    1.00  kg         1.00  kg      LIMES                    Limes                                                              0.00     0.00      3.00     3.00
                                                                                                                                      Net Total        43.50
                                                                                                                                     VAT Content        2.10
                                                                                                                                     Total             45.60
                                                      Albion Fine Food Ltd - Reg. No. 00000001.`;

const ELITE = `
                           Invoice to:                      Deliver to:                                                                   Invoice
                           TEST KITCHEN                     TEST KITCHEN                                                                 90123456
 Order No      Account          Your Reference              Payment Terms           Invoice Date      Order Captured By           Business Manager
  600001       TEST01             testkitchen           WEEKLY DIRECT DEBIT          19/11/2026         ELITE SALES               00: TEST
                                                                      A: AMBIENT
#    Bin No       Code      Product                                                        Pack Size        Cases   Splits  Unit Price  Line Value  VAT
1    ZZ01A        7001      EXTRA VIRGIN OLIVE OIL                                         3 x 5LTR                   1          90.00      30.00    2
                                                                      C: CHILLED
#    Bin No       Code      Product                                                        Pack Size        Cases   Splits  Unit Price  Line Value  VAT
2    ZZ02A       7002C      UNSALTED BUTTER                                                20 x 250G          1                  24.00      24.00    2
3    ZZ03A        7003A     SEMI SKIMMED MILK                                              6 x 2LTR                   2           9.00       3.00    2
Code    Rate    Goods      VAT                                                                                               Goods:      £         57.00
  1    20.00%       0.00      0.00                                                                                           VAT:        £          0.00
                                    ELITE FINE FOODS LTD                       Co. Reg. No: 00000000
  2     0.00%        57.00         0.00                                                                                       Total:      £         57.00`;

const ELITE_CREDIT = `
                           Credit to:                                          Deliver to:
                                                                                                                                        Credit Note
                           TEST KITCHEN                                        TEST KITCHEN
                                                                                                                                         90054321
  Order No          Account                  Reference               Credit Date            Credit Raised By                  Business Manager
   600002           TEST01                     DAM                   23/11/2026               ELITE SALES                     00: TEST
 Original Invoice        90123456        Original Reference         testkitchen               Reason                        2: DAMAGED
#       Code      Product                                                               Pack Size           Cases   Splits  Unit Price  Line Value  VAT
1      7004T      WHOLE BARISTA MILK                                                    6 x 2LTR                      1          12.00       2.00    2
                                    ELITE FINE FOODS LTD                       Co. Reg. No: 00000000
Code    Rate    Goods      VAT                                                                                               Goods:      £          2.00
  2     0.00%       2.00      0.00                                                                                           Total:      £          2.00`;

const DIRECT = `
      Sales Invoice
     TEST007-090123987
                                                                                Direct Seafoods Colchester
      ACCOUNT NO.      OUR ORDER NO.          YOUR ORDER NO.                 DATE       DOCUMENT NO.          PAYMENT TERMS            ROUTE
        TEST007             3000001              testkitchen             28/11/2026       090123987          End of month + 15           11 0
     Product Code           Product Description                                                 Qty     Weight   Unit        Price    Value
     05TEST00K0A            SALMON: SMOKED - WHOLE SIDES (KG)                                  2.00       2.500 KG          26.00        65.00
                            Species: See Product Packaging
     08TEST01K0A            MACKEREL: FILLET - SMOKED (KG)                                     0.00       2.000 KG          20.00        40.00
     08TESTBR00E3Q          PLAICE: GOUJONS - BREADED (1KG NETT BAG)                           1.00       0.000 EACH        18.00        18.00
        VAT RATE       GOODS VALUE      VAT(*)
                                                                                                               NET £        123.00
                                                                                                          DISCOUNT £          0.00
                                                                                                               VAT £          0.00
                                                                                                             TOTAL £        123.00`;

const sum = (lines) => Math.round(lines.reduce((total, line) => total + line.lineTotal, 0) * 100) / 100;

test("TG Fruits: rows in order, the >>> row takes its product from Size, and handling is a charge", () => {
  const read = readInvoiceFromLayoutText(TG);
  assert.equal(read.reader, "tg-fruits");
  assert.equal(read.supplier, "TG Fruits");
  assert.equal(read.document_number, "900111");
  assert.equal(read.invoiceDate, "2026-11-14");
  assert.equal(read.lines.length, 4);
  assert.deepEqual(read.lines.map((line) => [line.productName, line.packSize, line.quantity, line.unitCost, line.lineTotal]), [
    ["CHIVES", "X100G BAG", 3, 1, 3],
    ["WILD ROCKET", "X250G BAG", 8, 2.7, 21.6],
    ["AUBERGINES", "KILO", 1.28, 2.5, 3.2],
    ["BURRATA 200G", "", 3, 10, 30],
  ]);
  assert.deepEqual(read.adjustments, [{ type: "handling", description: "Handling", amount: 0.2 }]);
  assert.equal(read.net_total, 58);
  assert.equal(read.gross_total, 58);
  assert.equal(sum(read.lines) + 0.2, 58);
});

test("Albion: invoice date (not due date), every row, weight lines and line VAT", () => {
  const read = readInvoiceFromLayoutText(ALBION);
  assert.equal(read.reader, "albion");
  assert.equal(read.supplier, "Albion Fine Foods");
  assert.equal(read.document_number, "90001234");
  assert.equal(read.invoiceDate, "2026-11-22");
  assert.deepEqual(read.lines.map((line) => [line.supplierProductCode, line.productName, line.quantity, line.unitCost, line.lineTotal, line.vat]), [
    ["MILKOAT1.5", "Oat Milk Barista 1.5ltr", 1, 15, 15, 0],
    ["SPINACH500", "500g Fresh Baby Spinach Bag", 4, 2.5, 10, 0],
    ["MINTBUNCH", "Mint Bunch 100g", 0.1, 12, 1.2, 0],
    ["JUICEORANGE", "Cold Press Orange Juice 1lt", 3, 4, 12, 2.4],
  ]);
  assert.equal(read.lines[0].packSize, "6 x Unit");
  assert.equal(read.lines[2].unitOfMeasure, "kg");
  assert.equal(read.net_total, 38.2);
  assert.equal(read.vat_total, 2.4);
  assert.equal(read.gross_total, 40.6);
});

test("Albion: the older layout without BUoMPrice reads every quantity", () => {
  const read = readInvoiceFromLayoutText(ALBION_OLD);
  assert.equal(read.reader, "albion");
  assert.equal(read.document_number, "90001100");
  assert.equal(read.invoiceDate, "2026-11-15");
  assert.deepEqual(read.lines.map((line) => [line.supplierProductCode, line.productName, line.quantity, line.unitCost, line.lineTotal, line.vat]), [
    ["GRATEDCHEESE", "Grated Cheese 1kg", 2, 15, 30, 0],
    ["JUICEAPPLE", "Cold Press Apple Juice 1lt", 3, 3.5, 10.5, 2.1],
    ["LIMES", "Limes", 1, 3, 3, 0],
  ]);
  assert.equal(read.net_total, 43.5);
});

test("Albion: a fuel surcharge invoice is one charge line whose total is the printed line total", () => {
  const read = readInvoiceFromLayoutText(ALBION_FUEL);
  assert.equal(read.lines.length, 1);
  assert.equal(read.lines[0].productName, "Fuel Surcharge W/E 15.11.26");
  assert.equal(read.lines[0].lineType, "charge");
  assert.equal(read.lines[0].lineTotal, 3.1);
  assert.equal(read.lines[0].quantity, 1);
  assert.equal(read.lines[0].unitCost, 3.1);
  assert.equal(read.net_total, 3.1);
  assert.equal(read.vat_total, 0.62);
});

test("Elite: cases and splits come from their columns, totals from Goods/VAT/Total", () => {
  const read = readInvoiceFromLayoutText(ELITE);
  assert.equal(read.reader, "elite");
  assert.equal(read.supplier, "Elite Fine Foods");
  assert.equal(read.document_type, "invoice");
  assert.equal(read.document_number, "90123456");
  assert.equal(read.invoiceDate, "2026-11-19");
  assert.deepEqual(read.lines.map((line) => [line.supplierProductCode, line.productName, line.packSize, line.cases, line.splits, line.casePrice, line.lineTotal]), [
    ["7001", "EXTRA VIRGIN OLIVE OIL", "3 x 5LTR", 0, 1, 90, 30],
    ["7002C", "UNSALTED BUTTER", "20 x 250G", 1, 0, 24, 24],
    ["7003A", "SEMI SKIMMED MILK", "6 x 2LTR", 0, 2, 9, 3],
  ]);
  assert.equal(read.net_total, 57);
  assert.equal(read.gross_total, 57);
});

test("Elite: a credit note keeps its number, original invoice and reason", () => {
  const read = readInvoiceFromLayoutText(ELITE_CREDIT);
  assert.equal(read.document_type, "credit_note");
  assert.equal(read.document_number, "90054321");
  assert.equal(read.original_invoice_number, "90123456");
  assert.equal(read.credit_reason, "damaged_goods");
  assert.equal(read.invoiceDate, "2026-11-23");
  assert.deepEqual(read.lines.map((line) => [line.productName, line.cases, line.splits, line.lineTotal]), [["WHOLE BARISTA MILK", 0, 1, 2]]);
  assert.equal(read.net_total, 2);
});

test("Direct Seafood: document number (not our order no.), weight lines priced per kg, each lines by quantity", () => {
  const read = readInvoiceFromLayoutText(DIRECT);
  assert.equal(read.reader, "direct-seafood");
  assert.equal(read.supplier, "Direct Seafood");
  assert.equal(read.document_number, "090123987");
  assert.equal(read.invoiceDate, "2026-11-28");
  assert.deepEqual(read.lines.map((line) => [line.supplierProductCode, line.quantity, line.unitOfMeasure, line.unitCost, line.lineTotal]), [
    ["05TEST00K0A", 2.5, "kg", 26, 65],
    ["08TEST01K0A", 2, "kg", 20, 40],
    ["08TESTBR00E3Q", 1, "each", 18, 18],
  ]);
  assert.equal(read.lines[0].productName, "SALMON: SMOKED - WHOLE SIDES (KG)");
  assert.equal(read.net_total, 123);
  assert.equal(read.gross_total, 123);
});

test("an unknown layout or a known one with no rows is left to the AI", () => {
  assert.equal(readInvoiceFromLayoutText("INVOICE 1\nTomatoes 1 x 5kg 10.00"), null);
  assert.equal(readInvoiceFromLayoutText("TG Fruits Ltd\nInvoice Number: 1\nNet Value £ 0.00"), null);
  assert.equal(readInvoiceFromLayoutText(""), null);
});

test("layout readings are used only when rows and printed charges equal the printed net to 1p", () => {
  const reading = (net, extra = {}) => ({ lines: [{ lineTotal: 3 }, { lineTotal: 21.6 }], adjustments: [{ amount: 0.2 }], net_total: net, vat_total: 0, gross_total: net, ...extra });
  assert.equal(layoutReadingAddsUp(reading(24.8)), true);
  assert.equal(layoutReadingAddsUp(reading(24.81)), true);
  assert.equal(layoutReadingAddsUp(reading(24.82)), false);
  assert.equal(layoutReadingAddsUp(reading(24.6)), false);
  // No printed net: the gross less VAT is the check; nothing printed means it cannot be checked.
  assert.equal(layoutReadingAddsUp(reading(null, { gross_total: 29.76, vat_total: 4.96 })), true);
  assert.equal(layoutReadingAddsUp(reading(null, { gross_total: null })), false);
  assert.equal(layoutReadingAddsUp({ lines: [], adjustments: [], net_total: 0 }), false);
});
