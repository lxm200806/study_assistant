# 英文运行时词典发布包

本目录由 `cd server && npm run cidian:build` 自动生成，请勿手工修改。
完整词典源在 `server/data/build/english/senses/`。

- 只包含 books、units、heteronyms 实际引用的词条，供服务端请求时加载。
- 生成时使用紧凑 JSON，`kind` 在读取时由拼写规则计算。
- 服务端通过 `loadGlobalSenses()` / `lookupSense()` / `loadSenseHeads()` 读取本目录。
- 修改源词典或词书引用后，重新运行 `npm run cidian:build` 并提交本目录变更。
