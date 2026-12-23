# 词书发布与音频/图片资源同步工作流

这套流程以 runtime 词书为发布范围，只处理这些书实际引用的单词和词组。
当前 `assets` 只有音频和词图两类资源，没有视频目录或视频发布契约；视频项在差异报告中明确标记为未支持。

## 1. 先发布词书并导出词表

词书修改完成后，先把 build 发布到 runtime，再导出 runtime 资产清单：

```powershell
cd D:\zhiyu\zhiyuguanji\study_assistant\server
npm run cishu:build
npm run runtime:export-assets
```

生成在 `server/data/build/english/exports/`：

- `runtime-words.txt`：当前 12,653 个单词；
- `runtime-phrases.txt`：当前 2,233 个词组；
- `runtime-sense-keys.txt`：18 个带 `senseKey` 的同形异义项。

如果词义或发音元数据也改了，再执行 `npm run tongbu:cishu -- --force` 同步数据库。

## 2. 对比 assets 资源

在 `study_assistant` 根目录执行：

```powershell
cd D:\zhiyu\zhiyuguanji\study_assistant
node scripts/content/diff-book-assets.mjs
```

脚本只读资源、不改 `assets`，在 `server/data/build/english/exports/asset-diff/` 写入：

- `summary.json`：本次差异汇总；
- `audio-missing-words.txt` / `audio-missing-phrases.txt`：所有缺失词头音频；
- `audio-voice-convert.txt`：缺少目标音频、但 `all_words` 有美音原始音频，应该走改音色；
- `audio-voice-convert-sources.jsonl`：改音色源文件清单，记录每个词的 `us_alysa` / `us_aria` 和实际路径；
- `audio-download.txt`：没有原始音频，但 Superwords 库记录可下载音频；
- `audio-tts.txt`：既无原始音频、也无下载来源，需要使用 Kokoro 生成；
- `image-missing-words.txt` / `image-missing-phrases.txt` / `image-missing-all.txt`：缺失词图。

判定规则：

- 音频目标路径是 `assets/audio/us-female/word-index.json`，且索引指向的 MP3 必须存在且非空；
- 原始音频看 `all_words/manifest.jsonl.gz` 的 `word_audio`，优先使用 `us_alysa`，没有时回退 `us_aria`，并验证实际文件存在；
- 下载来源看 `cidian/superwords/superwords.sqlite` 的 `audio_file_name`；
- 图片按 `appx/utils/wordAtlas.ts` 的同一套规则规范化单词，查 `assets/atlas/word-to-id.json`，并确认 64/128/256/512 四档 WebP 都存在。

## 3. 补齐缺失音频

音频统一发布到 `assets/audio/us-female/word/` 和 `assets/audio/us-female/word-index.json`。
现有客户端 `AUDIO_ROOT=us-female`，不要只写新 profile 目录而不更新索引。

### 3.1 有原始音频：先改音色

`audio-voice-convert.txt` 非空时，优先使用历史验证过的 **WSL Seed-VC** 路线：

```text
WSL Ubuntu：/home/lixm/seed-vc/batch_vc.py
Python：/home/lixm/venvs/seedvc/bin/python
参考音色：/home/lixm/seed-vc/ref_af_heart.wav
模型：DiT_seed_v2_uvit_whisper_small_wavenet_bigvgan_pruned.pth
```

源文件从 `all_words/manifest.jsonl.gz` 选择：优先 `word/us_alysa`，没有时回退 `word/us_aria`。
已准备 8 个分区：`server/data/artifacts/english/seedvc-all-words/inputs/items-00.json` 到 `items-07.json`。

```powershell
cd /home/lixm/seed-vc
HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 \
/home/lixm/venvs/seedvc/bin/python batch_vc.py \
  --ref /home/lixm/seed-vc/ref_af_heart.wav \
  --list /mnt/d/zhiyu/zhiyuguanji/study_assistant/server/data/artifacts/english/seedvc-all-words/inputs/items-00.json \
  --out /mnt/d/zhiyu/zhiyuguanji/study_assistant/server/data/artifacts/english/seedvc-all-words/out \
  --part /mnt/d/zhiyu/zhiyuguanji/study_assistant/server/data/artifacts/english/seedvc-all-words/parts/part-00.json \
  --steps 10 --cfg-rate 0.7
```

