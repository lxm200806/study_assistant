# Docker 生产部署

> 词光图鉴（约 0.5GB）不入镜像，可单独部署到极空间/NAS 或 CDN，
> 见 [`deploy/atlas/README.md`](atlas/README.md)。

服务器**只需安装 Docker**，无需 Node.js / npm / git clone 后手动装依赖。

## 快速开始

```bash
# 1. 服务器只放环境文件（已有则不要覆盖）
#    mkdir -p /home/lixm/zhiyu
#    cp .env.prod.example /home/lixm/zhiyu/.env.prod

# 2. 开发机打网页包并发布镜像
cli publish web --project appx
./publish_remote.sh
```

浏览器访问：`http://服务器IP`（默认 80 端口）

> `DATABASE_URL` 必须显式填写，compose 不再用 `POSTGRES_PASSWORD` 拼接连接串。
> 密码含 `@ : / # ? &` 等字符时必须先 URL 编码（如 `p@ss` → `p%40ss`），
> 否则 Prisma 会把连接串解析错。

## 资源打包（人工上传 NAS 并解压）

音频/图鉴文件碎（3.4 万+ 小文件），不要直接逐个拷到 `Z:` 共享盘（SMB 小文件很慢）。只提供打包脚本：本地打成一个归档 → 手工上传 → NAS 上解压。NAS 映射盘 `Z:\static` 对应容器内 `/srv/static`（nginx `/static/...`）。

| 内容 | 打包命令 | 产物 | 解压目标 |
|------|----------|------|----------|
| 音频 `assets/audio/us-female` | `npm run compress:audio` | `assets/audio-<时间戳>.tar`（约 2.9GB，包内顶层 `us-female/...`） | `static/audio/`（`Z:\static\audio` / `/vol1/1000/docker/study-assets/audio`） |
| 图鉴 `assets/atlas` | `npm run compress:atlas` | `assets/atlas-<时间戳>.tar.gz`（包内顶层 `64/128/256/512/word-to-id.json`） | `static/atlas/`（`/vol1/1000/docker/study-assets/atlas`） |

```bash
npm run compress:audio        # 打包 assets/audio 的内容 → assets/audio-<时间戳>.tar（顶层 us-female/...，无外层 audio）
npm run compress:atlas        # 打包 assets/atlas 的内容 → assets/atlas-<时间戳>.tar.gz（顶层 64/128/256/512/word-to-id.json）
```

手工上传：复制 tar 到 `Z:\static\`（或极空间文件管理上传），在 NAS 上解压到对应原目录直接覆盖（压缩包本身不含外层 `audio/`、`atlas/` 目录）：

```bash
cd /vol1/1000/docker/study-assets
tar -xf ../audio-<时间戳>.tar -C audio      # 覆盖 audio/us-female/...
tar -xzf ../atlas-<时间戳>.tar.gz -C atlas  # 覆盖 atlas/...
```

用极空间文件管理解压时，选择解压到 `audio` / `atlas` 原目录，不要按压缩包名新建一层文件夹。

- 音频根 `assets/audio/us-female` 内含 `word/`、`split/`、`phonemes/`、`examples/`、`examples-index/`、`word-index.json`、`manifest.json`
- 前端访问地址 = `assetBase` + `/static/audio/us-female/...`；`AUDIO_ROOT`（`appx/config/env.ts`）与 `DEFAULT_AUDIO_SUBDIR`（`server/src/services/audio-assets.ts`）控制目录根，`/config.json` 的 `audioRoot` / 环境变量 `TTS_AUDIO_SUBDIR` 可覆盖
- 上传后验证：`curl -I http://192.168.31.184:18090/static/audio/us-female/word/a.mp3` 应为 200；NAS 的 nginx 配置在 `Z:\static\nginx.conf`
- 生产服务器 `config.json` 的 `assetBase` 需指向 NAS（当前 `http://192.168.31.184:18090`）

## 发布

在开发机执行，服务器不拉代码、不编译、不访问外网拉镜像。分组发布只换这一组容器。

```bash
./publish_appx_web.sh      # HBuilderX 打学员网页包，并发布学员网页 + 学员接口
./publish_app.sh           # 网页包已有时，只发学员网页 + 学员接口
./publish_admin.sh         # 客户端后台 + 管理接口
./publish_ops.sh           # 运维后台
./publish_www.sh           # 官网
./publish_gateway.sh       # 入口
./publish_data.sh          # 数据库 + Redis（很少需要）
./publish_remote.sh        # 以上全部（首次 / 全量用这个）
```

