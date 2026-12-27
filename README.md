# 知语

面向中文市场的双语学习应用，包含两条独立学习线：

- **英语**：词书 + 听力/口语/认读/拼写训练，使用 FSRS 调度复习。
- **语文**：古诗词/文言/成语/句子等题卡课程，使用 SM-2 调度复习；另有独立的键盘拼读（跟写/听写/自测/默写）。

项目采用前后端同仓结构：客户端基于 uni-app x（UVue，HBuilderX 编译），可运行 H5 和微信小程序；管理后台是 Vue 3 + Vite；后端基于 Express/Prisma/PostgreSQL，提供词书、训练、复习调度、语文课程、AI 陪聊、TTS 资产、ASR 等能力。

## 技术栈

| 模块 | 技术 |
|------|------|
| 客户端 | uni-app x（UVue）, Vue 3, TypeScript, Pinia, HBuilderX |
| 管理后台 | Vue 3, Vite（`admin/`，端口 5081） |
| 后端 | Express, TypeScript, Prisma, PostgreSQL, Redis, JWT |
| 输入校验 | zod + zod-to-openapi |
| 可观测性 | request id + JSON 结构化日志 |
| 学习算法 | ts-fsrs（英语）+ 自研 SM-2（语文） |
| AI/语音 | OpenAI 兼容 LLM、Edge TTS 预渲染资产、讯飞/Whisper ASR |
| 部署 | Docker Compose, Nginx |

## 会员与权限

会员按学科售卖（英语/语文/数学等），功能通过细粒度权限控制：`Permission` → `PlanPermission` → `Subscription/EntitlementGrant`，AI 使用单独的点数钱包。当前英语核心会员已启用，网页版微信支付支持 PC 扫码（Native）、手机浏览器 H5 跳转和微信内置浏览器 JSAPI 支付，网页版微信登录支持 PC 扫码和微信内公众号授权；语文/数学/SVIP/AI 包已预留但默认未上架。详见 [doc/entitlements.md](doc/entitlements.md)、[doc/wechat-pay.md](doc/wechat-pay.md) 和 [doc/wechat-login.md](doc/wechat-login.md)。

## 目录结构

```text
appx/                客户端（uni-app x / UVue，H5 + 微信小程序）
appx/pages/          页面（登录、词书、认读、拼读、语文、会员、我的班级等）
appx/services/       按领域拆分的 API 客户端（client.ts + auth/learning/speech/typing/chinese/...）
appx/platform/       跨端适配（runtime/storage/recorder/stream/assets/audioAssets/tts）
appx/stores/         Pinia 状态（user / entitlements / vocabulary）
appx/typing-engine/  拼读纯逻辑引擎
appx/config/env.ts   API 根地址、资源根地址（COS）与运行时 /config.json 覆盖
appx/data/           小学课文 JSON、自然拼读数据
appx/tests/          Vitest 单元测试
appx/e2e/            Playwright APPX Web 冒烟测试
admin/               管理后台（Vue 3 + Vite）
server/              Express API 服务
server/src/chinese/  语文课程、题卡、SM-2 与资源同步
server/src/entitlements/ 权限目录、套餐映射、订阅/授权与 AI 点数
server/src/validation/  zod 入参校验与 OpenAPI 注册表
server/prisma/       Prisma schema 与数据库迁移
server/data/         英语词库、语文题卡等源数据与构建产物
server/scripts/      词库导入、成语题卡构建、教材抽取、TTS 批量生成
scripts/dev/         开发进程管理（dev.mjs）、HBuilderX 包装（appx-hx.mjs）、本地资源服务
scripts/db/          PostgreSQL 启动与迁移脚本
scripts/content/     图鉴索引、词库同步
scripts/release/     Docker 分组发布脚本（publish_*.sh）
scripts/help.mjs     命令总览（npm run help）
deploy/              生产网关 / Nginx 与各镜像配置
doc/                 设计、架构与运维文档
```

## 本地开发

启停脚本已跨平台化：Linux/macOS 任意 shell、Windows 的 Git Bash 或 PowerShell 均可。
Windows 下请直接运行 `npm run dev`（或 `node scripts/dev/dev.mjs ...`），不要依赖 WSL。

### 两种运行模式

| 模式 | 入口 | 说明 |
|------|------|------|
| 本地测试 | `npm run dev` / `node scripts/dev/dev.mjs start all` | 启动本地后端 `3005`、APPX Web `8088`、管理后台 `5081`、运维后台 `5082`，连接本机数据库 |
| Docker 发布 | `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build` | 启动 Docker 后端 `3004` + 网关 `80`，连接 Docker 内数据库 |

1. 安装依赖：

```bash
npm install
cd server
npm install
cd ..
```

2. 创建后端环境变量文件：

```bash
cp server/.env.example server/.env
```

至少需要在 `server/.env` 中配置：

