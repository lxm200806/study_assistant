# 英文词典源（build 层）

这里是完整英文词典和自然拼读的唯一人工维护源，按用途分类：

```text
senses/
  words/                  # 单词：按拼写前缀分目录，例如 a/ap.json、c/co/cof.json
  phrases/                # 词组：按拼写前缀分目录，例如 h/ha/hal.json
  letters/letters.json    # 单字母：a–z，共 26 条
  phonics/
    phonemes.json               # 全部音素/发音单元
    letter-combinations.json    # 全部字母组合
```

- `.` 等非字母开头词条归入 `words/_/`；单字母不在 words 中，由 `letters/` 维护。
- 路径按字母顺序定位：忽略空格、连字符和标点后默认取前 2 个字母；某前缀超过 500 条时继续增加一个字母层级，直到单片不超过 500 条。
- 例如 `apple` → `words/a/ap.json`，`banana` → `words/b/ba/ban.json`，`coffee` → `words/c/co/cof.json`。
- 为避免 Windows 保留文件名冲突，`con`、`prn`、`aux`、`nul`、`com1`、`lpt1` 等路径段会追加 `_`（如 `con_.json`）。
- 源词条使用 2 空格缩进 JSON，方便人工阅读和修改；只有生成的 runtime 发布包才使用紧凑单行 JSON。
- `pos` 写入时归一到规范词性。
- `kind`（`word` / `phrase`）由拼写规则在读取时计算，不再写入分片。
- 词典维护脚本通过 `loadSourceSenses()` 读取三类词条，通过 `saveGlobalSenses()` /
  `saveGlobalSenseShards()` 自动写回对应分类，不需手工决定目录。
- `phonics/` 独立维护，不混入词义查询；字段说明见 `phonics/README.md`。
- 服务端运行时不直接读取本目录；修改词条、词书或自然拼读后必须重建发布包：

```bash
cd server
npm run cidian:build
```

`cidian:build` 会从完整源词典筛出词书与 heteronyms 引用的词条，生成扁平的
`runtime/english/senses/`；同时把自然拼读源同步到 `runtime/english/phonics/`。
本目录不进入生产镜像。