第一次部署、或服务器容器全部处于停止状态时用 `./publish_remote.sh`（全量会按依赖拉起 db/redis 等）。分组脚本带 `--no-deps`，只重启点名的容器，不会启动没运行的 db/redis；如果只用分组脚本发布过，可能 API 因连不上数据库反复重启。学员接口或管理接口发布前，若库里已有用户表，会先做一份 `pg_dump`。网页包不存在时学员组会停住。首次启动学员接口仍要等词书初始化，可能 10–30 分钟。

可用环境变量覆盖目标（发布到其他服务器同理）：

```bash
REMOTE_HOST=192.168.31.42
REMOTE_USER=lixm
REMOTE_DIR=/home/lixm/zhiyu
SSH_PORT=22
# 例：发布学员端到另一台服务器
REMOTE_HOST=192.168.31.99 ./publish_app.sh
```

- `scp`/`ssh` 会提示输入密码，脚本不保存密码；配置 SSH key 后可免密（或先 `eval "$(ssh-agent -s)"; ssh-add ~/.ssh/<key>`）
- 分组脚本只上传这一组的镜像，并只重启对应容器。`./publish_remote.sh` 才上传全部镜像。不上传源码、`.env.prod`、图鉴和音频。TTS 仍为可选 profile，不随这次打包。
- 图鉴/音频根地址在服务器 `$REMOTE_DIR/config.json` 的 `assetBase`。首次发布会放默认文件；之后只改这个文件并刷新页面，不必重打网页镜像。
- 服务器上的 `.env.prod` 和数据库 volume 不会被覆盖。没有 `.env.prod` 时脚本会停下来。

## 架构

| 容器 | 说明 |
|------|------|
| `prod-zhiyu-gateway` | 入口。80 端口按域名转发，本身不存放页面 |
| `prod-zhiyu-web` | 学员 App 静态页，反代 `/api` 到学员接口。不对外映射端口 |
| `prod-zhiyu-api` | 学员接口。启动时迁移数据库并同步词书 |
| `prod-zhiyu-admin-api` | 管理接口（同一镜像的另一个进程）。登录、用户、知豆、机器状态。不跑词书同步 |
| `prod-zhiyu-admin-web` | 客户端后台。域名 `admin.muxizhiyu.cn`，也可走 `5280` |
| `prod-zhiyu-ops-web` | 运维后台。域名 `ops.muxizhiyu.cn`，也可走 `5281` |
| `prod-zhiyu-www` | 公司官网：首页、知语观己、定制开发。域名 `muxizhiyu.cn`、`www.muxizhiyu.cn`，也可走 `5282` |
| `prod-zhiyu-db` | PostgreSQL 16 |
| `prod-zhiyu-redis` | Redis |
| `prod-zhiyu-tts` | 可选语音合成，仅 `--profile tts`，不暴露公网 |

域名 `muxizhiyu.cn`：根域名和 `www` 是天津沐兮科技有限公司官网，`/zhiyu/` 是知语观己宣传页；`app` 学员 App，`admin` 客户端后台，`ops` 运维后台。用 IP 打开 80 端口时仍是学员 App；官网也可走 `http://IP:5282/`。`cdn` 图鉴在另一台机器。

### 测试 / 线上两套环境

| | 测试/本地 | 线上 |
|---|---|---|
| Compose | `docker-compose.test.yml` | `docker-compose.prod.yml` |
| Compose project | `zhiyu_test` | `zhiyu_prod` |
| 容器名 | `test-zhiyu-db` | `prod-zhiyu-{gateway,www,web,api,admin-api,admin-web,ops-web,db,redis,tts}` |
| 数据库容器端口 | `5433:5432`（`TEST_POSTGRES_PORT`） | 仅内网 `5432`，不映射宿主机 |
| 其他端口 | API `3005`、H5 `5173`（宿主机进程） | 入口 `80`（`HTTP_PORT`）；后台 `5280`/`5281`，官网 `5282`；API `3004`、Redis `6379` 仅内网 |
| 数据库 volume | 自动前缀 `zhiyu_test_postgres_data` | 显式固定为 `zhiyu_postgres_data` 等 |
| 启动入口 | `node scripts/dev.mjs start all` / `scripts/start-db.sh` | 开发机 `./publish_remote.sh` |

- `CONTAINER_PREFIX` 可覆盖容器前缀；`COMPOSE_PROJECT_NAME` 可覆盖 project name
- 线上 volume 用 `name:` 固定为 zhiyu_*；测试环境 volume 自动带 `zhiyu_test_` 前缀
- 线上容器名使用 `prod-` 前缀。数据卷名称固定，换发布方式不会清空数据库。
- 两套 YAML 现在使用不同的 project/network/volume，端口也不重叠，可以在同一台机器并存
- 测试环境不需要 Docker API/Web，API/H5 仍由 `scripts/dev.mjs` 在宿主机启动

