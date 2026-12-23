#!/bin/sh
# Run on the server, inside the cloned repo.
set -eu
cd "$(dirname "$0")"
git pull --ff-only
docker compose build
docker compose up -d --wait --remove-orphans
docker image prune -f
