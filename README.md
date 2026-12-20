# 知语

面向中文市场的双语学习应用，包含两条独立学习线：

- **英语**：词书 + 听力/口语/认读/拼写训练，使用 FSRS 调度复习。
- **语文**：古诗词/文言/成语/句子等题卡课程，使用 SM-2 调度复习；另有独立的键盘拼读（跟写/听写/自测/默写）。

项目采用前后端同仓结构：前端基于 UniApp/Vue 3，可运行 H5 和微信小程序；后端基于 Express/Prisma/PostgreSQL，提供词书、训练、复习调度、语文课程、AI 陪聊、TTS/ASR 等能力。

## 技术栈

| 模块 | 技术 |
|------|------|
| 前端 | UniApp 3, Vue 3, TypeScript, Pinia, Vite, SCSS |
| 后端 | Express, TypeScript, Prisma, PostgreSQL, JWT |
| 输入校验 | zod + zod-to-openapi |
| 可观测性 | request id + JSON 结构化日志 |
| 学习算法 | ts-fsrs（英语）+ 自研 SM-2（语文） |
| AI/语音 | OpenAI 兼容 LLM、Edge TTS、本地 Kokoro/Qwen3-TTS sidecar、讯飞/Whisper ASR |
| 部署 | Docker Compose, Nginx |

## 会员与权限

会员按学科售卖（英语/语文/数学等），功能通过细粒度权限控制：`Permission` → `PlanPermission` → `Subscription/EntitlementGrant`，AI 使用单独的点数钱包。当前英语核心会员已启用，网页版微信支付支持 PC 扫码和手机 H5 跳转；语文/数学/SVIP/AI 包已预留但默认未上架。详见 [doc/entitlements.md](doc/entitlements.md) 和 [doc/wechat-pay.md](doc/wechat-pay.md)。

## 目录结构

```text
src/                 前端 UniApp 应用（pages / composables / stores / typing-engine）
src/api/             按领域拆分的 API 客户端（auth / learning / speech / typing / chinese）
src/platform/        跨端适配（runtime / storage / audio / stream / assets / payment / push）
assets/              大体积共享资源（词光图鉴）；H5 构建拷入 /static，小程序/App 走 VITE_ASSET_BASE
e2e/                 Playwright H5 冒烟测试
server/              Express API 服务
server/src/chinese/  语文课程、题卡、SM-2 与资源同步
server/src/entitlements/ 权限目录、套餐映射、订阅/授权与 AI 点数
server/src/validation/  zod 入参校验与 OpenAPI 注册表
server/prisma/       Prisma schema 与数据库迁移
server/data/         英语词库、语文题卡等源数据与构建产物
server/scripts/      词库导入、成语题卡构建、教材抽取、TTS 批量生成
tts-service/         可选 Python TTS sidecar（Kokoro-82M / Qwen3-TTS）
scripts/             跨平台开发编排（dev.mjs）与数据库脚本
deploy/              生产 Nginx 与 Web 镜像配置
doc/                 壳层、主题、数据库表说明
```

## 本地开发

启停脚本已跨平台化：Linux/macOS 任意 shell、Windows 的 Git Bash 或 PowerShell 均可。
Windows 下请直接运行 `npm run dev`（或 `node scripts/dev.mjs ...`），不要依赖 WSL。

### 两种运行模式

