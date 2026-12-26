# 静态资源加载（图鉴 / 音频）

## 原则

- **小资源**（logo、键盘音效、本地自然拼读音频）放 `appx/static/`，随代码包分发。
- **大资源**（词光图鉴 4 档 WebP；词典/例句音频）**不入库、不进镜像**：位于外部静态根（当前 COS），由 `appx/config/env.ts` 的资源根地址加载。`assets/atlas/`、`assets/audio/`、`assets/audio_new/` 已在 `.gitignore` / `.dockerignore` 中排除。
- 页面不要手写绝对路径，统一走 `appx/platform/assets.ts`：
  - `assetUrl(path)`：按 `getAssetBaseUrl()` 解析资源 URL
  - `tryAssetUrl(path)`：解析失败返回 `null`，用于图鉴占位降级
  - `loadJsonAsset(path)`：按平台加载 JSON（H5 `fetch`，其他环境 `uni.request`）

## 配置与覆盖优先级

`appx/config/env.ts` 提供：

- `LAN_API_BASE` / `LAN_ASSET_BASE`：内置默认（`LAN_ASSET_BASE` 当前是 COS 上的 `/zhiyu` 前缀）。
- `AUDIO_ROOT`：音频目录根（相对 `<assetBase>/audio/`，当前 `us-female`）。
- `DEV_USE_LOCAL_ASSET_SERVER`：本地 H5 开发（8088）时是否改走本机 5174 资源服务；默认 `false` 直接访问 COS。

运行时覆盖顺序（资源根 `getAssetBaseUrl()`）：本地存储 `appxAssetBase` → 同源 `/config.json` 的 `assetBase`（`loadRuntimeConfig()`）→ 内置默认。因此发布后只改服务器 `$REMOTE_DIR/config.json` 即可切换资源根，不必重打网页包：

```json
{ "assetBase": "https://zhiyuguanji-1558810284.cos.ap-beijing.myqcloud.com/zhiyu", "audioRoot": "us-female" }
```

API 根 `getApiBaseUrl()` 同理：本地存储 `appxApiBase` → 内置默认；H5 固定走同源 `/api`（开发由 HBuilderX 代理、生产由 Nginx 反代），微信小程序默认 `https://app.muxizhiyu.cn/api`（可用本地存储 `appxApiBase` 覆盖）。

## 平台策略

| 资源 | H5 / PC | 微信小程序 |
|------|---------|------------|
| 图鉴缩略图 | `<assetBase>/atlas/<64\|128\|256\|512>/<id>.webp`，索引 `<assetBase>/atlas/word-to-id.json` | 同左（需在微信后台配置 downloadFile 合法域名，HTTPS） |
| 键盘音效 | 本地 `appx/static/sound` | 本地 `appx/static/sound` + `uni.createInnerAudioContext` |
| 单词音频 | APPX 读 `<assetBase>/audio/<AUDIO_ROOT>/profiles.json` + `<profile>/word-index.json`（`appx/platform/audioAssets.ts`），命中直连静态资源；未命中回退 `/api/tts` | 同左 |
| 例句音频 | APPX 按清洗文本哈希加载 `<profile>/examples-index/<哈希桶>.json`，命中直连静态资源；未命中回退 `/api/tts`（再没有则 404，不播放） | 同左 |
| AI 流式聊天 | fetch SSE（`appx/platform/stream.ts`） | `uni.request` chunked，失败降级 `/chat/send` |

- 图鉴档位选择在 `appx/utils/wordAtlas.ts`（按「CSS 宽度 × DPR」取最近档位）。
- 图片增删后重建索引：`npm run atlas:index`（`scripts/content/build-atlas-index.mjs`，校验 4 档文件集合一致并写 `word-to-id.json`；`heteronyms.json` 里配置了 `atlasId` 的异形词会写别名键）。
- 本地开发若要用仓库内 `assets/` 目录而不是 COS：把 `appx/config/env.ts` 的 `DEV_USE_LOCAL_ASSET_SERVER` 设为 `true`，并运行 `npm run appx:assets`（`scripts/dev/appx-assets.mjs`，默认 5174，提供 `/atlas/*`、`/static/atlas/*`、`/audio/<目录>/*`）。

## 音频资产

- 目录：`assets/audio/<profile>/`（`words/`、`examples/`、`word-index.json`、`examples-index/`、`manifest.json`）。
- 生成：`cd server && npm run tts:assets -- [--dry-run|--kind words|examples|all|--limit N|--profile <id>]`；详见 [audio-assets.md](audio-assets.md)。
- 服务端 `/api/tts` 只读预渲染资产：设置 `TTS_ASSET_BASE_URL` 时命中返回 302 到静态根，未配置时本地流式返回，未命中 404。`TTS_ASSET_DIR` 默认 `assets/audio`（生产容器 `audio_assets` 卷挂到 `/app/data/audio`）。

## 微信小程序

- 需要在微信公众平台配置合法域名：图鉴/音频/资源 JSON 走 **downloadFile / request 合法域名**，API 走 **request 合法域名**；均需 HTTPS。
- 未配置资源根或索引加载失败时，图鉴自动降级为占位符，不阻塞页面。
- 自然拼读本地音频（`appx/static/phonics/`）由本地生成、gitignored，不随仓库分发。

## 新增资源时的检查清单

1. 很小且每个用户必用 → 放 `appx/static/`。
2. 体积大或可按需加载 → 放到静态根（COS / 本地 `assets/<name>/`），确认：
   - 路径在 `assetBase` 下可访问且 HTTPS 证书有效
   - 是否需要在微信后台配置合法域名
   - 是否需要重建索引（`npm run atlas:index`）
3. 页面引用统一走 `assetUrl()` / `loadJsonAsset()`，不要直接拼平台路径。
