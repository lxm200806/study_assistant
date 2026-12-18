-- AlterTable
ALTER TABLE "zy_log_daily_word_review" ADD COLUMN     "daily_score" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "score_settled_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "zy_usr_typing_mode_stat" ADD COLUMN     "score" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "score_successes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "wrong_streak" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "wrong_streak_high" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "zy_usr_vocabulary_stat" ADD COLUMN     "score" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "score_successes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "wrong_streak" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "wrong_streak_high" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "zy_usr_word_score" (
    "learner_id" TEXT NOT NULL,
    "word_id" TEXT NOT NULL,
    "score" INTEGER NOT NULL DEFAULT 0,
    "recognize_score" INTEGER NOT NULL DEFAULT 0,
    "write_score" INTEGER NOT NULL DEFAULT 0,
    "typing_score" INTEGER NOT NULL DEFAULT 0,
    "today_score" INTEGER NOT NULL DEFAULT 0,
    "today_date" TEXT NOT NULL DEFAULT '',
    "practiced" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "zy_usr_word_score_pkey" PRIMARY KEY ("learner_id","word_id")
);

-- CreateIndex
CREATE INDEX "zy_usr_word_score_learner_id_score_idx" ON "zy_usr_word_score"("learner_id", "score");

-- CreateIndex
CREATE INDEX "zy_usr_word_score_learner_id_today_date_idx" ON "zy_usr_word_score"("learner_id", "today_date");

-- CreateIndex
CREATE INDEX "zy_log_daily_word_review_learner_id_score_settled_at_idx" ON "zy_log_daily_word_review"("learner_id", "score_settled_at");

-- AddForeignKey
ALTER TABLE "zy_usr_word_score" ADD CONSTRAINT "zy_usr_word_score_learner_id_fkey" FOREIGN KEY ("learner_id") REFERENCES "zy_usr_learner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zy_usr_word_score" ADD CONSTRAINT "zy_usr_word_score_word_id_fkey" FOREIGN KEY ("word_id") REFERENCES "zy_cf_vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;
