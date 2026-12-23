import crypto from "crypto";
import os from "os";
import path from "path";
import { promises as fs, mkdirSync, rmSync } from "fs";
import sharp from "sharp";
import multer from "multer";
import { NextFunction, Request, Response } from "express";
import { prisma } from "../../../../libs/db/prisma";
import type { PrismaClient } from "../../../../libs/db/prisma";
import { BadRequestError, NotFoundError, ValidationError } from "../../../../libs/errors";
import { foldersService } from "../folders.service";
import { questionsService } from "../questions.service";
import { AUDIO_MAX_MB, IMAGE_MAX_MB, mediaService } from "../media.service";
import { parseQuestionInput, QuestionInput } from "../questionInput";
import { stripUnderline } from "../underline";
import { loose, Draft, Issue, MediaRef, parseWorkbook } from "./rows";
import { MediaZip, readMediaZip, readWorkbook, Workbook, XlsxError } from "./xlsxReader";

// Questions from an Excel file. Two steps: check (reads everything and
// reports every problem, writes nothing) and import (stores the media, then
// the categories and questions in one transaction, so a failure leaves
// nothing half done). The import runs in the background and reports its
// progress. The uploaded files wait in a temp folder between the two steps and
// pictures are read from there one at a time, so a big file costs no memory.

type Draftx = Draft & { failed: boolean };

const JOB_TTL_MS = 60 * 60 * 1000;
const TEMP_ROOT = path.join(os.tmpdir(), "kalima-question-import");
// Files left by a run that ended in the middle.
rmSync(TEMP_ROOT, { recursive: true, force: true });

const AUDIO_MIME: Record<string, string> = {
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", mp4: "audio/mp4", aac: "audio/aac", webm: "audio/webm",
};
const IMAGE_MIME: Record<string, string> = {
  jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", heif: "image/avif",
};

interface Job {
  id: string;
  user_id: number;
  folder_id: number;
  bank_id: number;
  dir: string;
  created_at: number;
  status: "checked" | "importing" | "done" | "failed";
  progress: { done: number; total: number };
  imported: number;
  // Questions left out because the folder already had them.
  already: number;
  error: string | null;
}

interface Report {
  job_id: string;
  total: number;
  ready: number;
  already: number;
  failed_rows: number;
  issues: Issue[];
  rows: { row: number; no: number | null; type: string | null; preview: string | null; ok: boolean }[];
  new_categories: string[];
}

// The bytes of one media reference, or the reason it cannot be used.
type Resolved = { ok: true; data: Buffer; mime: string; name: string } | { ok: false; code: string; params?: Record<string, string | number> };

class ExcelImportService {
  private jobs = new Map<string, Job>();

  constructor(private db: PrismaClient = prisma) {}

  // ---------- Check ----------

  async check(folderId: number, sheetFile: Express.Multer.File | undefined, zipFile: Express.Multer.File | undefined, userId: number): Promise<Report> {
    if (!sheetFile) throw new BadRequestError("Choose the Excel file");
    if (sheetFile.size + (zipFile?.size ?? 0) > IMPORT_MAX_MB * 1024 * 1024) {
      throw new BadRequestError(`Files must be ${IMPORT_MAX_MB} MB or smaller together`);
    }
    const folder = await foldersService.getFolder(folderId);
    await foldersService.assertUsable(folder);
    this.sweep();

    const id = crypto.randomUUID();
    const dir = path.join(TEMP_ROOT, id);
    await fs.mkdir(dir, { recursive: true });
    await fs.rename(sheetFile.path, path.join(dir, "sheet.xlsx"));
    if (zipFile) await fs.rename(zipFile.path, path.join(dir, "media.zip"));

    const job: Job = {
      id, user_id: userId, folder_id: folderId, bank_id: foldersService.bankIdOf(folder), dir,
      created_at: Date.now(), status: "checked", progress: { done: 0, total: 0 }, imported: 0, already: 0, error: null,
    };
    try {
      const { report, close } = await this.analyse(job);
      close();
      this.jobs.set(id, job);
      return report;
    } catch (err) {
      await fs.rm(dir, { recursive: true, force: true });
      throw err;
    }
  }