```env
DATABASE_URL="postgresql://study:study123@localhost:5432/zhiyu?schema=public"
PORT=3005
JWT_SECRET="change_me_at_least_32_characters_long"
```

3. 一键启动数据库、迁移、后端和前端：

```bash
npm run dev
```

其他常用命令：

```bash
npm run dev:api      # 只启动后端（前台）
npm run dev:appx     # 只启动 APPX Web（前台）
npm run dev:admin    # 只启动管理后台（5081）
npm run dev:ops      # 只启动运维后台（5082）
npm run dev:stop     # 停止时必须写 appx/api/admin/ops/all
npm run dev:restart  # 重启时必须写 appx/api/admin/ops/all
npm run dev:status   # 查看端口和 PID
npm run help         # 查看全部命令
```

默认访问地址：

| 服务 | 地址 |
|------|------|
| APPX Web | http://localhost:8088 |
| 管理后台 | http://localhost:5081 |
| 运维后台 | http://localhost:5082 |
| 后端 API | http://localhost:3005 |
| API 文档 | http://localhost:3005/api-docs |
| PostgreSQL | localhost:5432 |

> `/api-docs` 仅开发环境挂载。文档由 `server/src/validation/openapi.ts` 中的 zod 注册表生成；其余接口以 `server/src/routes/*.ts` 和 `server/src/chinese/chinese.routes.ts` 为准。

## 常用命令

### 启停（跨平台）

```bash
node scripts/dev/dev.mjs start all     # 数据库检查 + generate + migrate + API + APPX Web + 管理后台 + 运维后台
node scripts/dev/dev.mjs status        # 查看端口与真实 PID
node scripts/dev/dev.mjs restart api   # 只重启后端（appx/admin/ops/all 同理）
node scripts/dev/dev.mjs stop all      # 同时回收 nodemon 启动器与监听进程
```

### 前端

```bash
npm run dev:appx
npm run appx:compile:web
npm run appx:test
npm run appx:compile:mp-weixin
npm run appx:e2e          # Playwright APPX Web 冒烟（需要 HBuilderX + API）
```

> 客户端 API 根地址和资源根地址都在 `appx/config/env.ts`（默认 COS，可被服务器同源 `/config.json` 的 `assetBase` / `audioRoot` 覆盖，也可用本地存储覆盖）。详见 `doc/asset-loading.md`。

### 管理后台

```bash
npm run dev:admin         # 5081，代理 /api 到 3005
npm run dev:ops           # 5082 运维后台，代理 /api 到 3005
npm run build:admin       # 输出 admin/dist
```

### 后端

```bash
cd server
npm run dev
npm run build
npm run test
npm run test:db
npm run test:vocabulary
npm run prisma:migrate
npm run prisma:generate
```

### 数据库

```bash
bash scripts/db/start-db.sh          # 启动本机 PostgreSQL（Docker 或 WSL）
bash scripts/db/db-migrate.sh        # prisma generate + migrate deploy
```

### API 契约

```bash
npm run gen:api   # 根目录执行：导出 OpenAPI，生成 appx/types/api-generated.ts
```

核心接口的请求/响应类型来自 `server/src/validation/schemas.ts` 与 `responses.ts`，前端通过 `appx/types/api-generated.ts` 引用。修改 zod schema 后需要重新生成；CI 会检查生成文件是否过期。

## 生产部署

复制并填写生产环境变量：

```bash
cp .env.prod.example .env.prod
```

### 发布代码到服务器（默认 tx.muxizhiyu.cn）

API、网页等镜像在开发机打好/备齐后传到服务器启动，服务器不需要源码，也不依赖外网拉镜像。开发机需运行 Docker Desktop；服务器已有 `/opt/zhiyuguanji/.env.prod`；每次发布只建立一次 SSH 连接（只提示一次密码），配置 SSH key 后可完全免密（或先 `eval "$(ssh-agent -s)"; ssh-add ~/.ssh/<你的key>`）。

```bash
./scripts/release/publish_app_web.sh       # HBuilderX 打 APPX Web 包 → 学员网页 + 学员接口
./scripts/release/publish_admin.sh          # 客户端后台网页 + 管理接口
./scripts/release/publish_app_web_nobuild.sh            # 网页包已打好时，只发学员网页 + 学员接口
./scripts/release/publish_all.sh         # 首次 / 全量：所有镜像和容器（db、redis、网关、官网等）
REMOTE_HOST=192.168.31.99 ./scripts/release/publish_app_web_nobuild.sh  # 发布到其他服务器（所有 publish_*.sh 都支持）
```

