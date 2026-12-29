# Docker 生产部署

> 词光图鉴（约 0.5GB）和音频资产不入镜像，由前端 `assetBase`（当前 COS）加载；
> 见 [`doc/asset-loading.md`](../doc/asset-loading.md)。

服务器**只需安装 Docker**，无需 Node.js / npm / git clone 后手动装依赖。

## 快速开始

```bash
# 1. 服务器只放环境文件（已有则不要覆盖）
#    mkdir -p /opt/zhiyuguanji
#    cp .env.prod.example /opt/zhiyuguanji/.env.prod

# 2. 开发机打网页包并发布镜像
cli publish web --project appx
./scripts/release/publish_all.sh
```

浏览器访问：`https://app.muxizhiyu.cn`（学员端）、`https://www.muxizhiyu.cn`（官网）；入口容器 `gateway`（Caddy）监听宿主机 `80/443` 并自动申请 HTTPS 证书。直连端口仍可用：学员端 `:8088`、官网 `:8089`、客户端后台 `:5081`、运维后台 `:5082`（仅内网），端口由服务器 `.env.prod` 的 `WEB_HTTP_PORT` / `WWW_HTTP_PORT` / `ADMIN_HTTP_PORT` / `OPS_HTTP_PORT` 控制。

> `DATABASE_URL` 必须显式填写，compose 不再用 `POSTGRES_PASSWORD` 拼接连接串。
> 密码含 `@ : / # ? &` 等字符时必须先 URL 编码（如 `p@ss` → `p%40ss`），
> 否则 Prisma 会把连接串解析错。

## 静态资源（图鉴 / 音频）

图鉴和音频资产不进镜像、也不放在服务器上，由客户端直接按资源根地址加载：

- 前端资源根：`appx/config/env.ts` 的默认 `LAN_ASSET_BASE`（当前 COS），部署后可改服务器 `$REMOTE_DIR/config.json` 的 `assetBase` / `audioRoot` 覆盖，不必重打网页镜像。
- 服务端回退：`/api/tts` 只读预渲染资产；设置 `TTS_ASSET_BASE_URL` 后命中返回 302 到静态根，未命中 404。`audio_assets` 卷（`/app/data/audio`）是本地资产目录。
- 本地开发如需自建资源目录，可把 `assets/atlas`、`assets/audio` 放回仓库根，并用 `npm run appx:assets`（5174）提供；索引重建用 `npm run atlas:index`。

## 发布

在开发机执行，服务器不拉代码、不编译、不访问外网拉镜像。分组发布只换这一组容器。

```bash
./scripts/release/publish_app_web.sh      # HBuilderX 打学员网页包，并发布学员网页 + 学员接口
./scripts/release/publish_app_web_nobuild.sh           # 网页包已有时，只发学员网页 + 学员接口
./scripts/release/publish_admin.sh         # 客户端后台 + 管理接口
./scripts/release/publish_ops.sh           # 运维后台
./scripts/release/publish_www.sh           # 官网
./scripts/release/publish_gateway.sh       # 入口
./scripts/release/publish_bot.sh           # 学习机器人（200 个测试账号定时学习）
./scripts/release/publish_data.sh          # 数据库 + Redis（很少需要）
./scripts/release/publish_all.sh        # 以上全部（首次 / 全量用这个）
```

每个脚本默认依次执行三个阶段：**打包 → 上传 → 运行**。可以用 `--stage` 只执行其中一个（例如服务器 Docker 权限修好后，只需重新运行）：

```bash
./scripts/release/publish_app_web_nobuild.sh --stage build     # 只打包：构建镜像 → logs/zhiyu-publish.tar
./scripts/release/publish_app_web_nobuild.sh --stage upload    # 只上传：镜像 tar + docker-compose.prod.yml + config.json
./scripts/release/publish_app_web_nobuild.sh --stage deploy    # 只运行：服务器上 docker load + compose up + 健康检查
```

同一组服务请用同一个脚本依次执行各阶段（`upload` / `deploy` 会校验 `logs/zhiyu-publish.meta` 与当前脚本的服务列表是否一致）。本地打包产物固定为 `logs/zhiyu-publish.tar`，上传后保留以便重复上传；服务器端镜像包在 `/tmp/zhiyu-publish.tar`，部署成功后才删除。`publish_app_web.sh` 也支持 `--stage`（`upload` / `deploy` 会跳过 HBuilderX 构建）；`<脚本> --help` 可查看阶段说明。

