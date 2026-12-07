import crypto from "crypto";
import { prisma } from "../../../libs/db/prisma";
import type { PrismaClient } from "../../../libs/db/prisma";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../../libs/errors";
import { examFoldersService } from "./examFolders.service";
import { examsService, groupPassages, pairCount, shuffled } from "./exams.service";
import { questionsService } from "./questions.service";
import { mediaService } from "./media.service";
import { soundsService } from "./sounds.service";
import { teacherLinksService } from "./teacherLinks.service";
import { cancelledIn, rescore } from "./scoring";
import { examNotify } from "./examNotify";
import { remember } from "./shortCache";

// A student's attempts at an exam, reached through a link. An attempt keeps
// its own list of questions and a copy of their content from the moment it
// started, so later edits in the bank never change a running attempt. The
// answers keep exactly what the student chose; grading reads the bank's
// current answer key.

type AttemptQuestion = { section_id: number; question_id: number; mark: number };

// Saves and submits up to this long after the deadline still count (slow
// networks, the last autosave in flight).
const GRACE_MS = 30_000;
const MAX_ESSAY_TEXT = 20_000;
const MAX_FILES_PER_ANSWER = 10;
// How long what all students read alike is kept (see shortCache).
const SHARED_TTL_MS = 5_000;
const MEDIA_TTL_MS = 60_000;

const num = (d: unknown) => Number(d ?? 0);
const round2 = (n: number) => Math.round(n * 100) / 100;

export type Band = "fail" | "pass" | "good" | "great" | "perfect";

export function bandFor(percent: number, passPercent: number): Band {
  if (percent < passPercent) return "fail";
  if (percent >= 100) return "perfect";
  if (percent >= 80) return "great";
  if (percent >= 70) return "good";
  return "pass";
}

class AttemptsService {
  constructor(private db: PrismaClient = prisma) {}

  // ---------- The link ----------

  // Kept a few seconds (see shortCache): closing a link or unpublishing an
  // exam reaches students starting right then within that time.
  private async openLink(code: string) {
    const clean = code.trim().toUpperCase();
    const link = await remember(`link:${clean}`, SHARED_TTL_MS, () => this.db.ex_links.findUnique({
      where: { code: clean },
      include: { exam: { include: { folder: { select: { path: true } }, subjects: { select: { id: true, title: true } } } } },
    }));
    if (!link) throw new NotFoundError("Exam link not found");
    return link;
  }

  // What the admin or teacher reopened for this student on this link.
  private async overrideFor(linkId: number, studentId: number) {
    return this.db.ex_student_overrides.findUnique({
      where: { link_id_student_user_id: { link_id: linkId, student_user_id: studentId } },
    });
  }

  // The link's end, or the later end given to this student.
  private endFor(link: { ends_at: Date }, override: { ends_at: Date | null } | null) {
    return override?.ends_at && override.ends_at > link.ends_at ? override.ends_at : link.ends_at;
  }

  // Whether the link lets students in right now, and why not. A teacher's
  // link works only while the teacher still has the exam.
  private async linkState(
    link: Awaited<ReturnType<AttemptsService["openLink"]>>,
    now = new Date(),
    override: { ends_at: Date | null } | null = null,
  ) {
    const exam = link.exam;
    if (link.closed_at || exam.archived_at) return "closed";
    const reachable = await remember(`link-reachable:${link.id}`, SHARED_TTL_MS, async () =>
      !(await examFoldersService.isHidden(exam.folder.path)) && (await teacherLinksService.linkCovered(link)));
    if (!reachable) return "closed";
    if (!exam.published_at) return "not_published";
    if (now < link.starts_at) return "not_started";
    if (now > this.endFor(link, override)) return "ended";
    return "open";
  }

  // The start page: the exam, the student's attempts and what they can do.
  async linkInfo(code: string, studentId: number) {
    const link = await this.openLink(code);
    await this.finishExpired({ link_id: link.id, student_user_id: studentId });
    const exam = link.exam;
    const override = await this.overrideFor(link.id, studentId);
    const state = await this.linkState(link, new Date(), override);

    const [questions, attempts, teacher, student] = await Promise.all([
      remember(`exam-marks:${exam.id}`, SHARED_TTL_MS, () => this.db.ex_exam_questions.findMany({ where: { exam_id: exam.id }, select: { mark: true } })),
      this.db.ex_attempts.findMany({
        where: { link_id: link.id, student_user_id: studentId },
        orderBy: { attempt_no: "asc" },
        select: { id: true, attempt_no: true, status: true, started_at: true, submitted_at: true, score: true, total: true, redo_locked: true },
      }),
      link.teacher_user_id ? this.teacherCard(link.teacher_user_id) : null,
      this.studentCard(studentId),
    ]);

    const next = this.nextStep(exam, attempts, override?.extra_attempts ?? 0);
    return {
      code: link.code,
      state,
      starts_at: link.starts_at,
      ends_at: this.endFor(link, override),
      teacher,
      student,
      exam: {
        id: exam.id,
        name: exam.name,
        description: exam.description,
        type: exam.type,
        subject: exam.subjects,
        duration_minutes: exam.duration_minutes,
        total: round2(questions.reduce((s, q) => s + num(q.mark), 0)),
        question_count: questions.length,
      },
      attempts: attempts.map((a) => ({ ...a, score: a.score === null ? null : num(a.score), total: num(a.total) })),
      next: state === "open" ? next : { action: "none" as const },
    };
  }

