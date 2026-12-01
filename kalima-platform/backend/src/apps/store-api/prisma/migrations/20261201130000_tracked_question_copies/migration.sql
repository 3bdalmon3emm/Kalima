-- Tracked copies of questions: a copy remembers the question it came from, so
-- edits of the original reach it. Deleting the original clears the link.
-- Additive and idempotent.

ALTER TABLE "qb_questions" ADD COLUMN IF NOT EXISTS "tracked_from_id" INTEGER;

CREATE INDEX IF NOT EXISTS "ix_qb_questions_tracked_from" ON "qb_questions"("tracked_from_id");

DO $$
BEGIN
  ALTER TABLE "qb_questions" ADD CONSTRAINT "qb_questions_tracked_from_id_fkey" FOREIGN KEY ("tracked_from_id") REFERENCES "qb_questions"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
