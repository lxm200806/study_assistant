# APPX：uni-app → uni-app x 迁移队列

本分支（`APPX`）只做迁移，不改 `main` 上的现有应用。迁移以**独立目录 `appx/`** 为载体，现有 `src/` 继续作为行为参考和回滚基线。

- 目标框架：uni-app x，蒸汽模式（`manifest.json` → `"uni-app-x": { "vapor": true }`）
- 当前工具链：HBuilderX 5.33（仅本机），`appx/` 由 HBuilderX CLI 创建
- Web 开发端口：`5273`（避免占用现有 H5 的 `5173`）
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
| M7b | 拼读进阶 | 自测/默写/听写/recall、词单、历史热力图 | 进行中（跟写/默写/听写/词单/热力图已完成） | 四种模式 + 词单 |
| M8 | 测验与筛选 | quiz、screening、每日复习结算 | 已完成 | 出题/提交/结算 |
| M9 | 语文域 | 课程、今日默写、掌握、组课、覆盖、SM-2 | 已完成（核心） | 课程 → 默写 → 掌握/覆盖一轮 |
| M9b | 语文内容后台 | points/materials/drafts 管理与批量发布 | 进行中（浏览/教材/草稿已迁入） | 内容管理关键路径 |
| M10 | 会员与周边 | 会员、账单、聊天、语音、管理页、推送 | 进行中（会员/文字聊天已完成） | 关键路径冒烟 |
| M10b | 账号与语音周边 | mine、theme、speaking、admin、内容后台 | 进行中（mine 已完成） | 账号/语音/管理关键路径 |
| M11 | 平台适配 | 录音、流式 SSE、资源加载、支付、推送 | 进行中（TTS + 录音/口语评分已接入） | 各端降级行为明确 |
| M12 | PC 壳与发布 | 宽屏左栏、主题、App/小程序发行配置、CI | 进行中（PC 左栏已完成） | 三端编译/冒烟通过 |

## 当前进度（M9）

- HBuilderX 5.33 Web 编译：通过（`http://localhost:5273`）
- HBuilderX 5.33 微信小程序编译：通过（`appx/unpackage/dist/dev/mp-weixin`）
- 单元测试：`npm run appx:test`，6 个文件 / 15 个用例
- Web 冒烟：`npm run appx:e2e`，登录 → 英语首页/掌握/练习/词书/地图 → 认读 → 拼读 → 文章 → 阶段小测 → 切换语文 → 语文掌握 → 课程 → 今日默写 → 切回英语
- 账号：`mptest_20261205` / 学生“小明”（本地测试数据，不入库）
- 语文已接入课程/今日/复习：课程列表、今日默写（选择/判断/默写/背诵自评）、SM-2 提交、学科切换
- 家长侧已迁入组课（library/preview/create）、学习计划、课程掌握、全库覆盖；学生侧「掌握」tab 展示全库覆盖摘要
- 会员页与文字版 AI 陪聊已迁入：套餐列表/当前权益/AI 点数、mock 支付、自由聊天/用词挑战
- M11a TTS 已接入 `/api/tts`（token query）：认读学习卡、拼读单词/文章、AI 回复均可点「听」；源码 `appx/platform/tts.ts`，URL 单测覆盖
- M11b 口语页已迁入：BookSwitcher、单词/例句、标准音、录音/回放、`/speech/assess` 评分、自评与 FSRS 结算；录音适配器 `appx/platform/recorder.ts`
- 流式 ASR、流式 SSE、支付平台、推送仍待迁移
- `speaking` 已从「更多」菜单恢复入口；More 菜单保持 6 项以内兼容微信小程序
- M9b 已迁入知识点浏览/筛选、教材资源与同步、草稿导入/发布/弃用；课程页家长入口增加「知识点/教材」
- M12 PC 左栏已完成：>=768px 使用 200px 深色左栏，页面根节点通过 `appx-student-page` 让出 216px；移动端继续底部导航
- 词书单元页 book-units 已迁入，词书卡可进入单元并展开词表
- 主题层仍未迁移
- M7b 已补跟写/默写/听写三种模式（默写隐藏单词、听写隐藏单词和释义，可点听）；词单创建/删除/练习与 112 天练习热力图已迁入；recall、快捷键与逐字键盘仍待迁移
- M10b 已补 mine 账号页（会员/点数/学科/角色/退出）；theme、speaking、admin 仍待迁移
- App 端本地编译目前阻塞：`manifest.json` 需要 DCloud AppID，且本机没有 Android 设备/标准基座；不影响 Web/微信小程序编译

## 已知阻塞

- App 资源构建提示“项目的AppID不能为空”。需要用户登录 HBuilderX/DCloud 获取 AppID 后写入 `appx/manifest.json`。
- `launch app-android` 无设备/基座时提示“启动失败，请重试”。接入 Android 真机或模拟器后再验证 Vapor 运行。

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

# 只编译 Web（不常驻）
"/d/tool/HBuilderX/HBuilderX/cli.exe" launch web \
  --project "D:/lixm/study_assistant/appx" --compile true

# 运行 Web 开发服务器（端口 5273）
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
