-- 网页版微信登录：公众号 / 开放平台网站应用 openid 分列存储，可选 unionid 用于跨应用账号打通。
ALTER TABLE "zy_usr_user" ADD COLUMN "wx_oa_open_id" TEXT;
ALTER TABLE "zy_usr_user" ADD COLUMN "wx_web_open_id" TEXT;
ALTER TABLE "zy_usr_user" ADD COLUMN "wx_union_id" TEXT;
CREATE UNIQUE INDEX "zy_usr_user_wx_oa_open_id_key" ON "zy_usr_user"("wx_oa_open_id");
CREATE UNIQUE INDEX "zy_usr_user_wx_web_open_id_key" ON "zy_usr_user"("wx_web_open_id");
CREATE UNIQUE INDEX "zy_usr_user_wx_union_id_key" ON "zy_usr_user"("wx_union_id");

-- 微信 JSAPI 支付：记录付款人 openid（公众号 appid 下的 openid）。
ALTER TABLE "zy_pay_payment_order" ADD COLUMN "payer_openid" TEXT;
