# 网页版微信登录（OAuth）

网页版（APPX H5）支持两种微信登录方式，登录成功后签发与账号密码登录相同的会话（Bearer access/refresh token）：

- **PC 浏览器**：微信开放平台「网站应用」扫码登录（`qrconnect`，`scope=snsapi_login`）。
- **微信内置浏览器**：公众号网页授权（`oauth2/authorize`，登录用 `scope=snsapi_base` 静默授权；绑定微信用 `scope=snsapi_userinfo` 以获取 UnionID 和昵称头像）。

小程序静默登录（`POST /api/auth/wechat`，`jscode2session`）保持不变；小程序支付见 `doc/wechat-pay.md`（小程序 AppID/AppSecret 配 `WECHAT_MP_APPID`/`WECHAT_MP_SECRET`）。小程序「账号与绑定」里的微信手机号授权也复用这套 `WECHAT_MP_APPID`/`WECHAT_MP_SECRET`。

已登录用户可在「我的 → 账号与绑定」页面绑定微信、绑定手机号，或处理手机号/微信已被其他账号占用时的合并选择；网页版也支持手机号验证码登录。详见下文「账号绑定中心」与「手机号登录」。

## 需要准备

1. 开放平台「网站应用」：AppID / AppSecret，授权回调域配置为网页域名（如 `app.muxizhiyu.cn`）。
2. 公众号：AppID / AppSecret，后台配置「网页授权域名」为网页域名。
3. 若要让 PC 扫码与微信内授权落到同一账号：把网站应用和公众号绑定到同一个微信开放平台账号（两者会返回相同 `unionid`）。
4. JSAPI 支付还需：公众号 AppID 已与微信支付商户号绑定并开通 JSAPI 支付，且与 `WECHAT_PAY_APPID` 一致（见 `doc/wechat-pay.md`）。
5. 网页授权域名的校验文件 `MP_verify_*.txt` 需放在域名根目录可访问（放置方式见 `deploy/README.md` 的 HTTPS 小节）。

## 环境变量

```env
# 网站应用（PC 扫码）
WECHAT_WEB_APPID=
WECHAT_WEB_SECRET=
# 公众号（微信内授权 + JSAPI 支付）；appid 缺省回退 WECHAT_PAY_APPID，JSAPI 支付要求二者一致
WECHAT_OA_APPID=
WECHAT_OA_SECRET=
# 公网 H5 基址（不带路径）；OAuth 回调固定为 <url>/api/auth/wechat/callback
WECHAT_OAUTH_APP_URL=https://app.muxizhiyu.cn
```

- 回调地址 = `${WECHAT_OAUTH_APP_URL}/api/auth/wechat/callback`；未配置时从当前请求的 `protocol://host` 推导（仅用于本地调试，微信平台要求回调域为备案域名）。
- 未配置对应模式凭据时，`/api/auth/wechat/url` 返回明确的「未配置」错误。

## 登录流程

```text
用户点击「微信登录」
  → GET /api/auth/wechat/url?mode=web|oa（缺省按 UA 是否含 MicroMessenger 判断）
      生成 state（随机，KV 10 分钟，一次性）
      返回授权地址 { success:true, data:{ url, mode } }
  → 前端跳转：
      web: https://open.weixin.qq.com/connect/qrconnect?...&scope=snsapi_login&state=...#wechat_redirect
      oa : https://open.weixin.qq.com/connect/oauth2/authorize?...&scope=snsapi_base&state=...#wechat_redirect
      （登录缺省静默 snsapi_base，只拿 openid；绑定微信时使用 snsapi_userinfo）
  → 用户授权后微信回调 GET /api/auth/wechat/callback?code=&state=
      原子消费 state（kvTake）→ 用对应 appid/secret 调
        https://api.weixin.qq.com/sns/oauth2/access_token 换取 openid / unionid
      生成一次性 login ticket（随机，KV 2 分钟），302 回跳：
        <appBase>/#/pages/login/login?wechatTicket=<ticket>
      失败时 302 回跳：
        <appBase>/#/pages/login/login?wechatError=<中文提示>
  → 前端登录页 onLoad 读取并清除地址栏参数，调用
      POST /api/auth/wechat/exchange { ticket }
        原子消费 ticket → 按 openid/unionid 找回或创建微信账号 → 签发会话
      返回 { accessToken, refreshToken, user }（与 /auth/login 一致）
  → 按普通登录流程保存 token、加载权益并进入学习者页
      网页版新微信账号（默认昵称为「微信用户」）先设置自己的昵称，再给自动创建的「我」起学习者昵称并进入主页；
      小程序新微信账号（POST /api/auth/wechat）直接进主页，不经过引导页。
```

