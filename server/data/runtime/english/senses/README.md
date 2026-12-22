# 英文运行时词典发布包

本目录由 `cd server && npm run cidian:build` 自动生成，禁止手工修改。
完整词典源在 `server/data/build/english/senses/`。

- 只包含词书维护源与 heteronyms 实际引用的词条。
- 生成时使用紧凑 JSON，`kind` 在读取时由拼写规则计算。
- 服务端通过 `loadGlobalSenses()` / `lookupSense()` / `loadSenseHeads()` 读取本目录。
- 修改源词典、词书源或引用关系后，运行 `npm run english:build` 重建。
