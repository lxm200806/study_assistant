# APPX：uni-app → uni-app x 迁移队列

本分支（`APPX`）只做迁移，不改 `main` 上的现有应用。迁移以**独立目录 `appx/`** 为载体，现有 `src/` 继续作为行为参考和回滚基线。

- 目标框架：uni-app x，蒸汽模式（`manifest.json` → `"uni-app-x": { "vapor": true }`）
- 当前工具链：HBuilderX 5.33（仅本机），`appx/` 由 HBuilderX CLI 创建
- Web 开发端口：`8088`
- API 约定：复用现有 Express API；H5 走本机 `:3005`，App / 微信小程序走局域网 `:3005`

## 迁移原则

1. **一次只迁一个模块**：按下面队列顺序推进；前一个模块的编译与冒烟测试通过后，才开始下一个。
2. **行为先对齐，再优化**：先让页面在 uni-app x Web 跑通，再处理 App / 微信小程序差异。
3. **平台边界不复制**：网络、存储、音频、流式响应继续走适配层；页面不直接调用 `window` / `document` / `MediaRecorder`。
4. **每个模块都要有证据**：HBuilderX Web 编译通过 + 至少一个可执行的页面/单元测试；涉及 App / 小程序时补对应编译检查。
5. **版权和敏感数据不进入分支**：教材原文、密钥、`.env*` 继续遵守现有 `.gitignore`。

## 队列

状态：`待开始` / `进行中` / `已完成` / `阻塞`

| # | 模块 | 迁移内容 | 状态 | 验收 |
|---|------|----------|------|------|
| M0 | 工具链与骨架 | `appx/` 工程、Vapor 开关、Web/小程序编译脚本、迁移文档 | 已完成 | HBuilderX Web 编译成功；文档可执行 |
| M1 | 认证与账号 | 请求客户端、Token 存储、`user` store 子集、登录、注册、角色页、学生切换 | 已完成 | 登录 → 角色页 → 进入学生；单元测试 + Web 冒烟 |
| M2 | 词汇数据层与首页 | books/stats 接口、`vocabulary` store 子集、权威权限、BookSwitcher、英语首页统计 | 已完成 | 今日进度/掌握数据真实加载；Web + 小程序编译通过 |
| M3 | 词书与练习入口 | 词书列表、练习中心、底部导航 | 已完成 | 词书切换 + 练习入口可达 |
| M4 | 认读训练 | 训练流、FSRS 答题、每日复盘、结算 | 已完成 | 认读完整一轮 |
| M5 | 词汇与覆盖 | 词汇地图、掌握统计、覆盖页 | 已完成 | 页面加载 + 数据展示 |
| M6 | 文章阅读 | 小学 PEP 目录、课本、单元课文/词表 | 已完成 | 目录 → 课本 → 单元内容 |
| M7a | 拼读跟写与文章训练 | typing 队列、跟写单词、文章逐句、session 结算 | 已完成 | 单词跟写 + 文章训练各一轮 |
| M7b | 拼读进阶 | 自测/默写/听写/recall、历史热力图 | 已完成 | 四种模式 + 速度/逐字反馈；词单/自建文章已按产品要求移除 |
| M8 | 测验与筛选 | quiz、screening、每日复习结算 | 已完成 | 出题/提交/结算 |
| M9 | 语文域 | 课程、今日默写、掌握、组课、覆盖、SM-2 | 已完成 | 课程 → 默写 → 掌握/覆盖一轮 |
| M9b | 语文内容后台 | points/materials/drafts 管理与批量发布 | 已完成 | 内容管理关键路径 |
| M10 | 会员与周边 | 会员、账单、聊天、语音、管理页、推送 | 已完成（Web/MP 文字路径） | 关键路径冒烟 |
| M10b | 账号与语音周边 | mine、theme、speaking、admin、内容后台 | 已完成 | 账号/语音/管理关键路径 |
| M11 | 平台适配 | 录音、流式 SSE、资源加载、支付、推送 | 已完成（Web/MP 可用路径；外部凭证项见阻塞） | 各端降级行为明确 |
| M12 | PC 壳与发布 | 宽屏左栏、主题、App/小程序发行配置、CI | 已完成（Web/MP；App 按用户要求暂停） | Web/MP 编译/冒烟通过 |

## 当前进度（Web/MP 页面覆盖完成）