  // Reads the files of a job and checks every row: the sheet rules, the
  // media, and the same rules as saving a question by hand.
  private async analyse(job: Job) {
    const zipPath = path.join(job.dir, "media.zip");
    const hasZip = await fs.access(zipPath).then(() => true, () => false);
    let book: Workbook;
    let zip: MediaZip | null = null;
    try {
      book = await readWorkbook(path.join(job.dir, "sheet.xlsx"));
    } catch (err) {
      throw new BadRequestError(err instanceof XlsxError && err.message === "too_big" ? "The Excel file is too big" : "This is not an Excel (.xlsx) file");
    }
    try {
      if (hasZip) zip = await readMediaZip(zipPath);
    } catch {
      book.close();
      throw new BadRequestError("The media file is not a ZIP file");
    }
    const close = () => { book.close(); zip?.close(); };
    try {
      return { ...(await this.analyseBook(job, book, zip)), close };
    } catch (err) {
      close();
      throw err;
    }
  }

  private async analyseBook(job: Job, book: Workbook, zip: MediaZip | null) {
    const parsed = parseWorkbook(book);
    const issues = [...parsed.issues];
    const drafts = parsed.drafts as Draftx[];
    const fail = (d: Draftx, code: string, params?: Issue["params"], sheet: Issue["sheet"] = "questions") => {
      issues.push({ sheet, row: d.row, code, params });
      d.failed = true;
    };

    // Media: every reference must lead to a usable file.
    const load = (ref: MediaRef, kind: "image" | "audio") => this.resolveMedia(ref, kind, book, zip);
    const problems = new Map<string, Extract<Resolved, { ok: false }> | null>();
    for (const d of drafts) {
      for (const { ref, kind } of mediaOf(d)) {
        const key = mediaKey(ref, kind);
        if (!problems.has(key)) {
          const r = await load(ref, kind);
          problems.set(key, r.ok ? null : r as Extract<Resolved, { ok: false }>);
        }
        const bad = problems.get(key);
        if (bad) fail(d, bad.code, bad.params);
      }
    }

    // Final gate: the rules of saving a question by hand.
    for (const d of drafts) {
      if (d.failed) continue;
      try {
        parseQuestionInput(this.body(d, () => 1, d.category ? 1 : null, d.subcategory ? 1 : null));
      } catch (err) {
        if (err instanceof ValidationError) fail(d, "rule", { message: err.errors.map((e) => (typeof e === "string" ? e : e.message)).join(" · ") });
        else throw err;
      }
    }
    // A question of a passage that failed here fails too.
    const failedPassages = new Set(drafts.filter((d) => d.type === "passage" && d.failed).map((d) => d.no));
    for (const d of drafts) {
      if (!d.failed && d.passage_no !== null && failedPassages.has(d.passage_no)) fail(d, "passage_failed", { no: d.passage_no });
    }

    // Reference numbers already in the bank: imported anyway, with a note.
    const refs = [...new Set(drafts.filter((d) => !d.failed && d.reference_no).map((d) => d.reference_no!))];
    if (refs.length) {
      const taken = await this.db.qb_questions.findMany({
        where: { reference_no: { in: refs }, archived_at: null, folder: { OR: [{ id: job.bank_id }, { bank_id: job.bank_id }] } },
        select: { reference_no: true },
      });
      const takenSet = new Set(taken.map((t) => t.reference_no));
      for (const d of drafts) {
        if (!d.failed && d.reference_no && takenSet.has(d.reference_no)) {
          issues.push({ sheet: "questions", row: d.row, code: "reference_exists", params: { value: d.reference_no }, warning: true });
        }
      }
    }

    // Categories that do not exist yet.
    const existing = await this.db.qb_categories.findMany({ where: { bank_id: job.bank_id }, select: { id: true, name: true, parent_id: true } });
    const newCategories: string[] = [];
    const seen = new Set<string>();
    for (const d of drafts) {
      if (d.failed || !d.category) continue;
      const cat = existing.find((c) => c.parent_id === null && loose(c.name) === loose(d.category!));
      const label = d.subcategory ? `${d.category} / ${d.subcategory}` : d.category;
      const missing = !cat || (d.subcategory && !existing.some((c) => c.parent_id === cat.id && loose(c.name) === loose(d.subcategory!)));
      if (missing && !seen.has(loose(label))) {
        seen.add(loose(label));
        newCategories.push(label);
      }
    }

    const ok = drafts.filter((d) => !d.failed);
    const already = await this.alreadyInFolder(job.folder_id, ok);
    // A question left out as already there needs no note about its number.
    const notes = issues.filter((i) => !(i.code === "reference_exists" && already.skip.has(i.row!)));
    issues.length = 0;
    issues.push(...notes, ...already.differs);
    const failedRows = new Set(parsed.rows.map((r) => r.row).filter((r) => !ok.some((d) => d.row === r)));
    issues.sort((a, b) => (a.sheet === b.sheet ? (a.row ?? 0) - (b.row ?? 0) : a.sheet === "file" ? -1 : a.sheet === "questions" ? -1 : 1));
    const report: Report = {
      job_id: job.id,
      total: parsed.rows.length,
      ready: ok.filter((d) => !already.skip.has(d.row)).length,
      already: already.skip.size,
      failed_rows: failedRows.size,
      issues,
      rows: parsed.rows.map((r) => ({ ...r, ok: !failedRows.has(r.row) })),
      new_categories: newCategories,
    };
    return { report, drafts: ok, load, already };
  }

