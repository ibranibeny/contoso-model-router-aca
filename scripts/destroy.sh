#!/usr/bin/env bash
# Deletes the lab's billable resources and keeps the resource group and the GitHub identity, so the next
# "Deploy to Azure" run starts clean without a new bootstrap. Soft-deleted Foundry resources are purged when the
# pipeline identity is allowed to; otherwise the commands to run as an Owner are printed.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
load_names || true

del() { # TYPE NAME [API_VERSION]
  local id="$RG_ID/providers/$1/$2" v=()
  if [ -n "${3:-}" ]; then v=(--api-version "$3"); fi
  if az resource show --ids "$id" "${v[@]}" -o none 2> /dev/null; then
    az resource delete --ids "$id" "${v[@]}" -o none && ok "$2 deleted" || warn "$2 could not be deleted"
  fi
}

step "Azure AI Gateway (aliases, models and providers go with it)"
del Microsoft.ApiManagement/aigateways "aigw-router-$SUFFIX" 2026-11-01

step "Container apps, environment, registry, monitoring"
del Microsoft.App/containerApps ca-chat
del Microsoft.App/containerApps ca-qwen
del Microsoft.App/managedEnvironments "cae-router-$SUFFIX"
del Microsoft.ContainerRegistry/registries "$ACR"
del Microsoft.Insights/components "appi-router-$SUFFIX"
del Microsoft.OperationalInsights/workspaces "log-router-$SUFFIX"
del Microsoft.ManagedIdentity/userAssignedIdentities "id-aca-$SUFFIX"

step "Microsoft Foundry resources (deleting a resource deletes its deployments)"
for pair in "$FOUNDRY:$LOCATION" "$MEDIA:$MEDIA_LOCATION"; do
  name="${pair%%:*}"; loc="${pair#*:}"
  del Microsoft.CognitiveServices/accounts "$name"
  if az cognitiveservices account purge -g "$RG" -n "$name" -l "$loc" -o none 2> /dev/null; then ok "$name purged"
  else warn "Purge $name as an Owner: az cognitiveservices account purge -g $RG -n $name -l $loc"; fi
done
