# 音频资产库（词典 / 例句）

预渲染的单词和例句音频独立存放在 `server/data/audio/`，不再依赖按需生成的
`tts-cache`。`/api/tts` 会**优先命中资产库**，没有才回退到旧缓存或实时合成。

引擎仍然只有一个：`tts-service/`（Kokoro / Qwen3-TTS sidecar，默认 8020）。
资产库只是生成、命名、清单和读取约定，不是第二个 TTS 服务。

## 目录结构

```
server/data/audio/
  profiles.json                         # 音色档案快照（源文件在 server/src/data/audio-profiles.json）
  kokoro-us-female-af_heart/            # 一个音色包
    words/a/apple.mp3                   # 单词：首字母分片 + 可读 slug
    words/a/a_box_of.mp3
    examples/66/667da0...mp3            # 例句：文本 sha256 前 32 位，按前两位分片
    manifest.json                       # 每次生成后重建的清单/报告
```

- **第一维是音色档案**：生成、换音色、打包、上传、备份都按音色包操作。
- **第二维是内容类型**：`words` / `examples`，以后可加 `articles`。
- **文件名**：单词用可读 slug（空格→`_`，保留 `'`；有损转换时追加短 hash），
  例句/短文用文本 hash；清单里记录原文，方便检索。
- 目录是“有没有音频”的权威来源；`manifest.json` 只是报告，不在请求时读取。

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
  uk/male 等请求会继续走旧缓存/实时合成。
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

- 词表来自 `server/data/sources/senses/*.json`（约 1.12 万词）；
  例句来自每条释义的 `sentences[].en`（去重后约 2.32 万条）。
- 例句按清洗后的文本（最长 200 字符，与 `/api/tts` 查询上限一致）做 key；
  统一小写 + 折叠空白。应用请求的文本清洗后必须一致才会命中，否则回退实时合成。
- 跳过 3 个无法正确发音的词：`a`、`i`（不足 2 个字母）、`café`（非 ASCII 字母）；
  例句里同样无法正确清洗的会记录在 manifest 的 `unsupported.examples`。
- 串行调用 sidecar。实测 20 条（10 词 + 10 例句）约 10 秒；单词约 0.5 秒，
  例句约 0.5–1 秒，全量单音色约 5–9 小时（Kokoro CPU，取决于机器）。
- `--limit` 对 `words` 和 `examples` **分别**生效。
- 生成被中断、目录里有新文件但 manifest 没更新时，用
  `npm run tts:assets -- --manifest-only` 只扫描目录并重建 manifest，不生成音频。

## 服务端查找顺序

`GET /api/tts?word=...&accent=us&gender=female`：

1. `data/audio/<profile>/words/...`（单词）
2. `data/audio/<profile>/examples/...`（例句哈希）
3. 旧 `data/tts-cache`（edge 或 local 缓存）
4. 实时合成并写缓存

开关：

| 环境变量 | 说明 |
|---|---|
| `TTS_ASSET_LIBRARY` | `off` / `false` / `0` 关闭资产读取；默认开启 |
| `TTS_ASSET_DIR` | 资产根目录，默认 `server/data/audio` |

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

- `server/data/audio/` 已 gitignore，需要单独同步。生产 compose 已加
  `audio_assets` 卷（`/app/data/audio`）；本地生成后可 `docker cp` 进卷，或把卷
  改成宿主目录挂载。
- 资产库不在 `tts-cache` 里，**不受 `TTS_CACHE_MAX_FILES` 清理影响**。
- 旧的 `npm run tts:dict-audio` 仍然保留，用于预热 `tts-cache`；长期资产请用
  `tts:assets`。两者可以共存，资产库优先。

### 发布（打包 / docker cp / rsync）

不要在本地生成完就直接 `docker cp` 整个目录；用发布脚本先校验 manifest 和文件字节数：

```bash
# 只校验 + 打印计划，不写文件
npm run publish:audio -- --dry-run

# 生成发布包：server/data/audio-releases/<profile>-<ts>.tar.gz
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
- 发布包根目录包含 `profiles.json` + 音色包目录，解压到服务器的 `data/audio` 即可。
- `--checksums` 会额外生成逐文件 sha256（大库较慢，通常不需要）。
- 现在不上 MinIO：本地卷 + 一条发布命令即可。以后多实例/CDN 时再加 S3/MinIO 适配器，
  `/api/tts` 走 302 或直接 CDN URL，不让音频经过 Node。