  // Questions of the file that are already in the folder: the same file sent
  // again after fixing its problems. They are left out so nothing is added
  // twice. A question counts as the same when its type, text, options and
  // reference number match; a question with no text at all (only pictures)
  // is never taken for another one. A passage already there keeps its place
  // and gets only its new questions. The import never changes a question that
  // is there (students may have taken it), so a different answer is reported.
  private async alreadyInFolder(folderId: number, drafts: Draftx[]) {
    const skip = new Set<number>();
    const differs: Issue[] = [];
    const passageIds = new Map<number, number>();
    const rows = await this.db.qb_questions.findMany({
      where: { folder_id: folderId, archived_at: null },
      select: {
        id: true, passage_id: true, type: true, stem_text: true, reference_no: true,
        explanation_mode: true, explanation_text: true,
        options: { where: { removed_at: null }, orderBy: [{ sort_order: "asc" }, { id: "asc" }], select: { text: true, image_id: true, is_correct: true } },
        matching_items: { where: { removed_at: null }, orderBy: [{ side: "asc" }, { sort_order: "asc" }, { id: "asc" }], select: { id: true, side: true, text: true, image_id: true, match_item_id: true } },
      },
    });
    if (!rows.length) return { skip, passageIds, differs };
    const top = new Map<string, number>();
    const children = new Set<string>();
    // The answers found in the folder for each question.
    const answers = new Map<string, Set<string>>();
    for (const r of rows) {
      const key = fingerprint(r.type, r.stem_text, r.options, r.matching_items, r.reference_no);
      const full = `${r.passage_id ?? ""}|${key}`;
      if (r.passage_id === null) { if (!top.has(key)) top.set(key, r.id); } else children.add(full);
      if (!answers.has(full)) answers.set(full, new Set());
      answers.get(full)!.add(answerOf(r.type, r, r.matching_items.map((m) => ({ side: m.side, key: m.id, match: m.match_item_id }))));
    }
    const keyOf = (d: Draftx) => fingerprint(
      d.type, d.stem_text,
      d.options.map((o) => ({ text: o.text, image_id: o.image ? 1 : null })),
      d.matching_items.map((m) => ({ text: m.text, image_id: m.image ? 1 : null })),
      d.reference_no,
    );
    const compare = (d: Draftx, full: string) => {
      const inFolder = [...answers.get(full)!];
      const inFile = answerOf(d.type, d, d.matching_items.map((m) => ({ side: m.side, key: m.key, match: m.match_key })));
      if (inFolder.includes(inFile)) return;
      const numbers = d.options.length > 0;
      differs.push({
        sheet: "questions", row: d.row, warning: true,
        code: numbers ? "answer_differs" : "answer_differs_text",
        params: numbers ? { file: inFile, bank: inFolder[0] } : undefined,
      });
    };
    const hasText = (d: Draftx) => !!(d.stem_text || d.options.some((o) => o.text) || d.matching_items.some((m) => m.text));
    for (const d of drafts) {
      if (d.passage_no !== null || !hasText(d)) continue;
      const id = top.get(keyOf(d));
      if (id === undefined) continue;
      skip.add(d.row);
      compare(d, `|${keyOf(d)}`);
      if (d.type === "passage") passageIds.set(d.no, id);
    }
    for (const d of drafts) {
      if (d.passage_no === null || !hasText(d)) continue;
      const pid = passageIds.get(d.passage_no);
      const full = `${pid}|${keyOf(d)}`;
      if (pid === undefined || !children.has(full)) continue;
      skip.add(d.row);
      compare(d, full);
    }
    return { skip, passageIds, differs };
  }

