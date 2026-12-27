# 业务规则类算法设计

本文汇总与学习算法无关、但同样以纯函数/可测规则实现的业务算法：注册节流、短信验证码、权益合成、订单与退款、知豆发放、班级码/VIP、微信账单解析。更完整的业务背景见 `doc/entitlements.md`、`doc/wechat-pay.md`、`doc/wechat-login.md`。

---

## 1. 注册/验证码节流（`register-throttle.ts`）

### 1.1 常量

```ts
USERNAME_WAITS_MS = [0, 10_000, 30_000, 60_000, 10 * 60_000]
SMS_WAITS_MS      = [0, 60_000, 5 * 60_000]
```

`waits` 语义：第 `count` 次访问前需要等待 `waits[count]` 毫秒；`count >= waits.length` 表示当天次数用尽，需等到第二天。

### 1.2 `visitDecision(quota, now, today, waits)`

`quota = { count, lastAt, day } | null`。

```text
fresh = quota == null || quota.day !== today
count  = fresh ? 0 : quota.count
lastAt = fresh ? 0 : quota.lastAt

if count >= waits.length:
  return { ok: false, waitMs: 0, tomorrow: true }

wait = waits[count]
if count > 0 && now - lastAt < wait:
  return { ok: false, waitMs: wait - (now - lastAt) }

return { ok: true, count: count + 1 }
```

调用方成功后应把返回的 `count`、`lastAt = now`、`day = today` 存回配额。

- 第 1 次 `count=0` 直接通过（返回 count=1），`waits[0]=0` 不等待；
- 之后按 `waits[1]`（用户名 10s / 验证码 60s）、`waits[2]`（30s / 5min）… 递增；
- 第 6 次用户名（count=5 >= length 5）返回 `tomorrow:true`；验证码序列 `[0,60s,300s]` 第 4 次（count=3>=3）返回 tomorrow；
- 跨天 `quota.day !== today` 重置为全新。

`cooldownAfter(count, waits)`：`count >= waits.length → {cooldownMs:0, tomorrow:true}`，否则 `{cooldownMs: waits[count], tomorrow:false}`。

`waitText(waitMs, tomorrow)`：tomorrow → `明天再试`；否则秒数 `max(1, ceil(ms/1000))`，<60 秒显示 `请N秒后再试`，否则分钟 `ceil(seconds/60)` 显示 `请N分钟后再试`。

`RegisterWaitError` 携带 `waitMs` 与 `tomorrow`。

`register-throttle.test.ts` 覆盖：用户名档位逐步推进到第 6 次明天、验证码 60s/5min/当日用尽、跨天重置。

---

## 2. 短信验证码（`sms-code.ts`）

- `SMS_TTL_MS = 5 * 60 * 1000`。
- `normalizeMainlandPhone(input)`：去掉所有空白后必须匹配 `^1[3-9]\d{9}$`，返回号码，否则 null。
- `hashSmsCode(phone, code)`：`sha256("${phone}:${code}")` 十六进制摘要；绑定手机号，防止跨号撞码。
- `makeSmsChallenge(phone, code, now)`：`{hash, expiresAt: now+TTL, sentAt: now}`。
- `checkSmsChallenge(phone, code, challenge, now)` 返回值按优先级：
  1. `challenge == null` → `'missing'`；
  2. `now >= expiresAt` → `'expired'`（恰好到 TTL 即过期）；
  3. `challenge.hash !== hashSmsCode(phone, code)` → `'mismatch'`；
  4. 否则 `'ok'`。
- 验证码使用是一次性的由调用方在成功后清除 challenge（本模块不存状态）。
- `sms-code.test.ts` 覆盖手机号校验、4 分钟内正确、错误码、恰好 5 分钟过期、缺失。

---

## 3. 微信账单 CSV 解析（`wechat-bill-logic.ts`）

用于后台财务对账：拉取微信支付交易账单/退款账单 CSV 后解析记录并映射状态。

### 3.1 CSV 与字段清理

