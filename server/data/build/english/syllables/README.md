# 英语音节拆分维护源（build 层）

本目录直接供人工维护，并与词典分类保持一致：

```text
syllables/
  words/                  # 单词音节：a.txt–z.txt + _.txt
  phrases/                # 词组读音拆分：a.txt–z.txt + _.txt
  README.md
```

单字母不在本目录重复维护，统一看 `build/english/senses/letters/letters.json`。

每行一条，三列用 **Tab** 分隔：

```text
词条<TAB>音节/词组拆分<TAB>音标
banana	ba·na·na	bə·ˈnɑː·nə
apple	a·pple	ˈæ·p(ə)l
half past five	half·past·five	hɑːf·pɑːst·faɪv
```

- 空行和 `#` 开头的注释行会被忽略。
- `words/` 每行只能有一个不含空格的单词；`phrases/` 的第一列可以包含空格。
- 音节之间统一用 `·` 分隔（不要用 `-`，避免和 `T-shirt` 这类词本身的连字符混淆）；去掉分隔符和非字母数字后应与第一列一致。
- 第三列的音节边界也使用 `·`；修改后会在下一次构建中覆盖运行时的音节拆分和主音标。
- 生成运行时数据并同步到系统：

```bash
cd server
npm run cidian:build
```

生成结果在 `server/data/runtime/english/syllables/`，同时服务端词条扩展会优先读取这里的音节。
本目录不进入生产镜像。