### 身份解析

`User` 表分列保存三种 openid：

| 来源 | 字段 |
| --- | --- |
| 小程序 | `wxOpenId` |
| 公众号 | `wxOaOpenId`（同时作为 JSAPI 付款人 openid） |
| 开放平台网站应用 | `wxWebOpenId` |
| 开放平台 UnionID | `wxUnionId`（可选，用于跨应用找回账号） |

1. 先按来源 openid 查账号；
2. 没查到且有 `unionid` 时按 `wxUnionId` 查，命中则补写来源 openid / unionid（不自动合并两个已存在账号，冲突交给「账号与绑定」让用户选择）；
3. 查到的账号若 `mergedIntoId` 指向合并后的保留账号，沿链跳到保留账号；
4. 都没有则创建微信账号（`guest_<tail>` 用户名、`isGuest:true`、默认昵称「微信用户」、默认学生角色、创建「我」学习者）。
5. 并发建号触发唯一约束冲突时会回读已存在账号，不会重复建号。

若微信授权返回了昵称/头像（开放平台网站应用 `snsapi_login`，或公众号使用 `snsapi_userinfo` 授权时），
会尽力调用 `/sns/userinfo` 并把 `wxNickname` / `wxAvatarUrl` / `wxProfileUpdatedAt` 保存到账号上供管理后台展示；
静默 `snsapi_base` 或小程序静默登录拿不到昵称时不写入这些字段。账号同时记录 `lastLoginAt` / `lastLoginSource`
（`mp` / `oa` / `web` / `mobile_web` / `desktop_web` / `phone_mobile` / `phone_desktop` / `account_merge`），用于管理后台用户列表排序和来源展示。

## 微信内补授权（JSAPI 支付）

账号在微信内支付时若没有公众号 openid（例如用账号密码或 PC 扫码登录的账号）：

```text
POST /api/billing/orders/:id/wechat-pay { channel:'jsapi' }
  → 400 { success:false, error:'请先完成微信授权', code:'WECHAT_OPENID_REQUIRED' }
前端调用 GET /api/auth/wechat/bind-url?redirect=<当前页面路径（/pages/...）>
  → 返回公众号授权地址（scope=snsapi_userinfo；state 存 { mode:'oa', purpose:'bind', redirect }，10 分钟一次性）
用户授权回调 GET /api/auth/wechat/callback?code=&state=
  → 生成一次性 bind ticket，302 回跳 <appBase>/#<redirect>?wechatBindTicket=<ticket>
前端页面 onLoad 调用 POST /api/auth/wechat/bind { ticket }（需登录态）
  → 原子消费 bind ticket，把公众号 openid/unionid 绑定到当前账号
  → 提示授权成功，用户重新点击购买即可走 JSAPI 支付
```

- state / ticket 均用 `kvTake` 一次性消费（Redis 下用 Lua 保证原子）。
- `redirect` 仅允许 `/pages/` 开头的 App 内相对路径（禁止 `//`、`..`、`#`、反斜杠），由服务端写入 state，不信任客户端回传。
- 绑定冲突：公众号 openid / unionid 已被其他账号占用时返回 409 + `conflict` 选择凭证（`WECHAT_OPENID_TAKEN` / `WECHAT_UNIONID_TAKEN`），由用户在「账号与绑定」选择合并或切换；当前账号已绑定其他微信返回 `WECHAT_ALREADY_BOUND`。
- 冲突不会在回调里静默合并两个账号；必须经用户选择后调用 `POST /api/auth/bindings/conflict`。

## 账号绑定中心（手机号 + 微信）

前端入口：`appx/pages/mine/bindings.uvue`（「我的 → 账号与绑定」），资料来自 `GET /api/auth/bindings`（需 Bearer），返回手机号（含脱敏 `phoneMasked`）与微信各来源绑定状态、是否已有 UnionID、昵称头像。

### 绑定微信

