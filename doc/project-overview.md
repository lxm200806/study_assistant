# 知语项目概览

## 项目信息

| 属性 | 值 |
|------|------|
| 项目名称 | zhiyu（知语） |
| 项目类型 | uni-app x（UVue）跨平台英语 + 语文学习应用 |
| 支持平台 | H5、微信小程序（HBuilderX 编译） |
| 主要功能 | 英语词汇训练/FSRS 复习、语文题卡课程/SM-2 复习、键盘拼读、AI 陪聊、口语识别、学习统计、我的班级 |

## 技术栈

### 前端

- **框架**: uni-app x（UVue，HBuilderX 编译，`appx/`）
- **核心**: Vue 3 + TypeScript + Pinia
- **后台管理**: Vue 3 + Vite（`admin/`，`npm run dev:admin`）
- **测试**: Vitest（`appx/tests/`）+ Playwright（`appx/e2e/smoke.spec.ts`）

### 后端

- **框架**: Express 4.18.2
- **语言**: TypeScript
- **ORM**: Prisma 5.10.0
- **数据库**: PostgreSQL
- **认证**: JWT
- **输入校验**: zod + zod-to-openapi
- **可观测性**: request id + JSON 结构化访问/错误日志
- **复习算法**: ts-fsrs（英语）+ 自研 SM-2（语文）
- **AI/语音**: OpenAI-compatible LLM、Edge TTS、讯飞 ASR/Whisper 兼容 ASR

## 前端布局（PC 壳层）

宽屏左侧导航 + 右侧页面；**只有右侧滚动**。改业务页时不要动壳层。

详见：[pc-shell-layout.md](pc-shell-layout.md)

## 项目结构

```text
appx/                          # 唯一前端（uni-app x / UVue）
├── App.uvue                   # 全局样式与 PC 壳层滚动隔离
├── main.ts / pages.json       # 应用入口、页面与 tabBar 注册
├── pages/                     # 页面（login/register/family/home/books/vocabulary/recognition/
│                              #   typing/speaking/quiz/chat/membership/mine/theme/admin/chinese/
│                              #   primary/vocabulary-map/vocabulary-practice/progress）
├── services/                  # API 客户端：client.ts + 各领域模块（auth/learning/speech/
│                              #   typing/chinese/chat/billing/screening/entitlements/admin/class/zhidou）
├── platform/                  # 跨端适配（runtime/storage/recorder/stream/assets/audioAssets/audioNew/tts）
├── stores/                    # Pinia 状态（user / entitlements / vocabulary）
├── components/                # StudentNav 等通用组件与拼读组件
├── typing-engine/             # 拼读纯逻辑引擎
├── utils/                     # 权限、主题、科目标识、拼读与拼写偏好等工具
├── config/env.ts              # API 根地址、资源根地址（COS）与 /config.json 运行时覆盖
├── data/                      # 小学课文 JSON（primary/）与自然拼读数据（phonics/）
├── types/                     # 类型；api-generated.ts 由 npm run gen:api 生成
├── tests/                     # Vitest 单元测试
└── e2e/smoke.spec.ts          # Playwright APPX Web 冒烟测试

admin/                         # 客户端后台管理网页（Vue 3 + Vite，端口 5081）
server/
├── src/
│   ├── server.ts              # 进程入口：listen + bootstrap
│   ├── admin-server.ts        # 管理接口进程入口（同一 Dockerfile，独立镜像名 zhiyu-admin-api）
│   ├── app.ts / admin-app.ts  # createApp() / createAdminApp()：中间件与路由，不 listen
│   ├── bootstrap.ts           # 启动后内容同步与 /ready 状态
│   ├── routes/                # 路由层
│   ├── controllers/           # Controller 层
│   ├── services/              # 英语、拼读、聊天、语音等业务服务
│   ├── chinese/               # 语文路由、控制器、课程、SM-2、题卡
│   ├── entitlements/          # 权限目录、套餐映射、订阅/授权与 AI 点数
│   ├── middleware/            # 认证、管理员、错误、限流、安全头
│   ├── validation/            # zod schema、校验中间件、OpenAPI 注册表
│   ├── prisma/                # Prisma 客户端与事务辅助
│   ├── config/                # 环境变量校验
│   ├── utils/                 # JWT、密码、日期、分页、格式化等工具
│   ├── data/                  # 内置词库和分类标签
│   └── integration/           # 数据库集成测试
├── prisma/                    # Prisma schema 与迁移
├── data/                      # 英语词库、语文题卡、教材源数据
├── scripts/                   # 词库导入、成语题卡、教材抽取、TTS 批量生成
└── Dockerfile / docker-entrypoint.sh

scripts/
├── dev/                       # dev.mjs 进程管理、appx-hx.mjs、appx-assets.mjs、bench-http.mjs 等
├── db/                        # start-db.sh、db-migrate.sh 等 PostgreSQL 脚本
├── content/                   # build-atlas-index.mjs、sync-vocabulary.sh
├── release/                   # common.sh + publish_*.sh 分组发布脚本
└── help.mjs                   # 命令总览（npm run help / help:check）

deploy/                        # 生产 Nginx 与各镜像构建配置
doc/                           # 设计与运维文档
```

