# 英语音节运行时数据

本目录由 `cd server && npm run cidian:build` 自动生成，禁止手工修改。
人工维护源在 `server/data/build/english/syllables/{words,phrases}/`，每行：词条<TAB>音节拆分<TAB>音标。
服务端的 `lookupWordEnrichment()` 会优先读取这里覆盖音节。