  // What the student may do next: resume, start the first attempt, redo,
  // wait for grading, or nothing.
  // Extra attempts given to one student open a new attempt whatever the
  // score, after the normal redos.
  private nextStep(
    exam: { pass_percent: number; redo_percent: number | null; max_redos: number; redo_required: boolean },
    attempts: { id: number; status: string; score: unknown; total: unknown; redo_locked?: boolean }[],
    extraAttempts = 0,
  ) {
    if (!attempts.length) return { action: "start" as const };
    const last = attempts[attempts.length - 1];
    if (last.status === "in_progress") return { action: "resume" as const, attempt_id: last.id };
    if (last.status === "pending") return { action: "wait" as const };
    const redos = this.redoState(exam, attempts);
    if (redos.available) return { action: "redo" as const, required: exam.redo_required };
    if (extraAttempts > 0) return { action: "redo" as const, required: false, extra: true };
    return { action: "none" as const };
  }

  // A redo opens while the last score is under the redo mark and redos are
  // left. Graded attempts only, and not one a re-grade locked (see
  // keepRedoClosed).
  redoState(
    exam: { redo_percent: number | null; max_redos: number },
    attempts: { status: string; score: unknown; total: unknown; redo_locked?: boolean }[],
  ) {
    const last = attempts[attempts.length - 1];
    const used = attempts.length - 1;
    const left = Math.max(exam.max_redos - used, 0);
    if (!last || last.status !== "done" || last.redo_locked || exam.redo_percent === null || !left) return { available: false, left };
    const percent = num(last.total) ? (num(last.score) / num(last.total)) * 100 : 0;
    return { available: percent < exam.redo_percent, left };
  }

  private teacherCard(userId: number) {
    return remember(`teacher-card:${userId}`, SHARED_TTL_MS, () =>
      this.db.users.findUnique({ where: { id: userId }, select: { id: true, name: true, profile_pic_url: true, cover_url: true, gender: true } }));
  }

  private async studentCard(userId: number) {
    const user = await this.db.users.findUnique({
      where: { id: userId },
      select: { id: true, name: true, profile_pic_url: true, students: { select: { sequenced_id: true } } },
    });
    return user && { id: user.id, name: user.name, profile_pic_url: user.profile_pic_url, serial: user.students?.sequenced_id ?? null };
  }

  // ---------- Starting ----------

  async start(code: string, studentId: number) {
    // Staff see exams through the preview, which saves nothing; an account
    // that is also staff never takes one, even with a student role.
    const staff = await this.db.users.count({
      where: {
        id: studentId,
        OR: [
          { role: { in: ["Admin", "SubAdmin", "Moderator"] } },
          { user_roles: { some: { role: { in: ["Admin", "SubAdmin", "Moderator"] } } } },
        ],
      },
    });
    if (staff) throw new ForbiddenError("Staff accounts cannot take exams; use the exam preview");
    const link = await this.openLink(code);
    await this.finishExpired({ link_id: link.id, student_user_id: studentId });
    const override = await this.overrideFor(link.id, studentId);
    if ((await this.linkState(link, new Date(), override)) !== "open") throw new BadRequestError("This exam is not open now");
    const exam = link.exam;

    const attempts = await this.db.ex_attempts.findMany({
      where: { link_id: link.id, student_user_id: studentId },
      orderBy: { attempt_no: "asc" },
    });
    const next = this.nextStep(exam, attempts, override?.extra_attempts ?? 0);
    if (next.action === "resume") return this.resume(next.attempt_id, studentId);
    if (next.action !== "start" && next.action !== "redo") throw new BadRequestError("You cannot start this exam again");

    const isRedo = attempts.length > 0;
    const picked = await this.pickQuestions(exam, isRedo, attempts);
    if (!picked.length) throw new BadRequestError("This exam has no questions");
    // Everyone gets the exam's questions, except a redo with new questions
    // drawn for this student alone.
    const shared = !(isRedo && exam.mode === "random" && exam.redo_new_questions);
    const content = await this.snapshot(exam.id, picked, shared);
    const now = new Date();
    // The student's own end date and extra minutes count; extra minutes and
    // an extra attempt are used up by this attempt.
    const linkEnd = this.endFor(link, override);
    const extraMinutes = override?.extra_minutes ?? 0;
    const byDuration = exam.duration_minutes ? new Date(now.getTime() + (exam.duration_minutes + extraMinutes) * 60_000) : linkEnd;
    const deadline = byDuration < linkEnd ? byDuration : linkEnd;
    if (override && (extraMinutes || ("extra" in next && next.extra))) {
      await this.db.ex_student_overrides.update({
        where: { id: override.id },
        data: {
          extra_minutes: 0,
          ...("extra" in next && next.extra && { extra_attempts: { decrement: 1 } }),
        },
      });
    }
    const token = crypto.randomBytes(24).toString("hex");

    const attempt = await this.db.ex_attempts.create({
      data: {
        exam_id: exam.id,
        link_id: link.id,
        student_user_id: studentId,
        attempt_no: attempts.length + 1,
        started_at: now,
        deadline_at: deadline,
        questions: picked,
        content: content as any,
        total: round2(picked.reduce((s, q) => s + q.mark, 0)),
        session_token: token,
      },
    });
    return this.payload(attempt.id, token);
  }

