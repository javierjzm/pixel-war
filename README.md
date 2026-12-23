# Pixel World War I

React + Vite (`apps/web`), Fastify + Prisma (`apps/api`), PostgreSQL, Caddy. Diseños en `design/`.

## Desarrollo

```sh
npm install
npm run generate -w api
npm run dev:services          # Postgres en :5433, Mailpit en http://localhost:8025
cd apps/api && node --env-file=../../.env.dev ../../node_modules/prisma/build/index.js migrate deploy && cd ../..
npm run dev:api               # terminal 1
npm run dev:web               # terminal 2, http://localhost:5173
```

Tests: aplica las migraciones igual con `.env.test` y ejecuta `npm test`. Tipos: `npm run typecheck`.

## Servidor

Primera vez: clonar el repo, `cp .env.example .env`, rellenarlo y ejecutar `./deploy.sh`.
Después, cada despliegue es `./deploy.sh`: hace `git pull`, construye, migra y reinicia.

- Cloudflare en modo SSL **Full (strict)**. Caddy obtiene el certificado solo.
- En el firewall de Hetzner, abrir 22, 80 y 443. Limitar 80 y 443 a las IP de Cloudflare.
- Hetzner bloquea por defecto los puertos 25 y 465 de salida: usar SMTP por el 587.
