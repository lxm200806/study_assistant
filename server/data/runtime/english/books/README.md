# 英文运行时词书（自动生成）

本目录由 `cd server && npm run cishu:build` 自动生成，禁止手工修改。
人工维护源在 `server/data/build/english/books/`，目录分类与这里一一对应。

- K12：`k12/<版本>/<code>.json`，版本为 `pep`、`jt`、`jj`
- 原版/拓展课程：`series/<套系>/<code>.json`
- 考试：`exam/<套系>/<code>.json`
- 高频词：`graded/kew/<code>.json`
- 知语主题词书：`zhiyu/<code>.json`
- `manifest.json`：全部词书的 code、分类、相对路径和词数索引

词书只保存单元规划、学习顺序和选义提示，不保存词义、音标或例句。
这些语义信息由服务端从 `runtime/english/senses/` 按词查询。
