# 英文词书维护源（build 层）

这里是全部英文词书的唯一人工维护位置。每本书只定义元数据、单元规划和词序，不保存词义、音标或例句；这些内容统一从 `server/data/build/english/senses/` 的完整词典读取。

## 目录分类

```text
books/
  k12/
    pep/                    # 人教 PEP：小学 / 初中 / 高中
    jt/                     # 人教精通
    jj/                     # 冀教版：一起 / 三起 / 初中 / 高中
  series/
    xsw/                    # 外研新思维
    reading-explorer/       # Reading Explorer
    oxford-discover/        # Oxford Discover
    power-up/               # Power Up
  exam/
    mse/                    # 剑桥 MSE KET / PET
    cnexam/                 # 中考 / 高考 / 四级 / 六级
  graded/
    kew/                    # 1200 / 4500 / 7200 高频词
  zhiyu/                    # 知语主题词汇
    extras/                 # 只供运行时拼装的附加单元（如 A1 测试课）
```

文件名就是书的 `code`，例如 `k12/pep/pep-g3a-2024.json`。

## 文件结构

```json
{
  "code": "pep-g3a-2024",
  "name": "人教 PEP 三上（新课标）",
  "description": "……",
  "level": "小学三上",
  "targetWordCount": 107,
  "source": "……",
  "listSource": "pep-primary-ss-aihu",
  "units": [
    { "id": "u1", "title": "Unit 1 Making friends", "words": ["name", "nice"] }
  ]
}
```

- `units` 是单元规划和唯一学习顺序。
- `words` 中的字符串可以是 `word`，也可以是 `word#senseKey`（例如 `china#country`、`may#month`）来指定词典义项。
- 不写 `meaning`、`phonetic`、`examples` 等词义字段。
- 可选的 `theme` 只描述单元主题，不放词义。

## 生成运行时

```bash
cd server
npm run english:build
```

等价地可以分别执行 `npm run cidian:build`（词典与注册表）和 `npm run cishu:build`（词书）。
生成结果写入 `server/data/runtime/english/books/`，目录与这里一一对应；`runtime` 是只读成品，禁止手工修改。

## 导出汇总词表

排除 `zhiyu/` 后，可把其余全部词书汇总为两份纯文本：

```bash
cd server
npm run books:export-terms
```

输出到 `server/data/build/english/exports/`：

- `books-words.txt`：单词，一行一个；
- `books-phrases.txt`：词组，一行一个（含空白即视为词组）。

同一拼写跨书去重，`word#senseKey` 只保留 `word`，统一小写并排序；连字符词和缩写仍归入单词。

只导出 runtime 实际使用的资产制作清单：

```bash
npm run runtime:export-assets
```

输出到同一 `exports/` 目录：`runtime-words.txt`（单词音频和图片候选）、
`runtime-phrases.txt`（只有音频）、`runtime-sense-keys.txt`（需要按义项区分图片的同形词）。
