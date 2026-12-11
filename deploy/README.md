# Docker 生产部署

> 词光图鉴（约 0.5GB）不入镜像，可单独部署到极空间/NAS 或 CDN，
> 见 [`deploy/atlas/README.md`](atlas/README.md)。

服务器**只需安装 Docker**，无需 Node.js / npm / git clone 后手动装依赖。

## 快速开始

```bash
# 1. 把项目放到服务器（git clone 或 scp 整个目录均可）
git clone https://github.com/lxm200806/study_assistant.git
cd study_assistant

# 2. 配置环境变量
cp .env.prod.example .env.prod
nano .env.prod   # 改密码、JWT、百炼 Key、讯飞 Key 等

# 3. 首次部署（构建在 Docker 内完成；后续发布用 ./release.sh）
chmod +x release.sh
SKIP_BACKUP=1 ./release.sh
```

浏览器访问：`http://服务器IP`（默认 80 端口）

> `DATABASE_URL` 必须显式填写，compose 不再用 `POSTGRES_PASSWORD` 拼接连接串。
> 密码含 `@ : / # ? &` 等字符时必须先 URL 编码（如 `p@ss` → `p%40ss`），
> 否则 Prisma 会把连接串解析错。

## 一键发布（推荐）

首次部署完成后，日常发布只需在服务器执行：

```bash
./release.sh
```

如果服务器上的项目是代码快照（没有 `.git`），用：

```bash
SKIP_GIT=1 ./release.sh
```

它会依次：备份数据库（`backups/`，默认保留最近 10 份）→ `git pull --ff-only` →
构建并重启容器 → 等待 API `/ready` 和 Web 健康检查通过。失败时打印容器状态与日志。

常用参数：

| 变量 | 说明 |
| --- | --- |
| `SKIP_GIT=1` | 代码已手动更新 / 当前目录不是 git 仓库 |
| `SKIP_BACKUP=1` | 跳过数据库备份 |
| `RELEASE_MODE=pull` | 拉 CI 预构建镜像而不是本地构建（需先 `docker login ghcr.io`） |
| `HEALTH_TIMEOUT=1800` | 等待 `/ready` 的秒数；首次部署词书初始化/重同步可能 20–30 分钟 |
| `BACKUP_KEEP=10` | 保留的备份份数 |

示例：

```bash
RELEASE_MODE=pull ./release.sh
SKIP_BACKUP=1 ./release.sh
# 服务器不能访问 GitHub 时：只用 CI 镜像发布
SKIP_GIT=1 RELEASE_MODE=pull ./release.sh
```

> 首次部署也可以直接用 `./release.sh`，但 `/ready` 需要等词书初始化（约 10–30 分钟，视服务器性能）才会通过。

## 本地打包上传（无 git 快照）

如果服务器上只有代码快照，没有 `.git`，可以在**本地仓库根目录**打包并上传：

```bash
./release_zip_scp.sh                     # 打包 + 上传 + 远程解压
RUN_RELEASE=1 ./release_zip_scp.sh       # 解压后继续执行 SKIP_GIT=1 ./release.sh
PACKAGE_ONLY=1 ./release_zip_scp.sh      # 只打包，不上传（包在 logs/）
```

脚本顶部/环境变量可配置：

```bash
REMOTE_HOST=192.168.31.42
REMOTE_USER=lixm
REMOTE_DIR=/home/lixm/study_assistant
REMOTE_TMP=/home/lixm
```

- `scp`/`ssh` 会提示输入密码，脚本不保存密码；配置 SSH key 后可免密。
- 上传包不包含 `.env.prod`、`server/.env`、`logs`、`node_modules`、`backups`；远程解压不会覆盖服务器上的 `.env.prod` 和数据库 volume。
- 解压会覆盖同名文件，但不会删除仓库中已删除的旧文件；需要严格同步时使用 git/rsync。
- 默认上传后删除本地和远程临时包；`KEEP_LOCAL_ARCHIVE=1` / `KEEP_REMOTE_ARCHIVE=1` 可保留。

## 架构

| 容器 | 说明 |
|------|------|
| `prod-study-assistant-web` | Nginx，托管 H5 静态页，反代 `/api` |
| `prod-study-assistant-api` | Express 后端，启动时自动 `prisma migrate deploy` |
| `prod-study-assistant-db` | PostgreSQL 16，数据持久化在 volume |
| `prod-study-assistant-tts` | 可选本地 TTS sidecar（Kokoro/Qwen3-TTS），仅 `--profile tts` 启动，不暴露公网 |

### 测试 / 线上两套环境

