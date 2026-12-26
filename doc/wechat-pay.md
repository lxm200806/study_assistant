# 网页版微信支付接入

当前实现范围：**网页版 + 微信小程序的微信支付**。

- PC 浏览器：微信支付 **Native**，后端生成二维码，用户微信扫码。
- 手机浏览器：微信支付 **H5（MWEB）**，跳转微信收银台后返回。
- 微信内置浏览器：微信支付 **JSAPI（公众号支付）**，前端通过 `WeixinJSBridge.invoke('getBrandWCPayRequest')` 调起，需要公众号 openid（由网页微信登录获取，缺省时引导补授权）。
- 微信小程序：微信支付 **JSAPI 下单**（`appid` 为小程序 AppID，`payer.openid` 为小程序 `User.wxOpenId`），前端通过 `uni.requestPayment` 调起。
- 支付结果：微信异步回调 + 前端轮询订单状态双保险。
- App 的微信支付、支付宝、IAP 尚未接入。

## 需要准备

1. 微信支付商户号（`mchid`）。
2. 商户号关联的 appid（公众号/开放平台应用，用于网页支付）。
3. API v3 密钥（32 字节）。
4. 商户 API 证书：`apiclient_key.pem` 和证书序列号。
5. 微信支付平台证书（用于回调验签）：把 `证书序列号 -> 证书 PEM` 保存为 JSON。
6. 一个公网 HTTPS 回调地址，例如 `https://your-domain/api/billing/wechat/notify`。
7. H5 支付域名在商户平台配置；返回地址与支付域名匹配。
8. 小程序支付：正式小程序 AppID 已微信认证并与商户号关联（商户平台「产品中心 → AppID 账号管理」发起、小程序后台确认）；测试号不支持支付。小程序支付与 JSAPI 支付共用商户权限，不需要配置支付授权目录。

证书目录建议放 `server/certs/`（已 gitignore），不要提交。

## 环境变量

```env
PAYMENT_PROVIDER=wechat

WECHAT_PAY_MCHID=商户号
WECHAT_PAY_APPID=网页支付appid
WECHAT_PAY_API_V3_KEY=32字节APIv3密钥
WECHAT_PAY_MCH_SERIAL_NO=商户证书序列号
WECHAT_PAY_PRIVATE_KEY_PATH=./certs/apiclient_key.pem
# 也可以不用文件，直接把 PEM 放到 WECHAT_PAY_PRIVATE_KEY（\n 换行）

WECHAT_PAY_NOTIFY_URL=https://your-domain/api/billing/wechat/notify
WECHAT_PAY_PLATFORM_CERTS_PATH=./certs/platform-certs.json
# 或 WECHAT_PAY_PLATFORM_CERTS='{"序列号":"-----BEGIN CERTIFICATE-----\n..."}'

WECHAT_PAY_H5_APP_NAME=知语
WECHAT_PAY_H5_APP_URL=https://your-domain
WECHAT_PAY_H5_REDIRECT_URL=https://your-domain/#/pages/membership/membership

# 可选：退款回调地址；留空时复用 WECHAT_PAY_NOTIFY_URL
# 同一个回调入口按 event_type 区分支付与退款事件
WECHAT_PAY_REFUND_NOTIFY_URL=https://your-domain/api/billing/wechat/refund-notify

# JSAPI（微信内置浏览器）额外要求：
# 1) 公众号 appid 与 WECHAT_PAY_APPID 一致，且已与商户号绑定并开通 JSAPI 支付；
# 2) 配置公众号 OAuth（用于获取付款人 openid，见 doc/wechat-login.md）：
# WECHAT_OA_APPID=公众号appid（缺省回退 WECHAT_PAY_APPID）
# WECHAT_OA_SECRET=公众号AppSecret
# WECHAT_OAUTH_APP_URL=https://your-domain

# 小程序支付额外要求：
# 1) 正式小程序 AppID 已与商户号关联并开通 JSAPI 支付；
# 2) 配置小程序 AppID / AppSecret（静默登录与支付共用）：
# WECHAT_MP_APPID=正式小程序appid
# WECHAT_MP_SECRET=小程序AppSecret
```

`platform-certs.json` 格式：

```json
{
  "微信平台证书序列号": "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"
}
```

微信平台证书会轮换，建议保留新旧多个序列号。

## 支付流程

```text
前端创建订单 POST /api/billing/orders
  → provider=wechat
  → POST /api/billing/orders/:id/wechat-pay { channel: native | h5 | jsapi | miniprogram }
      Native:    返回 codeUrl + 服务端生成的 qrCodeDataUrl
      H5:        返回 h5Url
      JSAPI:     返回 jsapi: { appId, timeStamp, nonceStr, package, signType, paySign }
                 （paySign 由商户私钥对 appId\ntimeStamp\nnonceStr\npackage\n 做 RSA-SHA256 签名）
      miniprogram: 用 WECHAT_MP_APPID + 付款人 User.wxOpenId 调 /v3/pay/transactions/jsapi，
                 返回同结构的 jsapi 参数（appId 为小程序 AppID）
  → PC 展示二维码 / 手机跳转微信 / 微信内调起 JSAPI 支付 / 小程序调起 uni.requestPayment
  → 微信回调 POST /api/billing/wechat/notify
      验签 → AES-256-GCM 解密 → 校验 mchid/金额/订单号 → 按订单 payAppId 校验 appid
      → 订单 paid + Subscription + EntitlementGrant
  → 前端轮询 GET /api/billing/orders/:id
      发现 pending 会主动查询微信订单，成功后同样落库授权
```

