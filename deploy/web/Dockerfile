# syntax=docker/dockerfile:1
# 静态文件来自本机 HBuilderX：cli publish web --project appx
# 产物目录：appx/unpackage/dist/build/web（该目录被 gitignore，不在 CI 上生成）
FROM nginx:1.27-alpine

COPY deploy/nginx/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/nginx/security-headers.conf /etc/nginx/security-headers.conf
COPY appx/unpackage/dist/build/web /usr/share/nginx/html
COPY deploy/ops/ /usr/share/nginx/html/ops/

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
