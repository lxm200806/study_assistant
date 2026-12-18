ALTER TABLE "zy_usr_user" ADD COLUMN "phone" TEXT;

CREATE UNIQUE INDEX "zy_usr_user_phone_key" ON "zy_usr_user"("phone");
