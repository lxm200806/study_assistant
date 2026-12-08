# 静态资源加载（图鉴 / 音频）

## 原则

- **小资源**（图标、键盘音效、必要 JSON）放 `src/static/`，随代码包分发。
- **大资源**（词光图鉴，4 档 WebP 约 0.5GB；词典/例句音频约 2GB）放
  `assets/atlas/`、`assets/audio/`，**不要**放 `src/static/`，否则会被打进微信小程序和 App 包。
- `assets/atlas/`、`assets/audio/` **不入 git、不进 dist、不进 Docker 镜像**：
  图鉴通过 `VITE_ASSET_BASE` 从 CDN/NAS 加载；音频由 `/api/tts` 命中后
  302 到 `TTS_ASSET_BASE_URL`，字节同样不经过应用服务器。
- 页面不要手写 `/static/...` 绝对路径，统一走 `src/platform/assets.ts`：
  - `assetUrl(path)`：按平台和 `VITE_ASSET_BASE` 解析资源 URL
  - `tryAssetUrl(path)`：解析失败返回 `null`，用于图鉴占位降级
  - `loadJsonAsset(path)`：H5 用 `fetch`，小程序/App 用 `uni.request`

## 平台策略

| 资源 | H5 / PC | 微信小程序 | App |
|------|---------|------------|-----|
| 图鉴缩略图 | H5 dev 由 Vite 中间件从 `assets/atlas` 提供 `/static/atlas/*`；H5 build 拷到 `dist/build/h5/static/atlas` | 不打包；通过 `VITE_ASSET_BASE` 从 CDN/OSS 加载（按需选 64/128/256/512 档） | 同小程序；后续可做本地缓存 |
| `word-to-id.json` | 同源 `fetch` 或 CDN | `uni.request`（需配置 request 合法域名） | `uni.request` |
| 键盘音效 | 本地 `src/static/sound` + `Audio` 池 | 本地 `src/static/sound` + `uni.createInnerAudioContext` 池 | 同小程序 |
| 单词音频 | APPX 读 NAS 的 `profiles.json` + `<profile>/word-index.json`，命中后直连 NAS；未命中才走 `/api/tts` | 同左 + `innerAudioContext`（需配置合法域名） | 同左 + `innerAudioContext` |
| 例句音频 | APPX 按文本哈希加载 `<profile>/examples-index/bucket-XX.json`，命中后直连 NAS；未命中走 `/api/tts`（再没有则 404 不播放，不再实时合成） | 同左 | 同左 |
| AI 流式聊天 | fetch SSE | `uni.request` chunked | 降级到 `/chat/send` |

## 环境变量

| 变量 | 说明 |
|------|------|
| `VITE_API_BASE` | API 根地址。H5 默认同源 `/api`；小程序/App 必须配置 |
| `VITE_ASSET_BASE` | 大资源 CDN/OSS 根地址，例如 `https://cdn.example.com/study`。小程序/App/生产 H5 必须配置 |
| `TTS_ASSET_BASE_URL` | **服务端**变量（不是 Vite）：音频静态根地址，例如 `http://192.168.31.184:18090/static/audio`。设置后 `/api/tts` 命中资产返回 302；不设置则 API 直接流式返回 |
| `ATLAS_COPY_TO_H5` | 本地离线构建开关：设为 `1` 且未配置 `VITE_ASSET_BASE` 时，H5 构建把 `assets/atlas` 拷到 `dist/build/h5/static/atlas`；默认不拷贝 |

Vite 只把 `VITE_*` 变量注入客户端。示例（不要提交真实密钥；这些变量本身是公开的）：

```env
VITE_API_BASE=https://api.example.com/api
VITE_ASSET_BASE=https://cdn.example.com/study
```

建议放在 `.env.production` / `.env.local`，再执行对应构建。CDN 目录需要与 H5 同构：

```text
<VITE_ASSET_BASE>/static/atlas/word-to-id.json
<VITE_ASSET_BASE>/static/atlas/<64|128|256|512>/<id>.webp
```

H5 如果跨域 `fetch` 索引 JSON，CDN 需要返回 CORS 头；图片不需要。H5 优先同源部署，跨域仅在小程序/App 必须时使用。

如果暂时没有独立 CDN，也可以直接把生产 H5 的 Nginx 当资源服务器：

1. H5 构建时设置 `VITE_ASSET_BASE=https://你的域名`，并把 `assets/atlas` 上传到该域名的 `static/atlas/` 下（沿用 4 档目录结构）。
2. 小程序/App 同样设置 `VITE_ASSET_BASE=https://你的域名`。
3. 在微信后台配置该域名的 request/downloadFile 合法域名，并确保 HTTPS 可用。

### 没有 HTTPS / 只有端口转发时

- **不需要给图鉴单独开端口**：优先复用 H5/API 的对外端口，让 `/static/atlas` 和 `/api` 走同一个域名。
- 外部服务器如果是公网 IP，只需放行该端口；如果在 NAT 后面，才需要把公网端口转发到内网服务。端口转发是网络层配置，不影响前端构建。
- H5 页面和资源必须同为 HTTP 或 HTTPS（HTTPS 页面加载 HTTP 资源会被浏览器拦截）；App 调试阶段可以用 HTTP，正式发版建议上 HTTPS。
- H5 的录音/语音识别依赖 secure context，生产环境最终仍需要 HTTPS（或 localhost 调试）。
- 同一 Wi-Fi 下调试 App 不需要域名或端口转发，直接使用局域网 IP：

