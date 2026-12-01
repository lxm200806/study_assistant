-- CreateTable
CREATE TABLE "daily_word_reviews" (
    "id" TEXT NOT NULL,
    "learnerId" TEXT NOT NULL,
    "wordId" TEXT NOT NULL,
    "skill" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "correctCount" INTEGER NOT NULL DEFAULT 0,
    "firstTryCorrect" BOOLEAN NOT NULL DEFAULT false,
    "lastCorrect" BOOLEAN NOT NULL DEFAULT false,
    "wasReview" BOOLEAN NOT NULL DEFAULT false,
    "modeStats" JSONB NOT NULL DEFAULT '{}',
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_word_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "daily_word_reviews_learnerId_wordId_skill_date_key" ON "daily_word_reviews"("learnerId", "wordId", "skill", "date");

-- CreateIndex
CREATE INDEX "daily_word_reviews_learnerId_date_skill_idx" ON "daily_word_reviews"("learnerId", "date", "skill");

-- CreateIndex
CREATE INDEX "daily_word_reviews_learnerId_settledAt_idx" ON "daily_word_reviews"("learnerId", "settledAt");

-- AddForeignKey
ALTER TABLE "daily_word_reviews" ADD CONSTRAINT "daily_word_reviews_learnerId_fkey" FOREIGN KEY ("learnerId") REFERENCES "Learner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_word_reviews" ADD CONSTRAINT "daily_word_reviews_wordId_fkey" FOREIGN KEY ("wordId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;
