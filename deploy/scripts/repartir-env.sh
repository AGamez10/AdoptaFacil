#!/usr/bin/env bash
# Reparte el .env de la raíz entre deploy/.env y deploy/api.env.
# Uso, desde la carpeta AdoptaFacil:   bash repartir-env.sh
# - No borra nada: guarda copia de los dos archivos y solo AGREGA las variables
#   que todavía no tengan.
# - Omite lo que el compose ya pone solo y lo que es solo de desarrollo.
# - Solo imprime NOMBRES de variables, nunca valores.
set -euo pipefail
SRC=.env; DEP=deploy/.env; API=deploy/api.env
[ -f "$SRC" ] || { echo "No encuentro $SRC: corre esto dentro de la carpeta AdoptaFacil"; exit 1; }
stamp=$(date +%Y%m%d-%H%M%S)
for f in "$DEP" "$API"; do [ -f "$f" ] && cp -p "$f" "$f.copia-$stamp"; touch "$f"; done

# Van a deploy/.env (las lee el compose y Caddy).
deploy_re='^(RELEASE|APP_DOMAIN|ACME_EMAIL|POSTGRES_USER|POSTGRES_PASSWORD|POSTGRES_DB|APP_DB_PASSWORD|JWT_SECRET|SIGNATURE_ENCRYPTION_KEY|STORAGE_MAX_FILE_MB|PORTALS_TLS|CLOUDFLARE_API_TOKEN|NAMECHEAP_[A-Z_]+|VITE_[A-Z0-9_]+|CUSTOM_DOMAINS|BACKUP_[A-Z_]+|ALERT_WEBHOOK_URL|TRUST_PROXY_HOPS|API_DB_POOL_SIZE)$'
# No van a ningún lado: el compose ya las pone, o son solo de desarrollo/sandbox.
skip_re='^(APP_ROLE|NODE_ENV|API_PORT|PORT|DATABASE_[A-Z_]+|REDIS_[A-Z_]+|API_CORS_ORIGIN|WEB_BASE_URL|STORAGE_DISK_ROOT|STORAGE_PUBLIC_BASE_URL|THROTTLER_STORAGE|HTTP_ACCESS_LOG|MERCADOPAGO_TEST|MERCADOPAGO_TEST_PAYER_EMAIL|MERCADOPAGO_OAUTH_TEST_TOKEN|MERCADOPAGO_BASE_URL|MERCADOPAGO_AUTHORIZE_URL|MERCADOPAGO_OAUTH_REDIRECT_URI|API_PUBLIC_BASE_URL)$'

has() { grep -qE "^[[:space:]]*$1=" "$2"; }
added_dep=(); added_api=(); skipped=(); empty=(); already=()
while IFS= read -r line || [ -n "$line" ]; do
  [[ "$line" =~ ^[[:space:]]*([A-Z][A-Z0-9_]*)=(.*)$ ]] || continue
  key="${BASH_REMATCH[1]}"; val="${BASH_REMATCH[2]}"
  if [[ "$key" =~ $skip_re ]]; then skipped+=("$key"); continue; fi
  if [[ -z "${val//[[:space:]\"\']/}" ]]; then empty+=("$key"); continue; fi
  if [[ "$key" =~ $deploy_re ]]; then dest="$DEP"; else dest="$API"; fi
  if has "$key" "$dest"; then already+=("$key"); continue; fi
  printf '%s\n' "$line" >> "$dest"
  if [ "$dest" = "$DEP" ]; then added_dep+=("$key"); else added_api+=("$key"); fi
done < "$SRC"
chmod 600 "$DEP" "$API"

echo "Agregadas a deploy/.env:     ${added_dep[*]:-(ninguna)}"
echo "Agregadas a deploy/api.env:  ${added_api[*]:-(ninguna)}"
echo "Ya estaban (no se tocaron):  ${already[*]:-(ninguna)}"
echo "Vacías en .env (no copiadas): ${empty[*]:-(ninguna)}"
echo "Omitidas a propósito:        ${skipped[*]:-(ninguna)}"
echo
echo "Revisa a mano en deploy/api.env:"
echo "  API_PUBLIC_BASE_URL=https://<tu dominio>/api   (no se copió: en tu .env local suele ser localhost)"
echo "  Que ningún *_DRIVER diga fake, log o stub, y que no haya valores de prueba (TEST-...)."
echo "Copias de seguridad: *.copia-$stamp"
echo "Siguiente: sudo deploy/scripts/preflight.sh"
