# 安全与合规清单

## 已实现

- JWT access/refresh 分离密钥；生产环境强制 32+ 位 secret。
- 设备会话 `AuthSession`：登录创建、refresh 轮换、logout 撤销单设备、logout-all 提升 `tokenVersion` 撤销全部。
- 密码 bcrypt 哈希；注册密码至少 8 位。
- 登录后可修改密码 `POST /api/auth/password`；修改后提升 `tokenVersion` 并撤销所有设备会话，强制重新登录。
- 细粒度权限：`Permission` → `PlanPermission` → `Subscription/EntitlementGrant`；路由用 `requirePermission` 校验，管理端赠送/回收权限和 AI 点数均写入审计日志。
- AI 点数使用 `CreditWallet` + `CreditLedger` 记账；聊天/语音按 `UsageCounter` 扣减额度，失败可退回。
- 网页版微信支付：Native/H5 预支付、回调平台证书验签、AES-256-GCM 解密、mchid/appid/金额校验、幂等授权；回调时间戳窗口 5 分钟。
- 账号导出 `GET /api/auth/account/export` 与注销 `POST /api/auth/account/delete`。
- CORS 白名单、安全响应头、生产 HSTS、登录/注册/聊天/TTS/ASR 限流。
- `/api/tts` 需要 access token（支持 `?token=`，因为音频元素不能设置 Authorization 头）。
- 管理端写操作审计 `zy_log_admin_audit_log`，通过 `GET /api/admin/audit` 按操作人/操作类型/目标/日期检索。管理员退款（`POST /api/admin/billing/orders/:id/refund`）除登录态外还必须在请求体中再次提交当前管理员密码（开启 2FA 后还需 6 位 TOTP），前端有二次确认弹窗，后台校验失败返回 `INVALID_ADMIN_PASSWORD` / `INVALID_TWO_FACTOR_CODE`。
- 管理后台角色（`User.adminRole`）：`super_admin` / `ops` / `support` / `finance`，路由用 `requireAdminRole` 按最小权限放行；管理员信息查看 `GET /api/admin/me`，角色修改仅超级管理员且不能改自己。
- 高危操作二次校验 `verifyAdminSensitiveAction`：退款与账号合并必须输入管理员密码；开启 TOTP 2FA 后同时校验验证码；设置 `ADMIN_SENSITIVE_REQUIRE_2FA=true` 可强制要求管理员先开启 2FA。
- 退款风控：`ADMIN_REFUND_MAX_CENTS` 限制单笔退款金额，`ADMIN_REFUND_DAILY_LIMIT`（默认 50）限制每位管理员每日退款笔数（超限返回 429 `REFUND_DAILY_LIMIT_EXCEEDED`）。
- 管理后台 IP 白名单：`ADMIN_IP_ALLOWLIST` 逗号分隔精确 IP，启用后非白名单访问 `/api/admin` 返回 403 `ADMIN_IP_FORBIDDEN`。
- 运营告警 Webhook：`WECOM_WEBHOOK_URL` / `DINGTALK_WEBHOOK_URL` / `ADMIN_ALERT_WEBHOOK_URL` 接收新支付订单、退款成功/失败、微信支付下单/回调异常、服务端 5xx 节流告警、新用户反馈；未配置或发送失败只记日志不阻塞业务。
- 账号风控：管理员可禁用/解禁账号（同时撤销全部设备会话）、强制全设备下线、修改/解绑手机号、合并重复账号（迁移学习者/订单/权益/班级/知豆/AI 点数与缺失的微信/手机绑定，来源账号停用并撤销会话）、维护备注与标签；登录与微信找回路径均拒绝已禁用账号。
- 用户反馈工单：`POST /api/feedback`、`GET /api/feedback/mine`，后台 `GET /api/admin/feedback` + `PATCH /api/admin/feedback/:id` 处理并写审计日志；App「我的」页提供提交入口与历史。
- 财务对账与导出：`/api/admin/finance/reconciliation` 对账汇总与异常监控（长时间 processing 退款、过期未关微信订单、已支付缺交易号、退款金额不一致），`/api/admin/finance/wechat-bill/verify` 导入微信交易/退款账单核对，`POST /api/admin/billing/refunds/:id/sync` 向微信查询单笔退款状态处理卡住的退款（成功推进/关闭异常释放预占），订单/用户/收入 CSV 导出带 BOM 并防公式注入，导出与账单核对写审计日志。
- 内容与资产运维：`/api/admin/content/overview`、`/api/admin/content/books` 展示词书同步状态、缺词、中文题库发布/草稿/资源状态、TTS 索引文件；站点公告 `site.announcement` 与功能开关 `site.featureFlags`（`chat` / `speech` / `wechat_login` / `wechat_pay` 可实时关闭并返回 `FEATURE_DISABLED`）通过 `GET /api/public/site` 暴露。
- 管理后台页面：经营看板（用户/收入/转化/复购/趋势/套餐排行）、用户列表与详情（排序/搜索/微信资料/登录来源/完整设备记录/风控与合并）、订单管理（详情/退款二次确认）、财务对账、权益运营（订阅到期、权益发放/撤销、AI 点数、知豆、套餐）、内容资产、审计日志、反馈工单、配置（公告/功能开关/管理员 2FA/通知测试）、班级、机器状态。
- 生产环境默认禁用 mock 支付：未配置真实 `PAYMENT_PROVIDER` 时会员下单/支付返回 503；仅在生产演示时可显式设置 `ALLOW_MOCK_PAYMENT=true`。
- 请求参数 zod 校验；5xx 不返回内部细节。
- Dependabot 每周检查 npm 依赖和 GitHub Actions。
- `Security` CI 工作流运行 gitleaks 和 `npm audit --omit=dev --audit-level=critical`。
- Nginx 已配置 CSP Report-Only，观察后再切换强制 CSP。
- 设置 `SENTRY_DSN` 后 5xx 自动上报 Sentry/APM。

## 待办 / 风险

- 管理员 TOTP 2FA 已实现（管理页绑定/关闭，登录需 6 位验证码）；密钥目前明文存于 `User.twoFactorSecret`，数据库泄露时风险较高，后续可改为 KMS/环境密钥加密。
- zod 3 存在 high 级内存耗尽公告，升级 zod 4 + zod-to-openapi 9 属于 major，需要单独验证。
- 忘记密码/重置密码需要邮箱或短信基础设施，当前只支持登录后修改密码。
- 微信网页支付、小程序支付及管理员退款已接入；支付宝/IAP、App 微信支付尚未接入。微信账单导入核对与退款限额/审计已实现，但尚无定时自动拉取微信账单的对账任务；生产环境默认禁用 mock 支付。AI 语音陪聊功能本身尚未上线（权限和点数账本已预留）。
- App 上架前需补：隐私政策、用户协议、ICP备案、软著、儿童个人信息保护、应用商店权限声明。
- 生产日志保留由 Docker `json-file` 10MB × 3 控制；如需长期审计，接入集中日志。
- 备份/恢复流程见 `deploy/README.md`，上线前需要实际演练。
