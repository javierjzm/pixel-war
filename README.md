# Pixel World War I

React + Vite (`apps/web`), Fastify + Prisma (`apps/api`), PostgreSQL, Caddy. Diseños en `design/`.

## Desarrollo

```sh
npm install
npm run generate -w api
npm run dev:services          # Postgres en :5433, Google de pruebas en :4011, Mailpit en :8025
npm run migrate:dev -w api
npm run seed                  # opcional: mapa de demostración
npm run dev:api               # terminal 1
npm run dev:web               # terminal 2, http://localhost:5173
```

Tests: `npm run migrate:test -w api` y `npm test`. Tipos: `npm run typecheck`. GitHub ejecuta todo esto en cada push, y construye las imágenes de Docker ([tests.yml](.github/workflows/tests.yml)); si algo falla, avisa por correo.

## Servidor

Primera vez: clonar el repo, `cp .env.example .env`, rellenarlo y ejecutar `./deploy.sh`.
Después, cada despliegue es `./deploy.sh`: avisa de lo que falte en `.env`, hace `git pull`, construye, migra y reinicia.

Preparar un servidor nuevo (Debian o Ubuntu, como root):

```sh
curl -fsSL https://get.docker.com | sh
git clone https://github.com/javierjzm/pixel-war.git && cd pixel-war
cp .env.example .env && nano .env
./deploy.sh
```

- Cloudflare en modo SSL **Full (strict)**. Caddy obtiene el certificado solo.
- En el firewall de Hetzner, abrir 22, 80 y 443. Limitar 80 y 443 a las IP de Cloudflare.
- Hetzner bloquea por defecto los puertos 25 y 465 de salida: si activas el correo, SMTP por el 587.

## Cuentas

Se entra como invitado, con nombre, bandera y una cookie. "Continuar con Google" guarda la cuenta, y es obligatorio para comprar, ver anuncios e invitar amigos. Solo se guarda el identificador de Google, no el correo.

En Google Cloud: crear un cliente OAuth de tipo **aplicación web** con la redirección `https://<dominio>/api/auth/google/callback`, publicar la app ("In production") y rellenar `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`. No hace falta verificación: solo se pide la identidad.

El registro por correo sigue programado. Se activa al rellenar `SMTP_URL`.

## Mapa

`shared/map` se genera con `npm run build:map`: proyección Equal Earth, casillas de 20 × 20 km de igual superficie.
Las banderas del mapa se empaquetan con `npm run build:flags` (repetir al añadir un país).
**No lo regeneres con la partida empezada**: cambia la numeración de las casillas. Por lo mismo, en `shared/countries.ts` solo se añaden países al final.

## Calendario

La partida va del 1 de enero de 2027 al 1 de enero de 2028, a las 00:00 de Madrid. Se cambia con `GAME_START` y `GAME_END` en `.env`. La venta cierra una hora antes del final. Cada mes gana la bandera con más pintadas de ese mes; se calcula del historial, sin tareas programadas. Al terminar, la portada muestra el país ganador y ya no se puede pintar. **No adelantes el final con la partida empezada**: hay quien ha pagado contando con esa fecha.

## Pagos y anuncios

Se activan al rellenar sus variables en `.env` (ver `.env.example`). Vacías, sus botones no aparecen.

Al devolver un pago desde Stripe, o si el banco lo anula, sus pintadas se retiran solas del saldo. Las ya usadas no se recuperan. Si ganas la disputa, devuélvelas con el comando `pintadas`.

Stripe:

1. En **Configuración > Métodos de pago**, activar los que se quieran (tarjeta, Bizum, PayPal, Apple Pay, Google Pay). La página de pago los muestra sin tocar código.
2. En **Desarrolladores > Webhooks**, crear uno hacia `https://<dominio>/api/shop/webhook` con los eventos `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded` y `charge.dispute.created`.
3. Poner la clave secreta y el secreto del webhook en `.env` y desplegar.

Para probar sin dinero real: las claves `sk_test_` y la tarjeta `4242 4242 4242 4242`.

## Invitaciones

Cada jugador con cuenta guardada tiene su enlace, `/i/<nombre>`, y una imagen para su story con ese enlace. Gana 10 pintadas por cada amigo que entre por él, reciba el regalo de bienvenida y guarde su cuenta con Google, hasta 10 amigos cada 24 horas (`INVITE_REWARD` e `INVITES_PER_DAY` en `shared/game.ts`).

El sticker del enlace lo pega el jugador: Instagram no deja ponerlo desde una web.

La vista previa en WhatsApp, X, etc. sale de las etiquetas `og:` de `apps/web/index.html` y de `apps/web/public/preview.jpg`. Caddy pone el nombre del jugador en el título; usa `PUBLIC_URL`, que debe ser el dominio real.

## Mención en Instagram (opcional)

Sin configurar, no aparece. Configurado, da otras 10 pintadas: el jugador menciona la cuenta en su story, recibe un código por mensaje y lo escribe en la web. Un premio por cuenta de Instagram.

1. Cuenta de Instagram profesional y app en developers.facebook.com con **Instagram API with Instagram Login**.
2. Permisos `instagram_business_basic` e `instagram_business_manage_messages`. Generar el token de la cuenta.
3. Rellenar las cuatro variables `INSTAGRAM_*` y desplegar. El token se renueva solo.
4. Webhook `https://<dominio>/api/instagram/webhook`, campo `messages`, con el mismo `INSTAGRAM_VERIFY_TOKEN`.
5. Activar los avisos de la cuenta y publicar la app (modo Live):
   `curl -X POST "https://graph.instagram.com/v27.0/me/subscribed_apps?subscribed_fields=messages" -H "Authorization: Bearer TOKEN"`

Las menciones de perfiles privados solo llegan si ese perfil sigue a la cuenta del juego.

## Multicuentas

- Una cuenta de Google, una cuenta de juego.
- Con el registro por correo: se ignoran los alias (`ana+1@`, puntos de Gmail) y se rechazan los correos temporales (`npm run update:disposable` actualiza la lista).
- Cloudflare Turnstile en el registro, al rellenar `TURNSTILE_SITE_KEY` y `TURNSTILE_SECRET_KEY`.
- Las 10 pintadas gratis se dan una vez por navegador y a `GIFTS_PER_NETWORK` cuentas por IP cada 24 h. El resto puede jugar, sin regalo. Las redes móviles comparten IP: no conviene bajarlo mucho.

## Moderación

Los nombres ofensivos o que imitan al equipo se rechazan (`apps/api/src/names.ts`). Lo demás, desde el servidor:

```sh
docker compose exec api node src/admin.ts            # lista de comandos
docker compose exec api node src/admin.ts resumen    # jugadores, casillas y ventas
docker compose exec api node src/admin.ts expulsar NOMBRE
```

## Backups

El servicio `backup` guarda una copia en `./backups` al arrancar y cada 6 h, durante 14 días. Con `BACKUP_REMOTE` la sube también fuera.

```sh
docker compose stop api
docker compose exec -T db pg_restore -U pixelwar -d pixelwar --clean --if-exists < backups/FICHERO.dump
docker compose start api
```
