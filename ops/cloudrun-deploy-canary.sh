#!/usr/bin/env bash
set -euo pipefail

# Cloud Run Secret Manager + Canary Deployment, Verification Gate & Automatic Rollback
PROJECT_ID="${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
REGION="${GCP_REGION:-asia-south1}"
SERVICE="${CLOUD_RUN_SERVICE:-omniagent}"
IMAGE="${CONTAINER_IMAGE:?Set CONTAINER_IMAGE}"
CANARY_PERCENT="${CANARY_PERCENT:-10}"
PROMOTE_TO_100="${PROMOTE_TO_100:-false}"
PROBE_RETRIES="${PROBE_RETRIES:-6}"
PROBE_INTERVAL_SEC="${PROBE_INTERVAL_SEC:-5}"

PREV_REVISION="$(gcloud run services describe "${SERVICE}" --project="${PROJECT_ID}" --region="${REGION}" --format='value(status.traffic[0].revisionName)' 2>/dev/null || true)"
echo "[Deploy] Previous stable revision: ${PREV_REVISION:-none}"

rollback() {
  local reason="${1:-canary verification failed}"
  echo "[ROLLBACK] Triggered: ${reason}" >&2
  if [[ -n "${PREV_REVISION}" ]]; then
    gcloud run services update-traffic "${SERVICE}" \
      --project="${PROJECT_ID}" \
      --region="${REGION}" \
      --to-revisions="${PREV_REVISION}=100" || true
    echo "[ROLLBACK] Restored 100% traffic to ${PREV_REVISION}" >&2
  fi
  exit 1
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

echo "[Deploy] Deploying tagged canary revision with zero initial traffic..."
gcloud run deploy "${SERVICE}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --image="${IMAGE}" \
  --tag="canary" \
  --no-traffic \
  --min-instances=1 \
  --max-instances=20 \
  --memory=2Gi \
  --cpu=2 \
  --set-env-vars="NODE_ENV=production,TRUST_PROXY=1" \
  --set-secrets="SETTINGS_ENCRYPTION_SECRET=omniagent-settings-encryption-secret:latest,ADMIN_API_SECRET=omniagent-admin-api-secret:latest,TOOL_CONFIRMATION_SECRET=omniagent-tool-confirmation-secret:latest,GEMINI_API_KEY=omniagent-gemini-api-key:latest,GROQ_API_KEY=omniagent-groq-api-key:latest,NVIDIA_API_KEY=omniagent-nvidia-api-key:latest"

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
