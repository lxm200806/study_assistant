# 微信服务号（公众号）：菜单、关注回复与客服消息

网页版登录、微信内授权与 JSAPI 支付见 `doc/wechat-login.md` / `doc/wechat-pay.md`。本文档覆盖服务号的另外三块：

1. 自定义菜单（底部按钮）及发布脚本；
2. 服务器配置回调：用户关注欢迎语、菜单点击回复、来信自动回执；
3. 管理后台「客服消息」页：查看公众号留言并在 48 小时内通过客服消息接口回复。

复用同一套公众号凭据 `WECHAT_OA_APPID` / `WECHAT_OA_SECRET`（与网页授权、JSAPI 支付一致）。

## 菜单结构

菜单定义在 `server/src/services/wechat-oa-menu.ts`，由发布脚本作为唯一来源发布（微信限制：一级最多 3 个、每个一级最多 5 个二级；一级名称不超过 16 字节、二级不超过 60 字节）。

| 一级菜单 | 二级菜单 | 类型 | 指向 |
| --- | --- | --- | --- |
| 开始学习 | 网页版学习 | view | `https://app.muxizhiyu.cn/#/pages/login/login?oa=1`（微信内自动静默授权登录） |
| | 新手指南 | view | `https://www.muxizhiyu.cn/zhiyu/help/#start` |
| | 打开小程序 | miniprogram | 仅 `--with-miniprogram` 时加入；小程序发布并与公众号关联后启用 |
| 帮助说明 | 常见问题 | view | `https://www.muxizhiyu.cn/zhiyu/help/#faq` |
| | 会员与支付 | view | `https://www.muxizhiyu.cn/zhiyu/help/#pay` |
| | 意见反馈 | click | 服务器自动回复（指引在对话留言或在网页版「我的 → 意见反馈」提交） |
| 联系合作 | 联系客服 | click | 服务器自动回复（请用户直接留言） |
| | 商务与推广合作 | view | `https://www.muxizhiyu.cn/custom/` |
| | 关于我们 | view | `https://www.muxizhiyu.cn/zhiyu/` |

菜单文字/链接在 `wechat-oa-menu.ts` 中修改后，运行 `npm run wechat:oa-menu` 覆盖发布（微信客户端有短暂缓存，重新进入公众号会话即可看到）。`--dry-run` 只打印菜单 JSON，不调用微信接口。

```bash
npm run wechat:oa-menu -- --dry-run              # 预览菜单 JSON
npm run wechat:oa-menu                           # 发布菜单
npm run wechat:oa-menu -- --with-miniprogram    # 小程序上线后带「打开小程序」发布
```

## 环境变量

```env
# 服务号服务器配置（消息与事件回调）
WECHAT_OA_TOKEN=            # 公众号后台「基本配置 → 服务器配置」里设置的 Token，一致即可
# WECHAT_OA_ENCODING_AES_KEY=  # 预留：当前实现为明文模式，切安全模式时再接入
```

`WECHAT_OA_APPID` / `WECHAT_OA_SECRET` 需要配置（发布菜单、发送客服消息使用 `stable_token` 获取 access_token；日志/错误里不会输出 secret）。

## 公众号后台配置步骤

1. **服务器配置**：微信公众平台 → 设置与开发 → 基本配置 →
   - URL：`https://app.muxizhiyu.cn/api/wechat/oa/webhook`
   - Token：与服务器 `.env.prod` 的 `WECHAT_OA_TOKEN` 相同（3–32 位字母数字）
   - EncodingAESKey：点随机生成（当前按**明文模式**实现，此项会保存但回调校验只用到 Token）
   - 消息加解密方式：**明文模式**
   - 提交并启用。启用时微信会 GET 校验 URL（`signature` / `timestamp` / `nonce` / `echostr`），API 需先部署新版本并配置好 `WECHAT_OA_TOKEN`。
