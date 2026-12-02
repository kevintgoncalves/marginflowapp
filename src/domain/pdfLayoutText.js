// Text of a PDF page laid out as it is printed: one line per row, cells left to right, and each
// cell placed at its column position.
//
// pdf.js returns text items in the order the PDF draws them, which is often not reading order:
// a TG Fruits row came out as "6 14-NOV MIXED BABY LEAF X500G BAG 0.00 21.60 3.60" (quantity
// before the date, total before the price), and blank cells vanished, so an Elite "1" could be a
// case or a split. Joining items with spaces in that order is what the invoice reader received.
// Here items are grouped into rows by their baseline (y) and placed by x, so headings and values
// line up and an empty column stays empty.

const CHAR_WIDTH = 5; // PDF points per output character: keeps columns aligned at a modest length.
const ROW_TOLERANCE = 2.5; // points: items whose baselines are this close are on the same row.

function itemBox(item = {}) {
  const transform = Array.isArray(item.transform) ? item.transform : [];
  const x = Number(transform[4]);
  const y = Number(transform[5]);
  const width = Number(item.width);
  return { x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0, width: Number.isFinite(width) && width > 0 ? width : String(item.str || "").length * CHAR_WIDTH };
}

export function layoutTextFromItems(items = []) {
  if (!Array.isArray(items) || !items.length) return "";
  const cells = items
    .filter((item) => typeof item?.str === "string" && item.str.trim())
    .map((item) => ({ text: item.str.replace(/\s+/g, " ").trim(), ...itemBox(item) }));
  if (!cells.length) return "";

  // Rows: highest y first (PDF y grows upwards); a row's baseline is its first item's y.
  cells.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const cell of cells) {
    const row = rows.find((candidate) => Math.abs(candidate.y - cell.y) <= ROW_TOLERANCE);
    if (row) row.cells.push(cell);
    else rows.push({ y: cell.y, cells: [cell] });
  }
  rows.sort((a, b) => b.y - a.y);

  const minX = Math.min(...cells.map((cell) => cell.x));
  return rows.map((row) => {
    row.cells.sort((a, b) => a.x - b.x);
    let line = "";
    let previousEnd = null;
    for (const cell of row.cells) {
      const column = Math.max(0, Math.round((cell.x - minX) / CHAR_WIDTH));
      const touching = previousEnd !== null && cell.x - previousEnd < CHAR_WIDTH * 1.2;
      if (!line) line = " ".repeat(column);
      else if (touching) line += " ";
      else line = line.length + 2 <= column ? line.padEnd(column) : `${line}  `;
      line += cell.text;
      previousEnd = cell.x + cell.width;
    }
    return line.replace(/\s+$/, "");
  }).join("\n");
}