  // The questions of a new attempt, in the order this student sees them.
  private async pickQuestions(
    exam: { id: number; mode: string; shuffle: boolean; redo_new_questions: boolean },
    isRedo: boolean,
    previous: { questions: unknown }[] = [],
  ): Promise<AttemptQuestion[]> {
    let list: (AttemptQuestion & { passage_id: number | null })[];
    if (isRedo && exam.mode === "random" && exam.redo_new_questions) {
      // Questions this student already had come last, used only when the
      // bank runs short.
      const seen = new Set(previous.flatMap((p) => (p.questions as AttemptQuestion[]).map((q) => q.question_id)));
      const { picks } = await examsService.drawQuestions(exam.id, seen);
      list = picks.map(({ section_id, question_id, mark, passage_id }) => ({ section_id, question_id, mark, passage_id }));
    } else {
      const rows = await remember(`exam-questions:${exam.id}`, SHARED_TTL_MS, () => this.db.ex_exam_questions.findMany({
        where: { exam_id: exam.id },
        orderBy: [{ sort_order: "asc" }, { id: "asc" }],
        include: { question: { select: { passage_id: true, archived_at: true } } },
      }));
      list = rows.map((r) => ({ section_id: r.section_id, question_id: r.question_id, mark: num(r.mark), passage_id: r.question.passage_id }));
    }

    const sections = await this.sectionsOf(exam.id);
    const out: AttemptQuestion[] = [];
    for (const s of sections) {
      const inSection = groupPassages(list.filter((q) => q.section_id === s.id), (q) => q.passage_id);
      const blocks: (typeof inSection)[] = [];
      for (const q of inSection) {
        const prev = blocks[blocks.length - 1];
        if (prev && q.passage_id !== null && prev[0].passage_id === q.passage_id) prev.push(q);
        else blocks.push([q]);
      }
      const ordered = exam.shuffle ? shuffled(blocks) : blocks;
      out.push(...ordered.flat().map(({ section_id, question_id, mark }) => ({ section_id, question_id, mark })));
    }
    return out;
  }

  // What the student sees, frozen at the start: no answer keys. Media are
  // kept as ids and turned into links on every load.
  private sectionsOf(examId: number) {
    return remember(`exam-sections:${examId}`, SHARED_TTL_MS, () => this.db.ex_sections.findMany({
      where: { exam_id: examId },
      orderBy: [{ sort_order: "asc" }, { id: "asc" }],
      select: { id: true, name: true },
    }));
  }

  // The bank content of these questions and their passages. Shared reads
  // are kept a few seconds under the exact list of questions.
  private loadContent(examId: number, questionIds: number[], shared: boolean) {
    const read = async () => {
      const rows = await questionsService.loadFull({ id: { in: questionIds } });
      const passageIds = [...new Set(rows.map((q) => q.passage_id).filter((p): p is number => p !== null))];
      const passages = passageIds.length ? await questionsService.loadFull({ id: { in: passageIds } }) : [];
      return { rows, passages };
    };
    if (!shared) return read();
    return remember(`exam-content:${examId}:${[...questionIds].sort((a, b) => a - b).join(",")}`, SHARED_TTL_MS, read);
  }

  private async snapshot(examId: number, picked: AttemptQuestion[], shared = false) {
    const [{ rows, passages }, sections] = await Promise.all([
      this.loadContent(examId, picked.map((p) => p.question_id), shared),
      this.sectionsOf(examId),
    ]);
    const byId = new Map(rows.map((q) => [q.id, q]));

    const questions: Record<number, any> = {};
    for (const p of picked) {
      const q = byId.get(p.question_id);
      if (!q) continue;
      const correctCount = q.options.filter((o) => o.is_correct).length;
      questions[q.id] = {
        id: q.id,
        serial: q.serial,
        type: q.type,
        passage_id: q.passage_id,
        font: q.font,
        mark: p.mark,
        stem_text: q.stem_text,
        stem_image_id: q.stem_image_id,
        stem_audio_id: q.stem_audio_id,
        multiple: q.type === "mcq_multi" || correctCount > 1,
        options: q.options.map((o) => ({ id: o.id, text: o.text, image_id: o.image_id, label: o.label })),
        matching: {
          left: q.matching_items.filter((m) => m.side === "left").map((m) => ({ id: m.id, text: m.text, image_id: m.image_id, audio_id: m.audio_id })),
          right: q.matching_items.filter((m) => m.side === "right").map((m) => ({ id: m.id, text: m.text, image_id: m.image_id, audio_id: m.audio_id })),
        },
      };
    }
    return {
      sections: sections
        .map((s) => ({ id: s.id, name: s.name, question_ids: picked.filter((p) => p.section_id === s.id).map((p) => p.question_id) }))
        .filter((s) => s.question_ids.length),
      questions,
      passages: Object.fromEntries(passages.map((p) => [p.id, {
        id: p.id, serial: p.serial, font: p.font, stem_text: p.stem_text, stem_image_id: p.stem_image_id, stem_audio_id: p.stem_audio_id,
      }])),
    };
  }

