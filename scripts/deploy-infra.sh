#!/usr/bin/env bash
# Deploys infra/main.bicep into the lab resource group.
#   DEPLOY_APPS=false  first pass: monitoring, Foundry x2, registry, identity, Container Apps environment, API Management
#   DEPLOY_APPS=true   plus the container apps (needs CHAT_IMAGE and QWEN_IMAGE, built by scripts/build-images.sh)
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
: "${DEPLOY_APPS:=false}"
: "${CI_CLIENT_ID:=$(az account show --query user.name -o tsv)}"
: "${PUBLISHER_EMAIL:=platform@contoso.com}"
: "${AIGW_TARGETS:=auto-balanced,auto-quality,auto-cost}"
az group show -n "$RG" -o none 2> /dev/null || die "Resource group $RG doesn't exist: run bootstrap/bootstrap.sh first"

# The gate key between API Management and the Qwen gate: keep the running app's key, otherwise create one.
QWEN_GATE_KEY=""
if az containerapp show -g "$RG" -n ca-qwen -o none 2> /dev/null; then
  QWEN_GATE_KEY="$(az containerapp secret show -g "$RG" -n ca-qwen --secret-name gate-key --query value -o tsv 2> /dev/null || true)"
fi
if [ "${#QWEN_GATE_KEY}" -lt 32 ]; then QWEN_GATE_KEY="$(openssl rand -hex 32)"; fi
mask "$QWEN_GATE_KEY"
AIGW_API_KEY="${AIGW_API_KEY:-}"
mask "$AIGW_API_KEY"
export QWEN_GATE_KEY CI_CLIENT_ID PUBLISHER_EMAIL AIGW_API_KEY

ARGS=(location="$LOCATION" deployApps="$DEPLOY_APPS")
if [ "$DEPLOY_APPS" = "true" ]; then
  : "${CHAT_IMAGE:?set CHAT_IMAGE}"
  : "${QWEN_IMAGE:?set QWEN_IMAGE}"
  ARGS+=(chatImage="$CHAT_IMAGE" qwenImage="$QWEN_IMAGE" appVersion="${APP_VERSION:-dev}" aigwBase="${AIGW_BASE:-}" aigwTargets="$AIGW_TARGETS")
fi

NAME="main-$(date -u +%Y%m%d-%H%M%S)"
step "infra/main.bicep -> $RG ($NAME, deployApps=$DEPLOY_APPS)"
if ! az deployment group create -g "$RG" -n "$NAME" \
      --parameters "$ROOT/infra/main.bicepparam" --parameters "${ARGS[@]}" \
      --query properties.outputs -o json > /tmp/main-outputs.json; then
  az deployment operation group list -g "$RG" -n "$NAME" \
    --query "[?properties.provisioningState=='Failed'].[properties.targetResource.resourceType, properties.targetResource.resourceName, properties.statusMessage.error.code, properties.statusMessage.error.message]" \
    -o tsv 2> /dev/null | cut -c1-600 || true
  die "Deployment $NAME failed"
fi

o="$(cat /tmp/main-outputs.json)"
for k in foundryName mediaName apimName apimGatewayUrl acrName acrLoginServer envName appsIdentityClientId chatUrl qwenUrl suffix; do
  v="$(jq -r --arg k "$k" '.[$k].value // ""' <<<"$o")"
  out "$k" "$v"
  printf '  %-22s %s\n' "$k" "$v"
done
summary "### infra/main.bicep ($NAME, deployApps=$DEPLOY_APPS)"
summary ""
summary "| Output | Value |"
summary "|---|---|"
for k in foundryName mediaName apimGatewayUrl acrLoginServer envName chatUrl; do
  summary "| $k | $(jq -r --arg k "$k" '.[$k].value // ""' <<<"$o") |"
done
