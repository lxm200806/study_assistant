# 音频资产库（词典 / 例句）

预渲染的单词和例句音频独立存放在 `assets/audio/`（和 `assets/atlas` 同级，均不入库），
不再依赖按需生成的 `tts-cache`。`/api/tts` **只提供预渲染资产**：配置
`TTS_ASSET_BASE_URL` 时命中资产返回 302，音频字节由静态资源（COS / CDN）直接提供；
未配置时（本地开发）流式返回本地资产；没有资产则直接 404，**不在请求链路里实时合成**。
需要新音频时离线跑 `cd server && npm run tts:assets` 批量生成；默认只读取
`server/data/build/english/senses_export/`（词书实际引用的子集），不再默认扫描完整源词典。

## 目录结构

```
assets/audio/
  profiles.json                         # 音色档案快照（源文件在 server/src/data/audio-profiles.json）
  kokoro-us-female-af_heart/            # 一个音色包
    words/a/apple.mp3                   # 单词：首字母分片 + 可读 slug
    words/a/a_box_of.mp3
    examples/66/667da0...mp3            # 例句：文本 sha256 前 32 位，按前两位分片
    manifest.json                       # 每次生成后重建的清单/报告
    word-index.json                     # 单词 → 相对路径，客户端直连静态资源用（每次生成后重建）
    examples-index/bucket-00..63.json   # 例句：清洗文本 → 路径，按哈希分桶（每桶约 20KB gzip）
```

- **第一维是音色档案**：生成、换音色都按音色包操作。
- **第二维是内容类型**：`words` / `examples`，以后可加 `articles`。
- **文件名**：单词用可读 slug（空格→`_`，保留 `'`；有损转换时追加短 hash），
  例句/短文用文本 hash；清单里记录原文，方便检索。
- 目录是“有没有音频”的权威来源；`manifest.json` 默认只是报告。配置
  `TTS_ASSET_BASE_URL` 后，API 会把 manifest 当轻量索引（按 mtime 缓存），
  用来判断该不该 302 到外部静态地址；本地有文件但 manifest 过期时仍会检查文件。
- `word-index.json` 是给客户端用的精简索引（约 440KB）：APPX 启动时按资源根地址
  加载 `audio/<AUDIO_ROOT>/word-index.json`，单词/短语直接拼静态 URL 播放，不再经过 API。
- `examples-index/` 是例句索引（64 个哈希桶）：客户端按清洗后文本做 FNV-1a
  哈希，按需加载一个桶（最大约 52KB raw / 22KB gzip），命中后同样直连静态资源。
  按首字母分片会被 “The ...” 这类高频句首拖垮，所以用哈希分桶。索引随
  `tts:assets --manifest-only` 重建；未命中才回退 `/api/tts`。

## 音色档案

`server/src/data/audio-profiles.json`：

```json
[
  {
    "id": "kokoro-us-female-af_heart",
    "label": "Kokoro 美音女声",
    "backend": "kokoro",
    "accent": "us",
    "gender": "female",
    "voice": "af_heart"
  }
]
```

- 新增人物音色 = 新增一个 profile，然后
  `npm run tts:assets -- --profile <id>`。
- 服务端按 `accent + gender` 找**第一个**匹配的 profile。当前只有 us/female；
  uk/male 等没有 profile 的请求会直接 404（APPX 不播放），需要先新增 profile
  并生成资产。
- 资产跟 profile 绑定：只要 profile 存在，`/api/tts` 仍会返回该 profile 生成的文件。
  换音色请新增 profile 并调整顺序。

## 生成

```bash
cd server

# 只统计（不调用引擎、不写文件）
npm run tts:assets -- --dry-run

# 试跑：10 个单词 + 10 条例句
npm run tts:assets -- --limit 10

# 只补单词 / 只补例句
npm run tts:assets -- --kind words
npm run tts:assets -- --kind examples

# 抽查某些源词（单词 + 这些词对应的例句）
npm run tts:assets -- --word apple,zebra

# 强制重生成
npm run tts:assets -- --kind words --word apple --force

# 只扫描目录并重建 manifest（不生成音频）
npm run tts:assets -- --manifest-only

# 临时改用其他 build 风格词典目录（默认已是 senses_export）
npm run tts:assets -- --senses-dir data/build/english/senses --dry-run
```

- 默认词表来自 `server/data/build/english/senses_export/{words,phrases,letters}/`；
  例句来自其中每条释义的 `sentences[].en`，并补充 `runtime/english/heteronyms.json`
  的强异义词例句。传入 `--senses-dir` 可显式改用完整 `senses/` 或其他同构目录。
- 例句按清洗后的文本（最长 200 字符，与 `/api/tts` 查询上限一致）做 key；
  统一小写 + 折叠空白。应用请求的文本清洗后必须一致才会命中，否则 404（不播放）。
- 跳过 3 个无法正确发音的词：`a`、`i`（不足 2 个字母）、`café`（非 ASCII 字母）；
  例句里同样无法正确清洗的会记录在 manifest 的 `unsupported.examples`。
- `--limit` 对 `words` 和 `examples` **分别**生效。
- 生成被中断、目录里有新文件但 manifest 没更新时，用 `--manifest-only` 只扫描目录并重建 manifest。

## 质检

