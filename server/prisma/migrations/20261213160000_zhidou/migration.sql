ALTER TABLE "zy_usr_user" ADD COLUMN "zhidou" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "zy_usr_user" ADD COLUMN "zhidou_granted_on" TEXT NOT NULL DEFAULT '';

CREATE TABLE "zy_usr_zhidou_charge" (
    "learner_id" TEXT NOT NULL,
    "word_id" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    CONSTRAINT "zy_usr_zhidou_charge_pkey" PRIMARY KEY ("learner_id","word_id","day")
);
