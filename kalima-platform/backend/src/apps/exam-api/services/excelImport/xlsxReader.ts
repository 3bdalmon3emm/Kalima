import path from "path";
import { unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";

// Reads the parts of an .xlsx file the question import needs: the text of
// every cell, pictures placed inside cells ("Place in Cell"), and pictures
// floating over the sheet with the cell their top corner sits on. Rows and
// columns are 1-based.

export interface Crop { l: number; t: number; r: number; b: number } // fractions 0..1

export interface SheetCell {
  text: string;
  // A number Excel shows as a date, a time or a percent: what the teacher
  // typed is lost, so the importer reports it.
  converted: boolean;
  // Path of the picture placed in the cell, inside the package.
  image: string | null;
}

export interface FloatingImage { row: number; col: number; media: string; crop: Crop | null }

export interface Sheet {
  name: string;
  cells: Map<number, Map<number, SheetCell>>;
  images: FloatingImage[];
}

export interface Workbook {
  sheets: Map<string, Sheet>;
  file(pathInPackage: string): Uint8Array | undefined;
}

export class XlsxError extends Error {}

const MAX_UNZIPPED = 400 * 1024 * 1024;

const ARRAYS = new Set([
  "sheet", "Relationship", "si", "r", "c", "numFmt", "xf",
  "twoCellAnchor", "oneCellAnchor", "absoluteAnchor", "pic", "grpSp", "AlternateContent", "Choice", "Fallback",
  "metadataType", "futureMetadata", "bk", "rc", "rv", "rel", "s", "k", "ext",
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: true,
  isArray: (name, jpath) => ARRAYS.has(name) || jpath.endsWith("rv.v") || jpath.endsWith("sheetData.row"),
});

const arr = <T = any>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

// Text of an element that may be a plain string or { "#text": ... }.
function textOf(node: any): string {
  if (node === undefined || node === null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (typeof node === "object" && "#text" in node) return String(node["#text"]);
  return "";
}

// Excel writes control characters as _xHHHH_.
const decodeEscapes = (s: string) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

// Text of a shared or inline string: plain <t>, or rich text runs <r><t>.
function stringItem(si: any): string {
  if (!si) return "";
  const runs = arr(si.r);
  const s = runs.length ? runs.map((r) => textOf(r.t)).join("") : textOf(si.t);
  return decodeEscapes(s);
}

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function cellRef(ref: string): { row: number; col: number } | null {
  const m = /^([A-Za-z]+)(\d+)$/.exec(ref || "");
  return m ? { col: colIndex(m[1]), row: Number(m[2]) } : null;
}

// Built-in number formats that show a date, a time or a percent.
const CONVERTING_BUILTIN = new Set([9, 10, 14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function convertingCode(code: string): boolean {
  const bare = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "");
  return /%/.test(bare) || /[dmyhs]/i.test(bare.replace(/General/gi, ""));
}

export function readWorkbook(data: Uint8Array): Workbook {
  let files: Record<string, Uint8Array>;
  try {
    let total = 0;
    files = unzipSync(data, {
      filter(f) {
        total += f.originalSize;
        if (total > MAX_UNZIPPED) throw new XlsxError("too_big");
        return true;
      },
    });
  } catch (err) {
    if (err instanceof XlsxError) throw err;
    throw new XlsxError("not_xlsx");
  }
  // Paths in a package are case-insensitive.
  const byLower = new Map(Object.keys(files).map((k) => [k.toLowerCase(), k]));
  const raw = (p: string) => {
    const key = byLower.get(p.replace(/^\//, "").toLowerCase());
    return key ? files[key] : undefined;
  };
  const xml = (p: string): any => {
    const bytes = raw(p);
    if (!bytes) return null;
    try {
      return parser.parse(Buffer.from(bytes).toString("utf8"));
    } catch {
      throw new XlsxError("not_xlsx");
    }
  };
  const relsOf = (part: string) => {
    const dir = path.posix.dirname(part);
    const doc = xml(`${dir}/_rels/${path.posix.basename(part)}.rels`);
    return arr(doc?.Relationships?.Relationship).map((r: any) => ({
      id: String(r["@_Id"]),
      type: String(r["@_Type"] || ""),
      target: String(r["@_Target"] || "").startsWith("/")
        ? String(r["@_Target"]).slice(1)
        : path.posix.normalize(`${dir}/${r["@_Target"]}`),
    }));
  };

  const book = xml("xl/workbook.xml");
  if (!book?.workbook) throw new XlsxError("not_xlsx");
  const bookRels = relsOf("xl/workbook.xml");

  const sst = arr(xml("xl/sharedStrings.xml")?.sst?.si).map(stringItem);

  // Styles: which cell formats turn a typed value into a date or percent.
  const styles = xml("xl/styles.xml")?.styleSheet;
  const customCodes = new Map<number, string>(
    arr(styles?.numFmts?.numFmt).map((f: any) => [Number(f["@_numFmtId"]), String(f["@_formatCode"] || "")]),
  );
  const xfConverts = arr(styles?.cellXfs?.xf).map((xf: any) => {
    const id = Number(xf["@_numFmtId"] || 0);
    return CONVERTING_BUILTIN.has(id) || (customCodes.has(id) && convertingCode(customCodes.get(id)!));
  });

  const cellImages = readCellImages(xml, relsOf);

  const sheets = new Map<string, Sheet>();
  for (const s of arr(book.workbook.sheets?.sheet)) {
    const name = String(s["@_name"] || "");
    const rel = bookRels.find((r) => r.id === s["@_id"]);
    if (!rel) continue;
    const doc = xml(rel.target)?.worksheet;
    if (!doc) continue;
    const cells = new Map<number, Map<number, SheetCell>>();
    for (const row of arr(doc.sheetData?.row)) {
      for (const c of arr(row.c)) {
        const ref = cellRef(String(c["@_r"] || ""));
        if (!ref) continue;
        const type = c["@_t"];
        const v = textOf(c.v);
        let text = "";
        let converted = false;
        let image: string | null = null;
        if (type === "s") text = sst[Number(v)] ?? "";
        else if (type === "inlineStr") text = stringItem(c.is);
        else if (type === "str" || type === "b") text = decodeEscapes(v);
        else if (type === "e") text = "";
        else {
          text = v;
          converted = v !== "" && xfConverts[Number(c["@_s"] || 0)] === true;
        }
        if (c["@_vm"] !== undefined) image = cellImages(Number(c["@_vm"]));
        if (!text && !image) continue;
        if (!cells.has(ref.row)) cells.set(ref.row, new Map());
        cells.get(ref.row)!.set(ref.col, { text, converted, image });
      }
    }
    const images: FloatingImage[] = [];
    for (const d of relsOf(rel.target).filter((r) => r.type.endsWith("/drawing"))) {
      const drawing = xml(d.target)?.wsDr;
      if (!drawing) continue;
      const media = relsOf(d.target);
      const anchors = [...arr(drawing.twoCellAnchor), ...arr(drawing.oneCellAnchor)];
      for (const a of anchors) {
        const from = a.from;
        if (!from) continue;
        for (const pic of picturesIn(a)) {
          const target = media.find((m) => m.id === pic.blipFill?.blip?.["@_embed"])?.target;
          if (!target) continue;
          images.push({ row: Number(textOf(from.row)) + 1, col: Number(textOf(from.col)) + 1, media: target, crop: cropOf(pic.blipFill?.srcRect) });
        }
      }
    }
    sheets.set(name, { name, cells, images });
  }
  return { sheets, file: raw };
}

// Pictures inside an anchor, also inside groups and compatibility wrappers.
function picturesIn(node: any): any[] {
  const out: any[] = [];
  const walk = (n: any) => {
    if (!n || typeof n !== "object") return;
    for (const p of arr(n.pic)) out.push(p);
    for (const g of arr(n.grpSp)) walk(g);
    for (const ac of arr(n.AlternateContent)) {
      const choice = arr(ac.Choice)[0];
      walk(choice ?? arr(ac.Fallback)[0]);
    }
  };
  walk(node);
  return out;
}

function cropOf(rect: any): Crop | null {
  if (!rect) return null;
  const f = (k: string) => Math.max(0, Math.min(100000, Number(rect[`@_${k}`] || 0))) / 100000;
  const crop = { l: f("l"), t: f("t"), r: f("r"), b: f("b") };
  return crop.l || crop.t || crop.r || crop.b ? crop : null;
}

// Pictures placed in cells: cell vm -> metadata -> rich value -> image
// relationship -> media file.
function readCellImages(xml: (p: string) => any, relsOf: (p: string) => { id: string; target: string }[]) {
  const meta = xml("xl/metadata.xml")?.metadata;
  const values = xml("xl/richData/rdrichvalue.xml")?.rvData;
  const structures = xml("xl/richData/rdrichvaluestructure.xml")?.rvStructures;
  const relList = xml("xl/richData/richValueRel.xml")?.richValueRels;
  if (!meta || !values || !structures || !relList) return (_vm: number): string | null => null;

  const types = arr(meta.metadataTypes?.metadataType).map((t: any) => String(t["@_name"]));
  const future = arr(meta.futureMetadata).find((f: any) => f["@_name"] === "XLRICHVALUE");
  const futureBlocks = arr(future?.bk);
  const valueBlocks = arr(meta.valueMetadata?.bk);
  const rvs = arr(values.rv);
  const structs = arr(structures.s);
  const rels = arr(relList.rel).map((r: any) => r["@_id"]);
  const targets = relsOf("xl/richData/richValueRel.xml");

  return (vm: number): string | null => {
    const rc = arr(valueBlocks[vm - 1]?.rc)[0];
    if (!rc || types[Number(rc["@_t"]) - 1] !== "XLRICHVALUE") return null;
    const ext = arr(futureBlocks[Number(rc["@_v"])]?.extLst?.ext);
    const rvb = ext.map((e: any) => e.rvb).find(Boolean);
    const rv = rvs[Number(rvb?.["@_i"])];
    if (!rv) return null;
    const keys = arr(structs[Number(rv["@_s"])]?.k).map((k: any) => String(k["@_n"]));
    const at = keys.indexOf("_rvRel:LocalImageIdentifier");
    if (at < 0) return null;
    const relId = rels[Number(textOf(arr(rv.v)[at]))];
    return targets.find((t) => t.id === relId)?.target ?? null;
  };
}

// Files of the ZIP sent with the sheet, by lower-case file name. Folders are
// ignored; two files with the same name are marked ambiguous.
export function readMediaZip(data: Uint8Array | null) {
  const files = new Map<string, { name: string; data: Uint8Array } | "ambiguous">();
  if (!data) return files;
  let unzipped: Record<string, Uint8Array>;
  try {
    let total = 0;
    unzipped = unzipSync(data, {
      filter(f) {
        if (f.name.startsWith("__MACOSX/") || f.name.endsWith("/")) return false;
        total += f.originalSize;
        if (total > MAX_UNZIPPED) throw new XlsxError("zip_too_big");
        return true;
      },
    });
  } catch (err) {
    if (err instanceof XlsxError) throw err;
    throw new XlsxError("not_zip");
  }
  for (const [full, bytes] of Object.entries(unzipped)) {
    const name = path.posix.basename(full.replace(/\\/g, "/"));
    if (!name || name.startsWith("._")) continue;
    const key = name.normalize("NFC").toLowerCase();
    files.set(key, files.has(key) ? "ambiguous" : { name, data: bytes });
  }
  return files;
}