  private async resolveMedia(
    ref: MediaRef, kind: "image" | "audio", book: Workbook, zip: MediaZip | null,
  ): Promise<Resolved> {
    let size: number;
    let name: string;
    let read: () => Promise<Buffer>;
    if (ref.from === "zip") {
      const f = zip?.find(ref.name) ?? null;
      if (!f) return { ok: false, code: zip ? "file_not_in_zip" : "needs_zip", params: { name: ref.name } };
      if (f === "ambiguous") return { ok: false, code: "file_twice_in_zip", params: { name: ref.name } };
      ({ size, name, read } = f);
    } else {
      const inBook = book.fileSize(ref.path);
      if (inBook === null) return { ok: false, code: "picture_missing" };
      size = inBook;
      name = path.posix.basename(ref.path);
      read = () => book.file(ref.path);
    }

    if (kind === "audio") {
      const mime = AUDIO_MIME[name.split(".").pop()!.toLowerCase()];
      if (!mime) return { ok: false, code: "audio_format", params: { name } };
      if (size > AUDIO_MAX_MB * 1024 * 1024) return { ok: false, code: "audio_too_big", params: { name, mb: AUDIO_MAX_MB } };
      try {
        return { ok: true, data: await read(), mime, name };
      } catch {
        return { ok: false, code: "audio_unreadable", params: { name } };
      }
    }

    if (size > IMAGE_MAX_MB * 1024 * 1024) return { ok: false, code: "image_too_big", params: { name, mb: IMAGE_MAX_MB } };
    try {
      let data = await read();
      const metaInfo = await sharp(data).metadata();
      let mime = metaInfo.format ? IMAGE_MIME[metaInfo.format] : undefined;
      // Pictures cropped in Excel keep the whole image; the crop is applied here.
      const crop = ref.from === "sheet" ? ref.crop : null;
      if (crop && metaInfo.width && metaInfo.height && mime !== "image/svg+xml") {
        const left = Math.round(metaInfo.width * crop.l);
        const top = Math.round(metaInfo.height * crop.t);
        const width = Math.max(1, Math.round(metaInfo.width * (1 - crop.l - crop.r)));
        const height = Math.max(1, Math.round(metaInfo.height * (1 - crop.t - crop.b)));
        data = await sharp(data).extract({ left, top, width: Math.min(width, metaInfo.width - left), height: Math.min(height, metaInfo.height - top) }).png().toBuffer();
        mime = "image/png";
      } else if (!mime) {
        // Readable but not a web format (TIFF, ...): stored as PNG.
        data = await sharp(data).png().toBuffer();
        mime = "image/png";
      }
      return { ok: true, data, mime, name };
    } catch {
      return { ok: false, code: "image_unreadable", params: { name } };
    }
  }

