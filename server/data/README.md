# server/data 生命周期约定

`server/data` 按“生命周期 + 语言”分区，避免运行时内容、构建输入、下载原始文件和中间产物互相污染。

```text
server/data/
  runtime/                 # 服务端运行时读取；提交，进 Docker 镜像
    english/
      books/               # 自动生成的运行时词书（按类型/版本分目录 + manifest，禁止手改）
      passages/            # 内置文章；*.local.json 是本地教材叠加（gitignore，不进镜像）
      senses/              # 运行时英文词典子集（cidian:build 生成，随镜像发布）
      phonics/             # 运行时自然拼读（音素与字母组合，cidian:build 生成）
      syllables/           # 运行时音节覆盖（由 build/english/syllables TSV 生成）
      heteronyms.json      # 强异义项注册表（由 build 同步）
      proper-nouns.json    # 专有名词展示/类别注册表（由 build 同步）
    chinese/
      packs/               # 部编语文包，启动时按 hash 同步数据库
      idioms/generated/    # 已提交的成语发布包（生成后提交，运行时读取）

  build/                   # 构建输入；提交，不进 Docker 镜像
    english/
      books/               # 英文词书唯一维护源：按类型分类，K12 按版本分目录
      senses/              # 英文词典完整源：words/ phrases/ 按拼写前缀分片，另有 letters/ + phonics/（人工维护）
      syllables/           # words/ phrases/ 两类音节 TSV（每行 词条<TAB>拆分<TAB>音标）
      heteronyms.json      # 强异义项注册表维护源
      proper-nouns.json    # 专有名词注册表维护源
      zhiyuwords.sqlite    # 本地参考库（gitignore，仅供 sqlite:* 审计/导入）
    chinese/
      idioms/              # 成语唯一词条、分题型题卡、核验记录
        archive/           # 停用词条与 thuocl 原始词频表

  downloads/               # 下载/本地私有原始文件；gitignore，不进镜像
    english/
      kb/                  # 教材 PDF / 抽取 Markdown（版权内容）
      mse/                 # 剑桥词表提取文本 *.txt
      dictionary/          # ecdict / en-dict-cache 等
    chinese/               # idiom-xinhua.json 等下载词典

  artifacts/               # 工具输出/运行时生成物；gitignore，不进镜像
    english/
      migration-reports/   # content:id-preflight
      audio-reports/       # tts:audit
      tts-export/          # tts:pregenerate
      tts-cache/           # TTS_CACHE_DIR 默认值
    chinese/
      official/            # seedChineseIfEmpty() 生成的官方语文包
```

## 规则

1. **runtime/**：服务端启动/请求时直接读取，全部由 build 源自动生成。必须提交；禁止手工修改，也不要放报告、缓存、导出文件。
2. **build/**：只在离线构建/导入时使用。提交小的源文件；大的/私有的放 `downloads/`。
3. **downloads/**：下载或本地私有的原始文件，gitignore；绝不提交、绝不进镜像。
   `downloads/english/kb/README.md` 是唯一随仓库提交的说明文件。
4. **artifacts/**：脚本输出和运行时生成物，gitignore；运行时按需创建目录。
5. 新增路径时同步更新：
   - `server/src/data/paths.ts`（运行时/脚本统一入口）
   - `.gitignore` 与 `.dockerignore`
   - `server/data/README.md` 和 `doc/`
6. `server/tmp` 是工具临时目录（不在 `data` 下）；内容 ID 迁移等报告统一写到 `artifacts/english/migration-reports`。

## 镜像与本地

- Docker 只复制 `server/data`，`.dockerignore` 排除 `build/`、`downloads/`、`artifacts/`
  和 `runtime/english/passages/*.local.json`；因此镜像只包含真正的运行时内容。
- `CHINESE_DATA_ROOT` 可覆盖语文运行时根目录（默认 `runtime/chinese`），其下需要
  `packs/` 和 `idioms/generated/`。
- 本地音频资产在 `assets/audio`（gitignore），不在 `server/data`；生产通过
  `audio_assets` 卷挂到 `/app/data/audio`。
