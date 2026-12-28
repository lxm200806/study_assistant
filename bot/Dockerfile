# 知语学习机器人镜像：独立运行，只需要 API_BASE 等环境变量，可部署到任意服务器。
# 构建：docker build -t zhiyu-bot bot/
FROM node:20-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production
ENV BOT_STATE_FILE=/data/bot-state.json

COPY package.json index.mjs ./
COPY src ./src

RUN mkdir -p /data
VOLUME ["/data"]

CMD ["node", "index.mjs"]
