#!/bin/sh
# Run on the server, inside the cloned repo.
set -eu
cd "$(dirname "$0")"

value() { sed -n "s/^$1=//p" .env | tail -n 1; }
[ -f .env ] || { echo "Falta .env: cp .env.example .env y rellénalo." >&2; exit 1; }
for name in SITE_ADDRESS PUBLIC_URL POSTGRES_PASSWORD; do
  [ -n "$(value $name)" ] || { echo "Falta $name en .env" >&2; exit 1; }
done
[ "$(value SITE_ADDRESS)" != example.com ] || { echo "SITE_ADDRESS sigue siendo example.com" >&2; exit 1; }
for name in LEGAL_NAME LEGAL_TAX_ID LEGAL_ADDRESS LEGAL_EMAIL GOOGLE_CLIENT_ID TURNSTILE_SITE_KEY PAYPAL_CLIENT_ID STRIPE_SECRET_KEY AD_VIDEO_URL BACKUP_REMOTE; do
  [ -n "$(value $name)" ] || echo "Aviso: $name está vacío en .env" >&2
done

git pull --ff-only
docker compose build
docker compose up -d --wait --remove-orphans
docker image prune -f
