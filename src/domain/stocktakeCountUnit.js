// The unit a stocktake line is counted in must be the unit its price is for.
//
// A product's unitCost is the price of one purchase pack as invoiced ("x200G" at £3.02),
// while product.unit is the base unit of the conversion ("kg"). Stocktake lines used to show
// product.unit next to the pack price, so "13 kg @ £3.02" really meant 13 packs of 200 g.
// Here the count unit comes from the pack, and counting in kg converts the pack price on the
// line only. Products are never changed. When the pack says nothing, the line keeps its value
// and is marked for a person to choose; nothing is guessed.
//
// "N x size" packs (8x750G) are priced per case by some suppliers and per item inside the case
// by others. A line uses the answer already confirmed for the article (Check prices or a recipe)
// or what the invoice price shows; otherwise it asks "case or item?" with the price per kg both
// ways. An answer given on the stocktake stays on that line (priceBasisSource "stocktake").
import { numberValue } from "./numberUtils.js";
import { answerBasis, articleAnswer, multipackReading } from "./packPriceBasis.js";
import { parsePackSize } from "./productPackaging.js";
import { packSignature, unitPackMeasure } from "./purchaseUnits.js";

export const COUNT_UNIT_ISSUES = Object.freeze({
  MISSING: "missing",
  MISMATCH: "mismatch",
  FILE_UNIT: "file_unit",
  CASE_OR_ITEM: "case_or_item",
});

export const PRICE_BASES = Object.freeze({ CASE: "case", ITEM: "item" });

const near = (a, b) => Math.abs(Number(a) - Number(b)) <= Math.max(1e-6, Math.abs(Number(b)) * 0.01);

// A product whose own unit is a case (or box, crate, tray, outer) is priced per case: its unit
// says what its price is for, so the case-or-item question is not asked.
const CASE_UNIT_WORDS = new Set(["case", "cases", "cs", "box", "boxes", "bx", "crate", "crates", "tray", "trays", "outer", "outers"]);
export function priceIsPerCaseByUnit(product = {}) {
  return CASE_UNIT_WORDS.has(String(product.unit || product.unitOfMeasure || "").trim().toLowerCase());
}

// For an "N x size" product: { basis: "case" | "item" | "", source }, or null for other packs.
export function multipackPriceBasis(product = {}) {
  const pack = product.packSize || "";
  const reading = multipackReading(pack);
  if (!reading) return null;
  const answer = articleAnswer(product, { supplier: product.supplier || "", code: product.supplierProductCode || "", pack });
  const basis = answerBasis(answer, reading);
  if (basis === "case" || basis === "item") return { basis, source: "confirmed" };
  if (priceIsPerCaseByUnit(product)) return { basis: "case", source: "unit" };
  // The invoice price already converted per kg with the item reading.
  const unitCost = numberValue(product.unitCost);
  const normalizedCost = numberValue(product.normalizedCost);
  if (unitCost > 0 && normalizedCost > 0 && String(product.normalizedUnit || "").toLowerCase() === reading.unit && !product.conversionReviewRequired
    && near(unitCost / normalizedCost, reading.itemQuantity)) return { basis: "item", source: "invoice" };
  return { basis: "", source: "" };
}

// The price basis of a multipack valued from a pack content { quantity, base } (free import).
export function priceBasisForContent(packSize = "", content = null) {
  const reading = multipackReading(packSize);
  if (!reading || !content || content.base !== reading.unit) return "";
  if (near(content.quantity, reading.itemQuantity)) return PRICE_BASES.ITEM;
  if (near(content.quantity, reading.caseQuantity)) return PRICE_BASES.CASE;
  return "";
}

const CONTAINERS = ["box", "case", "tray", "pack", "bag", "sack", "tin", "can", "bottle", "crate", "punnet", "bunch", "each"];

const round = (value, places = 6) => Number(Number(value).toFixed(places));

function measureText(quantity, unit) {
  if (unit === "kg") return quantity < 1 ? `${round(quantity * 1000, 3)} g` : `${round(quantity, 3)} kg`;
  return quantity < 1 ? `${round(quantity * 1000, 3)} ml` : `${round(quantity, 3)} l`;
}