## 常用命令

```bash
# 测试/本地
node scripts/dev.mjs start all
docker compose -f docker-compose.test.yml up -d postgres

# 线上日志
docker compose -f docker-compose.prod.yml logs -f

# 仅重启 API（改了 .env.prod 后）
docker compose -f docker-compose.prod.yml up -d --build api

# 停止
docker compose -f docker-compose.prod.yml down

# 停止并删除数据库（慎用）
docker compose -f docker-compose.prod.yml down -v
```

### 可选：本地 TTS sidecar

```bash
# CPU / Kokoro
docker compose -f docker-compose.prod.yml --env-file .env.prod \
  --profile tts up -d --build

# GPU / Qwen3（需要 NVIDIA 驱动 + nvidia-container-toolkit）
docker compose -f docker-compose.prod.yml -f docker-compose.tts-gpu.yml \
  --env-file .env.prod --profile tts up -d --build
```

启用时在 `.env.prod` 设置 `TTS_PROVIDER=local`、`TTS_SERVICE_URL=http://tts:8020`，
并在 API 容器重启后生效。模型缓存使用 `tts_models` volume（容器内 `/models`）。
CI 只发布 api/web 镜像，TTS 镜像由 `--build` 在服务器本地构建；不要给 tts 服务加
`ports`，它只需要在 `internal` 网络内被 API 访问。详见 [doc/tts-local.md](../doc/tts-local.md)。

## HTTPS

生产环境语音功能（麦克风）需要 HTTPS。API 容器不映射宿主机端口，外部经
`prod-zhiyu-gateway` 按域名进入。证书加在入口容器上，不要加到学员网页容器。
可在宿主机 Nginx/Caddy 前再加一层，或使用 certbot：

```bash
# 示例：宿主机 certbot + 反代到 8080，把 docker-compose 里 HTTP_PORT 改为 8080
sudo certbot --nginx -d your-domain.com
```

Nginx 已内置 gzip、静态资源长缓存、`index.html` no-cache 和基础安全头；
`/api/chat/stream` 单独关闭代理缓冲，其余 API 保持默认缓冲。

## 更新版本

在开发机执行：

```bash
cli publish web --project appx
./publish_remote.sh
```

## GitHub Actions 自动构建镜像（可选）

推送 `main` 分支后，`.github/workflows/docker.yml` 只构建并推送 API 镜像。
开发机先 `cli publish web --project appx`。只更新学员端用 `./publish_app.sh`；全部容器用 `./publish_remote.sh`。

服务器拉取预构建镜像（无需本地 build）：

```bash
# .env.prod 可选：IMAGE_TAG=latest 或 git commit sha
# 私有仓库需先 docker login ghcr.io
docker compose -f docker-compose.prod.yml --env-file .env.prod pull
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d
```

compose 里同时保留了 `build:` 与 `image:`：`up -d --build` 走本地构建，
`pull` 则只拉取 CI 产物、不会重新构建。镜像地址可用 `API_IMAGE` / `WEB_IMAGE` 覆盖；
本地发布默认是 `zhiyu-api:publish` / `zhiyu-web:publish`，CI 仍按 GitHub 仓库路径推 GHCR。
若服务器只允许使用预构建镜像，可把 compose 里的 `build:` 段删掉，避免误触发本地构建。

## 备份与恢复

发布前先备份数据库：

```bash
docker exec prod-zhiyu-db pg_dump -U study -d zhiyu -Fc > backup-$(date +%F).dump
```

恢复（会覆盖现有数据，先停 API）：

```bash
docker compose -f docker-compose.prod.yml stop api
cat backup-YYYY-MM-DD.dump | docker exec -i prod-zhiyu-db pg_restore -U study -d zhiyu --clean --if-exists
docker compose -f docker-compose.prod.yml start api
```

`api` 容器启动时会执行 `prisma migrate deploy`。涉及破坏性迁移时，先备份并在预发环境演练；多实例部署应把迁移拆成独立 job，避免并发迁移。

## 监控与告警

- `GET /health`：进程存活；`GET /ready`：数据库可用且启动同步完成。
- `GET /metrics`：Prometheus 文本格式（请求计数、延迟直方图、进程 uptime）。设置 `METRICS_TOKEN` 后需带 `Authorization: Bearer <token>` 或 `?token=`。
- Docker 日志已限制为 `json-file` 10MB × 3；长期审计请接集中日志。
- 建议告警：`/ready` 连续失败、5xx 比例、`http_request_duration_ms` P95、数据库连接数、磁盘空间。
- 当前没有内置 Sentry/APM；需要时通过环境变量接入，避免把 DSN 写入代码。