## 功能模块

| 模块 | 功能说明 | 状态 |
|------|----------|------|
| 账号与家庭 | 账号登录、JWT 刷新、多学生切换、家长/学生角色、科目切换 | 已实现 |
| 新手引导 | 首次注册后的角色/学生设置入口 | 已实现 |
| 词书体系 | 知语主题词书、KET/PET/中考/高考、PEP/Join in 等，支持会员/解锁 | 已实现 |
| 英语训练 | 听力、口语、认读、拼写、快速筛选 | 已实现 |
| 阶段小测 | 按词书抽题并提交结果 | 已实现 |
| 复习调度 | 英语 FSRS；语文 SM-2，两套独立 | 已实现 |
| 拼读练习 | 跟写、听写、自测、默写、收藏、错词本、短文句子 | 已实现 |
| 语文学习 | 部编教材/成语题卡、课程组课、今日计划、学习/测试/背诵/筛选 | 已实现 |
| 学习图谱 | 全局/词书掌握度、分类统计、薄弱项分析 | 已实现 |
| AI 陪聊 | 自由聊天、挑战模式、角色扮演、词汇匹配 | 已实现 |
| 语音能力 | TTS（预渲染资产）、ASR、口语评分 | 已实现，依赖环境配置 |
| 小学课文 | `appx/pages/primary/*` 读取 `appx/data/primary/` 内置 JSON | 已实现 |
| 我的班级 | 班级群、班级 VIP 激活码、每日知豆加成与容量扩容 | 已实现 |
| 管理后台 | 用户/班级/看板、词库检查、管理员访问控制 | 已实现 |

## API 模块

| 前缀 | 说明 |
|------|------|
| `/api/auth` | 登录、注册、刷新 token、学生管理、角色/科目切换 |
| `/api/books` | 词书列表（公开）、详情、训练 session、进度、到期复习数量 |
| `/api/vocab` | 词汇列表、详情、随机词汇、统计、`/maps/*` 学习图谱 |
| `/api/training` | 练习提交、复习列表、训练历史、阶段小测 |
| `/api/screening` | 快速筛选队列与评级（一次全对 Good / 改对 Hard / 没对 Again） |
| `/api/stats` | 每日统计、周报（图谱在 `/api/vocab/maps`，不在这里） |
| `/api/chat` | AI 陪聊、流式聊天、历史、配额 |
| `/api/tts` | 预渲染音频资产（命中 302/流式，未命中 404） |
| `/api/speech` | ASR 会话、转写、口语评分 |
| `/api/typing` | 拼读练习、短文句子、队列与统计 |
| `/api/chinese` | 语文课程、题卡、资源同步、草稿/发布 |
| `/api/billing` | 套餐、订单、微信支付、退款 |
| `/api/entitlements` | 账号权限快照 |
| `/api/push` | 推送 token 注册 |
| `/api/zhidou` | 知豆账户与流水 |
| `/api/class` | 我的班级：班级群、VIP 激活码 |
| `/api/admin` / `/api/ops` | 管理后台与运维接口 |
| `/api/tts` / `/api/speech` | 语音合成资产与识别/评分 |

`GET /api/books`、`GET /api/chinese/meta`、`GET /api/tts` 和注册/登录/刷新接口无需登录；其余 `/api` 接口需要 Bearer token。

开发环境 `/api-docs` 由 `server/src/validation/openapi.ts` 的 zod 注册表生成，覆盖核心接口；其余接口以路由文件为准。

## 核心数据模型

主要模型位于 `server/prisma/schema.prisma`，按领域分为：

- 账号与家庭：`User`、`Learner`、`AuthSession`、`AccountDailyActive`。
- 英语内容：`Book`、`Vocabulary`、`BookVocabulary`。
- 英语学习：`VocabularyStat`、`WordScore`、`TrainingRecord`、`BookStudyProgress`、`DailyStudyLog`、`UserBookUnlock`。
- 对话与用量：`ChatRecord`、`SpeechUsageLog`。
- 语文：`ChineseResource`、`ChinesePublished`、`ChineseEntry`、`ChineseEntryGrade`、`ChineseEntryLevel`、`ChineseCourse`、`ChineseCourseItem`、`ChineseReviewState`、`ChineseReviewLog`。
- 拼读/键盘练习：`TypingModeStat`、`TypingSessionLog`、`ArticleSentenceCard`、`LearnerWordMark`。
- 会员与权限：`Permission`、`PlanPermission`、`Subscription`、`EntitlementGrant`、`UsageCounter`、`CreditWallet`、`CreditLedger`、`PaymentOrder`、`PaymentRefund`。

字段级说明见 [database-tables.md](database-tables.md)。

## 运行命令

### 一键开发

```bash
npm run dev
```