| 模式 | 入口 | 说明 |
|------|------|------|
| 本地测试 | `npm run dev` / `node scripts/dev.mjs start all` | 启动本地后端 `3005` + APPX Web `5273`，连接本机数据库 |
| Docker 发布 | `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build` | 启动 Docker 后端 `3004` + Web `80`，连接 Docker 内数据库 |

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
npm run dev:stop     # 停止时必须写 appx/api/all
npm run dev:restart  # 重启时必须写 appx/api/all
npm run dev:status   # 查看端口和 PID
```

默认访问地址：

| 服务 | 地址 |
|------|------|
| APPX Web | http://localhost:5273 |
| 后端 API | http://localhost:3005 |
| API 文档 | http://localhost:3005/api-docs |
| PostgreSQL | localhost:5432 |

> `/api-docs` 仅开发环境挂载。文档由 `server/src/validation/openapi.ts` 中的 zod 注册表生成，目前覆盖登录/家庭/会话/账号/2FA、词汇、词书、训练、测验、拼读/短文、聊天、语文、admin、speech、TTS、会员/权限、微信支付、推送、统计等 99 条路径（109 个操作）；其余接口仍以 `server/src/routes/*.ts` 和 `server/src/chinese/chinese.routes.ts` 为准。

## 常用命令

### 启停（跨平台）

```bash
node scripts/dev.mjs start all     # 数据库检查 + generate + migrate + API + H5
node scripts/dev.mjs status        # 查看端口与真实 PID
node scripts/dev.mjs restart api   # 只重启后端（web/all 同理）
node scripts/dev.mjs stop all      # 同时回收 nodemon 启动器与监听进程
```

### 前端

```bash
npm run dev:appx
npm run appx:compile:web
npm run appx:test
npm run appx:compile:mp-weixin
```

> 小程序/App 构建需要 `VITE_API_BASE`；图鉴等大资源通过 `VITE_ASSET_BASE` 指向 CDN/OSS。H5 默认同源，并自动把 `assets/atlas` 拷到 `/static/atlas`。详见 `doc/asset-loading.md`。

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

### 本地 TTS（可选）

```bash
cd tts-service
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-base.txt -r requirements-kokoro.txt
.venv/Scripts/python -m spacy download en_core_web_sm
.venv/Scripts/python -m uvicorn app.main:app --host 127.0.0.1 --port 8020

cd ../server
npm run tts:pregenerate -- --source words --book pep-g3a-2024 --dry-run
```

在 `server/.env` 设置 `TTS_PROVIDER=local`、`TTS_SERVICE_URL=http://127.0.0.1:8020` 后重启 API。
Kokoro-82M 可 CPU 运行；Qwen3-TTS 需要 GPU。Docker 使用
`docker compose -f docker-compose.prod.yml --env-file .env.prod --profile tts up -d --build`。
详见 [doc/tts-local.md](doc/tts-local.md)。

### API 契约

```bash
npm run gen:api   # 根目录执行：导出 OpenAPI，生成 src/types/api-generated.ts
```

核心接口的请求/响应类型来自 `server/src/validation/schemas.ts` 与 `responses.ts`，前端通过 `src/types/api-contract.ts` 引用。修改 zod schema 后需要重新生成；CI 会检查生成文件是否过期。

## 生产部署

复制并填写生产环境变量：

```bash
cp .env.prod.example .env.prod
```

### 资源打包（人工上传到 NAS 并解压）

音频/图鉴文件很碎（3.4 万+ 小文件），不要直接逐个拷到 NAS 共享盘（SMB 小文件极慢）。先本地打成单个归档，再手工上传、在 NAS 上解压：

| 内容 | 打包命令 | 产物 | NAS 解压目标（`Z:\static` = 容器 `/srv/static`） |
|------|----------|------|------------------------------|
| 音频 `assets/audio/us-female` | `npm run compress:audio` | `assets/audio-<时间戳>.tar`（约 2.9GB，包内顶层直接是 `us-female/...`） | `static/audio/`（覆盖 `us-female/`） |
| 图鉴 `assets/atlas` | `npm run compress:atlas` | `assets/atlas-<时间戳>.tar.gz`（包内顶层直接是 `64/128/256/512/word-to-id.json`） | `static/atlas/`（覆盖原文件） |

```bash
npm run compress:audio          # 生成 assets/audio-<时间戳>.tar（MP3 不再 gzip）
npm run compress:atlas          # 生成 assets/atlas-<时间戳>.tar.gz
```

压缩包内**不含**外层 `audio/` 或 `atlas/` 目录，直接解压到对应原目录即可覆盖。手工上传：把产物复制到 `Z:\static\`（NAS 映射盘）或通过极空间文件管理上传，然后在 NAS 上解压（`/vol1/1000/docker/study-assets` 对应映射盘 `Z:\static`）：

```bash
cd /vol1/1000/docker/study-assets
tar -xf ../audio-<时间戳>.tar -C audio      # 直接覆盖 audio/us-female/{word,split,phonemes,examples,examples-index,word-index.json,manifest.json}
tar -xzf ../atlas-<时间戳>.tar.gz -C atlas  # 直接覆盖 atlas/{64,128,256,512,word-to-id.json}
```

用极空间文件管理解压时，也选择解压到 `audio` / `atlas` 原目录（不要让它按压缩包名新建一层文件夹）。

访问地址（NAS 映射盘 `Z:\static` → nginx `/static`）：
- 音频：`http://192.168.31.184:18090/static/audio/us-female/...`（目录根由 `appx/config/env.ts` 的 `AUDIO_ROOT`（当前 `us-female`，可被 `/config.json` 的 `audioRoot` 覆盖）和 `server/src/services/audio-assets.ts` 的 `DEFAULT_AUDIO_SUBDIR`（可用 `TTS_AUDIO_SUBDIR` 覆盖）决定）
- 图鉴：`http://192.168.31.184:18090/static/atlas/...`
- 解压后验证：`curl -I http://192.168.31.184:18090/static/audio/us-female/word/a.mp3` 应为 200

### 发布代码到服务器（如 192.168.31.42）

API、网页等镜像在开发机打好/备齐后传到服务器启动，服务器不需要源码，也不依赖外网拉镜像。开发机需运行 Docker Desktop；服务器已有 `/home/lixm/zhiyu/.env.prod`；SSH 需免密（可先 `eval "$(ssh-agent -s)"; ssh-add ~/.ssh/<你的key>`）。

```bash
./publish_appx_web.sh                     # HBuilderX 打 APPX Web 包 → 学员网页 + 学员接口
./publish_admin.sh                        # 客户端后台网页 + 管理接口
./publish_app.sh                          # 网页包已打好时，只发学员网页 + 学员接口
./publish_remote.sh                       # 首次 / 全量：所有镜像和容器（db、redis、网关、官网等）
REMOTE_HOST=192.168.31.99 ./publish_app.sh  # 发布到其他服务器（所有 publish_*.sh 都支持）
```

- 只改学员端/接口：`publish_app.sh`（需先有 Web 产物）或 `publish_appx_web.sh`（重新打 Web 包）
- 只改后台/管理接口：`publish_admin.sh`
- 服务器容器都停着、或首次部署：直接 `./publish_remote.sh`（分组脚本带 `--no-deps`，不会拉起没点名的 db/redis）
- 可用环境变量覆盖目标：`REMOTE_HOST`（默认 `192.168.31.42`）、`REMOTE_USER`（`lixm`）、`REMOTE_DIR`（`/home/lixm/zhiyu`）、`SSH_PORT`（`22`）

详见 [deploy/README.md](deploy/README.md)。

测试/本地环境使用 `docker-compose.test.yml`（独立 project `zhiyu_test`、数据库 5433）；生产环境使用 `docker-compose.prod.yml`（project `zhiyu_prod`、Web 80），两套容器、volume 和端口互不共享。

生产环境包含：

| 容器 | 说明 |
|------|------|
| prod-zhiyu-web | Nginx，托管 H5 静态页并反代 `/api` |
| prod-zhiyu-api | Express API，启动时执行 Prisma 迁移 |
| prod-zhiyu-db | PostgreSQL 16 |

更多部署说明见 [deploy/README.md](deploy/README.md)。

## 核心模块

- 账号与家庭：账号登录、JWT 刷新、多学生（Learner）切换、家长/学生角色、科目切换。
- 词书学习：知语主题词汇（A1–C2 自研主题词书）、KET、PET、中考、高考、PEP/Join in 等词库，支持免费和会员/解锁词书。
- 英语训练：听力、口语、认读、拼写（`listening | speaking | reading | writing`）、快速筛选、阶段小测。
- 复习调度：英语用 FSRS；语文题卡用独立的 SM-2，两套状态互不影响。
- 拼读练习：跟写、听写、自测、默写，支持收藏、错词本、自定义词表和短文句子复习。
- 语文学习：部编教材与成语题卡、课程组课、今日计划、学习/测试/背诵/筛选模式。
- 学习统计：每日学习、词书进度、词汇图谱、语文课程统计与薄弱项分析。
- AI 能力：陪聊、场景对话、词汇匹配、语音识别和朗读。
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

涉及数据库链路时再跑 `cd server && npm run test:db`；CI 会自动执行这套集成测试。

前端单元测试使用 Vitest + happy-dom + Vue plugin + uni mock：`npm run test:frontend` 运行 15 个文件、55 个测试，覆盖 user/vocabulary/entitlements store、StateHint、认读/拼读偏好和 storage、quiz-options、tts-text、speech-text、normalize-word 等逻辑。Playwright H5 冒烟测试 `e2e/smoke.spec.ts` 有 15 个用例：登录页、登录错误、未登录守卫、模拟登录进入角色页、quiz 开始页 + PC 侧栏、登录后词书列表、点词书出现切换确认、文章课本换书、单元页换课本、侧栏文章练习回目录、拼读文章页换课本、会员套餐页、认读设置页、语文 drill 卡片、学生拼读设置 → 开始练习；`e2e/real-api.spec.ts` 是可选的真实 API + PostgreSQL 测试（`E2E_REAL_API=1`，CI 独立 job 执行）。Windows 本地默认使用系统 Edge，其他平台/CI 使用安装的 Chromium；可通过 `PLAYWRIGHT_CHANNEL` 覆盖。

后端有 42 个 Vitest 文件（41 个单元测试 + 1 个数据库集成测试），配置见 `server/vitest.config.ts`。`npm test` 默认跳过数据库集成（229 个通过，26 个跳过）；`npm run test:db` 会基于 `server/.env` 创建临时 `it_*` schema、执行迁移、跑完整链路后删除 schema（共 255 个测试）。管理员账号支持 TOTP 两步验证；会员开通支持 mock 支付（生产环境默认禁用，需显式设置 `ALLOW_MOCK_PAYMENT=true`）。生产运维可用 `GET /metrics`（可选 `METRICS_TOKEN`）接入 Prometheus；设置 `SENTRY_DSN` 后 5xx 自动上报 Sentry/APM。API 同时挂载 `/api` 与 `/api/v1`；练习和结算支持可选 `Idempotency-Key`；登录会话支持 refresh 轮换、设备列表、单设备/全设备退出；支持账号导出与注销，管理端写操作有审计日志。CI 使用独立的 PostgreSQL 16 服务并设置 `TEST_DATABASE_URL`，因此会自动跑全部测试；同时构建 H5 和微信小程序、检查 API 生成类型是否最新、运行 Playwright 冒烟，并运行成语内容审计 `npm run audit:idioms`。
