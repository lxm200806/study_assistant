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

## 词元与词族清单

`senses/` 根目录下另有两个只处理单词（不处理 `phrases/`）的 JSONL 文件：

- `word-family-map.jsonl`：一行一个原始单词，记录词元 `lemma`、词族 `family`、
  来源和状态。一个词若有多个合法基础词，`lemmas` / `families` 保存完整列表，
  并标记 `shared: true`；`lemma` / `family` 保存最常用的主归属。
  例如 `best` 主归属 `good`，同时列出 `good` 和 `well` 两个词族。
  `status=ok` 表示已归并或默认为基础词头；`ambiguous` / `conflict` /
  `review` 保留 `candidates`，等待人工复核。`homograph` 表示该拼写既能作为屈折形式，
  本身也有独立词形变化且只有一个屈折候选（如 `building`、`left`），不自动归并，
  `candidates` 给出建议词元。
- `word-family.jsonl`：一行一个词族，包含全部词元、成员单词和数量。多词元词族
  只采用 Superwords 中明确的派生关系；连接过宽的普通复合词不会合并。
- 词典都遗漏的带连字符屈折形式（如 `hot-footed`、`hot-footing`、`hot-foots`）
  可用后缀规则兜底，基础词必须已存在；`-ed/-ing` 还要求基础词具有动词义。

重建命令（在仓库根目录执行）：

```bash
cd server
npm run cidian:word-family
```

默认从仓库同级的 `../cidian/kaikki`、`../cidian/superwords` 和
`../cidian/openenglishdict/openepd.json` 读取词源。可以用 `--cidian` 指定词典根目录；
首次扫描 Kaikki 较慢，关系会缓存到 gitignored 的 `server/tmp/`。

## Kaikki 未收录清单

以 Kaikki 英文词典为基准检查当前词条时，顶层 `word` 和 `forms[].form` 都算收录。
两边都找不到的单字和词组会分别写入：

- `kaikki-missing-words.jsonl`
- `kaikki-missing-phrases.jsonl`

每行只保留待复核词条、首条中文释义和义项数量。重建命令：

```bash
cd server
npm run cidian:kaikki-missing
```

## 生成词书引用子集

`senses_export/` 与当前 `senses/` 保持相同的目录和分片结构，`letters/`、`phonics/`、
README 等文件原样复制；区别是 `words/` 和 `phrases/` 的每个分片只保留
`build/english/books` 中实际引用的词条，未命中的分片保留为空 JSON `{}`。

```bash
cd server
npm run cidian:export-subset
```
