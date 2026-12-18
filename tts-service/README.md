# TTS Sidecar（Kokoro-82M / Qwen3-TTS）

知语本地语音合成服务。Node API 通过 `TTS_PROVIDER=local` 调用它，替换或补充
`edge-tts`；音频仍由 Node 侧缓存并通过 `GET /api/tts` 返回，前端接口不变。

- **Kokoro-82M**（Apache 2.0）：CPU 可跑，默认后端，适合英语词书/例句批量生成。
- **Qwen3-TTS**（Apache 2.0）：GPU 推荐，中英统一音色，支持预置 speaker 和风格指令。

## 快速开始（Windows / macOS / Linux）

需要 Python 3.10–3.12（推荐 3.12）。Windows 还需要安装
[espeak-ng](https://github.com/espeak-ng/espeak-ng/releases)（Kokoro 的 OOV 音素回退）；
`espeakng-loader` 已在依赖中，但系统 espeak-ng 仍建议安装。

```bash
cd tts-service
python -m venv .venv

# Windows (Git Bash / PowerShell)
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

`misaki`（Kokoro 的英文 G2P）依赖 spaCy `en_core_web_sm`。国内网络如果
`spacy download` 失败，可手动安装 3.8 兼容 wheel：

```bash
pip install https://ghfast.top/https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl
```

首次请求会从 Hugging Face 下载权重；国内可设置 `HF_ENDPOINT=https://hf-mirror.com`。

首次请求（或 `TTS_PRELOAD=true` 启动时）会从 Hugging Face 下载 Kokoro 权重。
CPU 生成一句话通常需要数百毫秒到数秒。

### 切换到 Qwen3-TTS（GPU）

```bash
pip install -r requirements-qwen3.txt
export TTS_BACKEND=qwen3
export TTS_QWEN3_MODEL=Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice
export TTS_QWEN3_DEVICE=cuda:0
export TTS_QWEN3_VOICE=Ryan          # 或 Serena / Aiden / Vivian 等
export TTS_PRELOAD=true
uvicorn app.main:app --host 0.0.0.0 --port 8020
```

Qwen3 1.7B 建议 8GB 以上显存；0.6B 更省显存但会忽略 `instruct` 风格指令。
Qwen3 不支持 `speed` 参数，`speed != 1.0` 会被忽略并记录 warning。

## API

```bash
# 健康检查（无需 token）
curl http://127.0.0.1:8020/health

# 音色列表
curl http://127.0.0.1:8020/v1/audio/voices

# 合成（OpenAI TTS 风格）
curl -X POST http://127.0.0.1:8020/v1/audio/speech \
  -H 'Content-Type: application/json' \
  ${TTS_TOKEN:+-H "Authorization: Bearer $TTS_TOKEN"} \
  -d '{"input":"apple","voice":"af_heart","response_format":"mp3","speed":1.0}' \
  --output apple.mp3
```

- `input` 支持长文本：按句切分后逐段合成并拼接，单次上限 `TTS_MAX_CHARS`（默认 5000）。
- `voice`：Kokoro 用 `af_heart`/`bf_emma` 等；Qwen3 用 `Ryan`/`Serena` 等预置 speaker。
- `response_format`：`mp3`（默认，lameenc）或 `wav`。
- `TTS_TOKEN` 非空时，`/v1/audio/*` 必须带 `Authorization: Bearer <token>`。
- 响应头包含 `X-TTS-Backend` / `X-TTS-Model` / `X-TTS-Sample-Rate` / `X-TTS-Voice`。

## Docker

```bash
# 在仓库根目录，启用 tts profile（CPU / Kokoro）
docker compose -f docker-compose.prod.yml --env-file .env.prod --profile tts up -d --build

# GPU / Qwen3 使用覆盖文件
docker compose -f docker-compose.prod.yml -f docker-compose.tts-gpu.yml \
  --env-file .env.prod --profile tts up -d --build
```

模型缓存通过 named volume `tts_models` 挂到 `/models`（`HF_HOME`）。生产建议
先预热模型或允许容器访问 Hugging Face；离线部署可设置 `HF_HUB_OFFLINE=1`。

## 与主项目的对接

在 `server/.env` / `.env.prod` 中配置：

```env
TTS_PROVIDER=local
TTS_SERVICE_URL=http://127.0.0.1:8020      # Docker 内为 http://tts:8020
TTS_LOCAL_BACKEND=kokoro                   # 与 sidecar 的 TTS_BACKEND 一致
TTS_LOCAL_VOICE_US_FEMALE=af_heart
TTS_LOCAL_VOICE_US_MALE=am_michael
TTS_LOCAL_VOICE_UK_FEMALE=bf_emma
TTS_LOCAL_VOICE_UK_MALE=bm_george
# TTS_SERVICE_TOKEN=...
# TTS_FALLBACK_TO_EDGE=false
# TTS_CACHE_MAX_FILES=3000
```

然后重启 API，请求 `GET /api/tts?word=apple&token=<access token>` 验证。
词音频会缓存到 `server/data/artifacts/english/tts-cache/`，文件名形如
`apple.us.local.af_heart.mp3`（local 缓存与现有 edge/词典缓存分离）。

批量生成：

```bash
cd server
npm run tts:pregenerate -- --source words --book pep-g3a-2024 --dry-run
npm run tts:pregenerate -- --source all
```

- `words` 预热 `/api/tts` 缓存；
- `examples` / `articles` 导出 MP3 到 `server/data/artifacts/english/tts-export/` 并写 `manifest.jsonl`。

## 已知限制

- 当前前端 H5 的短词女声直接请求有道，例句/短文用浏览器 `speechSynthesis`，
  不经过本地 sidecar；本地 TTS 主要服务 App/小程序、男声及 native 例句路径。
- 现有 `/api/tts` 文本上限仍为 120 字符（本次未改前端/接口契约）；长文本能力通过
  sidecar API 与批量脚本提供。
- 缓存默认 3000 文件按 mtime 清理；批量生成前请调大 `TTS_CACHE_MAX_FILES`。
- espeak-ng 是系统依赖（GPL-3.0），Kokoro / Qwen3-TTS 权重均为 Apache 2.0。
