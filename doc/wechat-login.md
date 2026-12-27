# 网页版微信登录（OAuth）

网页版（APPX H5）支持两种微信登录方式，登录成功后签发与账号密码登录相同的会话（Bearer access/refresh token）：

- **PC 浏览器**：微信开放平台「网站应用」扫码登录（`qrconnect`，`scope=snsapi_login`）。
- **微信内置浏览器**：公众号网页授权（`oauth2/authorize`，`scope=snsapi_base` 静默授权）。

小程序静默登录（`POST /api/auth/wechat`，`jscode2session`）保持不变；小程序支付见 `doc/wechat-pay.md`（小程序 AppID/AppSecret 配 `WECHAT_MP_APPID`/`WECHAT_MP_SECRET`）。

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
  → 用户授权后微信回调 GET /api/auth/wechat/callback?code=&state=
      原子消费 state（kvTake）→ 用对应 appid/secret 调
        https://api.weixin.qq.com/sns/oauth2/access_token 换取 openid / unionid
      生成一次性 login ticket（随机，KV 2 分钟），302 回跳：
        <appBase>/#/pages/login/login?wechatTicket=<ticket>
      失败时 302 回跳：
        <appBase>/#/pages/login/login?wechatError=<中文提示>
  → 前端登录页 onLoad 读取并清除地址栏参数，调用
      POST /api/auth/wechat/exchange { ticket }
        原子消费 ticket → 按 openid/unionid 找回或创建游客账号 → 签发会话
      返回 { accessToken, refreshToken, user }（与 /auth/login 一致）
  → 按普通登录流程保存 token、加载权益并进入学习者页
      网页版新微信游客（账号名为「游客」）先设置自己的昵称，再给自动创建的「我」起学习者昵称并进入主页；
      小程序游客（POST /api/auth/wechat）直接进主页，不经过引导页。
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
2. 没查到且有 `unionid` 时按 `wxUnionId` 查，命中则补写来源 openid / unionid（不合并两个已存在账号）；
3. 都没有则创建微信游客（`guest_<tail>` 用户名、`isGuest:true`、默认学生角色、创建「我」学习者）。
4. 并发建号触发唯一约束冲突时会回读已存在账号，不会重复建号。

若微信授权返回了昵称/头像（开放平台网站应用 `snsapi_login`，或公众号使用 `snsapi_userinfo` 授权时），
会尽力调用 `/sns/userinfo` 并把 `wxNickname` / `wxAvatarUrl` / `wxProfileUpdatedAt` 保存到账号上供管理后台展示；
静默 `snsapi_base` 或小程序静默登录拿不到昵称时不写入这些字段。账号同时记录 `lastLoginAt` / `lastLoginSource`
（`mp` / `oa` / `web` / `mobile_web` / `desktop_web`），用于管理后台用户列表排序和来源展示。

## 微信内补授权（JSAPI 支付）

账号在微信内支付时若没有公众号 openid（例如用账号密码或 PC 扫码登录的账号）：

```text
POST /api/billing/orders/:id/wechat-pay { channel:'jsapi' }
  → 400 { success:false, error:'请先完成微信授权', code:'WECHAT_OPENID_REQUIRED' }
前端调用 GET /api/auth/wechat/bind-url?redirect=<当前页面路径（/pages/...）>
  → 返回公众号授权地址（state 存 { mode:'oa', purpose:'bind', redirect }，10 分钟一次性）
用户授权回调 GET /api/auth/wechat/callback?code=&state=
  → 生成一次性 bind ticket，302 回跳 <appBase>/#<redirect>?wechatBindTicket=<ticket>
前端页面 onLoad 调用 POST /api/auth/wechat/bind { ticket }（需登录态）
  → 原子消费 bind ticket，把公众号 openid/unionid 绑定到当前账号
  → 提示授权成功，用户重新点击购买即可走 JSAPI 支付
```

- state / ticket 均用 `kvTake` 一次性消费（Redis 下用 Lua 保证原子）。
- `redirect` 仅允许 `/pages/` 开头的 App 内相对路径（禁止 `//`、`..`、`#`、反斜杠），由服务端写入 state，不信任客户端回传。
- 绑定冲突：公众号 openid 已被其他账号占用返回 `WECHAT_OPENID_TAKEN`；当前账号已绑定其他公众号 openid 返回 `WECHAT_OA_ALREADY_BOUND`。
- unionid 被其他账号占用时不绑定 unionid（仍绑定 openid），不做账号合并。

## 安全说明

- OAuth `code` 只在服务端换 openid；`state` 与 ticket 都带短 TTL 且一次性消费。
- 前端不在 URL 中传递 access/refresh token；登录 ticket 只存 `source/openid/unionid`，兑换时才创建账号并签发会话（放弃登录不会产生游客账号）。
- 回跳地址只使用服务端保存的 state 数据与 `WECHAT_OAUTH_APP_URL` 基址拼接。
- 多实例部署需配置 `REDIS_URL`；否则 KV 退化为进程内存，OAuth state/ticket 无法跨实例读取。

## 接口清单

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/auth/wechat/url?mode=web\|oa` | 公开 | 获取登录授权地址 |
| GET | `/api/auth/wechat/callback` | 公开 | 微信 OAuth 回调（302） |
| POST | `/api/auth/wechat/exchange` | 公开 | 用 ticket 兑换会话 |
| GET | `/api/auth/wechat/bind-url?redirect=` | Bearer | 获取补授权地址 |
| POST | `/api/auth/wechat/bind` | Bearer | 用 bind ticket 绑定公众号 openid |

账号昵称修改走 `PUT /api/auth/profile { displayName }`（账号资料接口，与微信登录独立）。

除 callback（302 跳转，登记在 `scripts/check-openapi-coverage.ts` 白名单）外，其余接口均登记在 OpenAPI 文档中。
