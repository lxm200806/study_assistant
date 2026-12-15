# syntax=docker/dockerfile:1
FROM nginx:1.27-alpine

COPY deploy/www/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/www/html /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