批次调度脚本是 `seedvc-all-words/run-batch.sh`：用 6 个并发进程分批运行，每个进程限制 4 个线程。
每个 worker 写自己的 `logs/worker-XX.log` 和 `parts/part-XX.json`，每条完成后立即落盘。
`zhiyu_resources/tts/voice-tools/convert_all_words_us.py` 保留为无 WSL 环境时的 WORLD 备用方案，不作为本次 Seed-VC 路线。

Seed-VC 结果按 `word/<term>.mp3` 发布到 `assets/audio/us-female/word/`，并同步更新 `word-index.json`、`manifest.json`。

### 3.2 无原始音频：记录下载队列

`audio-download.txt` 是待下载清单，来源键是 Superwords `words.audio_file_name`。
下载回来的音频放入 `all_words/word/us_alysa` 或 `us_aria`，并补齐 `manifest.jsonl.gz` 后重新运行差异审计；
这些词会自动从下载队列转入“改音色”队列。当前 `all_words` 已经覆盖所有 3,326 条可下载词，因此这一队列当前为 0。

### 3.3 无下载来源：Kokoro 生成并发布

启动已整合到 `zhiyu_resources/tts/service` 的 sidecar：

```powershell
cd D:\zhiyu\zhiyuguanji\zhiyu_resources\tts\service
python -m uvicorn app.main:app --host 127.0.0.1 --port 8020
```

可以先在临时目录生成，避免把未检查的音频直接写进发布资源：

```powershell
cd D:\zhiyu\zhiyuguanji\study_assistant\server
npm run tts:assets -- --kind words --word accessary --asset-dir data/artifacts/english/tts-run
```

确认生成后，用发布脚本把新 profile 中的缺失词头合并到 `assets/audio/us-female`，
同时更新 `word-index.json` 和旧 `manifest.json`：

```powershell
cd D:\zhiyu\zhiyuguanji\study_assistant
node scripts/content/publish-audio-profile.mjs `
  --profile-dir server/data/artifacts/english/tts-run/kokoro-us-female-af_heart
```

已有目标音频默认跳过，脚本只补目标索引缺失且源 profile 中存在的 MP3。
发布完成后重新运行差异审计，确认 `audio-tts.txt` 数量下降。

## 4. 补齐缺失图片

图片缺口清单由 `image-missing-words.txt` 和 `image-missing-phrases.txt` 给出。
图片生成使用 `zhiyu_resources/picture` 的意境图流水线：DeepSeek 生成 `prompt_en / negative_en / rationale`，
ComfyUI/Krea2 出图，校对后导出 PNG，再转多尺寸 WebP。

当前 picture 流水线默认只读取 `picture/zhiyu/` 下的六本 zhiyu 词书，并且每个词需要 `kew-unit` 标签。
因此图片缺口新增词在生成前必须先加入 picture 的补充词书输入（不可把这个补充清单误覆盖掉六本原始词书）。
输入准备好后执行：

```powershell
cd D:\zhiyu\zhiyuguanji\zhiyu_resources\picture
python -m image_gen.exp100 library init --style mixed
python -m image_gen.exp100 library prompts --style mixed
python -m image_gen.exp100 library images --style mixed --serve --port 8766
python -m image_gen.exp100 library export-flat --style mixed --accepted-only
```

前置条件是 ComfyUI `http://127.0.0.1:8188` 在线，且设置 `DEEPSEEK_API_KEY`。
密钥可以通过平台环境变量或 `picture/image_gen/out/deepseek_key.txt`、`picture/image_gen/deepseek_key.txt` 提供；密钥不得提交。
当前 key 已放在 `picture/image_gen/deepseek_key.txt`，已通过一次最小提示词调用验证，不需要把 key 写入源码或命令参数。