  // ---------- Running ----------

  private async ownAttempt(id: number, studentId: number) {
    const attempt = await this.db.ex_attempts.findUnique({ where: { id } });
    if (!attempt || attempt.student_user_id !== studentId) throw new NotFoundError("Attempt not found");
    return attempt;
  }

  // Opening the attempt again (reload, another tab or device) hands out a new
  // token, so only the latest place can keep saving.
  async resume(id: number, studentId: number, token?: string) {
    const attempt = await this.ownAttempt(id, studentId);
    if (attempt.status !== "in_progress") return this.payload(id, null);
    if (Date.now() > attempt.deadline_at.getTime() + GRACE_MS) {
      await this.submit(id, studentId, null, true);
      return this.payload(id, null);
    }
    const keep = token && token === attempt.session_token;
    const next = keep ? token : crypto.randomBytes(24).toString("hex");
    if (!keep) await this.db.ex_attempts.update({ where: { id }, data: { session_token: next } });
    return this.payload(id, next);
  }

  private async payload(id: number, token: string | null) {
    const attempt = await this.db.ex_attempts.findUniqueOrThrow({
      where: { id },
      include: {
        answers: { select: { question_id: true, answer: true, flagged: true } },
        link: { select: { code: true, teacher_user_id: true } },
        exam: { select: { id: true, name: true, type: true, duration_minutes: true } },
      },
    });
    const content = attempt.content as any;
    const ids: number[] = [];
    for (const q of Object.values<any>(content.questions)) {
      ids.push(q.stem_image_id, q.stem_audio_id, ...q.options.map((o: any) => o.image_id));
      for (const m of [...q.matching.left, ...q.matching.right]) ids.push(m.image_id, m.audio_id);
    }
    for (const p of Object.values<any>(content.passages)) ids.push(p.stem_image_id, p.stem_audio_id);
    // Signed media links last far longer than this cache keeps them.
    const wanted = [...new Set(ids.filter((x): x is number => !!x))].sort((a, b) => a - b);
    const media = await remember(`media:${wanted.join(",")}`, MEDIA_TTL_MS, () => mediaService.resolve(wanted));
    const m = (mid: number | null) => (mid ? media.get(mid) ?? null : null);

    const files = await this.db.ex_answer_files.findMany({ where: { attempt_id: id } });
    const fileUrls = new Map(await Promise.all(files.map(async (f) => [f.id, await mediaService.url(f.storage_key)] as const)));
    const teacher = attempt.link.teacher_user_id ? await this.teacherCard(attempt.link.teacher_user_id) : null;

    return {
      id: attempt.id,
      code: attempt.link.code,
      exam: attempt.exam,
      teacher_name: teacher?.name ?? null,
      student: await this.studentCard(attempt.student_user_id),
      attempt_no: attempt.attempt_no,
      status: attempt.status,
      started_at: attempt.started_at,
      deadline_at: attempt.deadline_at,
      server_time: new Date(),
      total: num(attempt.total),
      session_token: token,
      sections: content.sections,
      questions: Object.values<any>(content.questions).map((q) => ({
        ...q,
        stem_image: m(q.stem_image_id),
        stem_audio: m(q.stem_audio_id),
        options: q.options.map((o: any) => ({ ...o, image: m(o.image_id) })),
        matching: {
          left: q.matching.left.map((i: any) => ({ ...i, image: m(i.image_id), audio: m(i.audio_id) })),
          right: q.matching.right.map((i: any) => ({ ...i, image: m(i.image_id), audio: m(i.audio_id) })),
        },
      })),
      passages: Object.values<any>(content.passages).map((p) => ({ ...p, stem_image: m(p.stem_image_id), stem_audio: m(p.stem_audio_id) })),
      answers: attempt.answers,
      files: files.map((f) => ({ id: f.id, url: fileUrls.get(f.id) })),
    };
  }

  private async runningAttempt(id: number, studentId: number, token: string | null) {
    const attempt = await this.ownAttempt(id, studentId);
    if (attempt.status !== "in_progress") throw new BadRequestError("This attempt was already submitted");
    if (!token || token !== attempt.session_token) {
      throw new ConflictError("This exam is open in another tab or device");
    }
    if (Date.now() > attempt.deadline_at.getTime() + GRACE_MS) {
      await this.submit(id, studentId, null, true);
      throw new BadRequestError("Time is up; your answers were submitted");
    }
    return attempt;
  }

  // Autosave: the answers changed since the last save, in one request. The
  // deadline comes back so an open page learns of extra minutes.
  async saveAnswers(id: number, studentId: number, token: string | null, raw: unknown) {
    const attempt = await this.runningAttempt(id, studentId, token);
    const saved = await this.writeAnswers(attempt, raw);
    return { saved, deadline_at: attempt.deadline_at };
  }