function multipackText(pack, reading) {
  const item = measureText(reading.itemQuantity, reading.unit);
  return `${reading.count} x ${item}`;
}

function normaliseWord(value = "") {
  const text = String(value || "").trim().toLowerCase();
  if (/^(kg|kgs|kilo|kilos|kilogram|kilograms)$/.test(text)) return "kg";
  if (/^(l|ltr|litre|litres|liter|liters)$/.test(text)) return "l";
  if (/^(each|ea|unit|units|item|items|single)$/.test(text)) return "each";
  if (/^(punnet|punnets|pnt)$/.test(text)) return "punnet";
  return CONTAINERS.includes(text) ? text : "";
}

const option = (countUnit, label, factor = 1) => ({ countUnit, label, factor });

// { options: [{ countUnit, label, factor }], defaultCountUnit, needsChoice }.
// factor = how many count units one priced pack holds, so unit cost = pack price / factor.
export function stocktakeCountUnitOptions({ packSize = "", unit = "", unitOfMeasure = "", priceBasis = "" } = {}) {
  const pack = String(packSize || "").trim();
  const declared = normaliseWord(unit || unitOfMeasure);

  if (!pack) {
    if (declared && declared !== "kg" && declared !== "l") {
      return { options: [option(declared, declared)], defaultCountUnit: declared, needsChoice: false };
    }
    // The price could be per kg, per litre or per item: a person has to say which.
    const choices = declared ? [declared, "each"] : ["each", "kg", "l"];
    return { options: choices.map((countUnit) => option(countUnit, countUnit)), defaultCountUnit: "", needsChoice: true };
  }

  const single = unitPackMeasure(pack);
  if (single) {
    return { options: [option(single.baseUnit, single.baseUnit)], defaultCountUnit: single.baseUnit, needsChoice: false };
  }

  const reading = multipackReading(pack);
  if (reading) {
    const caseLabel = `case (${multipackText(pack, reading)})`;
    const itemLabel = `item (${measureText(reading.itemQuantity, reading.unit)})`;
    if (priceBasis === PRICE_BASES.CASE) {
      return {
        options: [option("case", caseLabel), option("item", itemLabel, reading.count), option(reading.unit, reading.unit, round(reading.caseQuantity))],
        defaultCountUnit: "case", needsChoice: false, reading,
      };
    }
    if (priceBasis === PRICE_BASES.ITEM) {
      return {
        options: [option("item", itemLabel), option("case", caseLabel, round(1 / reading.count)), option(reading.unit, reading.unit, round(reading.itemQuantity))],
        defaultCountUnit: "item", needsChoice: false, reading,
      };
    }
    // Until someone says whether the price is for the case or one item, the line is counted in
    // cases, as it is priced today, and no other unit is offered.
    return { options: [option("case", caseLabel)], defaultCountUnit: "case", needsChoice: false, basisPending: true, reading };
  }

  // "5kg sack", "1kg bag", "2kg block": a measure followed by the name of the pack.
  const described = /^(\d+(?:[.,]\d+)?\s*(?:kg|kgs|g|l|ltr|litres?|ml|cl))\s+([a-z][a-z ]*)$/i.exec(pack);
  const parsed = parsePackSize(described ? described[1] : pack);
  if (parsed.confidence === "high" && ["kg", "l"].includes(parsed.baseUnit) && parsed.baseQuantity > 0) {
    if (Math.abs(parsed.baseQuantity - 1) < 1e-9 && !described) {
      return { options: [option(parsed.baseUnit, parsed.baseUnit)], defaultCountUnit: parsed.baseUnit, needsChoice: false };
    }
    const name = described ? String(described[2]).trim().toLowerCase() : "pack";
    const options = [option("pack", `${name} (${measureText(parsed.baseQuantity, parsed.baseUnit)})`)];
    if (Math.abs(parsed.baseQuantity - 1) >= 1e-9) options.push(option(parsed.baseUnit, parsed.baseUnit, round(parsed.baseQuantity)));
    else options.push(option(parsed.baseUnit, parsed.baseUnit, 1));
    return { options, defaultCountUnit: "pack", needsChoice: false };
  }

  const container = normaliseWord(pack);
  if (container && container !== "each") {
    return { options: [option(container, container)], defaultCountUnit: container, needsChoice: false };
  }
  if (parsed.baseUnit === "each" && parsed.confidence === "high") {
    return { options: [option("each", "each")], defaultCountUnit: "each", needsChoice: false };
  }
  // Any other pack text: the price is for one pack as invoiced.
  return { options: [option("pack", `pack (${pack})`)], defaultCountUnit: "pack", needsChoice: false };
}

