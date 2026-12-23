import { Crop, Sheet, SheetCell, Workbook } from "./xlsxReader";
import type { QuestionType } from "../questionInput";

// Turns the sheets of the import template into question drafts, with the
// problems of every row. Nothing here touches the database; media are only
// described (a picture in the sheet or a file name in the ZIP).

export const SHEET_QUESTIONS = "الأسئلة";
export const SHEET_MATCHING = "التوصيل";

export type MediaRef =
  | { from: "sheet"; path: string; crop: Crop | null }
  | { from: "zip"; name: string };

export interface Issue {
  sheet: "questions" | "matching" | "file";
  row: number | null;
  code: string;
  params?: Record<string, string | number>;
  warning?: boolean;
}

export interface DraftOption {
  text: string | null;
  image: MediaRef | null;
  is_correct: boolean;
  explanation_text: string | null;
  explanation_audio: MediaRef | null;
}

export interface DraftMatchItem {
  key: string;
  side: "left" | "right";
  text: string | null;
  image: MediaRef | null;
  match_key: string | null;
}

export interface Draft {
  row: number;
  no: number;
  type: QuestionType;
  passage_no: number | null;
  difficulty: string | null;
  category: string | null;
  subcategory: string | null;
  reference_no: string | null;
  stem_text: string | null;
  stem_image: MediaRef | null;
  stem_audio: MediaRef | null;
  explanation_mode: "none" | "combined_text" | "per_option" | "image";
  explanation_text: string | null;
  explanation_image: MediaRef | null;
  options: DraftOption[];
  matching_items: DraftMatchItem[];
}

export interface ParsedSheet {
  drafts: Draft[];
  // Drafts that did not come out whole, by row, with their number when known.
  rows: { row: number; no: number | null; type: QuestionType | null; preview: string | null }[];
  issues: Issue[];
}

// ---------- Text helpers ----------

const ARABIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;
const toLatinDigits = (s: string) => s.replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) & 0xf)));