生成后跑一遍信号级检查（需要 `ffmpeg` 在 PATH 中）：

```bash
cd server
npm run tts:audit -- --kind words
npm run tts:audit -- --kind examples --concurrency 12
```

每个文件解码成 PCM 后检查：结尾是否还有能量（`truncated`，通常是合成被截断）、
语音时长是否过短/过长、开头静音是否过长、是否空文件或无法解码、是否削波。
报告默认写到 `server/data/artifacts/english/audio-reports/`（gitignored），摘要会列出最可疑的条目；
`--top N` 控制条数，`--limit N` 可先小样本试跑，`--since <ISO时间>` 只检查这次
新生成的文件（增量复检，例如用 manifest 的 `lastRun.startedAt`）。

`tts-assets.ts` 里的 `WORD_SYNTHESIS_OVERRIDES` 只替换送去合成的文本
（如 `They`、`M.M.`），资产路径和查询 key 仍是原单词。修复后强制重生成并复检：

```bash
npm run tts:assets -- --kind words --word they,mm --force
npm run tts:audit -- --kind words --top 10
```

也可以直接按报告修复。默认只处理确定性故障（`truncated` / `empty` /
`decode-error` / `clipped`）；`too-short`、`too-long`、`long-lead` 可能只是短词或
短语的正常特征，需要检查后加 `--all-flags` 或 `--flags` 显式选择：

```bash
npm run tts:repair -- --report data/artifacts/english/audio-reports/<report>.json --dry-run
npm run tts:repair -- --report data/artifacts/english/audio-reports/<report>.json
```

发布前校验本地 manifest / word-index / examples-index / mp3 是否一致，并可对静态资源根做 HEAD 抽样检查：

```bash
cd server
npm run tts:verify -- --remote <TTS_ASSET_BASE_URL>
npm run tts:verify -- --remote <TTS_ASSET_BASE_URL> --all   # 检查远端全部 MP3
```

`GET /api/tts` 对音频返回 `Cache-Control: immutable`，同一 token 会话内客户端可能
继续使用旧缓存；重新生成后如果用户仍听到旧音频，需要刷新 token 或给 URL 加版本参数。

## 服务端查找顺序

`GET /api/tts?word=...&accent=us&gender=female`：

1. 配置 `TTS_ASSET_BASE_URL`：命中预渲染资产 → 302 到
   `<TTS_ASSET_BASE_URL>/<profile>/<relative>`，API 不读取/传输音频文件。
2. 未配置 `TTS_ASSET_BASE_URL`（本地开发）：命中预渲染资产 → 流式返回本地文件。
3. 没有命中 → **404**，不再读取 `tts-cache`、也不再实时合成。

APPX 在单词直连或 API 播放失败时**不播放**，不会请求服务端补生成。

APPX 播放会优先读资源根下的音频索引（`appx/platform/audioAssets.ts`）：
- 单词/短语查 `audio/<AUDIO_ROOT>/word-index.json`；
- 例句查 `audio/<AUDIO_ROOT>/examples-index/<哈希桶>.json`。

命中后直接请求 `<assetBase>/audio/<AUDIO_ROOT>/<relative>`，完全绕过 API；
两个索引都未命中，或直连播放失败时，才回退到 `/api/tts` 用 manifest 再解析一次
（只 302 / 404，不补生成）；仍没有就不播放。

开关：

| 环境变量 | 说明 |
|---|---|
| `TTS_ASSET_LIBRARY` | `off` / `false` / `0` 关闭资产读取；默认开启 |
| `TTS_ASSET_DIR` | 资产根目录，默认 `assets/audio`（生产容器通常是 `/app/data/audio`） |
| `TTS_ASSET_BASE_URL` | 外部静态根地址，如 `https://<bucket>/zhiyu/audio/us-female`；设置后命中资产走 302 |

资产命中与 `TTS_PROVIDER` 无关：即使服务端是 `edge`，也会优先返回预渲染音频。

## manifest.json

每次真实运行后重建，包含：

- `profile`：音色档案；
- `counts.words` / `counts.examples`：总数、已有、缺失、上次生成/失败数、limit；
- `unsupported`：跳过的词和例句样本；
- `orphans`：目录里存在、但当前词典用不到的音频（只报告，不删除）；
- `words` / `examples`：已存在条目的文件、字节数、例句原文和来源词；
- `lastRun`：时间、参数、失败列表。

完整全量后这个文件会比较大（几 MB），只用于审计/统计，不要在请求链路里读取。

## 部署与缓存

- `assets/audio/` 已 gitignore，需要单独同步到静态资源根（当前 COS 的 `audio/<AUDIO_ROOT>/`），
  APPX 直接从这里加载；索引 JSON 与 MP3 需同时上传。
- 服务端 `/api/tts` 回退路径读取 `TTS_ASSET_DIR`（生产 compose 的 `audio_assets` 卷挂在
  `/app/data/audio`）；若 API 只做 302，可以只同步 `manifest.json`/索引，不复制音频本体。
- 资产库不在 `tts-cache` 里，**不受 `TTS_CACHE_MAX_FILES` 清理影响**。
- 长期资产统一用 `tts:assets`；`/api/tts` 未命中直接 404，不再实时合成。
  新内容需要先离线生成并同步到静态资源根。