  // The checked answers in one statement, so a crowd saving at once holds
  // each database connection for one round trip. The same question twice in
  // one batch keeps the last.
  private async writeAnswers(attempt: { id: number; content: unknown }, raw: unknown) {
    const answers = [...new Map((await this.checkAnswers(attempt, raw)).map((a) => [a.question_id, a])).values()];
    if (!answers.length) return 0;
    await this.db.$executeRaw`
      INSERT INTO kalima.ex_attempt_answers (attempt_id, question_id, answer, flagged, updated_at)
      SELECT ${attempt.id}, t.q, t.a::jsonb, t.f, now()
      FROM unnest(${answers.map((a) => a.question_id)}::int[], ${answers.map((a) => JSON.stringify(a.answer))}::text[], ${answers.map((a) => a.flagged)}::boolean[]) AS t(q, a, f)
      ON CONFLICT (attempt_id, question_id) DO UPDATE SET answer = EXCLUDED.answer, flagged = EXCLUDED.flagged, updated_at = now()`;
    return answers.length;
  }

  // Keeps only what fits the question: options of that question, pairs of
  // its items, essay text and this attempt's photos.
  private async checkAnswers(attempt: { id: number; content: unknown }, raw: unknown) {
    if (!Array.isArray(raw)) throw new BadRequestError("answers must be a list");
    const content = attempt.content as any;
    const fileIds = new Set(
      (await this.db.ex_answer_files.findMany({ where: { attempt_id: attempt.id }, select: { id: true } })).map((f) => f.id),
    );
    return raw.map((item: any) => {
      const q = content.questions[Number(item?.question_id)];
      if (!q) throw new BadRequestError("Question is not in this attempt");
      const given = item.answer ?? {};
      let answer: Record<string, unknown> = {};
      if (["mcq_single", "mcq_multi", "true_false"].includes(q.type)) {
        const allowed = new Set(q.options.map((o: any) => o.id));
        const ids = [...new Set((Array.isArray(given.option_ids) ? given.option_ids : []).map(Number))].filter((oid) => allowed.has(oid));
        answer = { option_ids: q.type === "mcq_multi" || q.multiple ? ids : ids.slice(0, 1) };
      } else if (q.type === "matching") {
        const left = new Set(q.matching.left.map((i: any) => i.id));
        const right = new Set(q.matching.right.map((i: any) => i.id));
        const pairs = (Array.isArray(given.pairs) ? given.pairs : [])
          .map((p: any) => [Number(p?.[0]), Number(p?.[1])])
          .filter(([l, r]: number[]) => left.has(l) && right.has(r));
        const seen = new Set<number>();
        answer = { pairs: pairs.filter(([l]: number[]) => (seen.has(l) ? false : (seen.add(l), true))) };
      } else if (q.type === "essay") {
        const text = typeof given.text === "string" ? given.text.slice(0, MAX_ESSAY_TEXT) : "";
        const files = [...new Set<number>((Array.isArray(given.file_ids) ? given.file_ids : []).map(Number))]
          .filter((fid) => fileIds.has(fid))
          .slice(0, MAX_FILES_PER_ANSWER);
        answer = { text, file_ids: files };
      }
      return { question_id: q.id as number, answer: answer as any, flagged: item.flagged === true };
    });
  }

  // Leaving full screen or the page, and copy/paste attempts, counted quietly
  // for the teacher.
  async recordEvent(id: number, studentId: number, token: string | null, type: unknown) {
    await this.runningAttempt(id, studentId, token);
    if (type === "fullscreen_exit") {
      await this.db.ex_attempts.update({ where: { id }, data: { fullscreen_exits: { increment: 1 } } });
    } else if (type === "tab_leave") {
      await this.db.ex_attempts.update({ where: { id }, data: { tab_leaves: { increment: 1 } } });
    } else if (type === "copy_paste") {
      await this.db.ex_attempts.update({ where: { id }, data: { copy_attempts: { increment: 1 } } });
    } else {
      throw new BadRequestError("Unknown event");
    }
  }

  // ---------- Submitting and grading ----------

  async submit(id: number, studentId: number, token: string | null, auto = false, lastAnswers?: unknown) {
    const attempt = auto ? await this.ownAttempt(id, studentId) : await this.runningAttempt(id, studentId, token);
    if (attempt.status !== "in_progress") return this.result(id, studentId);
    if (lastAnswers !== undefined) await this.writeAnswers(attempt, lastAnswers);

    const claimed = await this.db.ex_attempts.updateMany({
      where: { id, status: "in_progress" },
      data: { status: "pending", submitted_at: new Date(), auto_submitted: auto, session_token: null },
    });
    if (!claimed.count) return this.result(id, studentId);
    const graded = await this.grade(id);
    // Essays wait for the teacher; otherwise the student sees the result now
    // and their parents hear about it.
    if (graded?.after.status === "pending") examNotify.essayToGrade(id);
    else examNotify.resultReady(id, false);
    return this.result(id, studentId);
  }

