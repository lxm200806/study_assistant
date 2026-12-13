# Docker 生产部署

> 词光图鉴（约 0.5GB）不入镜像，可单独部署到极空间/NAS 或 CDN，
> 见 [`deploy/atlas/README.md`](atlas/README.md)。

服务器**只需安装 Docker**，无需 Node.js / npm / git clone 后手动装依赖。

## 快速开始

```bash
# 1. 服务器只放环境文件（已有则不要覆盖）
#    mkdir -p /home/lixm/study_assistant
#    cp .env.prod.example /home/lixm/study_assistant/.env.prod

# 2. 开发机打网页包并发布镜像
cli publish web --project appx
./publish_remote.sh
```

浏览器访问：`http://服务器IP`（默认 80 端口）

> `DATABASE_URL` 必须显式填写，compose 不再用 `POSTGRES_PASSWORD` 拼接连接串。
> 密码含 `@ : / # ? &` 等字符时必须先 URL 编码（如 `p@ss` → `p%40ss`），
> 否则 Prisma 会把连接串解析错。

## 发布

只在开发机执行 `./publish_remote.sh`。它会在本机打出 API 镜像和网页镜像，传到服务器后 `docker load` 并启动。服务器不拉代码、不编译。

```bash
cli publish web --project appx
./publish_remote.sh
```

数据库容器已在运行时，脚本会先在服务器上做一份 `pg_dump`。网页包不存在时脚本会停住。首次启动 API 仍要等词书初始化，可能 10–30 分钟。

可用环境变量覆盖目标：

```bash
REMOTE_HOST=192.168.31.42
REMOTE_USER=lixm
REMOTE_DIR=/home/lixm/study_assistant
SSH_PORT=22
```

- `scp`/`ssh` 会提示输入密码，脚本不保存密码；配置 SSH key 后可免密。
- 上传的是 API 镜像、网页镜像和 `docker-compose.prod.yml`。不上传源码、`.env.prod`、图鉴和音频。
- 服务器上的 `.env.prod` 和数据库 volume 不会被覆盖。没有 `.env.prod` 时脚本会停下来。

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
| 启动入口 | `node scripts/dev.mjs start all` / `scripts/start-db.sh` | 开发机 `./publish_remote.sh` |

- `CONTAINER_PREFIX` 可覆盖容器前缀；`COMPOSE_PROJECT_NAME` 可覆盖 project name
- 线上 volume 用 `name:` 固定为旧名称，切换 project 时不会创建空库；测试环境 volume 自动带 `study_assistant_test_` 前缀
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

在开发机执行：

```bash
cli publish web --project appx
./publish_remote.sh
```

## GitHub Actions 自动构建镜像（可选）

推送 `main` 分支后，`.github/workflows/docker.yml` 只构建并推送 API 镜像。
开发机先 `cli publish web --project appx`，再 `./publish_remote.sh`。脚本在本机打出 API 镜像和网页镜像，传到服务器后只加载并启动。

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
