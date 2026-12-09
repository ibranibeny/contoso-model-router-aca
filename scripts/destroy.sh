#!/usr/bin/env bash
# Deletes the lab's billable resources and keeps the resource group and the GitHub identity, so the next
# "Deploy to Azure" run starts clean without a new bootstrap. Soft-deleted Foundry resources are purged when the
# pipeline identity is allowed to; otherwise the commands to run as an Owner are printed.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
load_names || true

step "Azure AI Gateway"
if aigw_cli && az aigateway show -g "$RG" -n "$AIGW_NAME" -o none 2> /dev/null; then
  az aigateway delete --resource-group "$RG" --name "$AIGW_NAME" -o none && ok "$AIGW_NAME deleted" || warn "delete $AIGW_NAME in the portal"
fi

del() { # TYPE NAME
  local id="$RG_ID/providers/$1/$2"
  if az resource show --ids "$id" -o none 2> /dev/null; then
    az resource delete --ids "$id" -o none && ok "$2 deleted" || warn "$2 could not be deleted"
  fi
}
step "Container apps, environment, API Management, registry, monitoring"
del Microsoft.App/containerApps ca-chat
del Microsoft.App/containerApps ca-qwen
del Microsoft.App/managedEnvironments "cae-router-$SUFFIX"
del Microsoft.ApiManagement/service "$APIM"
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
warn "API Management keeps a soft-deleted copy for 48 hours. To reuse the name sooner, run as an Owner: az apim deletedservice purge --service-name $APIM --location $LOCATION"
