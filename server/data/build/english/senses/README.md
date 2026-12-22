# 英文词典源分片（build 层）

这里是完整英文词典的唯一维护源，按首字母分为 `a.json`–`z.json` 和 `_.json`。

- 词条以紧凑 JSON 存储；`pos` 写入时归一到规范词性。
- `kind`（`word` / `phrase`）由拼写规则在读取时计算，不再写入分片。
- 词典维护脚本通过 `loadSourceSenses()` 读取完整源库，通过 `saveGlobalSenses()` /
  `saveGlobalSenseShards()` 写回本目录。
- 服务端运行时不直接读取本目录；修改词条或书目引用后必须重建发布包：

```bash
cd server
npm run cidian:build
```

`cidian:build` 会从完整源词典筛出 books、units、heteronyms 引用的词条，生成
`runtime/english/senses/`。本目录不进入生产镜像。
