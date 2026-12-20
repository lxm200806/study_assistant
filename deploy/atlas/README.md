# 词光图鉴 / 词典音频自托管（极空间 / NAS Docker）

> **日常更新用打包脚本**：`npm run compress:audio` / `npm run compress:atlas` 在 `assets/` 下生成 `audio-<时间戳>.tar` / `atlas-<时间戳>.tar.gz`，手工上传到 NAS 的 `Z:\static\`（对应 `/vol1/1000/docker/study-assets`）后解压即可。当前音频目录为 `assets/audio/us-female/`，访问路径 `/static/audio/us-female/...`。详见根目录 `README.md`「资源打包」与 `deploy/README.md`。下面的手工 tar/scp 方式同样可用。

把 `assets/atlas`（4 档 WebP + 索引）和 `assets/audio`（预渲染单词/例句 MP3）
放到极空间，用同一个 Nginx 容器做只读静态分发，再通过路由器端口转发对外提供。
图鉴由前端 `VITE_ASSET_BASE` 直接加载；音频由 API 命中后 302 到
`TTS_ASSET_BASE_URL`，字节不再经过应用服务器。

> 两个目录都不入 git：`assets/atlas/`、`assets/audio/` 与 `deploy/atlas/atlas|audio/`
> 都已加入 `.gitignore`。

## 目录结构

```text
deploy/atlas/
├── compose.yaml          # HTTP：Nginx，默认 8090 端口
├── nginx.conf
├── compose.https.yaml    # 可选：HTTPS，Caddy 自动证书
├── Caddyfile.example     # 复制为 Caddyfile 并改域名
├── atlas/                # 图鉴文件（本机可放这里，或使用 NAS 绝对路径）
│   ├── 64/
│   ├── 128/
│   ├── 256/
│   ├── 512/
│   └── word-to-id.json
└── audio/                # 音频资产（同样可改用 NAS 绝对路径）
    └── kokoro-us-female-af_heart/
        ├── words/
        ├── examples/
        └── manifest.json
```

图片有增删后，先在仓库根目录重新生成索引：

```bash
npm run atlas:index
```

## 1. 上传到极空间

4.6 万个图鉴小文件不要用网页/App 上传，用同局域网 SMB + robocopy：

```bat
robocopy "D:\lixm\study_assistant\assets\atlas" "\\192.168.31.x\study-atlas\atlas" /MIR /MT:16 /R:2 /W:2
```

音频库约 2GB、3.5 万个小文件，建议先打包再上传。仓库根目录提供一键脚本：

```bash
npm run compress:atlas   # 生成 assets/atlas-<时间戳>.tar.gz
npm run compress:audio   # 生成 assets/audio-<时间戳>.tar（MP3 已压缩，默认不再 gzip）
```

Windows 下也可以直接双击 `assets\compress-atlas.bat` / `assets\compress-audio.bat`
（结束后窗口会停住；`--out` 等参数仍可从命令行传给 bat）。

然后上传并解压（以实际生成的文件名为准）：

```bash
scp assets/audio-<时间戳>.tar lixm@192.168.31.x:/tmp/
# NAS 上：
mkdir -p /vol1/1000/docker/study-assets/audio
tar -C /vol1/1000/docker/study-assets/audio --strip-components=1 -xf /tmp/audio-<时间戳>.tar
```

极空间文件管理里先建共享目录（如 `study-assets`）并开启 SMB。
最终 NAS 路径示例：`/vol1/1000/docker/study-assets/atlas|audio/...`
（以极空间 Docker 界面显示为准）。

## 2. 启动容器

在极空间 Docker 的 Compose 项目里，把 `compose.yaml` 和 `nginx.conf` 放好，
并把 `ATLAS_DIR` / `AUDIO_DIR` 改成实际路径：

```bash
ATLAS_DIR=/vol1/1000/docker/study-assets/atlas \
AUDIO_DIR=/vol1/1000/docker/study-assets/audio \
docker compose -f compose.yaml up -d
```

或直接在极空间 Docker 界面里新建项目、粘贴 compose 内容，修改挂载路径。

局域网验证：

```bash
curl -I http://192.168.31.x:8090/static/atlas/512/abandon.webp
curl -o /dev/null -w "%{http_code}\n" http://192.168.31.x:8090/static/atlas/word-to-id.json
curl -o /dev/null -w "%{http_code}\n" http://192.168.31.x:8090/static/audio/kokoro-us-female-af_heart/words/t/they.mp3
```

## 3. 端口转发

路由器添加：

```text
外部 18080/TCP → 192.168.31.x:8090
```

用手机 4G（断开 Wi-Fi）验证公网可访问：

```bash
curl -I http://<公网IP>:18080/static/atlas/512/abandon.webp
```

若不通：确认宽带是否有公网 IP；CGNAT / 运营商封端口时需要改用 frp、
Cloudflare Tunnel 或极空间自带远程访问。

## 4. 前端配置

| 端 | 配置 |
|----|------|
| 旧 H5 构建 | `VITE_ASSET_BASE=http://<公网IP>:18080 npm run build:h5` |
| 生产 Docker | `.env.prod` 设 `VITE_ASSET_BASE=http://<公网IP>:18080` 后重新构建 web 镜像 |
| APPX Web/MP/App | 改 `appx/config/env.ts` 的 `LAN_ASSET_BASE`，或运行时覆盖 storage key `appxAssetBase` |
| API 音频重定向 | `server/.env` / `.env.prod` 设 `TTS_ASSET_BASE_URL=http(s)://<域名或NAS>:<端口>/static/audio`；命中预渲染音频时 API 返回 302，音频直连 NAS |
| 微信开发者工具 | 详情 → 本地设置 → 勾选「不校验合法域名」（仅开发/测试） |

访问路径约定：

```text
<VITE_ASSET_BASE>/static/atlas/word-to-id.json
<VITE_ASSET_BASE>/static/atlas/<64|128|256|512>/<id>.webp
<TTS_ASSET_BASE_URL>/<profile>/words|examples/...
```

`TTS_ASSET_BASE_URL` 也建议配置到微信后台的 request/downloadFile 合法域名；
H5 若页面是 HTTPS，音频地址也必须是 HTTPS。

## 5. HTTPS（小程序正式版必须）

微信正式版不接受 IP + 端口，需要 HTTPS 域名（已备案，并加入小程序后台合法域名）。

1. 域名 A 记录指向公网 IP，路由器转发 80/443。
2. `cp Caddyfile.example Caddyfile`，改域名和邮箱。
3. 启动：

```bash
ATLAS_DIR=/vol1/1000/docker/study-assets/atlas \
AUDIO_DIR=/vol1/1000/docker/study-assets/audio \
docker compose -f compose.https.yaml up -d
```

Caddy 自动申请/续期证书；之后
`VITE_ASSET_BASE=https://cdn.example.com`、
`TTS_ASSET_BASE_URL=https://cdn.example.com/static/audio`。

## 注意

- 容器只读挂载图鉴和音频，只暴露 `/static/atlas/`、`/static/audio/`，其它路径 404。
- 索引 `word-to-id.json`、`profiles.json`、`word-index.json`、`examples-index/*.json`
  缓存 10 分钟，图片和音频缓存 7 天；更新资源后重新生成/同步。
- 发布前可运行 `cd server && npm run tts:verify -- --remote <音频根地址>` 校验
  本地索引/文件一致性，并对 NAS 做 HEAD 抽样。
- 如果 H5 站点是 HTTPS，资产也必须是 HTTPS，否则浏览器按混合内容拦截。
- 公网 HTTP 仅用于开发/内测，正式发布走 HTTPS 域名。