  // The request body of saving the draft by hand, with media ids from getId.
  private body(d: Draftx, getId: (ref: MediaRef, kind: "image" | "audio") => number, categoryId: number | null, subcategoryId: number | null) {
    const mid = (ref: MediaRef | null, kind: "image" | "audio") => (ref ? getId(ref, kind) : null);
    return {
      type: d.type,
      difficulty: d.difficulty,
      category_id: categoryId,
      subcategory_id: subcategoryId,
      reference_no: d.reference_no,
      stem_text: d.stem_text,
      stem_image_id: mid(d.stem_image, "image"),
      stem_audio_id: mid(d.stem_audio, "audio"),
      explanation_mode: d.explanation_mode,
      explanation_text: d.explanation_text,
      explanation_image_id: mid(d.explanation_image, "image"),
      font: "default",
      options: d.options.map((o) => ({
        text: o.text,
        image_id: mid(o.image, "image"),
        label: null,
        is_correct: o.is_correct,
        explanation_text: o.explanation_text,
        explanation_audio_id: mid(o.explanation_audio, "audio"),
      })),
      matching_items: d.matching_items.map((m) => ({
        key: m.key, side: m.side, text: m.text, image_id: mid(m.image, "image"), audio_id: null, match_key: m.match_key,
      })),
    };
  }

  // ---------- Import ----------

  async start(jobId: string, userId: number) {
    const job = this.own(jobId, userId);
    if (job.status === "importing") throw new BadRequestError("This file is being imported");
    if (job.status === "done") throw new BadRequestError("This file was already imported");
    const folder = await foldersService.getFolder(job.folder_id);
    await foldersService.assertUsable(folder);
    // One import at a time in a folder: two together would not see each
    // other's questions and would add them twice. Nothing is awaited between
    // this check and taking the folder.
    if ([...this.jobs.values()].some((j) => j.folder_id === job.folder_id && j.status === "importing")) {
      throw new BadRequestError("Another file is being imported into this folder");
    }

    job.status = "importing";
    job.error = null;
    job.progress = { done: 0, total: 0 };
    void this.run(job)
      .then((n) => { job.status = "done"; job.imported = n; })
      .catch((err) => {
        console.error(`[question-import] job ${job.id} failed:`, err);
        job.status = "failed";
        job.error = err instanceof BadRequestError || err instanceof ValidationError ? err.message : "import_failed";
      })
      .finally(() => { void fs.rm(job.dir, { recursive: true, force: true }); });
    return this.status(jobId, userId);
  }

  private async run(job: Job) {
    const analysed = await this.analyse(job);
    try {
      return await this.store(job, analysed);
    } finally {
      analysed.close();
    }
  }