```bash
# 先启动 API + H5 dev server（图鉴由 H5 dev server 提供）
node scripts/dev.mjs start all

# 自动检测 LAN IP，注入 API/assets 地址后构建 App
npm run build:app:lan

# 或边改边调（uni-app 的 app watch 构建）
npm run dev:app:lan
```

脚本会排除虚拟网卡，优先选择 `192.168.*` 地址；如果检测到多个地址，可用 `LAN_IP=192.168.x.x` 覆盖。手机和电脑需在同一 Wi-Fi，Windows 防火墙需放行 `3005` 和 `5173` 端口。

## H5 / PC

- 源码：`assets/atlas/`（`64|128|256|512/*.webp` + `word-to-id.json`），11,548 个词 × 4 档。
- 档位选择：`src/utils/wordAtlas.ts` 的 `pickAtlasSize(cssPx)` 按「CSS 宽度 × DPR」取最近档位；认读大图用 512，列表/图标可用 64/128。
- 索引重建：图片增删后运行 `node scripts/build-atlas-index.mjs` 重新生成 `word-to-id.json`（会校验 4 档文件集合一致）。
- 开发：`vite.config.ts` 中的 `atlasAssetsPlugin` 把 `/static/atlas/*` 映射到 `assets/atlas`，不需要额外启动静态服务器。
- 构建：默认**不拷贝**图鉴；设置 `VITE_ASSET_BASE` 后 H5 从 CDN/OSS 加载。确需自包含产物时执行 `ATLAS_COPY_TO_H5=1 npm run build:h5`，插件会把 `assets/atlas` 拷到 `dist/build/h5/static/atlas`。
- Docker：`deploy/web/Dockerfile` 不再 COPY `assets`；构建参数 `VITE_ASSET_BASE` 由 `docker-compose.prod.yml` 的 `build.args` 传入（读取 `.env.prod`）。
- `.gitignore` / `.dockerignore` 均已排除 `assets/atlas/`，避免 0.5GB 图鉴进入仓库或镜像。

## 自托管到 NAS（极空间 / Docker）

`deploy/atlas/` 提供了可直接使用的模板（同一个 Nginx 容器同时服务图鉴和音频）：

- `compose.yaml` + `nginx.conf`：Nginx 只读分发 `/static/atlas/` 和 `/static/audio/`，
  默认宿主机 `8090` 端口，图片/音频缓存 7 天、索引 10 分钟
- `compose.https.yaml` + `Caddyfile.example`：需要 HTTPS（小程序正式版）时用 Caddy 自动申请证书
- `README.md`：上传（SMB / tar）、端口转发、验证、前端指向的完整步骤

目录约定：把 `assets/atlas` 挂到 `/srv/static/atlas`、`assets/audio` 挂到
`/srv/static/audio`。`VITE_ASSET_BASE` 填 NAS 的对外地址（如
`http://<公网IP>:18080`），服务端 `TTS_ASSET_BASE_URL` 填
`http://<公网IP>:18080/static/audio`。两个目录都已在 `.gitignore` 中排除。

## 微信小程序

- `build:mp-weixin` 不会包含 `assets/`；`src/static` 中只保留图标、键盘音效等小文件。
- 未配置 `VITE_ASSET_BASE` 时构建会打印警告，图鉴索引加载失败后自动降级为占位符，不会阻塞页面。
- 需要在微信公众平台配置：
  - **request 合法域名**：`uni.request` 拉取 `word-to-id.json`
  - **downloadFile 合法域名**：如果后续使用 `uni.downloadFile` 做缓存
  - CDN 必须是 HTTPS
- 包体门禁：

```bash
npm run build:mp-weixin
npm run check:mp-size
```

默认限制：主包 2MB、整包 20MB。可用 `MP_PACKAGE_LIMIT_MB` / `MP_TOTAL_PACKAGE_LIMIT_MB` 覆盖。脚本会读取 `app.json` 的 `subPackages`，主包统计会自动排除分包目录。CI 已在 `Build MP-Weixin` 后执行该检查。

## App

- 与小程序一样，图鉴走 `VITE_ASSET_BASE`；构建时未配置会 warning。
- 键盘音效在 `src/typing-engine/sounds.ts` 中已按平台分派：H5 用 `Audio` 池，App/小程序用 `uni.createInnerAudioContext` 池。
- 后续可在 App 侧用 `uni.downloadFile` / `plus.io` 做图鉴与 TTS 本地缓存；当前先保证包体和加载路径正确。

## 新增资源时的检查清单

1. 小于约 300KB 且每个用户必用 → 放 `src/static/`。
2. 体积大或可按需加载 → 放 `assets/<name>/`，并确认：
   - H5 是否需要本地拷贝（扩展 `vite.config.ts` 的插件）
   - 小程序/App 的 CDN 路径是否通过 `VITE_ASSET_BASE` 可达
   - 是否需要在微信后台配置合法域名
3. 页面引用统一走 `assetUrl()` / `loadJsonAsset()`，不要直接拼平台路径。
4. 提交前运行 `npm run check:mp-size`（构建 mp-weixin 后）。
