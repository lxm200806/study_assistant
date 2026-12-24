# syntax=docker/dockerfile:1
# 静态文件来自本机 HBuilderX：cli publish web --project appx
# 产物目录：appx/unpackage/dist/build/web（该目录被 gitignore，不在 CI 上生成）
FROM nginx:1.27-alpine

COPY deploy/nginx/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/nginx/security-headers.conf /etc/nginx/security-headers.conf
COPY appx/unpackage/dist/build/web /usr/share/nginx/html
# 默认资源根地址；线上可用卷挂载覆盖，改完刷新即可，不必重打镜像
COPY deploy/web/config.json /usr/share/nginx/html/config.json
# 微信域名校验文件（MP_verify_*.txt）等：把文件放入 deploy/web/verify/ 后重新发布 web 镜像
COPY deploy/web/verify/ /usr/share/nginx/html/

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