2. **IP 白名单**：基本配置 → IP 白名单里加入服务器公网 IP（调用 `stable_token`、`menu/create`、`message/custom/send` 都要求白名单，否则返回 40164）。`app.muxizhiyu.cn` 的 `/api/` 反代已覆盖回调，无需改 Caddy/Nginx。
3. **发布菜单**：在服务器上运行 `npm run wechat:oa-menu`（或电脑本地 `.env` 配好凭据后执行；脚本本机公网 IP 也要在白名单里）。
4. **验证**：用另一个微信号扫码关注公众号，确认收到欢迎语；点「联系合作 → 联系客服」确认自动回复；在对话里发一条文字；在管理后台 `admin.muxizhiyu.cn` →「客服消息」能看到会话并回复（管理后台由 `publish_admin.sh` 发布）。
5. **注意**：开启服务器配置（开发者模式）后，公众号后台自带的「被关注回复 / 关键词回复」自动回复不再生效，消息全部推给我们的服务；不要同时依赖后台自动回复。若想回退，关闭服务器配置即可。

## 回调行为

- 路由：`GET/POST /api/wechat/oa/webhook`（同时挂在 `/api` 与 `/api/v1` 别名下；公开路由，靠 `signature = sha1(sort(token, timestamp, nonce))` 验签，证书由 Caddy 自动 HTTPS）。
- 请求体按 `text/xml` 文本接收（`app.ts` 单独挂 `express.text`），解析字段来自明文 XML；回复在 5 秒内写回，不依赖外部接口（落库失败也仍会返回自动回复，并记录 `[wechat-oa]` 错误日志）。
- 被动回复只能回复一条文本，超过 5 秒微信会重试最多 3 次；重复推送按 `dedupeKey` 去重（普通消息用微信 `MsgId`，事件用 `openid + CreateTime + 事件 + EventKey`）。

| 触发 | 行为 |
| --- | --- |
| 关注（`subscribe`） | 返回欢迎语（`WECHAT_OA_WELCOME_TEXT`）；记录粉丝 `subscribed=true`，`EventKey=qrscene_xxx` 时记录渠道 `scene=xxx` |
| 取消关注（`unsubscribe`） | 不回复，粉丝标记 `subscribed=false` |
| 菜单点击「联系客服」（`CLICK contact_service`） | 返回：请直接在这里发送您遇到的问题（可附截图）…一般 1 个工作日内回复 |
| 菜单点击「意见反馈」（`CLICK feedback`） | 返回：请直接留言，或到网页版「我的 → 意见反馈」提交并查看进度 |
| 用户发送文字 / 图片 / 语音 / 视频 / 位置 / 链接 | 入库（图片等只存 `[图片]` 等占位摘要，语音存识别文本如有），返回自动回执「已收到您的消息，我们一般会在 1 个工作日内回复…」 |
| 其他事件（扫码、未知事件） | 不回复，按事件记录 |

欢迎语与各自动回复文案集中在 `server/src/services/wechat-oa-logic.ts` 顶部常量（`WECHAT_OA_WELCOME_TEXT` / `WECHAT_OA_CLICK_REPLIES` / `WECHAT_OA_TEXT_ACK`），改动后与 `wechat-oa-menu.test.ts` 一起检查。

### 带参数二维码（推广渠道）

为不同推广渠道生成带参数二维码（`scene` 如 `poster_a`），用户扫码关注时 `EventKey` 为 `qrscene_poster_a`，系统会记录粉丝 `scene=poster_a`，会话列表会显示来源（用于后续渠道统计/差异化欢迎语）。已关注用户扫带参码走 `SCAN` 事件，入库为「扫码：<scene>」。

## 管理后台「客服消息」

前端：`admin/src/WechatService.vue`（管理后台导航「客服消息」），仅 `super_admin` / `ops` / `support` 可查看与回复。

