#!/usr/bin/env bash
set -euo pipefail

# Cloud Run Secret Manager + Canary Deployment, Verification Gate & Automatic Rollback
PROJECT_ID="${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
REGION="${GCP_REGION:-asia-south1}"
SERVICE="${CLOUD_RUN_SERVICE:-omniagent}"
IMAGE="${CONTAINER_IMAGE:-}"
BUILD_TAG="${IMAGE_TAG:-$(git rev-parse --short HEAD 2>/dev/null || date +%Y%m%d%H%M%S)}"
CANARY_PERCENT="${CANARY_PERCENT:-10}"
PROMOTE_TO_100="${PROMOTE_TO_100:-false}"
PROBE_RETRIES="${PROBE_RETRIES:-6}"
PROBE_INTERVAL_SEC="${PROBE_INTERVAL_SEC:-5}"
CLOUD_RUN_TIMEOUT_SEC="${CLOUD_RUN_TIMEOUT_SEC:-540}"
CLOUD_RUN_RUNTIME_SA="${CLOUD_RUN_RUNTIME_SA:-}"

if ! [[ "${CANARY_PERCENT}" =~ ^[0-9]+$ ]] || [[ "${CANARY_PERCENT}" -lt 1 ]] || [[ "${CANARY_PERCENT}" -gt 100 ]]; then
  echo "[Error] CANARY_PERCENT must be an integer between 1 and 100 (got: ${CANARY_PERCENT})" >&2
  exit 1
fi

# Match scripts/validate-deploy-config.ts: trim whitespace and fail fast before build/deploy in production
TRIMMED_ALLOWED_ORIGINS="$(printf '%s' "${ALLOWED_ORIGINS:-}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
if [[ -z "${TRIMMED_ALLOWED_ORIGINS}" ]] || [[ "${TRIMMED_ALLOWED_ORIGINS}" == "*" ]]; then
  echo "[Error] ALLOWED_ORIGINS is unset, empty, or wildcard ('*'). Production deployment requires an explicit origin allow-list." >&2
  exit 1
fi
ALLOWED_ORIGINS="${TRIMMED_ALLOWED_ORIGINS}"

if [[ -z "${IMAGE}" ]]; then
  IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/omniagent/server:${BUILD_TAG}"
  echo "[Build] CONTAINER_IMAGE unset; building repository Dockerfile into ${IMAGE}..."
  gcloud builds submit --project="${PROJECT_ID}" --tag "${IMAGE}" .
fi

# Resolve the highest-percent serving revision (never blindly index traffic[0])
PREV_REVISION="$(
  gcloud run services describe "${SERVICE}" \
    --project="${PROJECT_ID}" \
    --region="${REGION}" \
    --format='value(status.traffic[].percent,status.traffic[].revisionName)' 2>/dev/null \
  | awk '
      {
        n = split($1, pcts, ";");
        m = split($2, revs, ";");
        best_pct = -1; best_rev = "";
        for (i = 1; i <= n && i <= m; i++) {
          p = pcts[i] + 0;
          if (p > best_pct && revs[i] != "") { best_pct = p; best_rev = revs[i]; }
        }
        if (best_rev != "") print best_rev;
      }
    ' || true
)"
echo "[Deploy] Previous stable revision: ${PREV_REVISION:-none}"

rollback() {
  local reason="${1:-canary verification failed}"
  echo "[ROLLBACK] Triggered: ${reason}" >&2
  if [[ -n "${PREV_REVISION}" ]]; then
    if gcloud run services update-traffic "${SERVICE}" \
      --project="${PROJECT_ID}" \
      --region="${REGION}" \
      --to-revisions="${PREV_REVISION}=100"; then
      echo "[ROLLBACK] Verified 100% traffic restored to ${PREV_REVISION}" >&2
    else
      echo "[ROLLBACK][CRITICAL] Failed to restore traffic to ${PREV_REVISION}! Manual intervention required immediately." >&2
      exit 2
    fi
  else
    echo "[ROLLBACK][CRITICAL] Previous stable revision could not be resolved; attempting to remove canary tag..." >&2
    gcloud run services update-traffic "${SERVICE}" \
      --project="${PROJECT_ID}" \
      --region="${REGION}" \
      --remove-tags="canary" >&2 || echo "[ROLLBACK][CRITICAL] Failed to remove canary tag! Manual intervention required." >&2
    exit 2
  fi
  exit 1
}

