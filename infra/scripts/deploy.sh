#!/usr/bin/env bash
# Run on the deploy host after checking out the exact commit built by CI.
set -euo pipefail

registry="ghcr.io/${REPOSITORY_OWNER,,}"
image_tag="sha-${DEPLOY_SHA::7}"
API_IMAGE="$registry/homecare-api:$image_tag"
MIGRATOR_IMAGE="$registry/homecare-api-migrator:$image_tag"
EDGE_IMAGE="$registry/homecare-edge:$image_tag"

# HC-125: biến tùy chọn. GitHub variable chưa đặt (chuỗi rỗng) thì chạy cổng mock, không dừng deploy.
VNPAY_PROVIDER="${VNPAY_PROVIDER:-mock-vnpay}"

compose_settings=(
  DEPLOY_ENV API_IMAGE MIGRATOR_IMAGE EDGE_IMAGE DOMAIN ACME_EMAIL
  JWT_ACCESS_SECRET POSTGRES_PASSWORD MINIO_ROOT_USER MINIO_ROOT_PASSWORD GRAFANA_ADMIN_PASSWORD
  VNPAY_PROVIDER VNPAY_HASH_SECRET VNPAY_TMN_CODE VNPAY_PAYMENT_URL VNPAY_RETURN_URL
  PASSWORD_RESET_URL EXPO_ACCESS_TOKEN SMTP_URL MAIL_FROM
)
for name in "${compose_settings[@]}"; do
  value="${!name:-}"
  if [[ -z "$value" || "$value" == *"'"* || "$value" == *$'\n'* || "$value" == *$'\r'* ]]; then
    echo "$name must be set and contain no single quotes or newlines" >&2
    exit 1
  fi
done

if [[ ! "$DOMAIN" =~ ^[a-zA-Z0-9.-]+$ || "$DOMAIN" != *.* ]]; then
  echo "DOMAIN must be a public hostname without a scheme or port" >&2
  exit 1
fi
if [[ ! "$POSTGRES_PASSWORD" =~ ^[0-9a-fA-F]{32,}$ ]]; then
  echo "POSTGRES_PASSWORD must contain at least 32 hexadecimal characters" >&2
  exit 1
fi
for name in VNPAY_PAYMENT_URL VNPAY_RETURN_URL PASSWORD_RESET_URL; do
  if [[ "${!name}" != https://* ]]; then
    echo "$name must use HTTPS" >&2
    exit 1
  fi
done

umask 077
env_file="$(mktemp infra/.env.server.XXXXXX)"
export DOCKER_CONFIG
DOCKER_CONFIG="$(mktemp -d)"
trap 'rm -f -- "$env_file" "$DOCKER_CONFIG/config.json"; rmdir "$DOCKER_CONFIG" 2>/dev/null || true' EXIT
for name in "${compose_settings[@]}"; do
  printf "%s='%s'\n" "$name" "${!name}" >> "$env_file"
done

compose=(docker compose --env-file "$env_file"
  -f infra/docker-compose.yml -f infra/docker-compose.stack.yml -f infra/docker-compose.prod.yml
  --profile stack)

"${compose[@]}" config --quiet
printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
"${compose[@]}" pull --ignore-buildable
"${compose[@]}" pull migrate api edge
"${compose[@]}" build minio-init

# Compose runs the exact migrator and waits for successful completion before starting the new API.
"${compose[@]}" up -d --no-build --remove-orphans --wait --wait-timeout 180
mv -f -- "$env_file" infra/.env.server
