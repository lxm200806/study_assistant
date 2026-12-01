# 本地 TTS（Kokoro-82M / Qwen3-TTS）

## 范围

`tts-service/` 是一个可选的 Python FastAPI sidecar，提供本地语音合成：

| 模型 | 用途 | 硬件 | 许可 |
|---|---|---|---|
| **Kokoro-82M** | 默认本地英文音色，CPU 可跑 | 2–4 核 CPU，约 300MB 权重 | Apache 2.0 |
| **Qwen3-TTS**（0.6B/1.7B CustomVoice） | 更高音质、中英统一音色 | NVIDIA GPU，1.7B 约 6–8GB 显存 | Apache 2.0 |

Node API 默认仍使用 `edge`（Edge TTS + 有道/HaiCi）；设置 `TTS_PROVIDER=local` 后，`/api/tts` 改为调用 sidecar。前端接口、鉴权、限流、缓存目录都不变。

```
浏览器/App → GET /api/tts?word=... → Express tts.service
                                      ├─ TTS_PROVIDER=edge  → 有道/HaiCi/Edge（现状）
                                      └─ TTS_PROVIDER=local → POST http://tts:8020/v1/audio/speech
                                                                 → Kokoro / Qwen3-TTS
                                      → 写入 server/data/tts-cache → 返回 audio/mpeg
```

sidecar **只在内网暴露**，不经过 Nginx；生产 compose 使用 `--profile tts` 启动。

## 快速开始（本地 Kokoro）

```bash
cd tts-service
python -m venv .venv

# Windows（Git Bash / PowerShell）
.venv/Scripts/python -m pip install -U pip
.venv/Scripts/pip install -r requirements-base.txt -r requirements-kokoro.txt
.venv/Scripts/python -m spacy download en_core_web_sm
.venv/Scripts/python -m uvicorn app.main:app --host 127.0.0.1 --port 8020

# macOS / Linux
.venv/bin/python -m pip install -U pip
.venv/bin/pip install -r requirements-base.txt -r requirements-kokoro.txt
.venv/bin/python -m spacy download en_core_web_sm
.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8020
```

