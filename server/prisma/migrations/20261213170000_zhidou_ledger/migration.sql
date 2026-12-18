CREATE TABLE "zy_usr_zhidou_ledger" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "actor_id" TEXT,
    "delta" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "zy_usr_zhidou_ledger_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "zy_usr_zhidou_ledger_account_id_created_at_idx" ON "zy_usr_zhidou_ledger"("account_id", "created_at");

ALTER TABLE "zy_usr_zhidou_ledger" ADD CONSTRAINT "zy_usr_zhidou_ledger_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "zy_usr_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "zy_usr_zhidou_ledger" ADD CONSTRAINT "zy_usr_zhidou_ledger_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "zy_usr_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