// Loose form of an Arabic label: no diacritics or tatweel, one shape of alef,
// yeh and teh marbuta, single spaces.
export function loose(s: string): string {
  return s
    .normalize("NFC")
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const TYPES: Record<string, QuestionType> = {
  [loose("اختيار من متعدد")]: "mcq_single",
  [loose("اختيار متعدد الإجابات")]: "mcq_multi",
  [loose("صح أو خطأ")]: "true_false",
  [loose("مقالي")]: "essay",
  [loose("توصيل")]: "matching",
  [loose("قطعة")]: "passage",
};
const DIFFICULTIES: Record<string, string> = {
  [loose("سهل")]: "easy",
  [loose("متوسط")]: "medium",
  [loose("صعب")]: "hard",
  [loose("صعب جدًا")]: "very_hard",
};

const IMAGE_NAME = /^[^\\/:*?"<>|\r\n]+\.(png|jpe?g|gif|webp|avif|svg|bmp|tiff?)$/i;
const AUDIO_NAME = /^[^\\/:*?"<>|\r\n]+\.(mp3|wav|ogg|m4a|aac|webm|mp4)$/i;

const clean = (s: string | undefined | null) => {
  const t = (s ?? "").replace(/\r\n?/g, "\n").trim();
  return t ? t : null;
};

// ---------- Sheet access ----------

const headerName = (s: string) => loose(s.replace(/\*/g, ""));

class SheetView {
  readonly columns = new Map<string, number>();
  private floating = new Map<string, Sheet["images"]>();

  constructor(readonly sheet: Sheet) {
    for (const [col, cell] of sheet.cells.get(1) ?? []) {
      const name = headerName(cell.text);
      if (name && !this.columns.has(name)) this.columns.set(name, col);
    }
    for (const img of sheet.images) {
      const k = `${img.row}:${img.col}`;
      if (!this.floating.has(k)) this.floating.set(k, []);
      this.floating.get(k)!.push(img);
    }
  }

  col(name: string) {
    return this.columns.get(headerName(name)) ?? null;
  }

  cell(row: number, name: string): SheetCell | null {
    const c = this.col(name);
    return c ? this.sheet.cells.get(row)?.get(c) ?? null : null;
  }

  text(row: number, name: string) {
    return clean(this.cell(row, name)?.text);
  }

  // The text with its underlined words marked.
  underlined(row: number, name: string) {
    return clean(this.cell(row, name)?.underlined);
  }

  // The picture in the cell, or the one floating over it.
  picture(row: number, name: string): { ref: MediaRef | null; extra: number } {
    const c = this.col(name);
    if (!c) return { ref: null, extra: 0 };
    const placed = this.sheet.cells.get(row)?.get(c)?.image;
    const floating = this.floating.get(`${row}:${c}`) ?? [];
    const all: MediaRef[] = [
      ...(placed ? [{ from: "sheet" as const, path: placed, crop: null }] : []),
      ...floating.map((f) => ({ from: "sheet" as const, path: f.media, crop: f.crop })),
    ];
    return { ref: all[0] ?? null, extra: Math.max(0, all.length - 1) };
  }

  // Pictures sitting on a column that does not take pictures.
  strayPictures(rowFilter: (row: number) => boolean, pictureCols: Set<number>) {
    const out: { row: number; col: number }[] = [];
    for (const [row, cols] of this.sheet.cells) {
      for (const [col, cell] of cols) if (cell.image && !pictureCols.has(col) && rowFilter(row)) out.push({ row, col });
    }
    for (const img of this.sheet.images) if (!pictureCols.has(img.col) && rowFilter(img.row)) out.push({ row: img.row, col: img.col });
    return out;
  }

  rowNumbers() {
    const rows = new Set<number>(this.sheet.cells.keys());
    for (const img of this.sheet.images) rows.add(img.row);
    return [...rows].sort((a, b) => a - b);
  }
}

// ---------- Parsing ----------

export function parseWorkbook(book: Workbook): ParsedSheet {
  const issues: Issue[] = [];
  const qSheet = book.sheets.get(SHEET_QUESTIONS);
  if (!qSheet) {
    return { drafts: [], rows: [], issues: [{ sheet: "file", row: null, code: "no_questions_sheet" }] };
  }
  const q = new SheetView(qSheet);
  for (const required of ["م", "نوع السؤال", "نص السؤال"]) {
    if (!q.col(required)) issues.push({ sheet: "file", row: null, code: "missing_column", params: { column: required } });
  }
  if (issues.length) return { drafts: [], rows: [], issues };

  // Option numbers present in the header: الاختيار 1, الاختيار 2, ...
  const optionNos = [...q.columns.keys()]
    .map((name) => /^الاختيار (\d+)$/.exec(toLatinDigits(name))?.[1])
    .filter((n): n is string => !!n)
    .map(Number)
    .sort((a, b) => a - b);
  const optCol = (kind: string, n: number) => `${kind} ${n}`;

  const pictureColumns = new Set<number>();
  for (const name of ["صورة السؤال", "صورة الشرح", ...optionNos.flatMap((n) => [optCol("الاختيار", n), optCol("صورة الاختيار", n)])]) {
    const c = q.col(name);
    if (c) pictureColumns.add(c);
  }

  // The second row of the template explains each column; data starts after it.
  const hintRow = loose(q.sheet.cells.get(2)?.get(q.col("م")!)?.text ?? "") === loose("رقم الصف");
  const firstRow = hintRow ? 3 : 2;

  const rowIssues = new Map<number, Issue[]>();
  const add = (row: number, code: string, params?: Issue["params"], warning = false) => {
    if (!rowIssues.has(row)) rowIssues.set(row, []);
    rowIssues.get(row)!.push({ sheet: "questions", row, code, params, warning });
  };

  const drafts: Draft[] = [];
  const meta: ParsedSheet["rows"] = [];
  const seenNo = new Map<number, number>();

  for (const row of q.rowNumbers()) {
    if (row < firstRow) continue;
    const cellsOfRow = q.sheet.cells.get(row);
    const hasPicture = q.sheet.images.some((i) => i.row === row);
    if (!hasPicture && (!cellsOfRow || [...cellsOfRow.values()].every((c) => !clean(c.text) && !c.image))) continue;

    // Numbers Excel turned into dates or percents.
    for (const [col, cell] of cellsOfRow ?? []) {
      if (cell.converted) {
        const header = [...q.columns.entries()].find(([, c]) => c === col)?.[0] ?? "";
        const original = q.sheet.cells.get(1)?.get(col)?.text.replace(/\*/g, "").trim() ?? header;
        add(row, "converted_value", { column: original });
      }
    }

    const noText = q.text(row, "م");
    const no = noText && /^\d+$/.test(toLatinDigits(noText)) ? Number(toLatinDigits(noText)) : null;
    if (!no) add(row, noText ? "bad_no" : "missing_no");
    else if (seenNo.has(no)) add(row, "duplicate_no", { no, other_row: seenNo.get(no)! });
    else seenNo.set(no, row);

    const typeText = q.text(row, "نوع السؤال");
    const type = typeText ? TYPES[loose(typeText)] ?? null : null;
    if (!typeText) add(row, "missing_type");
    else if (!type) add(row, "bad_type", { value: typeText });

    const stemText = q.text(row, "نص السؤال");
    meta.push({ row, no, type, preview: stemText ? stemText.slice(0, 80) : null });
    if (!type) continue;

    const isPassage = type === "passage";
    const draft: Draft = {
      row, no: no ?? 0, type,
      passage_no: null,
      difficulty: null,
      category: q.text(row, "التصنيف"),
      subcategory: q.text(row, "التصنيف الفرعي"),
      reference_no: q.text(row, "الرقم المرجعي"),
      // Only the question keeps its underlined words, never the options.
      stem_text: stemText && q.underlined(row, "نص السؤال"),
      stem_image: null,
      stem_audio: null,
      explanation_mode: "none",
      explanation_text: null,
      explanation_image: null,
      options: [],
      matching_items: [],
    };

    if (draft.subcategory && !draft.category) add(row, "subcategory_without_category");
    if (draft.reference_no && draft.reference_no.length > 50) add(row, "reference_too_long");
    if (draft.category && draft.category.length > 255) add(row, "category_too_long");
    if (draft.subcategory && draft.subcategory.length > 255) add(row, "category_too_long");

    // Passage link.
    const passageText = q.text(row, "تبع القطعة رقم");
    if (passageText) {
      const p = toLatinDigits(passageText);
      if (!/^\d+$/.test(p)) add(row, "bad_passage_no", { value: passageText });
      else if (isPassage) add(row, "passage_in_passage");
      else draft.passage_no = Number(p);
    }

    // Difficulty: every question, not a passage.
    const diffText = q.text(row, "الصعوبة");
    if (isPassage) {
      if (diffText) add(row, "passage_ignores", { column: "الصعوبة" }, true);
    } else if (!diffText) add(row, "missing_difficulty");
    else {
      draft.difficulty = DIFFICULTIES[loose(diffText)] ?? null;
      if (!draft.difficulty) add(row, "bad_difficulty", { value: diffText });
    }

    // Stem media.
    draft.stem_image = mediaFromColumn(q, row, "صورة السؤال", "image", add);
    draft.stem_audio = audioFromColumn(q, row, "صوت السؤال", add);
    if (!draft.stem_text && !draft.stem_image && !draft.stem_audio) add(row, isPassage ? "empty_passage" : "empty_stem");

    // Options.
    const filled: { n: number; opt: DraftOption }[] = [];
    const takesOptions = type === "mcq_single" || type === "mcq_multi" || type === "true_false";
    for (const n of optionNos) {
      const cell = q.cell(row, optCol("الاختيار", n));
      const pic = q.picture(row, optCol("الاختيار", n));
      if (pic.extra) add(row, "many_pictures", { column: optCol("الاختيار", n) });
      let text = clean(cell?.text);
      let image: MediaRef | null = pic.ref;
      if (text && !image && IMAGE_NAME.test(text)) {
        image = { from: "zip", name: text };
        text = null;
      }
      const extraImage = mediaFromColumn(q, row, optCol("صورة الاختيار", n), "image", add);
      if (extraImage) {
        if (image) add(row, "two_option_images", { n });
        else image = extraImage;
      }
      const explanation = q.text(row, optCol("شرح الاختيار", n));
      const explanationAudio = audioFromColumn(q, row, optCol("صوت شرح", n), add);
      if (!text && !image) {
        if (explanation || explanationAudio) add(row, "detail_without_option", { n });
        continue;
      }
      filled.push({ n, opt: { text, image, is_correct: false, explanation_text: explanation, explanation_audio: explanationAudio } });
    }

    if (!takesOptions) {
      if (filled.length) add(row, "type_has_no_options");
    } else {
      // True/false with empty options gets the two usual words.
      if (type === "true_false" && filled.length === 0) {
        filled.push({ n: 1, opt: { text: "صح", image: null, is_correct: false, explanation_text: null, explanation_audio: null } });
        filled.push({ n: 2, opt: { text: "خطأ", image: null, is_correct: false, explanation_text: null, explanation_audio: null } });
      }
      // Options fill from the first column with no gaps, so the numbers in
      // "correct answer" mean the same thing to the teacher and to us.
      const gap = filled.findIndex((f, i) => f.n !== optionNos[i]);
      if (gap >= 0) add(row, "option_gap", { n: optionNos[gap] });
      draft.options = filled.map((f) => f.opt);

      if (type === "true_false" && draft.options.length !== 2) add(row, "true_false_two_options");
      else if (type !== "true_false" && draft.options.length < 2) add(row, "too_few_options");
    }

    // Correct answer.
    const answerText = q.text(row, "الإجابة الصحيحة");
    if (takesOptions) {
      if (!answerText) add(row, "missing_answer");
      else {
        const parts = toLatinDigits(answerText).split(/[\s,،;؛+\-/]+/).filter(Boolean);
        const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
        if (nums.some((x) => Number.isNaN(x) || x < 1)) add(row, "bad_answer", { value: answerText });
        else {
          const unique = [...new Set(nums)];
          const over = unique.find((x) => x > filled.length);
          if (over) add(row, "answer_out_of_range", { n: over, count: filled.length });
          else {
            unique.forEach((x) => { draft.options[x - 1].is_correct = true; });
            if ((type === "mcq_single" || type === "true_false") && unique.length !== 1) add(row, "one_answer_only");
            if (type === "mcq_multi" && unique.length < 2) add(row, "multi_needs_two");
          }
        }
      }
    } else if (answerText) add(row, "type_has_no_answer", undefined, true);

    // Explanation: one kind only.
    const explanationText = q.text(row, "الشرح");
    const explanationImage = mediaFromColumn(q, row, "صورة الشرح", "image", add);
    const perOption = draft.options.some((o) => o.explanation_text || o.explanation_audio);
    if (isPassage) {
      if (explanationText || explanationImage) add(row, "passage_ignores", { column: "الشرح" }, true);
    } else {
      const kinds = [explanationText && "text", explanationImage && "image", perOption && "per_option"].filter(Boolean);
      if (kinds.length > 1) add(row, "two_explanations");
      else if (explanationText) { draft.explanation_mode = "combined_text"; draft.explanation_text = explanationText; }
      else if (explanationImage) { draft.explanation_mode = "image"; draft.explanation_image = explanationImage; }
      else if (perOption) {
        draft.explanation_mode = "per_option";
        if (draft.options.some((o) => !o.explanation_text && !o.explanation_audio)) add(row, "explain_every_option");
      }
      if (type === "essay" && kinds.length === 0) add(row, "essay_needs_answer");
    }
    if (draft.explanation_mode !== "per_option") {
      draft.options.forEach((o) => { o.explanation_text = null; o.explanation_audio = null; });
    }

    drafts.push(draft);
  }

  // Pictures on columns that do not take pictures.
  for (const p of q.strayPictures((r) => r >= firstRow, pictureColumns)) {
    const header = q.sheet.cells.get(1)?.get(p.col)?.text.replace(/\*/g, "").trim() ?? "";
    add(p.row, "picture_wrong_column", { column: header });
  }

  // Passages and their questions.
  const byNo = new Map(drafts.map((d) => [d.no, d]));
  for (const d of drafts) {
    if (d.passage_no === null) continue;
    const p = byNo.get(d.passage_no);
    if (!p && !seenNo.has(d.passage_no)) add(d.row, "passage_not_found", { no: d.passage_no });
    else if (p && p.type !== "passage") add(d.row, "not_a_passage", { no: d.passage_no });
  }

  // Matching pairs.
  const matchingIssues = readMatching(book, drafts, issues);

  const failed = new Set([...rowIssues.entries()].filter(([, list]) => list.some((i) => !i.warning)).map(([r]) => r));
  for (const r of matchingIssues) failed.add(r);
  // A question of a passage that failed fails too.
  const failedNos = new Set(drafts.filter((d) => failed.has(d.row)).map((d) => d.no));
  for (const d of drafts) {
    if (d.passage_no !== null && (failedNos.has(d.passage_no) || !byNo.has(d.passage_no)) && !failed.has(d.row)) {
      if (seenNo.has(d.passage_no)) add(d.row, "passage_failed", { no: d.passage_no });
      failed.add(d.row);
    }
  }
  for (const m of meta) if (!m.type) failed.add(m.row);

  for (const list of rowIssues.values()) issues.push(...list);
  issues.sort((a, b) => (a.sheet === b.sheet ? (a.row ?? 0) - (b.row ?? 0) : a.sheet < b.sheet ? 1 : -1));
  return {
    drafts: drafts.map((d) => ({ ...d, failed: failed.has(d.row) }) as Draft & { failed: boolean }),
    rows: meta,
    issues,
  };
}

function mediaFromColumn(
  q: SheetView, row: number, column: string, kind: "image",
  add: (row: number, code: string, params?: Issue["params"]) => void,
): MediaRef | null {
  const pic = q.picture(row, column);
  if (pic.extra) add(row, "many_pictures", { column });
  if (pic.ref) return pic.ref;
  const text = q.text(row, column);
  if (!text) return null;
  if (!IMAGE_NAME.test(text)) {
    add(row, "not_an_image_name", { column, value: text });
    return null;
  }
  return { from: "zip", name: text };
}

function audioFromColumn(
  q: SheetView, row: number, column: string,
  add: (row: number, code: string, params?: Issue["params"]) => void,
): MediaRef | null {
  const text = q.text(row, column);
  if (!text) return null;
  if (!AUDIO_NAME.test(text)) {
    add(row, "not_an_audio_name", { column, value: text });
    return null;
  }
  return { from: "zip", name: text };
}

// Reads the matching sheet into the matching questions; returns the question
// rows that fail because of it.
function readMatching(book: Workbook, drafts: Draft[], issues: Issue[]): Set<number> {
  const failed = new Set<number>();
  const matching = drafts.filter((d) => d.type === "matching");
  const sheet = book.sheets.get(SHEET_MATCHING);
  if (!sheet) {
    for (const d of matching) {
      issues.push({ sheet: "questions", row: d.row, code: "no_matching_sheet" });
      failed.add(d.row);
    }
    return failed;
  }
  const m = new SheetView(sheet);
  const byNo = new Map(matching.map((d) => [d.no, d]));
  const allNos = new Set(drafts.map((d) => d.no));
  const hintRow = loose(sheet.cells.get(2)?.get(m.col("رقم السؤال") ?? -1)?.text ?? "").startsWith(loose("رقم"));
  const firstRow = hintRow ? 3 : 2;
  const count = new Map<number, number>();
  const pictureCols = new Set([m.col("العمود الأول"), m.col("العمود الثاني")].filter((c): c is number => !!c));
  const badRows = new Set<number>();
  const addM = (row: number, code: string, params?: Issue["params"]) => {
    issues.push({ sheet: "matching", row, code, params });
    badRows.add(row);
  };

  for (const row of m.rowNumbers()) {
    if (row < firstRow) continue;
    const noText = m.text(row, "رقم السؤال");
    const leftText = m.text(row, "العمود الأول");
    const rightText = m.text(row, "العمود الثاني");
    const leftPic = m.picture(row, "العمود الأول");
    const rightPic = m.picture(row, "العمود الثاني");
    if (!noText && !leftText && !rightText && !leftPic.ref && !rightPic.ref) continue;

    const no = noText && /^\d+$/.test(toLatinDigits(noText)) ? Number(toLatinDigits(noText)) : null;
    if (!no) { addM(row, noText ? "bad_no" : "missing_question_no"); continue; }
    const d = byNo.get(no);
    if (!d) {
      addM(row, allNos.has(no) ? "not_a_matching_question" : "matching_question_not_found", { no });
      continue;
    }
    const side = (text: string | null, pic: { ref: MediaRef | null; extra: number }, column: string) => {
      if (pic.extra) addM(row, "many_pictures", { column });
      if (pic.ref) return { text: text, image: pic.ref };
      if (text && IMAGE_NAME.test(text)) return { text: null, image: { from: "zip", name: text } as MediaRef };
      return { text, image: null };
    };
    const left = side(leftText, leftPic, "العمود الأول");
    const right = side(rightText, rightPic, "العمود الثاني");
    if (!right.text && !right.image) {
      addM(row, "matching_right_empty");
      failed.add(d.row);
      continue;
    }
    const i = (count.get(no) ?? 0) + 1;
    count.set(no, i);
    const rightKey = `r${i}`;
    d.matching_items.push({ key: rightKey, side: "right", text: right.text, image: right.image, match_key: null });
    if (left.text || left.image) {
      d.matching_items.push({ key: `l${i}`, side: "left", text: left.text, image: left.image, match_key: rightKey });
    }
    (d as any).matchingRows = [...((d as any).matchingRows ?? []), row];
  }
  for (const p of m.strayPictures((r) => r >= firstRow, pictureCols)) {
    addM(p.row, "picture_wrong_column", { column: sheet.cells.get(1)?.get(p.col)?.text ?? "" });
  }
  for (const d of matching) {
    const rows: number[] = (d as any).matchingRows ?? [];
    if (rows.some((r) => badRows.has(r))) failed.add(d.row);
    if (!d.matching_items.some((x) => x.side === "left")) {
      issues.push({ sheet: "questions", row: d.row, code: "matching_needs_pairs" });
      failed.add(d.row);
    }
    // Left items come first so the editor shows them in order.
    d.matching_items.sort((a, b) => (a.side === b.side ? 0 : a.side === "left" ? -1 : 1));
  }
  return failed;
}
