#!/usr/bin/env bash
# Deploys infra/main.bicep into the lab resource group.
#   DEPLOY_APPS=false  first pass: monitoring, Foundry x2, registry, identity, Container Apps environment, Azure AI Gateway
#   DEPLOY_APPS=true   plus the gateway's providers, models and aliases (from the Foundry deployments that exist now) and
#                      the container apps (needs CHAT_IMAGE and QWEN_IMAGE, built by scripts/build-images.sh)
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
: "${DEPLOY_APPS:=false}"
: "${TOKENS_PER_MINUTE:=60000}"
az group show -n "$RG" -o none 2> /dev/null || die "Resource group $RG doesn't exist: run bootstrap/bootstrap.sh first"

# The gate key between the AI Gateway and the Qwen gate: keep the running app's key, otherwise create one.
QWEN_GATE_KEY=""
if az containerapp show -g "$RG" -n ca-qwen -o none 2> /dev/null; then
  QWEN_GATE_KEY="$(az containerapp secret show -g "$RG" -n ca-qwen --secret-name gate-key --query value -o tsv 2> /dev/null || true)"
fi
if [ "${#QWEN_GATE_KEY}" -lt 32 ]; then QWEN_GATE_KEY="$(openssl rand -hex 32)"; fi
mask "$QWEN_GATE_KEY"

PARAMS="$(mktemp)"
trap 'rm -f "$PARAMS"' EXIT
jq -n --arg loc "$LOCATION" --arg media "$MEDIA_LOCATION" --arg key "$QWEN_GATE_KEY" --argjson tpm "$TOKENS_PER_MINUTE" '{
  "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#",
  contentVersion: "1.0.0.0",
  parameters: {location: {value: $loc}, mediaLocation: {value: $media}, qwenGateKey: {value: $key},
               tokensPerMinute: {value: $tpm}, deployApps: {value: false}}}' > "$PARAMS"

if [ "$DEPLOY_APPS" = "true" ]; then
  : "${CHAT_IMAGE:?set CHAT_IMAGE}"
  : "${QWEN_IMAGE:?set QWEN_IMAGE}"
  load_names
  step "Foundry deployments to publish on the AI Gateway"
  DEPLOYMENTS="$(arm GET "$FOUNDRY_ID/deployments?api-version=2025-10-01-preview" \
    | jq -c '[.value[] | select(.properties.provisioningState == "Succeeded")
               | {name, model: .properties.model.name, version: (.properties.model.version // "")}] | sort_by(.name)')"
  jq -r '.[] | "  \(.name) -> \(.model) \(.version)"' <<<"$DEPLOYMENTS"
  [ "$(jq length <<<"$DEPLOYMENTS")" -gt 0 ] || die "No model deployments in $FOUNDRY yet (run scripts/models.sh)"
  jq --argjson d "$DEPLOYMENTS" --arg chat "$CHAT_IMAGE" --arg qwen "$QWEN_IMAGE" --arg v "${APP_VERSION:-dev}" '
    .parameters += {deployApps: {value: true}, foundryDeployments: {value: $d},
                    chatImage: {value: $chat}, qwenImage: {value: $qwen}, appVersion: {value: $v}}' "$PARAMS" > "$PARAMS.2"
  mv "$PARAMS.2" "$PARAMS"
fi

NAME="main-$(date -u +%Y%m%d-%H%M%S)"
step "infra/main.bicep -> $RG ($NAME, deployApps=$DEPLOY_APPS)"
if ! az deployment group create -g "$RG" -n "$NAME" --template-file "$ROOT/infra/main.bicep" --parameters "@$PARAMS" \
      --query properties.outputs -o json > /tmp/main-outputs.json; then
  az deployment operation group list -g "$RG" -n "$NAME" \
    --query "[?properties.provisioningState=='Failed'].[properties.targetResource.resourceType, properties.targetResource.resourceName, properties.statusMessage.error.code, properties.statusMessage.error.message]" \
    -o tsv 2> /dev/null | cut -c1-600 || true
  for m in aigateway aigateway-routes apps app-roles; do
    az deployment operation group list -g "$RG" -n "$m" \
      --query "[?properties.provisioningState=='Failed'].[properties.targetResource.resourceType, properties.targetResource.resourceName, properties.statusMessage.error.code, properties.statusMessage.error.message]" \
      -o tsv 2> /dev/null | cut -c1-600 || true
  done
  die "Deployment $NAME failed"
fi

o="$(cat /tmp/main-outputs.json)"
for k in foundryName mediaName aigwName aigwUrl acrName acrLoginServer envName appsIdentityClientId chatUrl qwenUrl suffix; do
  v="$(jq -r --arg k "$k" '.[$k].value // ""' <<<"$o")"
  out "$k" "$v"
  printf '  %-22s %s\n' "$k" "$v"
done
printf '  %-22s %s\n' aliases "$(jq -r '(.aliases.value // []) | join(", ")' <<<"$o")"
summary "### infra/main.bicep ($NAME, deployApps=$DEPLOY_APPS)"
summary ""
summary "| Output | Value |"
summary "|---|---|"
for k in foundryName mediaName aigwUrl acrLoginServer envName chatUrl; do
  summary "| $k | $(jq -r --arg k "$k" '.[$k].value // ""' <<<"$o") |"
done
summary "| AI Gateway aliases | $(jq -r '(.aliases.value // []) | join(", ")' <<<"$o") |"
