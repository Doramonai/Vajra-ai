#!/usr/bin/env bash
set -euo pipefail

# P6 / P8 Cloud Run Secret Manager + 10% Canary Deployment & Verification Script
PROJECT_ID="${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
REGION="${GCP_REGION:-asia-south1}"
SERVICE="${CLOUD_RUN_SERVICE:-omniagent}"
IMAGE="${CONTAINER_IMAGE:?Set CONTAINER_IMAGE}"

echo "[Deploy] Deploying tagged canary revision (no immediate 100% traffic cutover)..."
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
  CANARY_URL="$(gcloud run services describe "${SERVICE}" --project="${PROJECT_ID}" --region="${REGION}" --format='value(status.url)')"
fi

echo "[Verify] Probing canary /healthz & /readyz at ${CANARY_URL}..."
curl -fsS --max-time 10 "${CANARY_URL}/healthz" >/dev/null
curl -fsS --max-time 10 "${CANARY_URL}/readyz" >/dev/null

echo "[Canary] Shifting 10% traffic to canary revision..."
gcloud run services update-traffic "${SERVICE}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --to-tags="canary=10"

echo "[Done] Canary verified and receiving 10% traffic. Promote manually when SLOs hold:"
echo "  gcloud run services update-traffic ${SERVICE} --project=${PROJECT_ID} --region=${REGION} --to-latest"