该命令会启动 PostgreSQL、执行迁移、启动后端 API（3005）、APPX Web（8088）、管理后台（5081）和运维后台（5082）。只启动一端用 `npm run dev:api` / `npm run dev:appx` / `npm run dev:admin` / `npm run dev:ops`；停止、重启、状态分别是 `npm run dev:stop`、`npm run dev:restart -- api|appx|admin|ops|all`、`npm run dev:status`。

### 运行模式

| 模式 | 入口 | 端口/数据源 |
|------|------|-------------|
| 本地测试 | `npm run dev` 或 `npm run dev:api` | 后端 `3005`，本机 PostgreSQL |
| Docker 发布 | `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build` | 后端 `3004`，Docker PostgreSQL，网关 `80` |

### 前端

```bash
npm run dev:appx
npm run appx:compile:web
npm run appx:test
npm run appx:compile:mp-weixin
```

### 后端

```bash
cd server
npm run dev
npm run build
npm run test
npm run test:db
npm run prisma:migrate
npm run prisma:generate
```

根目录生成前端 API 类型：

```bash
npm run gen:api   # 导出 server/openapi.json → appx/types/api-generated.ts
```

## 开发环境配置

| 项 | 默认值 |
|----|--------|
| APPX Web 端口 | 8088（HBuilderX 代理 `/api` 到 3005） |
| 管理后台端口 | 5081（Vite 代理 `/api` 到 3005） |
| 运维后台端口 | 5082（本地静态服务代理 `/api` 到 3005） |
| 后端端口 | 3005（本地）/ 3004（Docker） |
| API 基础地址 | `/api` |
| 资源根地址 | `appx/config/env.ts` 默认 COS，可被 `/config.json` 的 `assetBase` 覆盖 |
| 数据库 | PostgreSQL `localhost:5432/zhiyu` |

## 环境变量

生产环境参考 `.env.prod.example`。关键配置包括：

- `DATABASE_URL` / `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB`
- `TEST_DATABASE_URL`（可选，数据库集成测试独立库）
- `JWT_SECRET` / `JWT_REFRESH_SECRET` / `JWT_ACCESS_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_IN`
- `CORS_ORIGINS`
- `OPENAI_API_KEY` 或 `DEEPSEEK_API_KEY`
- `LLM_BASE_URL` / `LLM_MODEL`
- `WHISPER_API_KEY` / `WHISPER_BASE_URL` / `WHISPER_MODEL`
- `XFYUN_APP_ID` / `XFYUN_API_KEY` / `XFYUN_API_SECRET`
- `ADMIN_USERNAME` / `ADMIN_PASSWORD`
- `TTS_VOICE` / `TTS_ASSET_DIR` / `TTS_ASSET_BASE_URL`
- `SPEECH_PASS_THRESHOLD`
- `VITE_API_BASE`（非 H5 构建必须显式配置）
- `WECHAT_LOGIN_STUB`（仅本地调试）

## 部署

生产环境使用 `docker-compose.prod.yml`，在开发机执行分组发布脚本（`scripts/release/`）：

```bash
cp .env.prod.example .env.prod
./scripts/release/publish_all.sh
```

容器包括网关、学员 Web、Express API、管理接口、客户端后台网页、运维后台、官网、PostgreSQL 和 Redis。默认按 IP:端口访问：学员端 `8088`、官网 `8089`（对外），客户端后台 `5081`、运维后台 `5082`（仅内网）；80 端口默认不发布（入口容器 gateway 默认不映射端口，需要时自行加回）。详细说明见 [../deploy/README.md](../deploy/README.md)。

## 测试现状

后端在 `server/src/**` 下有 63 个 Vitest 测试文件（含 `src/integration/critical-flows.test.ts` 集成测试）：

- 英语：FSRS 复习、训练事务、覆盖率/快速筛选、智能队列、词书访问控制
- 语文：SM-2、课程与题卡解析
- 拼读：队列选择、FSRS 调度
- AI/语音：聊天上下文与回复清洗、词汇匹配、TTS 重音、ASR 片段合并、口语评分归一化
- 基础设施：JWT、限流、分页、日期键、词形格式化、zod 校验、request id
- 关键链路集成：注册/登录/刷新 → 学生 → 取书会话 → 提交练习 → 结算会话；语文今日队列 → 提交复习；拼读队列/答题/标记；聊天发送/历史/配额/SSE；筛选与每日复习结算；`/api/v1` 与 `Idempotency-Key` 重放

`npm test` 默认跳过数据库集成（需要 `TEST_DATABASE_URL` 或 `RUN_DB_TESTS=1`）；`npm run test:db` 使用临时 `it_*` schema 跑全部测试。CI 的 PostgreSQL 16 服务会自动执行集成测试，并检查 API 生成类型是否最新。

前端有 `appx/tests/*.test.ts` 下的 Vitest 单元测试，通过 `npm run appx:test` 运行；Playwright APPX Web 冒烟测试位于 `appx/e2e/smoke.spec.ts`，通过 `npm run appx:e2e` 运行（需要 HBuilderX 和运行中的 API）。
