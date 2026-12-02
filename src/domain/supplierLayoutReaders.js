// Readers for supplier invoice layouts that are always printed the same way, working on the page
// text laid out by layoutTextFromItems. They return the same shape the AI returns, so the result
// goes through the same normalisation and checks. A reader returns null when the layout is not
// its own or no rows were found; the caller then uses the AI. The caller also uses the AI when the
// rows read here do not add up to the printed totals.

const CELL = /\S+(?: \S+)*/g; // cells are separated by two or more spaces

function cellsOf(line = "") {
  return [...String(line).matchAll(CELL)].map((match) => ({ text: match[0], start: match.index, end: match.index + match[0].length }));
}

function amount(text = "") {
  const cleaned = String(text).replace(/[£,\s]/g, "");
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

const isAmount = (text) => amount(text) !== null;
const money = (value) => Math.round(Number(value) * 100) / 100;
const near = (a, b) => Math.abs(a - b) <= Math.max(0.011, Math.abs(b) * 0.002);

function isoDate(text = "") {
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(String(text).trim());
  if (!match) return "";
  const year = match[3].length === 2 ? `20${match[3]}` : match[3];
  return `${year}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

function linesOf(text = "") {
  return String(text || "").split(/\r?\n/);
}

// The printed amount after a label anywhere in the text ("Net Value   £ 58.00").
function labelledAmount(text, pattern) {
  const match = pattern.exec(text);
  return match ? amount(match[1]) : null;
}

// The value printed under a heading: the cell in the next non-empty line that overlaps the
// heading's columns (or is nearest to it).
function valueBelow(lines, headerIndex, heading) {
  const header = lines[headerIndex] || "";
  const start = header.indexOf(heading);
  if (start < 0) return "";
  const end = start + heading.length;
  for (let index = headerIndex + 1; index < Math.min(lines.length, headerIndex + 4); index += 1) {
    const cells = cellsOf(lines[index]);
    if (!cells.length) continue;
    const overlapping = cells.filter((cell) => cell.start < end + 2 && cell.end > start - 2);
    const pool = overlapping.length ? overlapping : cells;
    const centre = (start + end) / 2;
    return pool.sort((a, b) => Math.abs((a.start + a.end) / 2 - centre) - Math.abs((b.start + b.end) / 2 - centre))[0].text;
  }
  return "";
}

const CHARGE_WORDS = /\b(surcharge|delivery charge|carriage|handling|fuel)\b/i;

// ---------- TG Fruits ----------
function readTgFruits(text) {
  if (!/TG Fruits/i.test(text) || !/Invoice Number:/i.test(text)) return null;
  const lines = [];
  for (const line of linesOf(text)) {
    const cells = cellsOf(line).map((cell) => cell.text);
    if (cells.length < 6 || !/^\d{1,2}-[A-Z]{3}$/i.test(cells[0])) continue;
    const tail = cells.slice(-4);
    if (!tail.every(isAmount)) continue;
    const middle = cells.slice(1, -4);
    let productName = middle[0] || "";
    let packSize = middle.slice(1).join(" ");
    if (/^>+$/.test(productName)) {
      productName = packSize;
      packSize = "";
    }
    if (!productName) continue;
    const [quantity, unitCost, vat, lineTotal] = tail.map(amount);
    lines.push({ productName, rawDescription: [productName, packSize].filter(Boolean).join(" "), packSize, quantity, unitCost, vat, lineTotal, confidence: 0.97 });
  }
  if (!lines.length) return null;
  const handling = labelledAmount(text, /Handling:\s+£?\s*(-?[\d.,]+)/i);
  return {
    reader: "tg-fruits",
    supplier: "TG Fruits",
    document_type: "invoice",
    document_number: (/Invoice Number:\s+(\S+)/i.exec(text) || [])[1] || "",
    invoiceDate: isoDate((/Date\/Tax Point:\s+(\S+)/i.exec(text) || [])[1] || ""),
    lines,
    adjustments: handling ? [{ type: "handling", description: "Handling", amount: handling }] : [],
    net_total: labelledAmount(text, /Net Value\s+£?\s*(-?[\d.,]+)/i),
    vat_total: labelledAmount(text, /^\s*VAT\s+£\s*(-?[\d.,]+)/im),
    gross_total: labelledAmount(text, /Invoice Total\s+£?\s*(-?[\d.,]+)/i),
  };
}

// ---------- Albion Fine Foods ----------
function readAlbion(text) {
  if (!/Albion Fine Food/i.test(text) || !/Invoice No\./i.test(text)) return null;
  const all = linesOf(text);
  const headerIndex = all.findIndex((line) => /Invoice Date/i.test(line) && /Invoice No\./i.test(line));
  const tableIndex = all.findIndex((line) => /Item Description/i.test(line) && /Line Total/i.test(line));
  if (tableIndex < 0) return null;
  const lines = [];
  for (const line of all.slice(tableIndex + 1)) {
    if (/Net Total/i.test(line)) break;
    const cells = cellsOf(line).map((cell) => cell.text);
    if (cells.length < 6 || !isAmount(cells[0])) continue;
    // Last four columns: Weight KG, Line VAT, (Unit) Price, Line Total. Newer layouts print a
    // BUoMPrice column before them, which is dropped here.
    const tail = cells.slice(-4);
    if (!tail.every(isAmount)) continue;
    const middle = cells.slice(1, -4);
    while (middle.length && isAmount(middle[middle.length - 1])) middle.pop();
    const productName = middle[middle.length - 1] || "";
    if (!productName || isAmount(productName)) continue;
    const codeCandidate = middle.length >= 2 ? middle[middle.length - 2] : "";
    const supplierProductCode = /^[A-Z0-9][A-Z0-9./-]*$/.test(codeCandidate) && !isAmount(codeCandidate) ? codeCandidate : "";
    const unit = middle[0] && !isAmount(middle[0]) && middle[0] !== supplierProductCode ? middle[0] : "";
    const perUnit = middle.find(isAmount);
    const unitDelivered = middle.filter((cell) => !isAmount(cell) && cell !== supplierProductCode && cell !== productName)[1] || "";
    const delivered = amount(cells[0]);
    const [, vat, unitPrice, lineTotal] = tail.map(amount);
    const charge = CHARGE_WORDS.test(productName);
    // The printed line total is the source of truth; quantity x unit price only when it agrees.
    const consistent = delivered > 0 && near(money(delivered * unitPrice), lineTotal);
    lines.push({
      productName,
      rawDescription: productName,
      supplierProductCode,
      packSize: /^case$/i.test(unit) && perUnit && unitDelivered ? `${Number(amount(perUnit))} x ${unitDelivered}` : "",
      unitOfMeasure: /^kg$/i.test(unit) ? "kg" : unit.toLowerCase(),
      quantity: consistent ? delivered : 1,
      unitCost: consistent ? unitPrice : lineTotal,
      vat,
      lineTotal,
      ...(charge ? { lineType: "charge" } : {}),
      confidence: 0.97,
    });
  }
  if (!lines.length) return null;
  return {
    reader: "albion",
    supplier: "Albion Fine Foods",
    document_type: /^\s*CREDIT\s*NOTE/im.test(text) ? "credit_note" : "invoice",
    document_number: headerIndex >= 0 ? valueBelow(all, headerIndex, "Invoice No.") : "",
    invoiceDate: headerIndex >= 0 ? isoDate(valueBelow(all, headerIndex, "Invoice Date")) : "",
    lines,
    adjustments: [],
    net_total: labelledAmount(text, /Net Total\s+£?\s*(-?[\d.,]+)/i),
    vat_total: labelledAmount(text, /VAT Content\s+£?\s*(-?[\d.,]+)/i),
    gross_total: labelledAmount(text, /^\s*Total\s+£?\s*(-?[\d.,]+)\s*$/im),
  };
}

// ---------- Elite Fine Foods ----------
const ELITE_COLUMNS = ["Cases", "Splits", "Unit Price", "Line Value", "VAT"];
const CREDIT_REASONS = { DAMAGED: "damaged_goods", RETURN: "goods_return", RETURNED: "goods_return", PRICE: "price_adjustment", PRICING: "price_adjustment" };

function readElite(text) {
  if (!/ELITE FINE FOODS/i.test(text)) return null;
  const all = linesOf(text);
  const credit = all.some((line) => /\bCredit Note\s*$/i.test(line));
  const titleIndex = all.findIndex((line) => (credit ? /\bCredit Note\s*$/i : /\bInvoice\s*$/).test(line));
  let documentNumber = "";
  for (let index = titleIndex; titleIndex >= 0 && index < titleIndex + 5 && index < all.length; index += 1) {
    const last = cellsOf(all[index]).pop();
    if (index > titleIndex && last && /^\d{6,10}$/.test(last.text)) { documentNumber = last.text; break; }
  }
  const dateHeading = credit ? "Credit Date" : "Invoice Date";
  const dateIndex = all.findIndex((line) => line.includes(dateHeading));
  const lines = [];
  let columns = null;
  let productStart = -1;
  let packStart = -1;
  for (const line of all) {
    if (/Pack Size/.test(line) && /Splits/.test(line)) {
      columns = ELITE_COLUMNS.map((heading) => ({ heading, centre: line.indexOf(heading) + heading.length / 2 }));
      productStart = line.indexOf("Product");
      packStart = line.indexOf("Pack Size");
      continue;
    }
    if (!columns) continue;
    const cells = cellsOf(line);
    if (cells.length < 5 || !/^\d+$/.test(cells[0].text)) continue;
    const productCells = cells.filter((cell) => cell.start >= productStart - 1 && cell.start < packStart - 1);
    const packCell = cells.find((cell) => cell.start >= packStart - 1 && !isAmount(cell.text));
    const numbers = cells.filter((cell) => cell.start > (packCell ? packCell.end : packStart) && isAmount(cell.text));
    const values = {};
    for (const cell of numbers) {
      const centre = (cell.start + cell.end) / 2;
      const column = columns.reduce((best, candidate) => (Math.abs(candidate.centre - centre) < Math.abs(best.centre - centre) ? candidate : best));
      values[column.heading] = amount(cell.text);
    }
    if (values["Unit Price"] === undefined || values["Line Value"] === undefined || !productCells.length) continue;
    const codeCell = cells.filter((cell) => cell.end <= productStart + 1).pop();
    const cases = values.Cases || 0;
    const splits = values.Splits || 0;
    lines.push({
      productName: productCells.map((cell) => cell.text).join(" "),
      rawDescription: productCells.map((cell) => cell.text).join(" "),
      supplierProductCode: codeCell && codeCell !== cells[0] ? codeCell.text : "",
      packSize: packCell ? packCell.text : "",
      cases,
      splits,
      casePrice: values["Unit Price"],
      quantity: cases + splits,
      unitCost: values["Unit Price"],
      lineTotal: values["Line Value"],
      vat: 0,
      confidence: 0.97,
    });
  }
  if (!lines.length) return null;
  const reason = (/Reason\s+\d*:?\s*([A-Z]+)/i.exec(text) || [])[1] || "";
  return {
    reader: "elite",
    supplier: "Elite Fine Foods",
    document_type: credit ? "credit_note" : "invoice",
    document_number: documentNumber,
    original_invoice_number: (/Original Invoice\s+(\d+)/i.exec(text) || [])[1] || "",
    ...(credit ? { credit_reason: CREDIT_REASONS[reason.toUpperCase()] || "other" } : {}),
    invoiceDate: dateIndex >= 0 ? isoDate(valueBelow(all, dateIndex, dateHeading)) : "",
    lines,
    adjustments: [],
    net_total: labelledAmount(text, /Goods:\s+£?\s*(-?[\d.,]+)/i),
    vat_total: labelledAmount(text, /VAT:\s+£?\s*(-?[\d.,]+)/i),
    gross_total: labelledAmount(text, /Total:\s+£?\s*(-?[\d.,]+)/i),
  };
}

// ---------- Direct Seafood ----------
const DIRECT_ROW = /^\s*([0-9A-Z]{6,})\s{2,}(.+?)\s{2,}(-?[\d.]+)\s+(-?[\d.]+)\s+([A-Z]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*$/;

function readDirectSeafood(text) {
  if (!/Direct Seafoods/i.test(text)) return null;
  const all = linesOf(text);
  const headerIndex = all.findIndex((line) => /DOCUMENT NO\./.test(line) && /\bDATE\b/.test(line));
  const lines = [];
  for (const line of all) {
    const match = DIRECT_ROW.exec(line);
    if (!match) continue;
    const [, code, description, qty, weight, unit, price, value] = match;
    const byWeight = /^KG$/i.test(unit) && Number(weight) > 0;
    lines.push({
      productName: description.trim(),
      rawDescription: description.trim(),
      supplierProductCode: code,
      packSize: "",
      unitOfMeasure: byWeight ? "kg" : unit.toLowerCase(),
      quantity: byWeight ? Number(weight) : Number(qty),
      unitCost: Number(price),
      lineTotal: Number(value),
      vat: 0,
      confidence: 0.97,
    });
  }
  if (!lines.length) return null;
  const discount = labelledAmount(text, /DISCOUNT\s+£\s*(-?[\d.,]+)/i);
  return {
    reader: "direct-seafood",
    supplier: "Direct Seafood",
    document_type: /Credit Note/i.test(text) ? "credit_note" : "invoice",
    document_number: headerIndex >= 0 ? valueBelow(all, headerIndex, "DOCUMENT NO.") : "",
    invoiceDate: headerIndex >= 0 ? isoDate(valueBelow(all, headerIndex, "DATE")) : "",
    lines,
    adjustments: discount ? [{ type: "discount", description: "Discount", amount: discount }] : [],
    net_total: labelledAmount(text, /\bNET\s+£\s*(-?[\d.,]+)/),
    vat_total: labelledAmount(text, /\bVAT\s+£\s*(-?[\d.,]+)/),
    gross_total: labelledAmount(text, /\bTOTAL\s+£\s*(-?[\d.,]+)/),
  };
}

// Albion's invoice date: the value under "Invoice Date" (the due date sits next to it).
export function albionInvoiceDate(text = "") {
  const all = linesOf(text);
  const headerIndex = all.findIndex((line) => /Invoice Date/i.test(line) && /Due Date/i.test(line));
  return headerIndex >= 0 ? isoDate(valueBelow(all, headerIndex, "Invoice Date")) : "";
}

const READERS = [readTgFruits, readAlbion, readElite, readDirectSeafood];

// A layout reading is used only when its rows plus the printed charges equal the printed net to the
// penny (or the gross less VAT when no net is printed). Any other difference is never turned into an
// inferred adjustment: the invoice is read by the AI and flagged for review.
export function layoutReadingAddsUp(reading = null) {
  const lines = Array.isArray(reading?.lines) ? reading.lines : [];
  if (!lines.length) return false;
  const known = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));
  const net = known(reading.net_total)
    ? Number(reading.net_total)
    : (known(reading.gross_total) && known(reading.vat_total) ? money(Number(reading.gross_total) - Number(reading.vat_total)) : null);
  if (net === null) return false;
  const rows = lines.reduce((sum, line) => sum + Number(line.lineTotal || 0), 0);
  const charges = (reading.adjustments || []).reduce((sum, adjustment) => sum + Number(adjustment.amount || 0), 0);
  return Math.abs(money(rows + charges) - money(net)) <= 0.01 + 1e-9;
}

export function readInvoiceFromLayoutText(text = "") {
  if (!String(text || "").trim()) return null;
  for (const reader of READERS) {
    const result = reader(text);
    if (result) return result;
  }
  return null;
}
