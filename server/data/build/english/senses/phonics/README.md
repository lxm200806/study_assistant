# 自然拼读源（build 层）

本目录独立维护音素和字母组合，不混入单词/词组词典；服务端词义查询不直接读取这里。

## 文件

- `phonemes.json`：全部音素/发音单元，按符号索引。字段：
  - `symbol`：与词条扩展的 `pronunciation.phonemes[].symbol` 一致；
  - `audio`：已有发音音频相对路径（可能多个变体）；
  - `occurrences`：在现有词条拆分中出现的次数，便于排优先级；
  - `letterCombinations`：对应的字母组合；
  - `examples`：最多 20 个示例词（优先短词）。
- `letter-combinations.json`：全部字母组合，按拼写索引。字段：
  - `letters`：字母组合；
  - `phonemes`：对应音素；
  - `audio`：相关音素音频路径；
  - `occurrences`：出现次数；
  - `examples`：最多 20 个示例词。

当前源从 `runtime/english/enrichment` 的音节/音素拆分整理而来；之后由人工维护。
执行 `cd server && npm run cidian:build` 会同步到 `runtime/english/phonics/` 并生成
`manifest.json`，供配音和图片素材流程使用。