  // Marks every question from the bank's current answer key, then the score
  // from a fresh read (see scoring.ts). Essays with an answer wait for a
  // grader; an empty essay gets zero. A running attempt is left alone.
  async grade(id: number) {
    const attempt = await this.db.ex_attempts.findUniqueOrThrow({ where: { id }, include: { answers: true } });
    if (attempt.status === "in_progress") return null;
    const list = attempt.questions as unknown as AttemptQuestion[];
    const keys = await this.db.qb_questions.findMany({
      where: { id: { in: list.map((q) => q.question_id) } },
      include: { options: { where: { removed_at: null } }, matching_items: { where: { removed_at: null } } },
    });
    const keyById = new Map(keys.map((k) => [k.id, k]));
    const answerById = new Map(attempt.answers.map((a) => [a.question_id, a]));

    const marks = new Map<number, number | null>();
    for (const item of list) {
      const key = keyById.get(item.question_id);
      const saved = answerById.get(item.question_id);
      const answer = (saved?.answer ?? {}) as any;
      if (saved?.graded_by) continue; // marked by a person; the automatic grade leaves it alone
      let mark: number | null = 0;
      if (key && key.type === "essay") {
        const answered = (answer.text ?? "").trim() || (answer.file_ids ?? []).length;
        mark = answered ? null : 0;
      } else if (key) {
        mark = round2(item.mark * this.fraction(key, answer));
      }
      marks.set(item.question_id, mark);
    }
    // One statement for every mark. A mark a person saved meanwhile stays.
    if (marks.size) {
      const qids = [...marks.keys()];
      await this.db.$executeRaw`
        INSERT INTO kalima.ex_attempt_answers (attempt_id, question_id, answer, mark, graded_at, updated_at)
        SELECT ${id}, t.q, '{}'::jsonb, t.m, CASE WHEN t.m IS NULL THEN NULL ELSE now() END, now()
        FROM unnest(${qids}::int[], ${qids.map((q) => marks.get(q) ?? null)}::numeric[]) AS t(q, m)
        ON CONFLICT (attempt_id, question_id) DO UPDATE SET mark = EXCLUDED.mark, graded_at = EXCLUDED.graded_at, updated_at = now()
        WHERE kalima.ex_attempt_answers.graded_by IS NULL`;
    }
    return rescore(id, this.db);
  }

  // Share of the mark earned: all or nothing for choice questions (multiple
  // answers must match exactly), one share per right pair for matching.
  private fraction(
    key: { type: string; options: { id: number; is_correct: boolean }[]; matching_items: { id: number; side: string; match_item_id: number | null }[] },
    answer: any,
  ) {
    if (["mcq_single", "mcq_multi", "true_false"].includes(key.type)) {
      const chosen = new Set<number>((answer.option_ids ?? []).map(Number));
      const correct = new Set(key.options.filter((o) => o.is_correct).map((o) => o.id));
      if (!chosen.size || !correct.size) return 0;
      if (key.type === "mcq_multi") {
        return chosen.size === correct.size && [...chosen].every((c) => correct.has(c)) ? 1 : 0;
      }
      return chosen.size === 1 && correct.has([...chosen][0]) ? 1 : 0;
    }
    if (key.type === "matching") {
      const pairs = pairCount(key.matching_items);
      if (!pairs) return 0;
      const rightOf = new Map(key.matching_items.filter((m) => m.side === "left").map((m) => [m.id, m.match_item_id]));
      const right = (answer.pairs ?? []).filter(([l, r]: number[]) => rightOf.get(l) === r && r !== null).length;
      return right / pairs;
    }
    return 0;
  }

  // Attempts whose time ran out while nobody was there to submit them.
  async finishExpired(where: { link_id?: number; student_user_id?: number } = {}) {
    const due = await this.db.ex_attempts.findMany({
      where: { ...where, status: "in_progress", deadline_at: { lt: new Date(Date.now() - GRACE_MS) } },
      select: { id: true, student_user_id: true },
      take: 200,
    });
    for (const a of due) await this.submit(a.id, a.student_user_id, null, true);
    return due.length;
  }

  startSweeper() {
    const timer = setInterval(() => {
      this.finishExpired().catch((err) => console.error("[exams] auto-submit failed", err));
    }, 60_000);
    timer.unref?.();
  }

  // ---------- Results ----------

