#!/usr/bin/env bash
# Scenario 2 - Azure AI Gateway in front of the same Foundry deployments.
#   1. the gateway (Microsoft.ApiManagement/aigateways) in the lab resource group
#   2. the Foundry resource as a model provider: imports its deployments and grants the gateway's identity Foundry User
#   3. a default alias per deployment, plus three aliases with automatic model selection (preview):
#      auto-balanced, auto-quality, auto-cost over gpt-luna, gpt-sol and grok-fast. Model router ranks the models for each
#      prompt; the gateway serves the request from your own deployment. No routing fee while the feature is in preview.
#   4. a runtime key for the chat app and a token limit for the workspace
# Learn: azure/foundry/openai/how-to/model-router-ai-gateway; CLI: ai.gateway.azure.com/docs/quickstarts/cli
# The az aigateway extension is in public preview, so this script records the CLI help and the JSON it gets back.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
load_names
: "${AIGW_WORKSPACE:=default}"
: "${AIGW_API:=2026-11-01}"
OUTDIR="${OUTDIR:-$ROOT/out}"
mkdir -p "$OUTDIR"

step "Azure AI Gateway CLI (public preview)"
aigw_cli || die "The az aigateway CLI extension could not be installed"
az aigateway version
{
  for g in "" "model-provider" "model-alias" "model" "api-key" "policy" "policy set"; do
    echo "===== az aigateway $g --help"
    # shellcheck disable=SC2086
    az aigateway $g --help 2>&1 || true
  done
} > "$OUTDIR/aigw-cli-help.txt"

step "Gateway $AIGW_NAME ($LOCATION)"
if ! az aigateway show -g "$RG" -n "$AIGW_NAME" -o none 2> /dev/null; then
  az aigateway create -g "$RG" -n "$AIGW_NAME" -l "$LOCATION" -o none
fi
az configure --defaults group="$RG" aigateway="$AIGW_NAME"
az aigateway show -o json > "$OUTDIR/aigw-gateway.json"
GW_ID="$(jq -r .id "$OUTDIR/aigw-gateway.json")"
GW_HOST="$(jq -r .properties.frontend.defaultHostname "$OUTDIR/aigw-gateway.json")"
ok "$AIGW_NAME -> https://$GW_HOST"

step "Model provider 'foundry' = $FOUNDRY"
if ! res="$(az aigateway model-provider import --name foundry --foundry-resource-id "$FOUNDRY_ID" -o json 2>&1)"; then
  if grep -qiE "exist|conflict" <<<"$res"; then ok "already registered"; else echo "$res" | cut -c1-800; die "model-provider import failed"; fi
fi
az aigateway model list --provider-name foundry -o json > "$OUTDIR/aigw-models.json"
jq -r '.[] | "  \(.name)  \(.id)"' "$OUTDIR/aigw-models.json"

step "Default aliases (one per deployment)"
az aigateway model-alias create < "$OUTDIR/aigw-models.json" -o none 2> "$OUTDIR/aigw-alias-create.err" \
  && ok "created" || warn "default aliases: $(head -c 300 "$OUTDIR/aigw-alias-create.err")"

step "Aliases with automatic model selection: auto-balanced, auto-quality, auto-cost"
registered() { jq -r --arg n "$1" '[.[] | select(.name == $n or (.properties.deploymentName // "") == $n or (.properties.modelName // "") == $n)][0].id // empty' "$OUTDIR/aigw-models.json"; }
BACKENDS="[]"
for pair in gpt-luna:gpt-5.6-luna gpt-sol:gpt-5.6-sol grok-fast:grok-4-1-fast-reasoning; do
  dep="${pair%%:*}"; sel="${pair#*:}"; id="$(registered "$dep")"
  if [ -n "$id" ]; then
    BACKENDS="$(jq -c --arg id "$id" --arg s "$sel" '. + [{resourceId: $id, selectorModelName: $s, priority: 0, weight: 1}]' <<<"$BACKENDS")"
  else
    warn "No registered model for deployment $dep"
  fi
done
[ "$(jq length <<<"$BACKENDS")" -ge 2 ] || die "Fewer than two registered models for the automatic selection aliases"
for mode in Balanced Quality Cost; do
  alias="auto-${mode,,}"
  body="$(jq -n --arg a "$alias" --arg m "$mode" --argjson b "$BACKENDS" \
    '{properties: {aliasName: $a, backendModels: $b, selectionOrder: ["autoModelSelection", "priority"], autoModelSelection: {objective: $m}}}')"
  if az rest --method put --url "$ARM$GW_ID/workspaces/$AIGW_WORKSPACE/aliases/$alias?api-version=$AIGW_API" \
       --headers "Content-Type=application/json" --body "$body" -o none 2> "$OUTDIR/aigw-$alias.err"; then
    ok "$alias: $mode, model first, $(jq length <<<"$BACKENDS") backends"
  else
    warn "$alias: $(head -c 400 "$OUTDIR/aigw-$alias.err")"
  fi
done
az aigateway model-alias list -o json > "$OUTDIR/aigw-aliases.json" 2> /dev/null || true

step "Runtime key for the chat app"
if ! az aigateway api-key list -o json 2> /dev/null | jq -e '.[] | select(.name == "chat-app")' > /dev/null; then
  az aigateway api-key create --name chat-app --display-name "Contoso AI Chat (Container Apps)" --state active -o none
fi
ok "chat-app (the deploy job copies it into the container app as a secret)"

step "Workspace token limit"
az aigateway policy set --token-limit 60000 --token-period minute --token-counter-key Identity -o none \
  && ok "60,000 tokens per minute per identity" || warn "policy set failed"
az aigateway policy list -o json > "$OUTDIR/aigw-policy.json" 2> /dev/null || true

out aigw_base "https://$GW_HOST/$AIGW_WORKSPACE"
summary "### Scenario 2: Azure AI Gateway"
summary ""
summary "Gateway \`$AIGW_NAME\` at https://$GW_HOST/$AIGW_WORKSPACE with aliases auto-balanced, auto-quality, auto-cost (automatic model selection, preview) and one alias per deployment."
