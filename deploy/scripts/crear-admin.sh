#!/usr/bin/env bash
# Crea o reasigna un PlatformAdmin en producción. Pide los datos en pantalla.
# La contraseña no se muestra al escribirla y no queda en el historial de la shell.
set -euo pipefail
cd "$(dirname "$0")/../.."

read -rp "Correo del PlatformAdmin: " PLATFORM_ADMIN_EMAIL
read -rp "Nombre: " PLATFORM_ADMIN_NAME
read -rsp "Contraseña nueva (no se muestra): " PLATFORM_ADMIN_PASSWORD; echo
export PLATFORM_ADMIN_EMAIL PLATFORM_ADMIN_NAME PLATFORM_ADMIN_PASSWORD

sudo -E docker compose -f deploy/compose.yaml --env-file deploy/.env run --rm --no-deps \
  --entrypoint "" \
  -e PLATFORM_ADMIN_EMAIL -e PLATFORM_ADMIN_NAME -e PLATFORM_ADMIN_PASSWORD \
  migrate sh -c 'cd /repo/apps/api && /repo/apps/api/node_modules/.bin/ts-node --transpile-only scripts/seed-platform-admin.ts --rotate-password'

unset PLATFORM_ADMIN_PASSWORD
echo "Listo. Repite con el siguiente administrador."