  async result(id: number, studentId: number) {
    const attempt = await this.ownAttempt(id, studentId);
    const exam = await this.db.ex_exams.findUniqueOrThrow({ where: { id: attempt.exam_id } });
    const attempts = await this.db.ex_attempts.findMany({
      where: { link_id: attempt.link_id, student_user_id: studentId },
      orderBy: { attempt_no: "asc" },
      select: { id: true, attempt_no: true, status: true, score: true, total: true, redo_locked: true },
    });
    const link = await this.db.ex_links.findUniqueOrThrow({ where: { id: attempt.link_id }, select: { code: true, ends_at: true, closed_at: true, teacher_user_id: true } });
    const base = {
      id: attempt.id,
      code: link.code,
      exam: { id: exam.id, name: exam.name, type: exam.type },
      attempt_no: attempt.attempt_no,
      status: attempt.status,
      submitted_at: attempt.submitted_at,
      auto_submitted: attempt.auto_submitted,
      total: num(attempt.total),
    };
    if (attempt.status !== "done") return { ...base, score: null };

    const score = num(attempt.score);
    const percent = base.total ? round2((score / base.total) * 100) : 0;
    const band = bandFor(percent, exam.pass_percent);
    const latest = attempts[attempts.length - 1]?.id === attempt.id;
    const redo = this.redoState(exam, attempts);
    const best = Math.max(...attempts.filter((a) => a.status === "done").map((a) => num(a.score)));
    const shown = this.answersShown(exam, attempts, link);
    // For the celebration video: the student with their photo, and the
    // teacher whose link they came through.
    const [student, teacher] = band === "fail" ? [null, null] : await Promise.all([
      this.studentCard(studentId),
      link.teacher_user_id ? this.teacherCard(link.teacher_user_id) : null,
    ]);
    return {
      ...base,
      score,
      student: student && { name: student.name, profile_pic_url: student.profile_pic_url },
      teacher: teacher && { name: teacher.name, gender: teacher.gender },
      percent,
      passed: percent >= exam.pass_percent,
      band,
      best_score: best,
      redo: latest ? { available: redo.available, required: redo.available && exam.redo_required, left: redo.left } : null,
      sound: band === "fail" ? null : await soundsService.randomFor(band),
      answers_shown: shown,
      ...(await this.review(attempt, shown)),
    };
  }

  // answersShown for one attempt, loading what it needs.
  async answersShownFor(attempt: { exam_id: number; link_id: number; student_user_id: number }) {
    const [exam, attempts, link] = await Promise.all([
      this.db.ex_exams.findUniqueOrThrow({ where: { id: attempt.exam_id } }),
      this.db.ex_attempts.findMany({
        where: { link_id: attempt.link_id, student_user_id: attempt.student_user_id },
        orderBy: { attempt_no: "asc" },
        select: { id: true, status: true, score: true, total: true, redo_locked: true },
      }),
      this.db.ex_links.findUniqueOrThrow({ where: { id: attempt.link_id }, select: { ends_at: true, closed_at: true } }),
    ]);
    return this.answersShown(exam, attempts, link);
  }

  // After a re-grade lowered a submitted score: if the student had no redo
  // and had seen the answers, the lower score must not open one (they know
  // the answers now). Only the student's latest attempt matters.
  async keepRedoClosed(attemptId: number, scoreBefore: number) {
    const attempt = await this.db.ex_attempts.findUniqueOrThrow({ where: { id: attemptId }, select: { exam_id: true, link_id: true, student_user_id: true } });
    const [exam, attempts, link] = await Promise.all([
      this.db.ex_exams.findUniqueOrThrow({ where: { id: attempt.exam_id } }),
      this.db.ex_attempts.findMany({
        where: { link_id: attempt.link_id, student_user_id: attempt.student_user_id },
        orderBy: { attempt_no: "asc" },
        select: { id: true, status: true, score: true, total: true, redo_locked: true },
      }),
      this.db.ex_links.findUniqueOrThrow({ where: { id: attempt.link_id }, select: { ends_at: true, closed_at: true } }),
    ]);
    if (attempts[attempts.length - 1]?.id !== attemptId) return;
    if (!this.redoState(exam, attempts).available) return;
    const before = attempts.map((a) => (a.id === attemptId ? { ...a, score: scoreBefore } : a));
    if (this.redoState(exam, before).available || !this.answersShown(exam, before, link)) return;
    await this.db.ex_attempts.update({ where: { id: attemptId }, data: { redo_locked: true } });
  }

  // Whether the right answers show yet. "after_last": once the student has
  // nothing left to take (no redo, nothing running) or the link has ended.
  private answersShown(
    exam: { show_answers: string; pass_percent: number; redo_percent: number | null; max_redos: number; redo_required: boolean },
    attempts: { id: number; status: string; score: unknown; total: unknown; redo_locked?: boolean }[],
    link: { ends_at: Date; closed_at: Date | null },
  ) {
    const ended = !!link.closed_at || Date.now() > link.ends_at.getTime();
    switch (exam.show_answers) {
      case "immediately": return true;
      case "never": return false;
      case "after_end": return ended;
      default: return ended || this.nextStep(exam, attempts).action === "none";
    }
  }