  private async store(job: Job, { drafts: all, load, already }: Awaited<ReturnType<ExcelImportService["analyseBook"]>>) {
    job.already = already.skip.size;
    const top = all.filter((d) => d.passage_no === null);
    const drafts = all.filter((d) => !already.skip.has(d.row));
    const children = new Map<number, Draftx[]>();
    for (const d of drafts) {
      if (d.passage_no !== null) children.set(d.passage_no, [...(children.get(d.passage_no) ?? []), d]);
    }

    // Media first, each file once.
    const refs = new Map<string, { ref: MediaRef; kind: "image" | "audio" }>();
    for (const d of drafts) for (const m of mediaOf(d)) refs.set(mediaKey(m.ref, m.kind), m);
    job.progress = { done: 0, total: refs.size + drafts.length };

    const ids = new Map<string, number>();
    try {
      for (const [key, { ref, kind }] of refs) {
        const r = await load(ref, kind);
        if (!r.ok) throw new BadRequestError("A file changed between the check and the import");
        const stored = await mediaService.storeBankFile(job.bank_id, r.data, r.mime, r.name, job.user_id);
        ids.set(key, stored.id);
        job.progress.done++;
      }

      let count = 0;
      await this.db.$transaction(async (tx) => {
        const categoryIds = await this.categoryResolver(tx, job.bank_id);
        const input = async (d: Draftx): Promise<QuestionInput> => {
          const cat = d.category ? await categoryIds(d.category, null) : null;
          const sub = cat && d.subcategory ? await categoryIds(d.subcategory, cat) : null;
          return parseQuestionInput(this.body(d, (ref, kind) => ids.get(mediaKey(ref, kind))!, cat, sub));
        };
        const last = await tx.qb_questions.aggregate({ where: { folder_id: job.folder_id, passage_id: null }, _max: { sort_order: true } });
        let order = last._max.sort_order ?? 0;
        for (const d of top) {
          let id: number;
          let childOrder = 0;
          if (already.skip.has(d.row)) {
            // Already in the folder: only a passage's new questions go in.
            const existing = d.type === "passage" ? already.passageIds.get(d.no) : undefined;
            if (existing === undefined || !(children.get(d.no) ?? []).length) continue;
            id = existing;
            const lastChild = await tx.qb_questions.aggregate({ where: { passage_id: id }, _max: { sort_order: true } });
            childOrder = lastChild._max.sort_order ?? 0;
          } else {
            id = await questionsService.insertInTx(tx, job.folder_id, null, await input(d), job.user_id, ++order);
            count++;
            job.progress.done++;
          }
          for (const c of d.type === "passage" ? children.get(d.no) ?? [] : []) {
            await questionsService.insertInTx(tx, job.folder_id, id, await input(c), job.user_id, ++childOrder);
            count++;
            job.progress.done++;
          }
        }
      }, { timeout: 15 * 60_000, maxWait: 30_000 });
      return count;
    } catch (err) {
      await mediaService.removeUnused([...ids.values()]).catch(() => {});
      throw err;
    }
  }

  // Finds a category by name (any spelling of alef, yeh, ...) or makes it.
  private async categoryResolver(tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0], bankId: number) {
    const rows = await tx.qb_categories.findMany({ where: { bank_id: bankId }, select: { id: true, name: true, parent_id: true, sort_order: true } });
    return async (name: string, parentId: number | null) => {
      const found = rows.find((r) => r.parent_id === parentId && loose(r.name) === loose(name));
      if (found) return found.id;
      const siblings = rows.filter((r) => r.parent_id === parentId);
      const created = await tx.qb_categories.create({
        data: { bank_id: bankId, parent_id: parentId, name, sort_order: Math.max(0, ...siblings.map((s) => s.sort_order)) + 1 },
        select: { id: true, name: true, parent_id: true, sort_order: true },
      });
      rows.push(created);
      return created.id;
    };
  }

  // ---------- Status ----------

  status(jobId: string, userId: number) {
    const job = this.own(jobId, userId);
    return { job_id: job.id, folder_id: job.folder_id, status: job.status, progress: job.progress, imported: job.imported, already: job.already, error: job.error };
  }

  async cancel(jobId: string, userId: number) {
    const job = this.own(jobId, userId);
    if (job.status === "importing") throw new BadRequestError("This file is being imported");
    this.jobs.delete(jobId);
    await fs.rm(job.dir, { recursive: true, force: true });
  }

  private own(jobId: string, userId: number) {
    const job = this.jobs.get(jobId);
    if (!job || job.user_id !== userId) throw new NotFoundError("This upload expired. Choose the file again.");
    return job;
  }

  // Forgets old jobs and their files.
  private sweep() {
    const now = Date.now();
    for (const [id, job] of this.jobs) {
      if (job.status !== "importing" && now - job.created_at > JOB_TTL_MS) {
        this.jobs.delete(id);
        void fs.rm(job.dir, { recursive: true, force: true });
      }
    }
  }
}

