import path from "path";
import { promises as fs } from "fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { prisma } from "../../../../libs/db/prisma";
import { BadRequestError } from "../../../../libs/errors";
import { foldersService } from "../folders.service";

// The import template with the bank's own categories in its lists sheet, so
// the teacher picks them from the dropdown instead of typing them. The file
// is the template as made (styles, dropdowns, protection kept); only the
// category cells of the lists sheet are rewritten.

const TEMPLATE = path.resolve(process.cwd(), "src/assets/templates/question-import-template.xlsx");
const LISTS_SHEET = "القوائم";
const FIRST_COL = 4; // D: first category column
const CATEGORY_COLS = 50;
const SUB_ROWS = 60; // rows 4.. under each category

const colName = (n: number) => {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function bankTemplate(bankId: number): Promise<Buffer> {
  const bank = await foldersService.getFolder(bankId);
  if (bank.bank_id !== null) throw new BadRequestError("Not a bank");
  const file = await fs.readFile(TEMPLATE);
  const rows = await prisma.qb_categories.findMany({
    where: { bank_id: bankId },
    orderBy: [{ sort_order: "asc" }, { id: "asc" }],
    select: { id: true, name: true, parent_id: true },
  });
  // A bank without categories keeps the examples, to show how the sheet works.
  if (!rows.length) return file;

  const parts = unzipSync(new Uint8Array(file));
  const book = strFromU8(parts["xl/workbook.xml"]);
  const rels = strFromU8(parts["xl/_rels/workbook.xml.rels"]);
  const sheetTag = [...book.matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`name="${LISTS_SHEET}"`)
    || t.includes(`name="${[...LISTS_SHEET].map((c) => `&#${c.charCodeAt(0)};`).join("")}"`));
  const rid = sheetTag && /r:id="([^"]+)"/.exec(sheetTag)?.[1];
  const target = rid && new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*>`).exec(rels)?.[0].match(/Target="([^"]+)"/)?.[1];
  if (!target) return file;
  const sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  let xml = strFromU8(parts[sheetPath]);

  const top = rows.filter((r) => r.parent_id === null).slice(0, CATEGORY_COLS);
  const values = new Map<string, string>();
  top.forEach((c, i) => {
    const col = colName(FIRST_COL + i);
    values.set(`${col}3`, c.name);
    rows.filter((r) => r.parent_id === c.id).slice(0, SUB_ROWS).forEach((s, k) => values.set(`${col}${4 + k}`, s.name));
  });

  // Every category cell: the bank's value, or empty.
  const lastCol = FIRST_COL + CATEGORY_COLS - 1;
  xml = xml.replace(/<c r="([A-Z]+)(\d+)"([^>]*?)(\/>|>[\s\S]*?<\/c>)/g, (whole, letters: string, rowText: string, attrs: string) => {
    const row = Number(rowText);
    let col = 0;
    for (const ch of letters) col = col * 26 + ch.charCodeAt(0) - 64;
    if (col < FIRST_COL || col > lastCol || row < 3 || row > 3 + SUB_ROWS) return whole;
    const style = / s="\d+"/.exec(attrs)?.[0] ?? "";
    const value = values.get(`${letters}${row}`);
    return value
      ? `<c r="${letters}${row}"${style} t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`
      : `<c r="${letters}${row}"${style}/>`;
  });
  parts[sheetPath] = strToU8(xml);
  return Buffer.from(zipSync(parts, { level: 6 }));
}