- 回调路径不需要 Bearer token，但必须通过微信平台证书验签；原始请求体由 `express.json` 的 `verify` 保存为 `req.rawBody`。
- 回调会校验时间戳（5 分钟内），防重放。
- 回调和轮询都调用同一个幂等 `fulfillPaymentOrder`，重复通知不会重复授权。
- 网页支付与小程序支付使用不同 AppID：订单记录 `payAppId`，回调验签解密后与查单结果都按该订单的 `payAppId` 校验 appid（旧订单缺省回退 `WECHAT_PAY_APPID`）。
- `/api/billing/orders/:id/pay` 仅供 mock 渠道；微信支付下会拒绝。

## 订单有效期与关单

- 创建订单时写入 `payExpiresAt`（默认 2 小时）；同一账号、套餐、渠道的未过期 pending 订单会直接复用，避免重复下单。
- 超过有效期后再次下单会把旧单落库为 `closed`；持有旧二维码的支付请求微信侧也会过期。
- 用户可主动关单：`POST /api/billing/orders/:id/close`。微信订单会先调用关单接口；若微信返回已支付，则转为查询并补授权，不会误关已付款订单。
- 查询 pending 微信订单时，微信返回 `CLOSED/REVOKED/PAYERROR` 或已过期仍 `NOTPAY` 都会本地置为 `closed`。
- 如果本地已关单/过期但微信确认 `SUCCESS`，`fulfillPaymentOrder` 仍会补发权益（以资金到账为准）。

## 退款

退款由管理员发起（当前没有用户自助退款入口）：

```text
POST /api/admin/billing/orders/:id/refund
  { "amountCents": 500, "reason": "用户申请退款" }
```

- `amountCents` 留空表示退剩余可退金额；支持多次部分退款，累计金额不能超过订单金额。
- 发起时先在订单上预占 `refundedCents`，防止并发超退；退款失败/关闭时释放。
- mock 订单立即成功，便于本地联调；微信订单调用 `/v3/refund/domestic/refunds` 后落 `processing`，由退款回调置 `succeeded`/`failed`。
- 全额退款成功后自动撤销该订单带来的权益：取消对应 `Subscription`、删除其 `EntitlementGrant`、扣回点数套餐已发放的点数，并同步兼容字段 `User.plan`。
- 部分退款不自动撤销权益，由运营按退款政策决定处理方式。
- 退款回调 `REFUND.SUCCESS/CLOSED/ABNORMAL` 会校验商户号、退款单号、退款金额与原订单金额；回调幂等，重复通知不会重复扣减。
- 若提交退款时遇到网络/微信 5xx，退款单保持 `processing`（微信按 `out_refund_no` 幂等，可人工核对后重试）；4xx/配置错误会置 `failed` 并释放额度。

## 前端

- PC 浏览器：走原生 `native`，展示 `qrCodeDataUrl`，每 2 秒轮询订单，成功后刷新权益。
- 手机浏览器（非微信）：走 `h5`，跳转 `h5Url`；返回后页面重新加载权益。
- 微信内置浏览器：走 `jsapi`，用返回的 `jsapi` 参数调起 `WeixinJSBridge.invoke('getBrandWCPayRequest')`；用户支付成功后同样每 2 秒轮询订单，取消不轮询。
  - 页面通过 `navigator.userAgent` 是否含 `MicroMessenger` 判断（`appx/platform/wechat.ts`）。
  - 当前账号没有公众号 openid（例如用账号密码登录）时，接口返回 `code: 'WECHAT_OPENID_REQUIRED'`；前端调用 `GET /api/auth/wechat/bind-url` 跳转公众号授权，回调后用一次性 `wechatBindTicket` 调 `POST /api/auth/wechat/bind` 绑定到当前账号，再重新点击购买。
  - 订单复用要求同 `channel=jsapi`、同 `payAppId`、同 `payerOpenId`（`PaymentOrder.payerOpenId`），每次复用都会重新生成 `timeStamp/nonceStr/paySign`。
- 微信小程序：走 `miniprogram`，页面用 `isMiniProgram()` 选渠道，用返回的 `jsapi` 参数调用 `uni.requestPayment({ provider: 'wxpay', ... })`；成功后同样每 2 秒轮询订单，取消不轮询。小程序登录后账号已有 `User.wxOpenId`；缺省返回 `code: 'WECHAT_MP_OPENID_REQUIRED'`。
- 小程序订单复用要求同 `channel=miniprogram`、同小程序 `payAppId`、同 `payerOpenId`（小程序 `wxOpenId`）。
- 小程序端默认 API 地址为 `https://app.muxizhiyu.cn/api`（`appx/config/env.ts` 的 `MP_API_BASE`），本地调试可在开发者工具 Storage 设置 `appxApiBase` 覆盖。

## Docker 部署

API 容器内证书路径默认在 `/app/certs`。需要把证书目录挂载进容器，例如：

```yaml
services:
  api:
    volumes:
      - ./server/certs:/app/certs:ro
```

生产 `.env.prod` 使用：

```env
PAYMENT_PROVIDER=wechat
WECHAT_PAY_PRIVATE_KEY_PATH=/app/certs/apiclient_key.pem
WECHAT_PAY_PLATFORM_CERTS_PATH=/app/certs/platform-certs.json
```

Nginx 必须把 `WECHAT_PAY_NOTIFY_URL` 路径反代到 API；不要加额外鉴权。

## 测试

```bash
cd server
npx vitest run src/services/wechat-pay.service.test.ts
```

单元测试覆盖：

- 商户请求签名
- Native/H5 预支付参数
- JSAPI / 小程序预支付参数（含 appid 覆盖与 paySign 验签）
- 微信订单查询与关单
- 微信退款请求与退款回调字段解密
- 回调解密与验签
- 错误响应映射

真实支付需要商户参数；建议先用最小金额测试退款/关闭订单。管理员退款接口在 mock 渠道下可直接联调整套权益撤销流程。
