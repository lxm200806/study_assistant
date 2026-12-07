# syntax=docker/dockerfile:1
FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY index.html vite.config.ts tsconfig.json tsconfig.node.json ./
COPY src ./src

# 词光图鉴不进镜像：H5 构建通过 CDN/OSS 加载（VITE_ASSET_BASE）
ARG VITE_ASSET_BASE=""
ENV VITE_ASSET_BASE=${VITE_ASSET_BASE}

RUN node ./node_modules/@dcloudio/vite-plugin-uni/bin/uni.js build

# ---------------------------------------------------------------------------
FROM nginx:1.27-alpine

COPY deploy/nginx/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/nginx/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=builder /app/dist/build/h5 /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