  // Each question with the student's answer, the right answer, the marks and
  // the explanation, for after the result shows.
  async review(attempt: { id: number; questions: unknown; exam_id?: number }, shown: boolean) {
    const list = attempt.questions as unknown as AttemptQuestion[];
    const [rows, answers, files, appeals, cancelled] = await Promise.all([
      questionsService.loadFull({ id: { in: list.map((q) => q.question_id) } }),
      this.db.ex_attempt_answers.findMany({ where: { attempt_id: attempt.id } }),
      this.db.ex_answer_files.findMany({ where: { attempt_id: attempt.id } }),
      this.db.ex_appeals.findMany({ where: { attempt_id: attempt.id }, orderBy: { id: "asc" } }),
      attempt.exam_id ? cancelledIn(attempt.exam_id, this.db) : Promise.resolve(new Set<number>()),
    ]);
    const appealsOf = new Map<number, any[]>();
    for (const ap of appeals) {
      const shaped = {
        id: ap.id, text: ap.text, images: await Promise.all(ap.image_keys.map((k) => mediaService.url(k))), status: ap.status,
        old_mark: num(ap.old_mark), new_mark: ap.new_mark === null ? null : num(ap.new_mark), reply: ap.reply,
        decided_at: ap.decided_at, created_at: ap.created_at,
      };
      appealsOf.set(ap.question_id, [...(appealsOf.get(ap.question_id) ?? []), shaped]);
    }
    const shaped = await questionsService.presentFlat(rows);
    const byId = new Map(shaped.map((q) => [q.id, q]));
    const answerById = new Map(answers.map((a) => [a.question_id, a]));
    const fileUrls = new Map(await Promise.all(files.map(async (f) => [f.id, await mediaService.url(f.storage_key)] as const)));
    const passageIds = [...new Set(rows.map((q) => q.passage_id).filter((p): p is number => p !== null))];
    const passages = passageIds.length ? await questionsService.presentFlat(await questionsService.loadFull({ id: { in: passageIds } })) : [];
    // Hidden answers leave the server without any key: no right options or
    // pairs, explanations or model answers.
    const key = <T>(value: T) => (shown ? value : null);
    const review = list.map((item) => {
      const q = byId.get(item.question_id);
      const a = answerById.get(item.question_id);
      const answer = (a?.answer ?? {}) as any;
      return {
        question_id: item.question_id,
        section_id: item.section_id,
        mark: item.mark,
        // A cancelled question counts its full mark for everyone.
        earned: cancelled.has(item.question_id) ? item.mark : a?.mark === null || a?.mark === undefined ? null : num(a.mark),
        cancelled: cancelled.has(item.question_id),
        graded_by: a?.graded_by ?? null,
        appeals: appealsOf.get(item.question_id) ?? [],
        answer: answer.file_ids ? { ...answer, files: answer.file_ids.map((fid: number) => ({ id: fid, url: fileUrls.get(fid) })) } : answer,
        question: q && {
          id: q.id, serial: q.serial, type: q.type, passage_id: q.passage_id, font: q.font,
          stem_text: q.stem_text, stem_image: q.stem_image, stem_audio: q.stem_audio,
          explanation_mode: key(q.explanation_mode), explanation_text: key(q.explanation_text), explanation_image: key(q.explanation_image),
          model_answer_text: key(q.model_answer_text), model_answer_image: key(q.model_answer_image),
          options: q.options.map((o) => ({ id: o.id, text: o.text, image: o.image, label: o.label, is_correct: key(o.is_correct), explanation_text: key(o.explanation_text), explanation_audio: key(o.explanation_audio) })),
          matching_items: q.matching_items.map((mi) => ({ id: mi.id, side: mi.side, text: mi.text, image: mi.image, audio: mi.audio, match_item_id: key(mi.match_item_id) })),
        },
      };
    });
    return {
      review,
      passages: passages.map((p) => ({ id: p.id, font: p.font, stem_text: p.stem_text, stem_image: p.stem_image, stem_audio: p.stem_audio })),
    };
  }

  // ---------- Preview ----------

  // The exam as a student sees it, in its own order with passages kept
  // together, and every right answer, model answer and explanation shown.
  // Nothing is saved and no link is used: this is how staff and teachers
  // look at an exam. A random exam shows the questions drawn for it.
  async preview(examId: number) {
    const exam = await this.db.ex_exams.findUnique({ where: { id: examId }, include: { subjects: { select: { id: true, title: true } } } });
    if (!exam) throw new NotFoundError("Exam not found");
    const [rows, sections] = await Promise.all([
      this.db.ex_exam_questions.findMany({
        where: { exam_id: examId },
        orderBy: [{ sort_order: "asc" }, { id: "asc" }],
        include: { question: { select: { passage_id: true } } },
      }),
      this.db.ex_sections.findMany({ where: { exam_id: examId }, orderBy: [{ sort_order: "asc" }, { id: "asc" }], select: { id: true, name: true } }),
    ]);
    const list: AttemptQuestion[] = [];
    for (const s of sections) {
      const inSection = groupPassages(
        rows.filter((r) => r.section_id === s.id).map((r) => ({ section_id: r.section_id, question_id: r.question_id, mark: num(r.mark), passage_id: r.question.passage_id })),
        (q) => q.passage_id,
      );
      list.push(...inSection.map(({ section_id, question_id, mark }) => ({ section_id, question_id, mark })));
    }
    const { review, passages } = await this.review({ id: 0, questions: list }, true);
    return {
      exam: {
        id: exam.id, name: exam.name, description: exam.description, type: exam.type, mode: exam.mode, subject: exam.subjects,
        duration_minutes: exam.duration_minutes, total: round2(list.reduce((s, q) => s + q.mark, 0)), question_count: list.length,
      },
      sections: sections.filter((s) => list.some((q) => q.section_id === s.id)),
      review: review.map(({ appeals, ...item }) => item),
      passages,
    };
  }

  // ---------- Essay photos ----------

  async addFile(id: number, studentId: number, token: string | null, file: Express.Multer.File | undefined) {
    await this.runningAttempt(id, studentId, token);
    if (!file) throw new BadRequestError("File is required");
    return mediaService.storeAnswerPhoto(id, file);
  }
}

export const attemptsService = new AttemptsService();