function packPrice(line = {}) {
  if (line.packUnitCost !== undefined && line.packUnitCost !== null && line.packUnitCost !== "") return numberValue(line.packUnitCost, 0);
  return numberValue(line.unitCost, 0);
}

// The line counted in countUnit. The pack price stays the source of truth on the line.
export function applyCountUnit(line = {}, countUnit = "", { confirmed = true } = {}) {
  const { options } = stocktakeCountUnitOptions(line);
  const chosen = options.find((candidate) => candidate.countUnit === countUnit);
  if (!chosen) return line;
  const packUnitCost = packPrice(line);
  const unitCost = round(packUnitCost / chosen.factor, 6);
  return {
    ...line,
    unit: chosen.label,
    countUnit: chosen.countUnit,
    countUnitFactor: chosen.factor,
    packUnitCost,
    unitCost,
    stockValue: numberValue(line.quantity, 0) * unitCost,
    countUnitConfirmed: confirmed,
    countUnitNote: confirmed ? undefined : line.countUnitNote,
  };
}

// The line's price answered as per case or per item. A count already in a known unit keeps that
// unit, so counted cases stay cases; a line saved without one still needs its unit chosen.
export function applyPriceBasis(line = {}, basis = "") {
  if (![PRICE_BASES.CASE, PRICE_BASES.ITEM].includes(basis) || !multipackReading(line.packSize || "")) return line;
  const packUnitCost = packPrice(line);
  const next = { ...line, priceBasis: basis, priceBasisSource: "stocktake", packUnitCost };
  if (!line.countUnit) return next;
  const { options, defaultCountUnit } = stocktakeCountUnitOptions(next);
  const keep = options.some((candidate) => candidate.countUnit === line.countUnit) ? line.countUnit : defaultCountUnit;
  return applyCountUnit(next, keep, { confirmed: line.countUnitConfirmed !== false });
}

// A recount of a line replaces its count but keeps a case/item answer given on this stocktake.
export function keepLineAnswers(existing = {}, incoming = {}) {
  if (!existing.priceBasis || incoming.priceBasis || existing.priceBasisSource !== "stocktake") return incoming;
  if (packSignature(existing.packSize || "") !== packSignature(incoming.packSize || "")) return incoming;
  return applyPriceBasis(incoming, existing.priceBasis);
}

// The case/item answer a recount of this product must use: the one given on this stocktake for
// the same pack, which the product itself does not hold. null when there is none.
export function stocktakeRecountBasis(product = {}, line = null) {
  if (!line || line.priceBasisSource !== "stocktake") return null;
  if (![PRICE_BASES.CASE, PRICE_BASES.ITEM].includes(line.priceBasis)) return null;
  if (packSignature(line.packSize || "") !== packSignature(product.packSize || "")) return null;
  return { priceBasis: line.priceBasis, priceBasisSource: "stocktake" };
}

// Both answers for a pending multipack line, with the price per kg or litre each gives.
function basisChoices(line, reading) {
  const price = packPrice(line);
  return [
    { basis: PRICE_BASES.CASE, label: `the case (${multipackText(line.packSize, reading)})`, perBase: price / reading.caseQuantity, baseUnit: reading.unit },
    { basis: PRICE_BASES.ITEM, label: `one item (${measureText(reading.itemQuantity, reading.unit)})`, perBase: price / reading.itemQuantity, baseUnit: reading.unit },
  ];
}

