FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci

FROM deps AS web-build
ARG VITE_LEGAL_NAME VITE_LEGAL_TAX_ID VITE_LEGAL_ADDRESS VITE_LEGAL_EMAIL
COPY shared shared
COPY apps/web apps/web
RUN npm run build -w web

FROM node:24-alpine AS api
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
RUN npm ci --omit=dev -w api
COPY shared shared
COPY apps/api apps/api
RUN npm run generate -w api
USER node
WORKDIR /app/apps/api
CMD ["sh", "-c", "npx prisma migrate deploy && exec node src/server.ts"]

FROM caddy:2-alpine AS web
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/apps/web/dist /srv

FROM postgres:17-alpine AS backup
RUN apk add --no-cache rclone
COPY docker/backup.sh /usr/local/bin/backup.sh
ENTRYPOINT ["sh", "/usr/local/bin/backup.sh"]
