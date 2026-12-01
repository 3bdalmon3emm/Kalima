-- Each option of a per-option explanation may carry a recorded or uploaded
-- audio explanation. Additive and idempotent.

ALTER TABLE "qb_question_options" ADD COLUMN IF NOT EXISTS "explanation_audio_id" INTEGER;

DO $$
BEGIN
  ALTER TABLE "qb_question_options" ADD CONSTRAINT "qb_question_options_explanation_audio_id_fkey" FOREIGN KEY ("explanation_audio_id") REFERENCES "qb_media"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