第一次部署、或服务器容器全部处于停止状态时用 `./scripts/release/publish_all.sh`（全量会按依赖拉起 db/redis 等）。分组脚本带 `--no-deps`，只重启点名的容器，不会启动没运行的 db/redis；如果只用分组脚本发布过，可能 API 因连不上数据库反复重启。学员接口或管理接口发布前，若库里已有用户表，会先做一份 `pg_dump`。网页包不存在时学员组会停住。首次启动学员接口仍要等词书初始化，可能 10–30 分钟。

运行发布脚本时会依次提示输入「远程主机 / SSH 用户名 / 远程目录」，直接回车使用默认值：

```bash
远程主机 [tx.muxizhiyu.cn]:
SSH 用户名 [zhiyu]:
远程目录 [/opt/zhiyuguanji]:
```

也可以提前用环境变量（或 `publish_app_web.sh` 的 `--host` / `--user` / `--dir` / `--ssh-port`）指定，指定后该项不再提示：

```bash
REMOTE_HOST=tx.muxizhiyu.cn
REMOTE_USER=zhiyu
REMOTE_DIR=/opt/zhiyuguanji
SSH_PORT=22
# 例：发布学员端到另一台服务器
REMOTE_HOST=192.168.31.99 ./scripts/release/publish_app_web_nobuild.sh
```

- 每次发布只建立一次 SSH 连接（上传和运行在同一条连接里完成，文件通过 tar 流传输），密码只需输入一次；脚本不保存密码，配置 SSH key 后可完全免密（或先 `eval "$(ssh-agent -s)"; ssh-add ~/.ssh/<key>`）
- 分组脚本只上传这一组的镜像，并只重启对应容器。`./scripts/release/publish_all.sh` 才上传全部镜像。不上传源码、`.env.prod`、图鉴和音频。
- 图鉴/音频根地址在服务器 `$REMOTE_DIR/config.json` 的 `assetBase`。首次发布会放默认文件；之后只改这个文件并刷新页面，不必重打网页镜像。
- 服务器上的 `.env.prod` 和数据库 volume 不会被覆盖。没有 `.env.prod` 时脚本会停下来。

## 架构

| 容器 | 说明 |
|------|------|
| `prod-zhiyu-gateway` | 入口（Caddy）：宿主机 `80/443`，自动申请 HTTPS 证书；`app.muxizhiyu.cn` → 学员端，`www.muxizhiyu.cn` / `muxizhiyu.cn` → 官网，`admin.muxizhiyu.cn` → 客户端后台；`/MP_verify_*.txt` 从 `/opt/zhiyuguanji/wechat-verify/` 返回 |
| `prod-zhiyu-web` | 学员端静态页，反代 `/api` 到学员接口。宿主机 `8088`（直连备用） |
| `prod-zhiyu-api` | 学员接口。启动时迁移数据库并同步词书 |
| `prod-zhiyu-admin-api` | 管理接口（与学员接口同一份 `server/Dockerfile`，独立镜像名 `zhiyu-admin-api` / 独立进程）。登录、用户、知豆、机器状态。不跑词书同步 |
| `prod-zhiyu-admin-web` | 客户端后台。宿主机 `5081`（仅内网） |
| `prod-zhiyu-ops-web` | 运维后台。宿主机 `5082`（仅内网） |
| `prod-zhiyu-www` | 公司官网：首页、知语观己、定制开发。宿主机 `8089`（直连备用） |
| `prod-zhiyu-db` | PostgreSQL 16 |
| `prod-zhiyu-redis` | Redis |
| `prod-zhiyu-bot` | 学习机器人（`bot/`）：200 个测试学生账号按天定时学习，只走内网访问 `api:3004`，状态存在 `zhiyu_bot_data` 卷；admin 后台「学习机器人」页可查看状态并控制（`.env.prod` 配 `BOT_CONTROL_TOKEN` 后重建 api / admin-api / bot 生效） |

