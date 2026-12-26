# syntax=docker/dockerfile:1
# 入口：Caddy 自动申请/续期 HTTPS 证书，并按域名反代内部容器。
FROM caddy:2.10-alpine

COPY deploy/gateway/Caddyfile /etc/caddy/Caddyfile

EXPOSE 80 443

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:2019/config/ || exit 1
