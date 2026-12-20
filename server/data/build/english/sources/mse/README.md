# MSE（KET / PET）

与全部词书同一流程：

| 文件 | 作用 |
| --- | --- |
| `data/runtime/english/senses/{a-z}.json` | 释义（字母分片） |
| `data/runtime/english/units/mse-ket.json` 等 | 单元顺序 |
| `data/runtime/english/books/mse-ket.json` 等 | 编排生成的课表 |
| `data/downloads/english/mse/mse-ket.txt` 等 | 剑桥 PDF 提取的本地词表（gitignore） |

```bash
npm run cishu:bianpai -- mse-ket
npm run tongbu:cishu -- --force mse-ket
```