- **小程序**：调用 `uni.login` 取 code → `POST /api/auth/bindings/wechat/mp { code }`，服务端 `jscode2session` 换 openid/unionid 并绑定到当前账号（写 `wxOpenId` + `wxUnionId`）。
- **H5 / 微信内网页**：`GET /api/auth/wechat/bind-url?redirect=/pages/mine/bindings[&mode=oa|web]` → 跳转微信授权 → 回调回跳带 `wechatBindTicket` → `POST /api/auth/wechat/bind { ticket }`。
  - 微信内公众号授权使用 `snsapi_userinfo`，可拿到 UnionID 和昵称头像；普通浏览器用开放平台网站应用扫码 `snsapi_login`。
  - 要让小程序、公众号网页、电脑扫码得到同一个 UnionID，需要把三者绑定到同一个微信开放平台账号。
  - 暂未接入开放平台 UnionID 时，也可以分别完成公众号网页授权和电脑扫码授权，把两个来源的 openid 绑到同一个账号；之后从任一渠道登录都会命中该账号（同一手机号也可通过冲突合并统一账号）。
  - 当前账号已绑定其他微信时返回 409 `WECHAT_ALREADY_BOUND`；同一来源的 openid 不会覆盖。
  - openid/unionid 已属于另一个账号时返回 409 + `conflict`（见下文冲突处理）。
- 绑定成功更新当前账号的对应 openid 字段、`wxUnionId`（若缺失）、昵称头像（若授权返回）与 `wxProfileUpdatedAt`。

### 绑定手机号

- **小程序**：`<button open-type="getPhoneNumber">` 返回 `event.detail.code` → `POST /api/auth/bindings/phone/wechat { code }`。服务端用 `WECHAT_MP_APPID`/`WECHAT_MP_SECRET` 换 `access_token`，调用 `wxa/business/getuserphonenumber` 得到 `purePhoneNumber`，不走短信。
  - 要求已认证的非个人主体小程序并已开通手机号快速验证能力（微信侧按次计费）；授权 code 5 分钟内有效且只能消费一次。
  - 本地联调无 AppSecret 时可设 `WECHAT_LOGIN_STUB=true`（仅非生产），用 code `phone:13800138000` 走确定性桩。
- **网页版（H5）**：先 `POST /api/auth/bindings/phone/send-code { phone }` 发短信，再 `POST /api/auth/bindings/phone { phone, code }` 校验并绑定。
  - 绑定短信使用独立的 `sms:bind:<phone>` 挑战和 `sms:quota:bind:*` 配额，不会和注册/登录验证码串用。
  - 当前账号已有其他手机号返回 409 `PHONE_ALREADY_BOUND`；验证码正确但手机号属于其他账号时进入冲突处理。
- 绑定成功后 `isGuest=false`、设置 `zhidouGrantedOn=today`，并清理用户/权益缓存。

### 手机号登录（网页版登录页「手机号登录」页签）

1. `POST /api/auth/phone/login/send-code { phone }`：手机号必须已绑定到某个账号（不存在返回「该手机号还没有注册」，禁用账号直接拒绝）；短信挑战键为 `sms:login:<phone>`，与注册/绑定互不干扰。
2. `POST /api/auth/phone/login { phone, code }`：校验登录短信 → 按手机号找回账号 → 若该账号已合并则沿 `mergedIntoId` 登录保留账号 → 拒绝禁用/开启 2FA 的账号（2FA 账号需用密码登录）→ 签发与普通登录相同的 access/refresh token。`lastLoginSource` 记录 `phone_mobile` 或 `phone_desktop`。

### 绑定冲突与合并选择

当要绑定的手机号或微信已属于另一个账号时，服务端不立即合并，而是返回 HTTP 409：

```json
{
  "success": false,
  "error": "该手机号已绑定另一个账号",
  "code": "PHONE_TAKEN_BY_OTHER",
  "conflict": {
    "field": "phone",
    "token": "<一次性冲突凭证>",
    "current": { "displayName": "当前账号", "isGuest": true, "learners": 1, "paidOrders": 0, "hasMembership": false, "zhidou": 50 },
    "other": { "displayName": "原账号", "isGuest": false, "phoneMasked": "138****8000", "wechatBound": true, "learners": 2, "paidOrders": 3, "hasMembership": true, "zhidou": 200 }
  }
}
```

- 冲突凭证存 KV `account:binding:conflict:<token>`，TTL 10 分钟，一次性消费，且只能由发起绑定的当前用户使用。
- 前端弹窗展示两边账号的学习者数、订单数、会员、知豆等摘要，用户选择：
  - `keep_current`：保留当前登录账号，把原账号通过 `mergeUsers(actor=当前用户, source=原账号, target=当前账号)` 合并进来，补上手机号/微信身份；当前会话保持不变。
  - `keep_other`：保留原账号，把当前账号合并进原账号，停用当前账号；随后服务端为保留账号签发新的 access/refresh token（`lastLoginSource=account_merge`），前端切换到新令牌并停留在绑定页。
