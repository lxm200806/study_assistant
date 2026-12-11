# 音频资产库（词典 / 例句）

预渲染的单词和例句音频独立存放在 `assets/audio/`（和 `assets/atlas` 同级），
不再依赖按需生成的 `tts-cache`。`/api/tts` **只提供预渲染资产**：配置
`TTS_ASSET_BASE_URL` 时命中资产返回 302，音频字节由极空间/NAS 或 CDN 直接提供；
未配置时（本地开发）流式返回本地资产；没有资产则直接 404，**不再在请求链路里
实时合成**。需要新音频时离线跑 `tts:assets` 批量生成。

引擎仍然只有一个：`tts-service/`（Kokoro / Qwen3-TTS sidecar，默认 8020）。
资产库只是生成、命名、清单和读取约定，不是第二个 TTS 服务。

## 目录结构

```
assets/audio/
  profiles.json                         # 音色档案快照（源文件在 server/src/data/audio-profiles.json）
  kokoro-us-female-af_heart/            # 一个音色包
    words/a/apple.mp3                   # 单词：首字母分片 + 可读 slug
    words/a/a_box_of.mp3
    examples/66/667da0...mp3            # 例句：文本 sha256 前 32 位，按前两位分片
    manifest.json                       # 每次生成后重建的清单/报告
    word-index.json                     # 单词 → 相对路径，客户端直连 NAS 用（每次生成后重建）
    examples-index/bucket-00..63.json   # 例句：清洗文本 → 路径，按哈希分桶（每桶约 20KB gzip）
```

- **第一维是音色档案**：生成、换音色、打包、上传、备份都按音色包操作。
- **第二维是内容类型**：`words` / `examples`，以后可加 `articles`。
- **文件名**：单词用可读 slug（空格→`_`，保留 `'`；有损转换时追加短 hash），
  例句/短文用文本 hash；清单里记录原文，方便检索。
- 目录是“有没有音频”的权威来源；`manifest.json` 默认只是报告。配置
  `TTS_ASSET_BASE_URL` 后，API 会把 manifest 当轻量索引（按 mtime 缓存），
  用来判断该不该 302 到外部静态地址；本地有文件但 manifest 过期时仍会检查文件。
- `word-index.json` 是给客户端用的精简索引（约 440KB）：APPX 启动时从 NAS
  加载 `profiles.json` + 该文件，单词/短语直接拼 NAS URL 播放，不再经过 API。
- `examples-index/` 是例句索引（64 个哈希桶）：客户端按清洗后文本做 FNV-1a
  哈希，按需加载一个桶（最大约 52KB raw / 22KB gzip），命中后同样直接走 NAS。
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
- 资产跟 profile 绑定：即使 `TTS_LOCAL_VOICE_*` 改了，只要 profile 存在，
  `/api/tts` 仍会返回该 profile 生成的文件。换音色请新增 profile 并调整顺序，
  或先关闭资产库（见下）。

## 生成