// Count unit fields for a new line from a product: the default unit, or the one chosen.
export function countUnitFields(product = {}, packUnitCost = 0, { countUnit = "", sourceUnit = "", priceBasis = null, priceBasisSource = "import" } = {}) {
  const basis = multipackPriceBasis(product);
  const basisFields = basis
    ? (priceBasis ? { priceBasis, priceBasisSource } : { priceBasis: basis.basis, priceBasisSource: basis.source })
    : {};
  const base = { packSize: product.packSize || "", unit: product.unit || product.unitOfMeasure || "", priceBasis: basisFields.priceBasis || "", packUnitCost, unitCost: packUnitCost, quantity: 0 };
  const { options, defaultCountUnit, needsChoice } = stocktakeCountUnitOptions(base);
  const wanted = options.some((candidate) => candidate.countUnit === countUnit) ? countUnit : defaultCountUnit;
  if (!wanted || needsChoice && !countUnit) {
    return { ...basisFields, unit: "", countUnit: "", countUnitFactor: 1, packUnitCost, unitCost: packUnitCost, countUnitConfirmed: false };
  }
  const applied = applyCountUnit(base, wanted);
  const fields = {
    ...basisFields,
    unit: applied.unit,
    countUnit: applied.countUnit,
    countUnitFactor: applied.countUnitFactor,
    packUnitCost,
    unitCost: applied.unitCost,
    countUnitConfirmed: true,
  };
  // A unit asked for that this price cannot be counted in is never swapped silently for another.
  if (countUnit && wanted !== countUnit) {
    fields.countUnitConfirmed = false;
    fields.countUnitNote = `Counted in "${countUnit}"`;
    return fields;
  }
  const fileUnit = String(sourceUnit || "").trim();
  if (fileUnit && !countUnit && !sameUnitText(fileUnit, applied)) {
    fields.countUnitConfirmed = false;
    fields.countUnitNote = `The file says "${fileUnit}"`;
  }
  return fields;
}

function sameUnitText(text, chosen) {
  const clean = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (clean(text) === clean(chosen.unit)) return true;
  const word = normaliseWord(text);
  return Boolean(word) && word === chosen.countUnit;
}

// null when the line's unit matches its price, otherwise { kind, message, options }.
export function stocktakeLineUnitIssue(line = {}) {
  const { options, defaultCountUnit, needsChoice, basisPending, reading } = stocktakeCountUnitOptions(line);
  if (basisPending) {
    const choices = basisChoices(line, reading);
    const money = (value) => `£${value.toFixed(2)}`;
    return {
      kind: COUNT_UNIT_ISSUES.CASE_OR_ITEM,
      message: `Is ${money(packPrice(line))} the price of ${choices[0].label} (${money(choices[0].perBase)}/${reading.unit}) or of ${choices[1].label} (${money(choices[1].perBase)}/${reading.unit})?`,
      basisChoices: choices,
      options,
    };
  }
  const known = options.find((candidate) => candidate.countUnit === line.countUnit);
  if (line.countUnit && known) {
    if (line.countUnitConfirmed === false) {
      return { kind: COUNT_UNIT_ISSUES.FILE_UNIT, message: `${line.countUnitNote || "The unit needs checking"}, but the price is per ${known.label}. Choose what was counted.`, options };
    }
    return null;
  }
  // Lines saved before count units existed, or with no unit at all.
  const label = String(line.unit || "").trim();
  if (!label || needsChoice && !line.countUnit) {
    return { kind: COUNT_UNIT_ISSUES.MISSING, message: "No unit: choose what this count is in.", options };
  }
  const fallback = options.find((candidate) => candidate.countUnit === defaultCountUnit);
  if (fallback && fallback.factor === 1 && sameUnitText(label, fallback)) return null;
  // Saved with the pack itself as the unit ("6kg case" for a 6kg case): that is the priced pack.
  if (fallback && fallback.factor === 1 && line.packSize && packSignature(label) === packSignature(line.packSize)) return null;
  return {
    kind: COUNT_UNIT_ISSUES.MISMATCH,
    message: `Saved as "${label}", but the price is per ${fallback ? fallback.label : "pack"}. Choose what was counted.`,
    options,
  };
}

export function stocktakeLinesNeedingUnit(lines = []) {
  return lines.filter((line) => stocktakeLineUnitIssue(line));
}