secret_exists() {
  local secret_name="$1"
  gcloud secrets describe "${secret_name}" --project="${PROJECT_ID}" >/dev/null 2>&1
}

probe_endpoint() {
  local url="$1"
  local label="$2"
  local attempt=1
  while [[ "${attempt}" -le "${PROBE_RETRIES}" ]]; do
    if curl -fsS --max-time 10 "${url}" >/dev/null; then
      echo "[Verify] ${label} OK (attempt ${attempt}/${PROBE_RETRIES})"
      return 0
    fi
    echo "[Verify] ${label} not ready (attempt ${attempt}/${PROBE_RETRIES}); retrying in ${PROBE_INTERVAL_SEC}s..."
    sleep "${PROBE_INTERVAL_SEC}"
    attempt=$((attempt + 1))
  done
  echo "[Verify] ${label} FAILED after ${PROBE_RETRIES} attempts" >&2
  return 1
}

REQUIRED_SECRETS=(
  "SETTINGS_ENCRYPTION_SECRET=omniagent-settings-encryption-secret:latest"
  "ADMIN_API_SECRET=omniagent-admin-api-secret:latest"
  "TOOL_CONFIRMATION_SECRET=omniagent-tool-confirmation-secret:latest"
  "GEMINI_API_KEY=omniagent-gemini-api-key:latest"
  "GROQ_API_KEY=omniagent-groq-api-key:latest"
  "NVIDIA_API_KEY=omniagent-nvidia-api-key:latest"
)

OPTIONAL_SECRET_SPECS=(
  "CLOUDFLARE_ACCOUNT_ID:${CLOUDFLARE_ACCOUNT_ID_SECRET_NAME:-omniagent-cloudflare-account-id}"
  "CLOUDFLARE_API_TOKEN:${CLOUDFLARE_API_TOKEN_SECRET_NAME:-omniagent-cloudflare-api-token}"
  "OPENROUTER_API_KEY:${OPENROUTER_API_KEY_SECRET_NAME:-omniagent-openrouter-api-key}"
  "SARVAM_API_KEY:${SARVAM_API_KEY_SECRET_NAME:-omniagent-sarvam-api-key}"
  "SUPABASE_URL:${SUPABASE_URL_SECRET_NAME:-omniagent-supabase-url}"
  "SUPABASE_SERVICE_ROLE_KEY:${SUPABASE_SERVICE_ROLE_KEY_SECRET_NAME:-omniagent-supabase-service-role-key}"
  "DATABASE_URL:${DATABASE_URL_SECRET_NAME:-omniagent-database-url}"
  "SUPABASE_DB_URL:${SUPABASE_DB_URL_SECRET_NAME:-omniagent-supabase-db-url}"
  "REDIS_URL:${REDIS_URL_SECRET_NAME:-omniagent-redis-url}"
  "FEEDBACK_WEBHOOK_URL:${FEEDBACK_WEBHOOK_URL_SECRET_NAME:-omniagent-feedback-webhook-url}"
)

SECRETS_BINDINGS=("${REQUIRED_SECRETS[@]}")
MISSING_REQUIRED=()
for entry in "${REQUIRED_SECRETS[@]}"; do
  secret_id="${entry#*=}"
  secret_id="${secret_id%%:*}"
  if ! secret_exists "${secret_id}"; then
    MISSING_REQUIRED+=("${secret_id}")
  fi