域名访问通过 `gateway` 容器：它监听 `80/443`（`.env.prod` 可用 `HTTP_PORT`/`HTTPS_PORT` 覆盖），自动申请证书并按 Host 转发到内网 `web:80` / `www:80`。使用域名访问时，安全组/防火墙对外需放开 `80`、`443`；直连端口 `8088`、`8089` 可按需保留或关闭，`5081`/`5082` 只对内网放开。首次启动或 DNS/80/443 未通时 Caddy 申请证书会失败并重试，日志见 `docker logs prod-zhiyu-gateway`。`cdn` 图鉴在另一台机器。

### 测试 / 线上两套环境

| | 测试/本地 | 线上 |
|---|---|---|
| Compose | `docker-compose.test.yml` | `docker-compose.prod.yml` |
| Compose project | `zhiyu_test` | `zhiyu_prod` |
| 容器名 | `test-zhiyu-db` | `prod-zhiyu-{gateway,www,web,api,admin-api,admin-web,ops-web,bot,db,redis}` |
| 数据库容器端口 | `5433:5432`（`TEST_POSTGRES_PORT`） | 仅内网 `5432`，不映射宿主机 |
| 其他端口 | API `3005`、APPX Web `8088`、管理后台 `5081`、运维后台 `5082`（宿主机进程） | 入口 `80`/`443`（域名 HTTPS）；直连备用 `8088`、`8089`；后台 `5081`/`5082`（仅内网）；API `3004`、Redis `6379` 仅内网 |
| 数据库 volume | 自动前缀 `zhiyu_test_postgres_data` | 显式固定为 `zhiyu_postgres_data`、`zhiyu_caddy_data` 等 |
| 启动入口 | `node scripts/dev/dev.mjs start all` / `scripts/db/start-db.sh` | 开发机 `./scripts/release/publish_all.sh` |

- `CONTAINER_PREFIX` 可覆盖容器前缀；`COMPOSE_PROJECT_NAME` 可覆盖 project name
- 线上 volume 用 `name:` 固定为 zhiyu_*；测试环境 volume 自动带 `zhiyu_test_` 前缀
- 线上容器名使用 `prod-` 前缀。数据卷名称固定，换发布方式不会清空数据库。
- 两套 YAML 现在使用不同的 project/network/volume，端口也不重叠，可以在同一台机器并存
- 测试环境不需要 Docker API/Web，API 和 APPX Web 仍由 `scripts/dev/dev.mjs` 在宿主机启动

## 常用命令

```bash
# 测试/本地
node scripts/dev/dev.mjs start all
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

## HTTPS

生产环境语音功能（麦克风）、网页版微信登录与微信支付都需要 HTTPS。`gateway` 容器内置 Caddy（`deploy/gateway/Caddyfile`），发布 `./scripts/release/publish_gateway.sh` 后自动：

- 监听宿主机 `80/443`（`.env.prod` 可用 `HTTP_PORT`/`HTTPS_PORT` 覆盖），80 自动跳转 443；
- 通过 Let's Encrypt / ZeroSSL 自动申请并续期 `app.muxizhiyu.cn`、`www.muxizhiyu.cn`、`muxizhiyu.cn`、`admin.muxizhiyu.cn` 证书，证书存在 `zhiyu_caddy_data` 卷；
- `app.muxizhiyu.cn` 反代 `web:80`（含 `/api/` 与 SSE `/api/chat/stream`），`www.muxizhiyu.cn` / `muxizhiyu.cn` 反代 `www:80`，`admin.muxizhiyu.cn` 反代 `admin-web:80`（含 `/api/`）。

前提：DNS 已解析到服务器，且安全组/防火墙放行 TCP `80`、`443`；服务器需能访问 Let's Encrypt（`https://acme-v02.api.letsencrypt.org`）。