> 不想记命令：双击仓库根目录的 `tts.bat`，或 `npm run tts:menu`。菜单里可以直接
> 启动/停止 sidecar、补单词、补例句、重建 manifest 和发布。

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
```

- 词表来自 `server/data/runtime/english/senses/*.json`（约 1.12 万词）；
  例句来自每条释义的 `sentences[].en`（去重后约 2.32 万条）。
- 例句按清洗后的文本（最长 200 字符，与 `/api/tts` 查询上限一致）做 key；
  统一小写 + 折叠空白。应用请求的文本清洗后必须一致才会命中，否则 404（不播放）。
- 跳过 3 个无法正确发音的词：`a`、`i`（不足 2 个字母）、`café`（非 ASCII 字母）；
  例句里同样无法正确清洗的会记录在 manifest 的 `unsupported.examples`。
- 串行调用 sidecar。实测 20 条（10 词 + 10 例句）约 10 秒；单词约 0.5 秒，
  例句约 0.5–1 秒，全量单音色约 5–9 小时（Kokoro CPU，取决于机器）。
- `--limit` 对 `words` 和 `examples` **分别**生效。
- 生成被中断、目录里有新文件但 manifest 没更新时，用
  `npm run tts:assets -- --manifest-only` 只扫描目录并重建 manifest，不生成音频。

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

已知 Kokoro 对孤立小写词 `they`、缩写 `mm` 会截断或读错。`tts-assets.ts` 里的
`WORD_SYNTHESIS_OVERRIDES` 只替换送去合成的文本（`They`、`M.M.`），资产路径和
查询 key 仍是原单词。修复后强制重生成并复检：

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

发布前校验本地 manifest / word-index / examples-index / mp3 是否一致，并可对
NAS 做 HEAD 抽样检查：

```bash
cd server
npm run tts:verify -- --remote http://192.168.31.184:18090/static/audio
npm run tts:verify -- --remote <base> --all   # 检查远端全部 MP3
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
`tts-cache` 和 sidecar 实时合成仍可用于离线生成工具，但不在 `/api/tts` 请求链路里。

APPX 播放会优先读 NAS 上的 `profiles.json`：
- 单词/短语查 `<profile>/word-index.json`；
- 例句查 `<profile>/examples-index/<哈希桶>.json`。

命中后直接请求 `<ASSET_BASE>/static/audio/<profile>/<relative>`，完全绕过 API；
两个索引都未命中，或直连播放失败时，才回退到 `/api/tts` 用 manifest 再解析一次
（只 302 / 404，不补生成）；仍没有就不播放。

开关：

| 环境变量 | 说明 |
|---|---|
| `TTS_ASSET_LIBRARY` | `off` / `false` / `0` 关闭资产读取；默认开启 |
| `TTS_ASSET_DIR` | 资产根目录，默认 `assets/audio`（生产容器通常是 `/app/data/audio`） |
| `TTS_ASSET_BASE_URL` | 外部静态根地址，如 `http://192.168.31.184:18090/static/audio`；设置后命中资产走 302 |

资产命中与 `TTS_PROVIDER` 无关：即使服务端是 `edge`，也会优先返回预渲染音频。
H5 的短词、≤200 字符例句和切块后的长文现在也优先走 `/api/tts`（资产库 → 缓存 →
本地 TTS）；有道/浏览器 TTS 只在后端不可用时降级兜底，音色可能不同。
统一音色的完整配置见 `doc/tts-local.md` 的“统一音色”。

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

- `assets/audio/` 已 gitignore，需要单独同步。生产 compose 已加
  `audio_assets` 卷（`/app/data/audio`）；本地生成后可 `docker cp` 进卷，或把卷
  改成宿主目录挂载。API 若只做 302，也可以只同步 `manifest.json`，不复制 2GB 音频。
- 极空间/NAS 静态分发：见 `deploy/atlas/`（同一 Nginx 容器同时服务
  `/static/atlas/` 和 `/static/audio/`）。
- 资产库不在 `tts-cache` 里，**不受 `TTS_CACHE_MAX_FILES` 清理影响**。
- 长期资产统一用 `tts:assets`；`/api/tts` 未命中直接 404，不再实时合成。
  新内容需要先离线生成并同步到 NAS。

### 发布（打包 / docker cp / rsync）

不要在本地生成完就直接 `docker cp` 整个目录；用发布脚本先校验 manifest 和文件字节数：

```bash
# 只校验 + 打印计划，不写文件
npm run publish:audio -- --dry-run

# 生成发布包：server/data/artifacts/english/audio-releases/<profile>-<ts>.tar.gz（源：assets/audio）
# 同时写 .sha256 和 .release.json
npm run publish:audio

# 发布到运行中的 API 容器（compose 的 audio_assets 卷挂在 /app/data/audio）
npm run publish:audio -- --docker prod-study-assistant-api

# 发布到宿主目录（用于 bind mount 部署）或远程服务器
npm run publish:audio -- --rsync /srv/study-assistant/audio
npm run publish:audio -- --rsync user@host:/srv/study-assistant/audio
```

- 脚本会对照 `manifest.json` 检查每个条目的文件和字节数；生成任务没跑完或文件被删会直接失败。
- 目录里出现 manifest 未收录的 mp3（通常是生成任务还在跑、manifest 过期）默认拒绝发布；
  等生成结束后重跑，或先 `--manifest-only` 重建 manifest。确需强制打包加 `--allow-orphans`。
- 允许部分发布（manifest 里 `missing > 0`），但会提示；适合先试一个音色包。
- `docker cp` / `rsync` **不会删除**目标端旧文件；换音色/重生成后如需清理，手动处理，避免误删。
- 发布包根目录包含 `profiles.json` + 音色包目录，解压到服务器的 `data/audio`
  （或 `TTS_ASSET_DIR` 指向的目录）即可。
- `--checksums` 会额外生成逐文件 sha256（大库较慢，通常不需要）。
- 对外分发优先用 `TTS_ASSET_BASE_URL` + `/api/tts` 302：音频字节不经过 Node，
  API 只保留 manifest 或整库做命中判断。极空间部署见 `deploy/atlas/README.md`。