对于 runtime 新增的缺图词，可先用 picture 的补充提示词入口生成提示词：

```powershell
cd D:\zhiyu\zhiyuguanji\zhiyu_resources\picture
python -m image_gen.exp100.runtime_prompts --workers 8
```

该入口读取 `asset-diff/image-missing-all.txt` 和 `study_assistant/.../senses_export`，
结果写入 `picture/image_gen/out/exp100/prompts/mixed.json`。支持跳过已有提示词、断点续跑和状态文件 `runtime_prompts_status.json`。

校对采用后的 PNG/WebP 按词形映射到 atlas id，复制到：

```text
assets/atlas/64/<id>.webp
assets/atlas/128/<id>.webp
assets/atlas/256/<id>.webp
assets/atlas/512/<id>.webp
```

只覆盖本次 diff 中的新增/修改图片；复制前备份旧图，复制后重建索引：

```powershell
cd D:\zhiyu\zhiyuguanji\study_assistant
node scripts/content/build-atlas-index.mjs --size 512
```

## 5. 覆盖规则与记录

- 生成结果先放临时/校对目录，确认后再覆盖 `assets`；
- 覆盖音频时同时更新 `word-index.json` 和 `manifest.json`，不能只复制 MP3；
- 图片四档尺寸必须齐全，任何一档缺失都应继续留在图片缺口清单；
- 每次执行保留 `asset-diff/summary.json` 和对应队列，作为本轮发布的差异记录；
- 原生 assets 已有整包备份，例如 `assets/audio-20261220-124050.tar` 和 `assets/atlas-20261220-123315.tar.gz`。

## 6. 2026-12-22 实际跑通记录

本次已按流程执行导出、差异审计、Seed-VC 小批量验证、Kokoro 试生成、发布覆盖和二次审计：

```text
runtime 目标：12,653 个单词 + 2,233 个词组 = 14,886 条
音频初始缺口：3,463（单词 1,761，词组 1,702）
音频队列：美音改音色 3,326，待下载 0，Kokoro 生成 137
图片初始缺口：3,312（单词 1,639，词组 1,673）
```

实际音频闭环：

1. 启动 `zhiyu_resources/tts/service` 的 Kokoro-82M / `af_heart`，健康检查成功；
2. 对 `audio-tts.txt` 中的 `accessary` 执行 `tts:assets`，生成 26,112 字节 MP3；
3. 执行 `publish-audio-profile.mjs`，写入 `assets/audio/us-female/word/accessary.mp3`，并更新 `word-index.json` 和 `manifest.json`；
4. 再次执行差异审计，音频缺口变为 3,462，`audio-tts.txt` 变为 136，证明覆盖和索引更新生效。
5. WSL Seed-VC 单条 `ai` 和小批量 4 条均成功（4/4，121 秒，含模型加载）；
6. 已启动 3,326 条 Seed-VC 后台批处理：6 个并发进程，输入 8 个分区，状态和日志位于 `server/data/artifacts/english/seedvc-all-words/`。

本次受阻断的部分：

- `audio-voice-convert.txt` 当前为 3,326；已切换为 WSL Seed-VC 后台执行，当前机器无可用 CUDA，走 CPU 多进程，预计需要数小时；
- `audio-download.txt` 当前为 0，说明 Superwords 上可下载的音色文件已经全部落在 `all_words`；
- DeepSeek 提示词阶段已验证：`picture/image_gen/deepseek_key.txt` 可被自动读取，`accessary` 的意境提示词生成成功；
- runtime 缺图提示词已全部生成：3,312 / 3,312 条，`prompts/mixed.json` 中无缺失、无空 prompt，全部带 `negative_en` 和 `rationale_zh`；
- ComfyUI 8188 未启动、picture 没有已完成图片输出，且当前 picture 只内置六本 zhiyu 词书，还没有接入 runtime 新增词的补充输入，因此 3,312 条图片缺口尚未出图；
- 当前没有视频资源目录，视频同步尚未实现。