- `parseCsvLine`：支持双引号包裹、`""` 转义为 `"`、逗号分隔；去除每个单元格 BOM 与首尾空白。
- `cleanValue`：trim → 去掉前导反引号 `` ` `` → 去掉前导 `=`（防 CSV 公式注入/微信防科学计数前缀）→ trim。

### 3.2 账单类型与表头

`parseWechatBill(content, requestedKind?)`：

1. 去 BOM，按 `\r?\n` 分行；逐行找同时包含 `商户订单号` 或 `商户退款单号` 的表头行；找不到返回空记录、`kind` 按 `requestedKind==='refunds'?'refunds':'transactions'`、所有非空行计入 `ignoredLines`、warning。
2. 判断 `kind`：
   - 显式 `requestedKind === 'transactions' | 'refunds'` 直接使用；
   - 否则若含退款列（`商户退款单号/微信退款单号/退款状态`）且无交易列（`交易单号/微信订单号/交易状态`）→ refunds；
   - 或含退款列且无 `交易状态` → refunds；
   - 否则 transactions。
3. 列定位（`findHeader` 忽略大小写）：
   - 商户单号：`商户订单号`；
   - 微信单号：`微信订单号 | 交易单号`；
   - 退款单号：`商户退款单号`；微信退款单号：`微信退款单号`；
   - 状态：refunds 优先 `退款状态 | 交易状态`，transactions 优先 `交易状态 | 退款状态`；
   - 时间：`交易时间 | 申请时间 | 退款时间`；
   - 金额：refunds `退款金额 | 申请退款金额 | 订单金额`，transactions `订单金额 | 应结订单金额 | 交易金额`；缺金额列给 warning。
4. 记录解析（从表头下一行开始）：
   - 空行、仅分隔符行、`cells.length<2` 或首列全为 `-=` 计入 `ignoredLines`；
   - 含 `总交易单数` / `总退款金额` 的汇总行忽略；
   - `merchantNo`：refunds 取 `商户退款单号 || 商户订单号`，transactions 取 `商户订单号`；`providerNo`：refunds 取 `微信退款单号 || 微信交易单号/交易单号`，transactions 取 `微信订单号/交易单号`；两者都空跳过；
   - `amountCents = parseYuanToCents(raw[amountCol])`：清值、去 `¥￥,空白`、去包裹引号，`Number` 非有限返回 `NaN`，否则 `round(value * 100)`；金额不可解析则跳过该行并追加 warning「第 N 行金额无法解析，已跳过」；
   - 输出 `{line, merchantNo, providerNo, amountCents, status, tradeTime, raw}`，`ignoredLines` 含表头之前的行。
5. 没有任何记录且无 warning 时补「账单里没有可核对的记录」。

### 3.3 状态映射

- `mapWechatTransactionStatus(status)`（trim 大写）：
  - 空 → unknown；
  - 含 `REFUND` / `退款` / `SUCCESS` / `支付成功` → `paid`（注意含 REFUND 也归 paid，表示原交易曾支付成功）；
  - 含 `CLOSED` / `REVOKED` / `关闭` / `撤销` → `closed`；
  - 其它 → unknown。
- `mapWechatRefundStatus(status)`：
  - 空 → unknown；
  - 含 `SUCCESS` / `退款成功` → `succeeded`；
  - 含 `PROCESSING` / `处理中` → `processing`；
  - 含 `FAIL` / `CHANGE` / `ABNORMAL` / `失败` / `异常` → `failed`；
  - 其它 → unknown。

`wechat-bill-logic.test.ts` 覆盖 CSV 解析、金额元转分、状态映射。审计未发现需改动错误。

---

## 4. 订单与退款规则（`billing-logic.ts`）

### 4.1 套餐激活快照 `planToActivation(plan)`

把套餐行映射成 `PlanActivation`：`code, name, kind, subject, groupKey, days, priceCents, creditAmount, permissions[{permissionKey, limitValue, period}]`。

`activationForOrder(order)`：

- 回退值 = `planToActivation(order.plan)`；
- 若 `planSnapshot` 非对象，或缺 `code:string` / `permissions` 数组 → 用回退；
- 过滤权限项为对象，映射 `permissionKey: String(...)`, `limitValue: number ? number : null`, `period: string ? string : null`，过滤空 `permissionKey`；
- 若过滤后权限为空 → 用回退；
- 否则返回快照（缺失字段逐项用 fallback 的 `name/kind/subject/days/priceCents/creditAmount`，`groupKey` 非 string 则 null）。

目的：下单时写入 `planSnapshot`，后续改价/改权限不影响历史订单。

### 4.2 数量校验 `resolveBillingOrderLine(plan, quantity?)`

由 `class-packages` 解析班级套餐：

- `capacityMembers = parseClassCapacityMembers(plan.code)`；`isCapacityPlan = plan.kind === CLASS_CAPACITY_KIND || capacityMembers != null`；
- `vipCodeType = classVipCodeTypeFromPlan(plan.code)`；`vipCodePlan = parseClassVipCodePlan(plan.code)`；`isVipCodePlan = plan.kind === CLASS_VIP_CODE_KIND || vipCodeType != null`；
- 若 vipCodePlan：
  - 团购包（`vipCodePlan != null`）：若传了 `quantity` 且 `trunc(quantity) !== vipCodePlan.quantity` → 抛 `INVALID_QUANTITY`；`classVipQuantity = vipCodePlan.quantity`；数量由套餐固定；
  - 旧版单人激活码（已停用兜底）：`qty = quantity == null ? 1 : trunc(quantity)`；必须整数且 `1..1000`，否则 `INVALID_QUANTITY`；
- 否则若容量套餐：`quantity != null && quantity !== 1` → 抛 `INVALID_QUANTITY`；`classVipQuantity = null`；
- 普通套餐：忽略 quantity，`classVipQuantity=null`；
- 返回 `{isCapacityPlan, isVipCodePlan, classVipQuantity}`。

### 4.3 金额 `billingOrderAmountCents(planCode, priceCents, classVipQuantity)`

```text
vipCodePlan = parseClassVipCodePlan(planCode)
quantity = vipCodePlan != null ? 1 : (classVipQuantity ?? 1)
return priceCents * quantity
```

团购包价格视为总价（乘 1）；旧版单人码按份数；其它按 1 份。

### 4.4 退款 `resolveRefundRequest(order, input)`

```text
remaining = order.amountCents - order.refundedCents
amount = input.amountCents == null ? remaining : floor(Number(input.amountCents))
if !Number.isFinite(amount) || amount <= 0: throw INVALID_REFUND_AMOUNT
if amount > remaining: throw REFUND_AMOUNT_EXCEEDED
reason = trim(String(input.reason || '')).slice(0, 200)
return { amountCents: amount, reason }
```

- 留空退剩余全部；支持部分退款；金额向下取整；不超过可退余额；
- 原因裁剪到 200 字符。

`billing-logic.test.ts` 覆盖激活快照、套餐数量、金额与退款校验。

---

## 5. 权益合成（`entitlements/entitlement-logic.ts`）

### 5.1 周期键

`periodKeyFor(period, now=new Date())`：本地时间年月日 `YYYY-MM-DD`（day）、`YYYY-MM`（month），其余 `'total'`。注意这里未使用 `APP_TIMEZONE`，服务器运行在本地时区时需保持部署时区一致（Docker 默认通常 UTC 或显式 TZ，这是现有行为，文档标注）。

### 5.2 授权有效性/合并

- `isActiveGrant(grant, now)`：无 `endsAt`（永久）或 `endsAt > now`。
- `pickLimit(grants)`：
  - 任一 `limitValue == null` → `{limitValue:null, period:第一个不限量授权的 period}`（不限量）；
  - 否则从第一条起取 `limitValue` 最大的授权及其 `period`（并列保留先出现的）。
- `mergeExpiry(grants)`：任一 `endsAt == null` → null（永久）；否则取最大 `endsAt`。
- `buildAdminPermissions(catalog)`：目录中每个权限 `limitValue:null, period:null, active:true, expiresAt:null, used:0, remaining:null, sources:['admin']`，管理员默认全部不限量。

### 5.3 生效权限 `buildEffectivePermissions(freeRules, grants, catalog, now)`

1. 以 `freeRules`（免费套餐基线）初始化每个权限：`active:true, expiresAt:null, used:0, remaining: limitValue==null?null:limitValue, sources:['free']`；
2. 遍历**未过期** grants，按 `permissionKey` 分组；对每组过滤掉 `sourceType === 'free'`，如果过滤后为空则不影响基线（free 来源记录不覆盖免费基线）；
3. 对每个有付费授权的 key：
   - `{limitValue, period} = pickLimit(paid)`；`expiresAt = mergeExpiry(paid)`；
   - 覆盖同名免费权限：`kind = catalog?.kind || freeRule?.kind || 'access'`，`unit = catalog?.unit || freeRule?.unit || null`；`used:0, remaining: limitValue==null?null:limitValue`；`sources = 去重后的 sourceType 列表`。
4. 返回权限字典。

**规则含义**：免费基线只在没有有效付费授权覆盖时生效；付费授权（含管理员赠权/套餐）覆盖免费同名权限；过期授权忽略；`free` 来源授权不参与覆盖。额度合成中任一不限量即整项不限量。

### 5.4 用量与快照/订阅

- `quotaPeriodKeys(permissions, now)`：所有 `active && limitValue != null` 权限的 `periodKeyFor(period, now)` 去重数组；
- `applyUsageCounters(permissions, usedByKey, now)`：对每个 active 且有限额的权限，取 `usedByKey.get(`${key}:${periodKey}`) || 0`，写 `used`、`remaining = max(0, limitValue - used)`；
- `planSnapshot(plan)`：把 `PlanActivation` 转成 Prisma JSON 值（同字段）；
- `computeSubscriptionEndsAt(now, days, currentEndsAt?)`：
  - 若 `currentEndsAt > now`：从当前到期时间顺延 `days * 86400000`；
  - 否则从现在起 `days * 86400000`（`days` 负数按 `max(0, days)` 处理仅在从 now 起算分支；续费分支未额外 max(0)，传入应保证非负）；
- `mirrorPlanExpiry(now, currentExpiresAt, endsAt)`：`current = currentExpiresAt>now ? currentExpiresAt : now`，返回 `max(current, endsAt)`（镜像 `User.planExpiresAt` 的兼容展示值）。

`entitlement.service.test.ts` 覆盖上述纯规则与权益服务交互。

---

## 6. 知豆规则（`zhidou-logic.ts`）

常量：`ZHI_DOU_DAILY = 50`，`ZHI_DOU_PENALTY = 10`。

- `applyDailyGrant(balance, grantedOn, today, amount=50)`：`grantedOn === today` 不再发；否则 `balance+amount`，`grantedOn=today`，`granted=true`。
- `applyGuestGrant(balance, grantedOn, amount=50)`：`grantedOn.length > 0` 不再发（游客只发一次）；否则 `balance+amount`，`grantedOn='guest'`。
- `applyPenalty(balance, amount=10)`：`max(0, balance - amount)`。
- `spellingShouldCharge(mode, wrong)`：只有 `wrong && (mode==='recall' || mode==='dictation')` 才扣知豆（follow/self 是学习不扣）。
- `planDailyGrant({balance, grantedOn, today, isGuest, isMember, inClass, classDailyZhidou})` 优先级：
  1. `isMember`（普通 VIP/管理员/班级 VIP）→ 不发放：`{granted:false, balance, grantedOn, amount:0, classBonus:0}`；
  2. `inClass`（非会员含游客且在任一班级）→ 每日发放 `50 + max(0, classDailyZhidou)`；多班不叠加（调用方传入配置值）；返回实际发放 `amount` 与 `classBonus`；
  3. `isGuest`（不在班级的游客）→ 一次性新手知豆 `applyGuestGrant`（`amount=50`，`classBonus=0`）；
  4. 其它普通账号 → 每日 `50`。

`planDailyGrant` 返回 `{granted, balance, grantedOn, amount, classBonus}`；未发放时 `amount=0`、`classBonus=0` 且余额/日期不变。`zhidou-logic.test.ts` 覆盖各分支。

---

## 7. 班级码与有效期（`class-logic.ts`）

- 字符表 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`（32 字符，去掉易混淆 I/O/0/1）；
- `generateClassCode(length, bytes=randomBytes(length))`：第 i 个字符取 `ALPHABET[bytes[i % bytes.length] % 32]`；字节不足时循环取（测试可注入 bytes）；注意模 32 时 256 整除 32，无取模偏差；
- `generateInviteCode()`：6 位；`generateVipCode()`：10 位；
- `normalizeClassCode(raw)`：trim + 大写；
- `isVipActive(expiresAt, now)`：`expiresAt != null && expiresAt > now`；
- `extendVipExpiry(currentExpiresAt, days, now)`：未到期从当前到期时间起加 `days*86400000`；已到期/未开通从 `now` 起加（`DAY_MS = 24*60*60*1000`）。`class-logic.test.ts` 覆盖码生成、归一化、有效期续期。

---

## 8. 单测与审计结论

单测：`register-throttle.test.ts`、`sms-code.test.ts`、`wechat-bill-logic.test.ts`、`billing-logic.test.ts`、`zhidou-logic.test.ts`、`class-logic.test.ts`、`entitlement.service.test.ts`，以及 `billing.service.test.ts` / `admin-orders.service.test.ts` 的订单/支付流程测试。

本次审计未发现这些业务纯逻辑内需要修改的明确算法错误；需要注意的运行配置项：

- `periodKeyFor` 使用服务器本地时区切天/月，部署时建议显式设置时区与业务约定一致；
- `computeSubscriptionEndsAt` 在续费分支未对负 `days` 做 `max(0)`，调用方需保证 `days >= 0`（套餐配置校验/seed 负责）；
- `classVipQuantity` 旧版单人码允许 1..1000，团购包以套餐固定数量为准。
