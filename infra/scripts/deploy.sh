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

# Đồ phục vụ trình bày: tua nhanh và dữ liệu mẫu. Chưa đặt thì tắt; production không bao giờ được bật.
DEMO_TOOLS="${DEMO_TOOLS:-false}"
SEED_SAMPLE_DATA="${SEED_SAMPLE_DATA:-false}"
SEED_PASSWORD="${SEED_PASSWORD:-}"
for name in DEMO_TOOLS SEED_SAMPLE_DATA; do
  if [[ "${!name}" != true && "${!name}" != false ]]; then
    echo "$name must be true or false" >&2
    exit 1
  fi
  if [[ "${!name}" == true && "${DEPLOY_ENV:-}" != staging ]]; then
    echo "$name=true is only allowed on staging" >&2
    exit 1
  fi
done
if [[ "$SEED_SAMPLE_DATA" == true ]]; then
  if [[ ${#SEED_PASSWORD} -lt 8 || ! "$SEED_PASSWORD" =~ [A-Za-z] || ! "$SEED_PASSWORD" =~ [0-9] ||
    "$SEED_PASSWORD" == *"'"* || "$SEED_PASSWORD" == *$'\n'* ]]; then
    echo "SEED_PASSWORD needs 8+ characters with letters and digits, no single quotes or newlines" >&2
    exit 1
  fi
else
  SEED_PASSWORD="" # không để mật khẩu tài khoản mẫu nằm trên server không dùng tới
fi

# Khóa Gemini là tùy chọn: để trống thì chỉ trợ lý AI tắt (docs/specs/assistant.md).
AI_API_KEY="${AI_API_KEY:-}"
if [[ "$AI_API_KEY" == *"'"* || "$AI_API_KEY" == *$'\n'* || "$AI_API_KEY" == *$'\r'* ]]; then
  echo "AI_API_KEY must contain no single quotes or newlines" >&2
  exit 1
fi

compose_settings=(
  DEPLOY_ENV API_IMAGE MIGRATOR_IMAGE EDGE_IMAGE DOMAIN ACME_EMAIL
  JWT_ACCESS_SECRET POSTGRES_PASSWORD MINIO_ROOT_USER MINIO_ROOT_PASSWORD GRAFANA_ADMIN_PASSWORD
  VNPAY_PROVIDER VNPAY_HASH_SECRET VNPAY_TMN_CODE VNPAY_PAYMENT_URL VNPAY_RETURN_URL
  PASSWORD_RESET_URL EXPO_ACCESS_TOKEN SMTP_URL MAIL_FROM DEMO_TOOLS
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
printf "SEED_PASSWORD='%s'\n" "$SEED_PASSWORD" >> "$env_file"
printf "AI_API_KEY='%s'\n" "$AI_API_KEY" >> "$env_file"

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
# Lưu cấu hình ngay khi container mới đã chạy, để bước nạp mẫu có hỏng thì vẫn vận hành được bằng file này.
cp -- "$env_file" infra/.env.server.new
mv -f -- infra/.env.server.new infra/.env.server

# Script tự bỏ qua khi database đã có dữ liệu mẫu, nên những gì nhóm thử trên staging được giữ nguyên.
if [[ "$SEED_SAMPLE_DATA" == true ]]; then
  "${compose[@]}" run --rm --no-deps -T migrate pnpm db:sample
fi

# HC-95: bot hỗ trợ tìm câu trả lời trong docs/policies/. Tài liệu không đổi thì lệnh tự bỏ qua, không gọi Gemini.
# Gemini lỗi thì bot tạm trả lời thiếu tài liệu; app vẫn chạy nên chỉ cảnh báo, không làm hỏng lần deploy.
if [[ -n "$AI_API_KEY" ]]; then
  "${compose[@]}" run --rm --no-deps -T -v "$PWD/docs/policies:/docs/policies:ro" api \
    node dist/assistant-index.js ||
    echo "::warning::Could not index docs/policies for the assistant; the next deploy retries" >&2
fi
