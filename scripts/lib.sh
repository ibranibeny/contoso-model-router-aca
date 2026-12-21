#!/usr/bin/env bash
# Shared settings and helpers for the pipeline scripts. They also run as-is in Azure Cloud Shell.
set -euo pipefail
: "${RG:=rg-contoso-router-aca}"
: "${LOCATION:=eastus2}"
: "${MEDIA_LOCATION:=eastus}"
# shellcheck disable=SC2034 # ROOT is used by the scripts that source this file
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARM="https://management.azure.com"
# Install CLI extensions (containerapp, ...) on first use instead of prompting.
az config set extension.use_dynamic_install=yes_without_prompt --only-show-errors > /dev/null 2>&1 || true
export RG LOCATION MEDIA_LOCATION ROOT ARM

step()    { printf '\n== %s ==\n' "$*"; }
ok()      { printf '  OK  %s\n' "$*"; }
warn()    { printf '  !!  %s\n' "$*"; if [ -n "${GITHUB_ACTIONS:-}" ]; then printf '::warning::%s\n' "$*"; fi; }
die()     { printf '  XX  %s\n' "$*"; if [ -n "${GITHUB_ACTIONS:-}" ]; then printf '::error::%s\n' "$*"; fi; exit 1; }
mask()    { if [ -n "${GITHUB_ACTIONS:-}" ] && [ -n "${1:-}" ]; then printf '::add-mask::%s\n' "$1"; fi; }
out()     { if [ -n "${GITHUB_OUTPUT:-}" ]; then printf '%s=%s\n' "$1" "$2" >> "$GITHUB_OUTPUT"; fi; }
summary() { if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '%s\n' "$*" >> "$GITHUB_STEP_SUMMARY"; fi; }

# arm METHOD PATH [BODY] - Azure Resource Manager call through az rest
arm() {
  local m="$1" p="$2"; shift 2
  if [ $# -gt 0 ]; then
    az rest --method "$m" --url "$ARM$p" --headers "Content-Type=application/json" --body "$1" -o json
  else
    az rest --method "$m" --url "$ARM$p" -o json
  fi
}

SUB_ID="$(az account show --query id -o tsv)"
RG_ID="/subscriptions/$SUB_ID/resourceGroups/$RG"

# Resource names come from the newest successful infra/main.bicep deployment, so the scripts always agree with the template.
load_names() {
  local o
  o="$(az deployment group list -g "$RG" \
        --query "[?starts_with(name, 'main-') && properties.provisioningState=='Succeeded'] | sort_by(@, &properties.timestamp) | [-1].properties.outputs" \
        -o json 2>/dev/null || true)"
  if [ -z "$o" ] || [ "$o" = "null" ]; then die "No successful infra/main.bicep deployment in $RG yet (run scripts/deploy-infra.sh)"; fi
  FOUNDRY="$(jq -r .foundryName.value <<<"$o")"
  MEDIA="$(jq -r .mediaName.value <<<"$o")"
  AIGW_NAME="$(jq -r '.aigwName.value // ""' <<<"$o")"
  AIGW_URL="$(jq -r '.aigwUrl.value // ""' <<<"$o")"
  ACR="$(jq -r .acrName.value <<<"$o")"
  ACR_SERVER="$(jq -r .acrLoginServer.value <<<"$o")"
  SUFFIX="$(jq -r .suffix.value <<<"$o")"
  CHAT_URL="$(jq -r '.chatUrl.value // ""' <<<"$o")"
  ALIASES="$(jq -r '(.aliases.value // []) | join(" ")' <<<"$o")"
  FOUNDRY_ID="$RG_ID/providers/Microsoft.CognitiveServices/accounts/$FOUNDRY"
  MEDIA_ID="$RG_ID/providers/Microsoft.CognitiveServices/accounts/$MEDIA"
  AIGW_ID="$RG_ID/providers/Microsoft.ApiManagement/aigateways/$AIGW_NAME"
  AIGW_BASE="$AIGW_URL/default"
  export FOUNDRY MEDIA AIGW_NAME AIGW_URL AIGW_ID AIGW_BASE ACR ACR_SERVER SUFFIX CHAT_URL ALIASES FOUNDRY_ID MEDIA_ID
}

# A Microsoft Entra token for the AI Gateway runtime (the caller needs AI Gateway Models User). No runtime API keys.
# Usage: TOKEN="$(gw_token)" && mask "$TOKEN"
gw_token() {
  az account get-access-token --resource https://ai.gateway.azure.com --query accessToken -o tsv
}