要点：
- 服务器 `.env.prod` 的 `WECHAT_OAUTH_APP_URL`、`WECHAT_PAY_H5_APP_URL`、`WECHAT_PAY_H5_REDIRECT_URL`、`WECHAT_PAY_NOTIFY_URL` 用 `https://<域名>`。
- 回调路径 `/api/auth/wechat/callback`、`/api/billing/wechat/notify` 与服务号消息回调 `/api/wechat/oa/webhook` 已走现有 `/api/` 反代，无需额外规则。
- 微信平台要求的域名校验文件（如公众号网页授权域名的 `MP_verify_xxxx.txt`）有两种放置方式：
  1. **gateway 直接返回（推荐，新增校验文件无需重打镜像）**：把文件放到服务器 `/opt/zhiyuguanji/wechat-verify/`（compose 挂载为容器内 `/var/www/wechat-verify/`），`https://app.muxizhiyu.cn/MP_verify_xxxx.txt` 可直接访问；
  2. **随学员网页镜像发布**：把文件放入 `deploy/web/verify/` 后重新发布 web 镜像（Dockerfile 会复制到网页根目录，容器内 Nginx 以 `text/plain` 直接返回，不会落到 SPA）。
- 如不想使用 gateway 的 80/443，仍可用宿主机 Nginx/Caddy 示例：`deploy/host/nginx-app.conf.example`、`deploy/host/Caddyfile.example`。
- 学员网页容器 Nginx 已内置 gzip、静态资源长缓存、`index.html` no-cache 和基础安全头；
  `/api/chat/stream` 单独关闭代理缓冲，其余 API 保持默认缓冲。

## 更新版本

在开发机执行：

```bash
cli publish web --project appx
./scripts/release/publish_all.sh
```

## GitHub Actions 自动构建镜像（可选）

推送 `main` 分支后，`.github/workflows/docker.yml` 只构建并推送 API 镜像。
开发机先 `cli publish web --project appx`。只更新学员端用 `./scripts/release/publish_app_web_nobuild.sh`；全部容器用 `./scripts/release/publish_all.sh`。

服务器拉取预构建镜像（无需本地 build）：

```bash
# .env.prod 可选：IMAGE_TAG=latest 或 git commit sha
# 私有仓库需先 docker login ghcr.io
docker compose -f docker-compose.prod.yml --env-file .env.prod pull
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d
```

compose 里同时保留了 `build:` 与 `image:`：`up -d --build` 走本地构建，
`pull` 则只拉取 CI 产物、不会重新构建。镜像地址可用 `API_IMAGE` / `ADMIN_API_IMAGE` / `WEB_IMAGE` 覆盖；
本地发布默认是 `zhiyu-api:<版本>`（学员接口）、`zhiyu-admin-api:<版本>`（管理接口）、`zhiyu-web:publish`，其中 API 版本格式为 `YYYYMMDD-HHMMSS-<git短SHA>`（提交时间 + 提交号），若 `server/` 有未提交改动则追加 `-dirty`；也可用环境变量 `BUILD_VERSION`、`API_TAG`、`ADMIN_API_TAG` 覆盖。学员接口与管理接口用同一份源码/同一提交发布时标签后缀完全相同（例如 `zhiyu-api:20261227-012512-c963a7c4` 与 `zhiyu-admin-api:20261227-012512-c963a7c4`）；哪个容器时间前缀更小，就是旧版本。`publish_admin.sh` 只更新 `zhiyu-admin-api:<版本>`，不会覆盖学员接口的镜像标签。CI 仍按 GitHub 仓库路径推 GHCR。
用 CI 镜像部署时，请把 `ADMIN_API_IMAGE` 也设为对应的 GHCR 地址（或单独推送 `zhiyu-admin-api` 镜像）。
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

单词打分规则改动后，`api` 容器就绪后会自动在后台回填一次历史分数，不需要手工执行命令；进度看 `docker logs` 里的 `[word-score]`。

## 监控与告警

- `GET /health`：进程存活；`GET /ready`：数据库可用且启动同步完成。
- `GET /metrics`：Prometheus 文本格式（请求计数、延迟直方图、进程 uptime）。设置 `METRICS_TOKEN` 后需带 `Authorization: Bearer <token>` 或 `?token=`。
- Docker 日志已限制为 `json-file` 10MB × 3；长期审计请接集中日志。
- 建议告警：`/ready` 连续失败、5xx 比例、`http_request_duration_ms` P95、数据库连接数、磁盘空间。
- 当前没有内置 Sentry/APM；需要时通过环境变量接入，避免把 DSN 写入代码。