| | 测试/本地 | 线上 |
|---|---|---|
| Compose | `docker-compose.test.yml` | `docker-compose.prod.yml` |
| Compose project | `study_assistant_test` | `study_assistant_prod` |
| 容器名 | `test-study-assistant-db` | `prod-study-assistant-{db,redis,api,web,tts}` |
| 数据库容器端口 | `5433:5432`（`TEST_POSTGRES_PORT`） | 仅内网 `5432`，不映射宿主机 |
| 其他端口 | API `3005`、H5 `5173`（宿主机进程） | Web `80`（`HTTP_PORT`）；API `3004`、Redis `6379` 仅内网 |
| 数据库 volume | 自动前缀 `study_assistant_test_postgres_data` | 显式固定沿用现有 `study_assistant_postgres_data` 等 |
| 启动入口 | `node scripts/dev.mjs start all` / `scripts/start-db.sh` | `./release.sh` / `docker compose -f docker-compose.prod.yml ...` |

- `CONTAINER_PREFIX` 可覆盖容器前缀；`COMPOSE_PROJECT_NAME` 可覆盖 project name
- 线上 volume 用 `name:` 固定为旧名称，切换 project 时不会创建空库；测试环境 volume 自动带 `study_assistant_test_` 前缀
- 首次从旧版无前缀容器升级时，`release.sh` 会先备份，再移除旧容器（**保留数据卷**），然后启动 `prod-*` 新容器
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

生产环境语音功能（麦克风）需要 HTTPS。API 容器不再映射宿主机端口，外部只能经
`prod-study-assistant-web`（Nginx）访问，TLS 建议在这一层或宿主机反向代理上终止。
可在宿主机 Nginx/Caddy 前再加一层，或使用 certbot：

```bash
# 示例：宿主机 certbot + 反代到 8080，把 docker-compose 里 HTTP_PORT 改为 8080
sudo certbot --nginx -d your-domain.com
```

Nginx 已内置 gzip、静态资源长缓存、`index.html` no-cache 和基础安全头；
`/api/chat/stream` 单独关闭代理缓冲，其余 API 保持默认缓冲。

## 更新版本

推荐：

```bash
./release.sh
```

手动方式（不使用 release 脚本）：

```bash
git pull
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

## GitHub Actions 自动构建镜像（可选）

推送 `main` 分支后，`.github/workflows/docker.yml` 只构建并推送 API 镜像。
Web 镜像在装有 HBuilderX 的本机构建：先 `cli publish web --project appx`，产物在 `appx/unpackage/dist/build/web`，再 `docker build -f deploy/web/Dockerfile .`。`appx/manifest.json` 的 `appid` 为空时，这条 publish 会失败，目录不存在时 Docker 构建也会失败，不会回退到旧的 `src` 构建。

服务器拉取预构建镜像（无需本地 build）：

```bash
# .env.prod 可选：IMAGE_TAG=latest 或 git commit sha
# 私有仓库需先 docker login ghcr.io
docker compose -f docker-compose.prod.yml --env-file .env.prod pull
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d
```

compose 里同时保留了 `build:` 与 `image:`：`up -d --build` 走本地构建，
`pull` 则只拉取 CI 产物、不会重新构建。镜像地址可用 `API_IMAGE` / `WEB_IMAGE` 覆盖，默认是
`ghcr.io/lxm200806/study_assistant/{api,web}:${IMAGE_TAG:-latest}`。
若服务器只允许使用预构建镜像，可把 compose 里的 `build:` 段删掉，避免误触发本地构建。

## 备份与恢复

发布前先备份数据库：

```bash
docker exec prod-study-assistant-db pg_dump -U study -d study_assistant -Fc > backup-$(date +%F).dump
```

恢复（会覆盖现有数据，先停 API）：

```bash
docker compose -f docker-compose.prod.yml stop api
cat backup-YYYY-MM-DD.dump | docker exec -i prod-study-assistant-db pg_restore -U study -d study_assistant --clean --if-exists
docker compose -f docker-compose.prod.yml start api
```

`api` 容器启动时会执行 `prisma migrate deploy`。涉及破坏性迁移时，先备份并在预发环境演练；多实例部署应把迁移拆成独立 job，避免并发迁移。

## 监控与告警

- `GET /health`：进程存活；`GET /ready`：数据库可用且启动同步完成。
- `GET /metrics`：Prometheus 文本格式（请求计数、延迟直方图、进程 uptime）。设置 `METRICS_TOKEN` 后需带 `Authorization: Bearer <token>` 或 `?token=`。
- Docker 日志已限制为 `json-file` 10MB × 3；长期审计请接集中日志。
- 建议告警：`/ready` 连续失败、5xx 比例、`http_request_duration_ms` P95、数据库连接数、磁盘空间。
- 当前没有内置 Sentry/APM；需要时通过环境变量接入，避免把 DSN 写入代码。