const flat = (s: string | null | undefined) => stripUnderline(s ?? "").replace(/\s+/g, " ").trim();
// The answer of a question in a form that can be compared: numbers of the
// correct options, the pairs of a matching question, or an essay's answer.
function answerOf(
  type: string,
  q: { options: { is_correct: boolean }[]; explanation_mode: string; explanation_text: string | null },
  items: { side: string; key: string | number; match: string | number | null }[],
): string {
  if (type === "matching") {
    const right = items.filter((m) => m.side === "right").map((m) => m.key);
    return items.filter((m) => m.side === "left").map((m) => (m.match === null ? "-" : right.indexOf(m.match) + 1)).join(" ");
  }
  if (type === "essay") return q.explanation_mode === "image" ? "[image]" : flat(q.explanation_text);
  return q.options.flatMap((o, i) => (o.is_correct ? [i + 1] : [])).join(" ");
}
function fingerprint(
  type: string, stem: string | null, options: { text: string | null; image_id: number | null }[],
  items: { text: string | null; image_id: number | null }[], reference: string | null,
) {
  const part = (x: { text: string | null; image_id: number | null }) => flat(x.text) || (x.image_id ? "[image]" : "");
  return JSON.stringify([type, flat(stem), options.map(part), items.map(part), flat(reference)]);
}

const mediaKey = (ref: MediaRef, kind: string) => (
  `${kind}:${ref.from === "zip" ? `zip:${ref.name.toLowerCase()}` : `sheet:${ref.path}:${JSON.stringify(ref.crop)}`}`
);

function mediaOf(d: Draft): { ref: MediaRef; kind: "image" | "audio" }[] {
  const out: { ref: MediaRef; kind: "image" | "audio" }[] = [];
  const push = (ref: MediaRef | null, kind: "image" | "audio") => { if (ref) out.push({ ref, kind }); };
  push(d.stem_image, "image");
  push(d.stem_audio, "audio");
  push(d.explanation_image, "image");
  for (const o of d.options) { push(o.image, "image"); push(o.explanation_audio, "audio"); }
  for (const m of d.matching_items) push(m.image, "image");
  return out;
}

export const excelImportService = new ExcelImportService();

// The Excel file ("file") and the optional ZIP of pictures and sounds ("zip").
// Received straight to disk; the limit is for both together.
export const IMPORT_MAX_MB = 400;
const receiveImport = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      const dir = path.join(TEMP_ROOT, "incoming");
      mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, _file, cb) => cb(null, crypto.randomUUID()),
  }),
  limits: { fileSize: IMPORT_MAX_MB * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    const name = file.originalname.toLowerCase();
    if (file.fieldname === "file" && name.endsWith(".xlsx")) return cb(null, true);
    if (file.fieldname === "zip" && name.endsWith(".zip")) return cb(null, true);
    cb(new BadRequestError(file.fieldname === "zip" ? "The media file must be a .zip file" : "The questions file must be an .xlsx file") as any);
  },
}).fields([{ name: "file", maxCount: 1 }, { name: "zip", maxCount: 1 }]);

export function uploadImportFiles(req: Request, res: Response, next: NextFunction) {
  // Whatever the check did not take over is removed with the response.
  res.on("close", () => {
    for (const f of Object.values((req.files ?? {}) as Record<string, Express.Multer.File[]>).flat()) void fs.rm(f.path, { force: true });
  });
  receiveImport(req, res, (err: any) => {
    if (err?.code === "LIMIT_FILE_SIZE") return next(new BadRequestError(`Files must be ${IMPORT_MAX_MB} MB or smaller`));
    if (err?.code === "LIMIT_FILE_COUNT" || err?.code === "LIMIT_UNEXPECTED_FILE") return next(new BadRequestError("Send one Excel file and at most one ZIP file"));
    next(err);
  });
}