done
if [[ "${#MISSING_REQUIRED[@]}" -gt 0 ]]; then
  echo "[Error] Missing required Secret Manager secret(s): ${MISSING_REQUIRED[*]}" >&2
  exit 1
fi

MIN_INSTANCES="${MIN_INSTANCES:-1}"
MAX_INSTANCES="${MAX_INSTANCES:-20}"
if ! [[ "${MIN_INSTANCES}" =~ ^[0-9]+$ ]] || ! [[ "${MAX_INSTANCES}" =~ ^[0-9]+$ ]] || [[ "${MAX_INSTANCES}" -lt 1 ]] || [[ "${MIN_INSTANCES}" -gt "${MAX_INSTANCES}" ]]; then
  echo "[Error] Invalid instance bounds: MIN_INSTANCES=${MIN_INSTANCES}, MAX_INSTANCES=${MAX_INSTANCES}" >&2
  exit 1
fi
if [[ "${MAX_INSTANCES}" -gt 1 ]]; then
  DISTRIBUTED_DEPLOYMENT="${DISTRIBUTED_DEPLOYMENT:-true}"
else
  DISTRIBUTED_DEPLOYMENT="${DISTRIBUTED_DEPLOYMENT:-false}"
fi

HAS_REDIS_SECRET=false
HAS_SUPABASE_URL_SECRET=false
HAS_SUPABASE_KEY_SECRET=false
HAS_WEBHOOK_SECRET=false
for spec in "${OPTIONAL_SECRET_SPECS[@]}"; do
  env_key="${spec%%:*}"
  secret_id="${spec#*:}"
  if secret_exists "${secret_id}"; then
    SECRETS_BINDINGS+=("${env_key}=${secret_id}:latest")
    echo "[Secrets] Binding ${env_key} <- ${secret_id}:latest"
    if [[ "${env_key}" == "REDIS_URL" ]]; then HAS_REDIS_SECRET=true; fi
    if [[ "${env_key}" == "SUPABASE_URL" ]]; then HAS_SUPABASE_URL_SECRET=true; fi
    if [[ "${env_key}" == "SUPABASE_SERVICE_ROLE_KEY" ]]; then HAS_SUPABASE_KEY_SECRET=true; fi
    if [[ "${env_key}" == "FEEDBACK_WEBHOOK_URL" ]]; then HAS_WEBHOOK_SECRET=true; fi
  else
    echo "[Secrets] WARNING: Optional secret ${secret_id} not found in Secret Manager; skipping ${env_key} (override via ${env_key}_SECRET_NAME if stored under a different name)"
  fi
done

TRIMMED_FEEDBACK_WEBHOOK_URL="$(printf '%s' "${FEEDBACK_WEBHOOK_URL:-}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
if [[ "${HAS_WEBHOOK_SECRET}" != "true" ]] && [[ -z "${TRIMMED_FEEDBACK_WEBHOOK_URL}" ]]; then
  echo "[Webhook] WARNING: FEEDBACK_WEBHOOK_URL is not configured (neither in Secret Manager nor env); skipping binding so deploys continue cleanly."
fi

if [[ "${DISTRIBUTED_DEPLOYMENT}" == "true" ]]; then
  if [[ "${HAS_REDIS_SECRET}" != "true" ]] && [[ "${HAS_SUPABASE_URL_SECRET}" != "true" || "${HAS_SUPABASE_KEY_SECRET}" != "true" ]]; then
    echo "[Error] Multi-instance deployment (MAX_INSTANCES=${MAX_INSTANCES}, DISTRIBUTED_DEPLOYMENT=true) requires REDIS_URL or both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Secret Manager." >&2
    exit 1
  fi
fi

echo "[Secrets] Total secret bindings prepared for ${SERVICE}: ${#SECRETS_BINDINGS[@]}"
SECRETS_CSV="$(IFS=,; echo "${SECRETS_BINDINGS[*]}")"