- **33 个页面都在 `appx/pages`**；旧前端目录已删除，回滚看 Git 历史
- HBuilderX 5.33 Web 编译：通过（`http://localhost:8088`）
- HBuilderX 5.33 微信小程序编译：通过（`appx/unpackage/dist/dev/mp-weixin`，33 个页面）
- 微信开发者工具运行：登录 → 角色页 → 学生首页，0 console error；首页数据与底部导航正常渲染
- 单元测试：`npm run appx:test`，7 个文件 / 17 个用例
- Web 冒烟：`npm run appx:e2e`，登录 → 英语首页/掌握/练习/词书/单元/地图 → 认读 → 拼读 → 文章 → 阶段小测 → 切换语文 → 语文掌握/课程/默写 → 切回英语 → 1280px 左栏 → 口语入口 → 主题切换 → 账号
- 账号：`mptest_20261205` / 学生“小明”（本地测试数据，不入库）
- 语文：课程/今日/复习、组课、计划、课掌握、全库覆盖、学科切换、知识点/教材/草稿后台
- 英语：首页、词书/单元、地图/掌握、认读、拼读（跟写/默写/听写/recall、热力图、速度图、逐字反馈、Enter/Alt+R 快捷键）、内置文章、阶段小测、快速筛选、口语录音评估
- 会员/文字聊天/mine/账号/管理员词库问题页已迁入；AI 聊天已接 SSE 流式回复，会员支持 mock 与微信支付（H5 Native/H5/JSAPI、小程序）
- TTS：认读/拼读/文章/AI 回复均可听；录音与 `/speech/assess` 已接入
- 认读学习卡恢复词光缩略图与自动标准音；图鉴由 `npm run appx:assets` 在 5174 提供，`appx:web` 会自动启动
- H5 的 `/api` 改走同源 HBuilderX devServer 代理，修复音频被跨源 CORP 拦截；源码目录改为 `appx/services` 避免与 `/api` 代理冲突
- PC：>=768px 使用 200px 左栏，内容区预留 216px；移动端底部导航
- 主题：4 套预设，H5/PC 即时切换；小程序使用默认浅色、导航栏跟随
- 所有页面颜色已切到 `--appx-*` CSS 变量，后续主题/暗色只需调变量

## 已知阻塞

- **App 端**：用户明确要求本轮暂停；恢复时需要 DCloud AppID 和 Android 设备/标准基座。
- **小程序支付开通**：代码已接入（`channel=miniprogram` + `uni.requestPayment`）；需要在商户平台关联正式小程序 AppID，并配置 `WECHAT_MP_APPID`/`WECHAT_MP_SECRET` 后真机联调。
- **推送**：需要 APNs/FCM/厂商推送证书；当前使用 noop provider，不阻塞页面功能。
- **流式语音识别**：当前口语页使用录音后 `/speech/assess`，功能可用；边说边识别需要可用的讯飞/Whisper 流式通道。
- 微信开发者工具已通过登录/角色/首页/认读图片与自动发音冒烟；真机与正式 HTTPS 域名仍需发布前配置。

## 下一批队列

当前 Web/MP 没有未迁移的页面或核心流程。后续只有两类工作：
1. 生产接入：推送证书、正式 HTTPS 域名与发布配置（小程序支付需正式小程序 AppID 关联商户号）
2. App 端：用户确认后准备 DCloud AppID + Android 基座，再验证 Vapor 运行

## 每模块 Definition of Done

- [ ] 源文件已落到 `appx/`，没有从 `src/` 直接 import Vue 页面
- [ ] 不引入浏览器专属全局对象；平台能力走 `appx/platform/`
- [ ] HBuilderX Web 编译 0 error
- [ ] 相关单元测试 / Playwright 冒烟通过
- [ ] `doc/appx-migration.md` 队列状态更新
- [ ] 在 `APPX` 分支提交，`main` 不动

## 本地命令

```bash
# 启动 HBuilderX（CLI 依赖主程序运行）
"/d/tool/HBuilderX/HBuilderX/cli.exe" open

# 图鉴资源服务（Web 由 appx:web 自动启动；小程序测试单独启动）
npm run appx:assets

# 只编译 Web（不常驻）
"/d/tool/HBuilderX/HBuilderX/cli.exe" launch web \
  --project "D:/lixm/study_assistant/appx" --compile true

# 运行 Web 开发服务器（端口 8088）
"/d/tool/HBuilderX/HBuilderX/cli.exe" launch web \
  --project "D:/lixm/study_assistant/appx"

# 只编译微信小程序
"/d/tool/HBuilderX/HBuilderX/cli.exe" launch mp-weixin \
  --project "D:/lixm/study_assistant/appx" --compile true
```

Web 开发服务器端口写在 `appx/manifest.json` 的 `h5.devServer.port`。修改后需要重启 HBuilderX 运行，不依赖热更新。

## 已知约束

- uni-app x 不再使用 `src/` 的 Vite 工程结构；页面是 `.uvue`，入口是 `App.uvue` + `main.ts`。
- uvue 的 CSS 是子集：优先类选择器，不依赖复杂组合器；App 端不支持 `scoped`，样式按页面/组件隔离处理。
- 原生 tabBar 在 APPX 中保留，但学生角色仍使用自定义底部导航以保持与现有移动端行为一致（M2 处理）。
- 微信小程序只允许在 tabBar 页面调用 `setTabBarItem`；沿用现有路由守卫。
- 小程序端请求域名必须是 HTTPS 或在开发者工具中关闭校验；当前本地调试继续使用开发者工具“不校验合法域名”。
- HBuilderX 首次运行 Web 会安装“内置浏览器”和 Node 运行组件；安装后需要重启 HBuilderX 再执行 CLI 编译。