- 只改学员端/接口：`publish_app_web_nobuild.sh`（需先有 Web 产物）或 `publish_app_web.sh`（重新打 Web 包）
- 只改后台/管理接口：`publish_admin.sh`
- 服务器容器都停着、或首次部署：直接 `./scripts/release/publish_all.sh`（分组脚本带 `--no-deps`，不会拉起没点名的 db/redis）
- 脚本默认依次执行 **打包 → 上传 → 运行** 三个阶段；可用 `--stage build|upload|deploy` 只执行其中一个阶段（同一组服务请用同一个脚本依次执行，`--stage upload/deploy` 会校验打包记录 `logs/zhiyu-publish.meta`）。本地镜像包为 `logs/zhiyu-publish.tar`
- 运行脚本时会依次提示输入远程主机 / SSH 用户名 / 远程目录，直接回车使用默认值：`tx.muxizhiyu.cn` / `zhiyu` / `/opt/zhiyuguanji`
- 也可用环境变量 `REMOTE_HOST`、`REMOTE_USER`、`REMOTE_DIR`、`SSH_PORT`（默认 `22`）或 `publish_app_web.sh` 的 `--host` / `--user` / `--dir` / `--ssh-port` 直接指定，已指定的项不再提示

图鉴和音频资产不在镜像里，由服务器上的 `config.json`（`assetBase` / `audioRoot`）指向对应静态资源（当前为 COS）。

默认按 IP:端口访问：学员端 `http://<服务器IP>:8088/`、官网 `:8089`（对外）；客户端后台 `:5081`、运维后台 `:5082`（仅内网）。服务器防火墙/安全组对外只需放开 8088 和 8089；80 端口默认不发布（入口容器 gateway 保留按域名转发配置，但默认不映射端口，直接用 IP 不带端口访问不到任何站点）。端口由服务器 `.env.prod` 的 `WEB_HTTP_PORT` / `WWW_HTTP_PORT` / `ADMIN_HTTP_PORT` / `OPS_HTTP_PORT` 控制。

详见 [deploy/README.md](deploy/README.md)。

测试/本地环境使用 `docker-compose.test.yml`（独立 project `zhiyu_test`、数据库 5433）；生产环境使用 `docker-compose.prod.yml`（project `zhiyu_prod`、网关 80），两套容器、volume 和端口互不共享。

## 核心模块

- 账号与家庭：账号登录、JWT 刷新、多学生（Learner）切换、家长/学生角色、科目切换。
- 词书学习：知语主题词汇（A1–C2 自研主题词书）、KET、PET、中考、高考、PEP/Join in 等词库，支持免费和会员/解锁词书。
- 英语训练：听力、口语、认读、拼写（`listening | speaking | reading | writing`）、快速筛选、阶段小测。
- 复习调度：英语用 FSRS；语文题卡用独立的 SM-2，两套状态互不影响。
- 拼读练习：跟写、听写、自测、默写，支持收藏、错词本、短文句子复习。
- 语文学习：部编教材与成语题卡、课程组课、今日计划、学习/测试/背诵/筛选模式。
- 学习统计：每日学习、词书进度、词汇图谱、语文课程统计与薄弱项分析。
- AI 能力：陪聊、场景对话、词汇匹配、语音识别和朗读。
- 我的班级：班级群、班级 VIP 激活码、每日知豆加成与容量扩容。
- 小学课文阅读：`appx/pages/primary/*` 读取 `appx/data/primary/` 内置课本 JSON。

## 验证建议

提交代码前建议至少运行：

```bash
cd server
npm run test
npm run build
cd ..
npm run appx:test
npm run lint:server
```

涉及数据库链路时再跑 `cd server && npm run test:db`；CI 会自动执行这套集成测试。`npm run help:check` 检查命令目录与 `package.json` 是否同步。

前端单元测试使用 Vitest（`appx/vitest.config.ts`，测试在 `appx/tests/`），通过 `npm run appx:test` 运行；Playwright APPX Web 冒烟测试 `appx/e2e/smoke.spec.ts` 通过 `npm run appx:e2e` 运行，需要本机 HBuilderX 和运行中的 API，Windows 上使用系统 Edge。

后端测试位于 `server/src/**`（共 63 个 Vitest 文件，包含 `server/src/integration/critical-flows.test.ts`）。`npm test` 默认跳过数据库集成；`npm run test:db` 会基于 `server/.env` 创建临时 `it_*` schema、执行迁移、跑完整链路后删除 schema。管理员账号支持 TOTP 两步验证；会员开通支持 mock 支付（生产环境默认禁用，需显式设置 `ALLOW_MOCK_PAYMENT=true`）。生产运维可用 `GET /metrics`（可选 `METRICS_TOKEN`）接入 Prometheus；设置 `SENTRY_DSN` 后 5xx 自动上报 Sentry/APM。API 同时挂载 `/api` 与 `/api/v1`；练习和结算支持可选 `Idempotency-Key`；登录会话支持 refresh 轮换、设备列表、单设备/全设备退出；支持账号导出与注销，管理端写操作有审计日志。CI 使用独立的 PostgreSQL 16 服务并设置 `TEST_DATABASE_URL`，因此会自动跑全部测试；同时检查 API 生成类型是否最新，并运行成语内容审计 `npm run audit:idioms`。