Windows 需要安装 [espeak-ng](https://github.com/espeak-ng/espeak-ng/releases)（Kokoro 的 OOV 音素回退）。
`misaki`（Kokoro 的英文 G2P）依赖 spaCy `en_core_web_sm`；国内网络若
`spacy download` 失败，可手动安装 3.8 兼容 wheel：

```bash
pip install https://ghfast.top/https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl
```

首次请求（或 `TTS_PRELOAD=true`）会从 Hugging Face 下载 Kokoro 权重；国内可设置
`HF_ENDPOINT=https://hf-mirror.com`。Docker CPU 镜像构建时已通过
`SPACY_MODEL_URL` 预装该模型，可用 `--build-arg SPACY_MODEL_URL=<mirror>` 覆盖。

验证：

```bash
curl http://127.0.0.1:8020/health
curl -X POST http://127.0.0.1:8020/v1/audio/speech \
  -H 'Content-Type: application/json' \
  -d '{"input":"apple","voice":"af_heart","response_format":"mp3"}' \
  --output apple.mp3
```

## 接入 Node API

在 `server/.env` 中设置：

```env
TTS_PROVIDER=local
TTS_SERVICE_URL=http://127.0.0.1:8020
TTS_LOCAL_BACKEND=kokoro
TTS_LOCAL_VOICE_US_FEMALE=af_heart
TTS_LOCAL_VOICE_US_MALE=am_michael
TTS_LOCAL_VOICE_UK_FEMALE=bf_emma
TTS_LOCAL_VOICE_UK_MALE=bm_george
```

重启 API 后请求 `GET /api/tts?word=apple&token=<access token>`：

- 返回 `audio/mpeg`；
- 缓存文件为 `server/data/tts-cache/apple.local.kokoro-af_heart.mp3`；
- 第二次请求直接命中缓存。

其他开关：

| 变量 | 说明 |
|---|---|
| `TTS_SERVICE_TOKEN` | sidecar `TTS_TOKEN` 非空时必填，请求带 Bearer |
| `TTS_LOCAL_SPEED` | Kokoro 语速，默认 1.0；Qwen3 不支持 |
| `TTS_LOCAL_LANGUAGE` | 可选，Qwen3 用（默认 sidecar 的 `TTS_QWEN3_LANGUAGE=English`） |
| `TTS_LOCAL_TIMEOUT_MS` | 默认 60000 |
| `TTS_LOCAL_CACHE_TAG` | 换模型/音色后改这个值可强制生成新缓存 |
| `TTS_FALLBACK_TO_EDGE` | 默认 false；true 时本地失败回退原 edge/词典链路（写入 edge 缓存命名） |
| `TTS_CACHE_MAX_FILES` | 缓存文件上限，默认 3000；批量生成前调大 |
| `TTS_CACHE_DIR` | 缓存目录，默认 `server/data/tts-cache` |

local 模式**跳过有道/HaiCi**，因此是完整离线链路。缓存命名带 `.local.<backend>-<voice>.mp3`，不会污染现有 edge/词典缓存。

### 统一音色（推荐）

要让 H5 / App / 小程序听到同一个音色，而不是有道/Kokoro 混用：

```env
TTS_PROVIDER=local
TTS_SERVICE_URL=http://127.0.0.1:8020   # 容器内是 http://tts:8020
TTS_LOCAL_BACKEND=kokoro
TTS_LOCAL_VOICE_US_FEMALE=af_heart
TTS_FALLBACK_TO_EDGE=false
TTS_ASSET_LIBRARY=on
```

- `/api/tts` 先查资产库；没命中用**同一个 voice** 实时合成并写 `tts-cache`。
- `server/src/data/audio-profiles.json` 里的 `voice` 对对应 accent/gender 是权威值：
  即使 `TTS_LOCAL_VOICE_*` 改错，资产库和实时合成都用 profile 的 voice。
- H5 的短词、≤200 字符例句和按 ≤120 字符切块的短文/段落都已改为后端优先；
  有道/浏览器 `speechSynthesis` 只在后端不可用时降级兜底（音色可能不同）。
- 长文首次未命中会实时合成，可能有段间延迟；等 asset/cache 覆盖后会更快。
- H5 现在会频繁请求 `/api/tts`，默认限流已调到 120 次/分钟、3000 次/小时/用户；
  可用 `RATE_LIMIT_TTS_MINUTE_MAX` / `RATE_LIMIT_TTS_HOUR_MAX` 覆盖。
- 目前资产库只配置了 us/female（af_heart）。前端保留英/美切换、去掉男/女切换：
  美音命中资产库；英音故意走 tts-cache/实时合成（`bf_emma`），用于验证缓存。
  以后新增 uk profile 后，英音也会优先命中资产。

## 切换到 Qwen3-TTS（GPU）

```bash
cd tts-service
pip install -r requirements-qwen3.txt

export TTS_BACKEND=qwen3
export TTS_QWEN3_MODEL=Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice
export TTS_QWEN3_DEVICE=cuda:0
export TTS_QWEN3_VOICE=Ryan
export TTS_PRELOAD=true
uvicorn app.main:app --host 0.0.0.0 --port 8020
```

Node 侧对应：

```env
TTS_LOCAL_BACKEND=qwen3
TTS_LOCAL_VOICE_US_FEMALE=Serena
TTS_LOCAL_VOICE_US_MALE=Ryan
TTS_LOCAL_VOICE_UK_FEMALE=Serena
TTS_LOCAL_VOICE_UK_MALE=Ryan
```

Qwen3 没有英音/美音区分，也没有 `speed` 参数（传非 1.0 会忽略并记录 warning）。
1.7B 支持 `instruct` 风格指令（`TTS_QWEN3_INSTRUCT`），0.6B 忽略该参数。
预置 speaker：`Vivian` / `Serena` / `Ryan` / `Aiden` / `Dylan` / `Eric` / `Ono_Anna` / `Sohee` / `Uncle_Fu`。

## Docker

```bash
# CPU / Kokoro（在仓库根目录）
docker compose -f docker-compose.prod.yml --env-file .env.prod \
  --profile tts up -d --build

# GPU / Qwen3（需要 NVIDIA 驱动 + nvidia-container-toolkit）
docker compose -f docker-compose.prod.yml -f docker-compose.tts-gpu.yml \
  --env-file .env.prod --profile tts up -d --build
```

`.env.prod` 需要让 API 使用 sidecar：

```env
TTS_PROVIDER=local
TTS_SERVICE_URL=http://tts:8020
TTS_LOCAL_BACKEND=kokoro
```

模型缓存在 named volume `tts_models`（容器内 `/models`，`HF_HOME`）。离线部署可先预热
volume，再设置 `HF_HUB_OFFLINE=1` / `TRANSFORMERS_OFFLINE=1`。

## 一键工具箱（Windows 友好）

不想记命令就双击仓库根目录的 **`tts.bat`**，或者：

```bash
npm run tts:menu
```

菜单包含：启动/停止/重启 sidecar、状态与资产统计、补全缺失单词/例句、重建 manifest、
发布音频资产。生成前会自动检查并启动 sidecar。

非交互命令：

```bash
npm run tts:server           # 后台启动 8020，日志 logs/tts-server.log
npm run tts:server:stop
npm run tts:server:status

node scripts/tts-toolbox.mjs words --limit 200
node scripts/tts-toolbox.mjs examples --limit 500
node scripts/tts-toolbox.mjs manifest
```

- 默认端口 8020；换端口用 `--port 8021`（生成时会自动把 `TTS_SERVICE_URL` 指过去）。
- sidecar 是后台进程，日志在 `logs/tts-server.log`，PID 在 `logs/tts-server.pid`。
- 第一次合成仍会加载 Kokoro 模型；菜单/命令会等 `/health` 就绪，但不会等模型。

## 批量生成

```bash
cd server

# 只统计
npm run tts:pregenerate -- --source words --book pep-g3a-2024 --dry-run

# 预热词音频缓存（默认 us/female）
npm run tts:pregenerate -- --source words --book pep-g3a-2024

# 词 + 例句 + 短文
npm run tts:pregenerate -- --source all --accent us --gender female
```

- `words`：直接调用 `/api/tts` 同一套服务，预热 `server/data/tts-cache`。
- `examples` / `articles`：调用 sidecar 生成 MP3，输出到 `server/data/tts-export/`
  （默认 gitignored），并写 `manifest.jsonl`（text/voice/backend/file/sha256）。
- 需要 `TTS_PROVIDER=local` 且 sidecar 已启动；串行执行，`--limit` 可限制条数。
- 大批量前请调大 `TTS_CACHE_MAX_FILES`（例如 20000），否则老文件会被 mtime 清理。

### 词典/例句资产库

长期资产不要用 cache 预热；用 `npm run tts:assets` 生成到 `server/data/audio/<profile>/`，
`/api/tts` 会优先读取。旧的 `tts:dict-audio` 已删除；未命中的请求在
`TTS_PROVIDER=local` 下会实时合成并写 `tts-cache`。详见 `doc/audio-assets.md`。

## API（sidecar）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 进程存活，返回 backend/model/loaded |
| GET | `/ready` | 模型已加载返回 200，否则 503 |
| GET | `/v1/audio/voices` | 当前后端音色/speaker |
| POST | `/v1/audio/speech` | OpenAI 风格合成，返回 `audio/mpeg`/`audio/wav` |

`POST /v1/audio/speech` 请求字段：`input`、`voice`、`response_format`（mp3/wav）、`speed`、
`language`、`instruct`。长文本按句切分，单次上限 `TTS_MAX_CHARS`（默认 5000）。
响应头：`X-TTS-Backend`、`X-TTS-Model`、`X-TTS-Sample-Rate`、`X-TTS-Voice`、`X-TTS-Chunks`。

## 已知限制

- **H5 播放路径**：H5 的短词、≤200 字符例句和切块后的长文现在也优先走 `/api/tts`
  （资产库 → 缓存 → 本地 TTS）；有道/浏览器 `speechSynthesis` 只在后端不可用时降级
  兜底，音色可能不同。
- **例句长度**：`/api/tts` 现在接受最长 200 字符（与查询 schema 一致），字典例句最长
  约 156 字符；资产库命中和未命中的实时合成都不会被截断到 120。
- `/api/tts` 现有文本清洗上限为 120 字符，本次未改；长文本能力通过 sidecar API 和
  批量脚本提供。
- sidecar 单进程单模型；切换 `kokoro`/`qwen3` 需要重启服务。
- Qwen3 进程内加载要求 GPU；CPU 上可跑但非常慢。GPU Dockerfile 未在本机（无 NVIDIA）验证。
- Kokoro / Qwen3-TTS 权重 Apache 2.0；espeak-ng 为 GPL-3.0 系统依赖，发行镜像时注意合规。

## 故障排查

| 现象 | 排查 |
|---|---|
| `/api/tts` 返回 422 | 确认 sidecar 启动、`TTS_SERVICE_URL` 可达、`TTS_LOCAL_BACKEND` 与 `TTS_BACKEND` 一致、token 正确 |
| Kokoro 报 espeak/音素错误 | 安装系统 espeak-ng；Windows 用官方 MSI；确认 `espeakng-loader` 已安装 |
| 首次请求很慢/超时 | 首次要下载模型；调大 `TTS_LOCAL_TIMEOUT_MS` 或 `TTS_PRELOAD=true` 预热 |
| Qwen3 CUDA OOM | 换 0.6B、降低 `TTS_QWEN3_MAX_NEW_TOKENS`、或调小 `TTS_MAX_CHUNK_CHARS` |
| 生成音色不对 | 检查 `TTS_LOCAL_VOICE_*` 是否与 sidecar 后端匹配；换模型后设置 `TTS_LOCAL_CACHE_TAG` |
| 缓存被清 | 调大 `TTS_CACHE_MAX_FILES`；批量生成后不要触发大量新写入 |