- 调用：`POST /api/auth/bindings/conflict { token, action: 'keep_current' | 'keep_other' }`（需 Bearer）。响应 `{ kept, user, merge, accessToken?, refreshToken? }`；仅 `kept='other'` 时返回新令牌。
- 合并前会预检目标账号状态（不能已禁用/已合并）以及是否已绑定冲突的手机号/微信；合并后旧账号记录 `mergedIntoId` 并撤销其会话，后续用旧手机号或旧微信登录会自动跳到保留账号。
- 错误码：`CONFLICT_EXPIRED`（token 无效/过期/不属于当前用户）、`TARGET_USER_UNAVAILABLE`、`SOURCE_ALREADY_MERGED`、`MERGE_SAME_USER`、`PHONE_ALREADY_BOUND`、`WECHAT_ALREADY_BOUND`、`WECHAT_IDENTITY_CONFLICT`（openid 与 unionid 分别指向两个不同账号）、`ACCOUNT_DISABLED`。
- 若同一微信的 openid 和 unionid 分别指向两个不同账号，返回 `WECHAT_IDENTITY_CONFLICT`，提示联系客服，不做自动合并。

### 管理员提示

`mergeUsers` 会迁移学习者、订单/退款、订阅、权益、班级、语文资源、反馈、词书解锁、推送令牌、DAU、用量配额、知豆余额、AI 点数钱包、缺失的身份字段，并停用来源账号。管理后台的合并入口和此处的用户自助冲突处理共用同一实现，行为一致。

## 安全说明

- OAuth `code` 只在服务端换 openid；`state` 与 ticket 都带短 TTL 且一次性消费。
- 前端不在 URL 中传递 access/refresh token；登录 ticket 只存微信身份（`source/openid/unionid` 及可选昵称头像），兑换时才创建或找回账号并签发会话（放弃登录不会产生新账号）。
- 回跳地址只使用服务端保存的 state 数据与 `WECHAT_OAUTH_APP_URL` 基址拼接。
- 多实例部署需配置 `REDIS_URL`；否则 KV 退化为进程内存，OAuth state/ticket 与绑定冲突凭证无法跨实例读取。
- 绑定冲突凭证 10 分钟一次性消费；`keep_other` 会停用当前账号并签发新令牌，前端必须以响应中的新令牌替换本地令牌。

## 接口清单

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/auth/wechat/url?mode=web\|oa` | 公开 | 获取登录授权地址 |
| GET | `/api/auth/wechat/callback` | 公开 | 微信 OAuth 回调（302） |
| POST | `/api/auth/wechat/exchange` | 公开 | 用 ticket 兑换会话 |
| GET | `/api/auth/wechat/bind-url?redirect=&mode=` | Bearer | 获取绑定微信授权地址（公众号 userinfo / 网站应用扫码） |
| POST | `/api/auth/wechat/bind` | Bearer | 用 bind ticket 绑定微信（冲突返回 409 + `conflict`） |
| GET | `/api/auth/bindings` | Bearer | 当前账号手机号与微信绑定状态 |
| POST | `/api/auth/bindings/wechat/mp` | Bearer | 小程序 `wx.login` code 绑定微信 |
| POST | `/api/auth/bindings/phone/send-code` | Bearer | 发送绑定手机号短信验证码 |
| POST | `/api/auth/bindings/phone` | Bearer | 短信验证码绑定手机号 |
| POST | `/api/auth/bindings/phone/wechat` | Bearer | 小程序 `getPhoneNumber` code 绑定手机号 |
| POST | `/api/auth/bindings/conflict` | Bearer | 冲突选择：`keep_current` 合并 / `keep_other` 切换新账号 |
| POST | `/api/auth/phone/login/send-code` | 公开 | 发送手机号登录验证码（仅已绑定手机号） |
| POST | `/api/auth/phone/login` | 公开 | 手机号 + 短信验证码登录 |

账号昵称修改走 `PUT /api/auth/profile { displayName }`（账号资料接口，与微信登录独立）。

除 callback（302 跳转，登记在 `scripts/check-openapi-coverage.ts` 白名单）外，其余接口均登记在 OpenAPI 文档中。

服务号菜单、关注欢迎语、消息回调与后台「客服消息」页面见 `doc/wechat-oa.md`。