# Use gcloud alternate delimiter '^|^' so comma-separated ALLOWED_ORIGINS values pass safely
APP_ENV_VARS="^|^NODE_ENV=production|TRUST_PROXY=1|DISTRIBUTED_DEPLOYMENT=${DISTRIBUTED_DEPLOYMENT}|ALLOWED_ORIGINS=${ALLOWED_ORIGINS}"
if [[ "${HAS_WEBHOOK_SECRET}" != "true" ]] && [[ -n "${TRIMMED_FEEDBACK_WEBHOOK_URL}" ]]; then
  echo "[Webhook] Passing FEEDBACK_WEBHOOK_URL from environment."
  APP_ENV_VARS="${APP_ENV_VARS}|FEEDBACK_WEBHOOK_URL=${TRIMMED_FEEDBACK_WEBHOOK_URL}"
fi

DEPLOY_ARGS=(
  "${SERVICE}"
  "--project=${PROJECT_ID}"
  "--region=${REGION}"
  "--image=${IMAGE}"
  "--tag=canary"
  "--no-traffic"
  "--min-instances=${MIN_INSTANCES}"
  "--max-instances=${MAX_INSTANCES}"
  "--memory=2Gi"
  "--cpu=2"
  "--timeout=${CLOUD_RUN_TIMEOUT_SEC}"
  "--update-env-vars=${APP_ENV_VARS}"
  "--update-secrets=${SECRETS_CSV}"
)

if [[ -n "${CLOUD_RUN_RUNTIME_SA}" ]]; then
  DEPLOY_ARGS+=("--service-account=${CLOUD_RUN_RUNTIME_SA}")
fi

echo "[Deploy] Deploying tagged canary revision with zero initial traffic..."
gcloud run deploy "${DEPLOY_ARGS[@]}"

CANARY_URL="$(gcloud run services describe "${SERVICE}" --project="${PROJECT_ID}" --region="${REGION}" --format='value(status.traffic[?tag=="canary"].url)')"
if [[ -z "${CANARY_URL}" ]]; then
  rollback "Could not resolve canary revision URL"
fi

echo "[Verify] Probing canary /livez, /healthz & /readyz at ${CANARY_URL}..."
probe_endpoint "${CANARY_URL}/livez" "canary /livez" || rollback "canary /livez failed"
probe_endpoint "${CANARY_URL}/healthz" "canary /healthz" || rollback "canary /healthz failed"
probe_endpoint "${CANARY_URL}/readyz" "canary /readyz" || rollback "canary /readyz failed"

echo "[Canary] Shifting ${CANARY_PERCENT}% traffic to canary revision..."
if ! gcloud run services update-traffic "${SERVICE}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --to-tags="canary=${CANARY_PERCENT}"; then
  rollback "Failed to shift ${CANARY_PERCENT}% traffic to canary"
fi

SERVICE_URL="$(gcloud run services describe "${SERVICE}" --project="${PROJECT_ID}" --region="${REGION}" --format='value(status.url)')"
echo "[Verify] Post-traffic smoke probe against ${SERVICE_URL}/healthz & canary /readyz..."
probe_endpoint "${SERVICE_URL}/healthz" "service /healthz" || rollback "Post-traffic service /healthz failed"
probe_endpoint "${CANARY_URL}/readyz" "post-traffic canary /readyz" || rollback "Post-traffic canary /readyz failed"

if [[ "${PROMOTE_TO_100}" == "true" ]]; then
  echo "[Promote] Promotion gate passed; shifting 100% traffic to canary revision..."
  gcloud run services update-traffic "${SERVICE}" \
    --project="${PROJECT_ID}" \
    --region="${REGION}" \
    --to-tags="canary=100" || rollback "Promotion to 100% failed"
  echo "[Done] Canary promoted cleanly to 100%."
else
  echo "[Done] Canary verified and receiving ${CANARY_PERCENT}% traffic. Promote manually when SLOs hold:"
  echo "  gcloud run services update-traffic ${SERVICE} --project=${PROJECT_ID} --region=${REGION} --to-tags=canary=100"
fi

