# 人教 PEP 小学英语（新教材）

词表整理自 [速声英语](https://ss.aihu.cn/books) 公开单元页（`pep-primary-ss-aihu`）。

| 书号 | 册次 | 来源页 |
|------|------|--------|
| `pep-g3a-2024` | 三上 2024 | /books/pep3 |
| `pep-g3b-2025` | 三下 2025 | /books/pep3b |
| `pep-g4a-2025` | 四上 2025 | /books/pep4 |
| `pep-g4b-2026` | 四下 2026 | /books/pep4b |
| `pep-g5a-2026` | 五上 2026 | /books/pep5 |

五下、六年级速声尚未上线；上线后可按同样流程追加。

## 文件

- 单元词表：`data/runtime/english/units/<code>.json`
- 释义种子：`data/build/english/sources/pep/<code>-glosses.json`
- 自编课文：`data/runtime/english/passages/<code>.json`
- 原文槽位：`data/runtime/english/passages/<code>-textbook.json`
- 已授权原文：`<code>-textbook.local.json`（gitignore）

## 同步

```bash
npm run cidian:quezi -- pep-g3a-2024 pep-g3b-2025 pep-g4a-2025 pep-g4b-2026 pep-g5a-2026 --write
npm run cishu:bianpai -- pep-g3a-2024 pep-g3b-2025 pep-g4a-2025 pep-g4b-2026 pep-g5a-2026
npm run tongbu:cishu -- --force pep-g3a-2024 pep-g3b-2025 pep-g4a-2025 pep-g4b-2026 pep-g5a-2026
```

本仓库不收录教材课文原文。

个人课本 Markdown（PEP + 精通）放在 `data/downloads/english/kb/md/`（gitignore）。对齐册次后：

```bash
npm run kb:sync
npm run kb:import
```

会生成 `passages/*-textbook.local.json` 与 `src/data/primary/local/*-textbook.json`。

## 用 zhiyuwords.sqlite 校对 / 补全（PEP + 人教精通）

本地参考库默认放在 `data/build/english/zhiyuwords.sqlite`（gitignore，约 360MB），
也可用 `--sqlite <path>` 指定。工具会按单元对比参考书、补回缺词、纠正错位/词序，
并补全 gloss 种子与全局词典的释义/英美音标。

```bash
cd server
npm run sqlite:check                        # 只审计，报告写 data/artifacts/english/sqlite-reports/
npm run sqlite:check -- pep-g5a-2026        # 只审计一本
npm run sqlite:check -- --list-books        # 列出 SQLite 里全部人教 PEP/精通参考书（含初中/高中）
npm run sqlite:fix -- pep-g5a-2026 jt-g6a-2027   # 按参考书修正；--all-senses 同时补全整个全局词典音标
npm run sqlite:enrich -- --fill-english          # 生成自定义结构的词条扩展（词形/短语/音节）并补缺失英文释义
npm run sqlite:check -- --import <sqliteId>:<code> [--name 名称] [--level 级别]
npm run tongbu:cishu -- --force <codes>     # 同步到数据库
npm run test:vocabulary
```

`--fix` 默认以参考书主单元为准（Unit / Starter Unit / Welcome Unit），删除参考书没有的
PDF 解析残留并记录在报告中；加 `--keep-extras` 可保留。`--force-gloss` / `--force-phonetic`
会用参考值覆盖已有释义/音标。

