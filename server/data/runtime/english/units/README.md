# 词书单元表（统一）

每本书一份：`<code>.json`。

**编排课表**（生成 `books/<code>.json` 顺序）：

```bash
cd server
npm run cishu:bianpai -- kew1200
npm run cishu:bianpai                 # 全部已注册书
npm run cishu:bianpai -- --init       # 缺 units 时从现有 books 生成
```

改完单元顺序后务必：

```bash
npm run tongbu:cishu -- --force 书号
```

释义不在这里，在 `data/runtime/english/senses/{a-z}.json`（字母分片）。

## 知语主题词汇（自研主题词书）

`zhiyu-a1` … `zhiyu-c2` 由全局词典生成：一个 CEFR 级别一册，一个主题一个单元（约 20 词）；
词数和主题都按高频优先排序，小主题并入「综合单元」，大主题拆成多个连续单元。

```bash
cd server
npm run zhiyu:build            # 重新生成 units + books；加 --dry-run 只看统计
npm run tongbu:cishu -- --force zhiyu-a1 zhiyu-a2 zhiyu-b1 zhiyu-b2 zhiyu-c1 zhiyu-c2
```

编排逻辑在 `scripts/vocabulary-import/zhiyu-layout.ts`，单测同目录 `zhiyu-layout.test.ts`。