- 会话列表：按最近消息倒序；显示关联的站内账号（按 `User.wxOaOpenId = openid` 匹配，展示昵称/账号/手机号/套餐）、最后一条消息、未读数（仅用户来信计入未读，系统事件不计）、关注状态与来源 `scene`。
- 打开会话：加载最近最多 200 条消息并按时间正序展示（关注/点击/取消关注等事件以灰色系统行显示），同时把该会话的入站消息标记已读。
- 回复：调用微信客服消息接口 `cgi-bin/message/custom/send` 发送文本，并写入出站记录（`replied_by` = 管理员 id）。**用户最后一次互动起 48 小时内**可回复，超过后界面会禁用输入并提示等用户再次留言；微信侧返回 45015 时也会映射为友好错误。
- 管理操作写入 `zy_log_admin_audit_log`（`action=wechat_oa.reply`，只记录 openid 与内容长度，不记录内容原文）。
- 用户发送的图片/语音等目前只存展示用占位摘要，不支持在后台直接查看原图/收听原语音；需要后续再接媒体下载。

接口：

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/wechat/oa/webhook` | 公开（验签） | 服务器配置 URL 校验，返回 `echostr` |
| POST | `/api/wechat/oa/webhook` | 公开（验签） | 微信消息/事件推送，返回被动回复 XML 或 `success` |
| GET | `/api/admin/wechat-oa/conversations?q=&page=&limit=` | super_admin / ops / support | 会话列表（支持搜 openid、留言内容、账号、昵称、手机号） |
| GET | `/api/admin/wechat-oa/messages?openid=&limit=` | super_admin / ops / support | 单个会话消息（打开即标记已读），返回 `canReply` 与 48 小时截止时间 |
| POST | `/api/admin/wechat-oa/reply` | super_admin / ops / support | 回复用户 `{ openid, content }`（1–1000 字），调用客服消息接口并入库 |

这些路由登记在 `server/scripts/check-openapi-coverage.ts` 的 ALLOWLIST 中。

## 数据表

| 表 | 模型 | 说明 |
| --- | --- | --- |
| `zy_usr_wechat_oa_follower` | `WechatOaFollower` | 每个 openid 一行：是否关注、渠道 `scene`、关注/取关时间 |
| `zy_log_wechat_oa_message` | `WechatOaMessage` | 消息流水：`direction`（`in`/`out`）、`msgType`（`text`/`image`/`event`…）、`dedupeKey` 唯一、`event`/`eventKey`、`content`、`repliedBy`（管理员 id）、`readAt`（客服页已读时间） |

粉丝 openid 即公众号网页授权得到的 openid，与 `User.wxOaOpenId` 相同；后台按它关联站内账号，无需额外同步。

## 前端与静态页面配合

- 菜单「网页版学习」带 `?oa=1`：`appx/pages/login/login.uvue` 在微信内置浏览器打开时自动调用一次 `/api/auth/wechat/url?mode=oa` 静默授权（`appx/utils/wechat-auth.ts` 的 `shouldAutoWechatLogin`），已登录用户直接进入，不再需要点一次「微信登录」。
- 帮助页：`deploy/www/html/zhiyu/help/index.html`（`www.muxizhiyu.cn/zhiyu/help/`，锚点 `#start` / `#faq` / `#pay` / `#contact`），发布 `publish_www.sh` 后生效。
- 菜单中的网页域名统一使用 `https://app.muxizhiyu.cn/`（不要再用 IP:端口）；`www.muxizhiyu.cn` 页面里的旧 IP 链接已替换。

## 已知限制 / 后续

- 当前仅实现**明文模式**回调；若以后切安全模式，需要在验签后用 `WECHAT_OA_ENCODING_AES_KEY` 解密 `<Encrypt>` 并给回复加密（`WECHAT_OA_ENCODING_AES_KEY` 已预留）。
- 自动回复/客服回复目前仅支持文本（欢迎语也以文本返回，未配图文卡片）。
- 小程序尚未对外发布：发布并与公众号关联后，运行 `npm run wechat:oa-menu -- --with-miniprogram`，菜单「开始学习」会增加「打开小程序」（`appid=WECHAT_MP_APPID`，入口页 `pages/login/login`）。
- 「邀请有礼」等用户裂变推广功能尚未实现，菜单暂未放空入口；商务/机构推广指向官网 `/custom/`。
