import type { Server as SocketIOServer } from "socket.io";
import { prisma } from "../../../libs/db/prisma";
import { NOTIFICATION_CATEGORY, notification_key_enum, notificationService } from "../../store-api/services/notification.service";

// In-platform notifications of exams, sent from requests and from the
// background (the auto-submit sweeper, re-grades). Every send is fire and
// forget: a failed notification never fails the grading behind it.

let io: SocketIOServer | null = null;
export function setExamIo(server: SocketIOServer) {
  io = server;
}

const log = (err: unknown) => console.error("[exams] notification failed", err);

async function attemptInfo(attemptId: number) {
  return prisma.ex_attempts.findUnique({
    where: { id: attemptId },
    select: { id: true, exam_id: true, student_user_id: true, link: { select: { code: true, teacher_user_id: true } } },
  });
}

async function parentsOf(studentId: number) {
  const rows = await prisma.parent_children.findMany({ where: { student_user_id: studentId }, select: { parent_user_id: true } });
  return rows.map((r) => r.parent_user_id);
}

async function teamOf(teacherId: number) {
  const rows = await prisma.teacher_assistants.findMany({ where: { teacher_user_id: teacherId }, select: { assistant_user_id: true } });
  return [teacherId, ...rows.map((r) => r.assistant_user_id)];
}

// A user gets one notification per kind and entity (a unique index), so
// news that can happen again (a score raised twice, an essay edited twice)
// is sent without an entity; the link still opens the right page.
const send = (users: number[], key: notification_key_enum, attemptId: number, targetLink?: string, repeatable = false) => {
  if (!users.length) return;
  notificationService
    .sendToUsers(io, users, NOTIFICATION_CATEGORY.CUSTOM, key, {
      ...(!repeatable && { entityType: "exam_attempt", entityId: attemptId }),
      ...(targetLink && { targetLink }),
    })
    .catch(log);
};

// Papers waiting for essay marks, per teacher and exam, until sent.
const GRADING_WINDOW_MS = 2 * 60_000;
const gradingBatches = new Map<string, { count: number }>();

// "N new papers" in Arabic, the platform's language.
function papersText(n: number) {
  if (n === 1) return "ورقة واحدة جديدة";
  if (n === 2) return "ورقتين جداد";
  if (n <= 10) return `${n} ورقات جديدة`;
  return `${n} ورقة جديدة`;
}

async function flushGrading(key: string, teacherId: number, examId: number) {
  const batch = gradingBatches.get(key);
  gradingBatches.delete(key);
  if (!batch) return;
  const exam = await prisma.ex_exams.findUnique({ where: { id: examId }, select: { name: true } });
  await notificationService.sendToUsers(io, await teamOf(teacherId), NOTIFICATION_CATEGORY.CUSTOM, notification_key_enum.EXAM_ESSAY_TO_GRADE, {
    targetLink: `/teacher/exams/${examId}?filter=ungraded`,
    title: "أوراق مقالي محتاجة تصحيح",
    body: `${papersText(batch.count)} في امتحان «${exam?.name ?? ""}»`,
  });
}

export const examNotify = {
  // The result shows: to the student (unless they just saw it on submit) and
  // to their parents.
  async resultReady(attemptId: number, toStudent: boolean) {
    try {
      const a = await attemptInfo(attemptId);
      if (!a) return;
      if (toStudent) send([a.student_user_id], notification_key_enum.EXAM_RESULT_READY, a.id, `/e/${a.link.code}/result/${a.id}`);
      send(await parentsOf(a.student_user_id), notification_key_enum.EXAM_RESULT_READY, a.id, `/parent/exams/${a.student_user_id}/result/${a.id}`);
    } catch (err) { log(err); }
  },

  // A re-grade raised the score (a lower one changes quietly).
  async scoreRaised(attemptId: number) {
    try {
      const a = await attemptInfo(attemptId);
      if (a) send([a.student_user_id], notification_key_enum.EXAM_SCORE_RAISED, a.id, `/e/${a.link.code}/result/${a.id}`, true);
    } catch (err) { log(err); }
  },

  // A teacher or admin changed an essay mark on a finished attempt and the
  // score went down (a raise goes through scoreRaised).
  async scoreChanged(attemptId: number) {
    try {
      const a = await attemptInfo(attemptId);
      if (a) send([a.student_user_id], notification_key_enum.EXAM_SCORE_CHANGED, a.id, `/e/${a.link.code}/result/${a.id}`, true);
    } catch (err) { log(err); }
  },

  // A submitted attempt waits for essay marks: the teacher and assistants
  // hear once per exam for the papers of the next two minutes, not once per
  // paper (a big exam would bury them). The count lives in memory, so a
  // restart inside the window drops that one notice; the papers still show
  // as ungraded on the exam page.
  async essayToGrade(attemptId: number) {
    try {
      const a = await attemptInfo(attemptId);
      const teacherId = a?.link.teacher_user_id;
      if (!a || !teacherId) return;
      const key = `${teacherId}:${a.exam_id}`;
      const batch = gradingBatches.get(key);
      if (batch) { batch.count++; return; }
      gradingBatches.set(key, { count: 1 });
      setTimeout(() => { flushGrading(key, teacherId, a.exam_id).catch(log); }, GRADING_WINDOW_MS);
    } catch (err) { log(err); }
  },

  // An essay question was edited after it was marked: each teacher with a
  // marked answer to it hears once per exam, and may change the marks.
  async essayEdited(questionId: number) {
    try {
      const rows = await prisma.ex_attempt_answers.findMany({
        where: { question_id: questionId, graded_by: { not: null } },
        select: { attempt: { select: { exam_id: true, link: { select: { teacher_user_id: true } } } } },
      });
      const seen = new Set<string>();
      for (const r of rows) {
        const teacher = r.attempt.link.teacher_user_id;
        const key = `${teacher}:${r.attempt.exam_id}`;
        if (!teacher || seen.has(key)) continue;
        seen.add(key);
        notificationService
          .sendToUser(io, teacher, NOTIFICATION_CATEGORY.CUSTOM, notification_key_enum.EXAM_ESSAY_EDITED,
            { targetLink: `/teacher/exams/${r.attempt.exam_id}` })
          .catch(log);
      }
    } catch (err) { log(err); }
  },
};
