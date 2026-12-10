#!/usr/bin/env bash
# Model deployments, idempotent. Learn: azure/foundry/openai/how-to/model-router-configure,
# azure/foundry/openai/concepts/model-router-models, azure/foundry/foundry-models/how-to/use-foundry-models-mai-image
#   router-balanced | router-quality | router-cost  model-router 2025-11-18 on ONE model subset, three routing modes
#   gpt-sol | gpt-luna | grok-fast                  direct deployments: baseline and judge, automatic selection backends
#   mai-image | mai-image-flash                     MAI image models on the media Foundry resource
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
load_names
: "${ROUTER_VERSION:=2025-11-18}"
: "${ROUTER_CAPACITY:=50}" # units: 1 unit = 1,000 tokens + 1 request per minute (Global Standard)
: "${DIRECT_CAPACITY:=50}"
: "${WANT:=gpt-5.6-luna gpt-5.6-sol gpt-5.4-mini grok-4-1-fast-reasoning DeepSeek-V3.2 mai-code-2-flash}"
API="2025-10-01-preview"

state() { arm GET "$1/deployments/$2?api-version=$API" 2> /dev/null | jq -r '.properties.provisioningState // empty' || true; }
wait_ok() { # ACCOUNT_ID NAME
  local st
  for _ in $(seq 1 60); do
    st="$(state "$1" "$2")"
    case "$st" in Succeeded) return 0 ;; Failed | Canceled) return 1 ;; esac
    sleep 10
  done
  return 1
}

step "Model router $ROUTER_VERSION pool in $LOCATION"
POOL="$(az rest --method get \
  --url "$ARM/subscriptions/$SUB_ID/providers/Microsoft.CognitiveServices/locations/$LOCATION/models?api-version=2025-06-01" \
  --query "value[?model.name=='model-router' && model.version=='$ROUTER_VERSION'] | [0].model.capabilities.models" -o tsv 2> /dev/null || true)"
if [ -z "$POOL" ] || [ "$POOL" = "None" ]; then die "The models API returned no model router pool for $LOCATION"; fi
jq -r '.[] | "\(.format) \(.name) \(.version)"' <<<"$POOL" | awk '{ printf "  %-12s %-44s %s\n", $1, $2, $3 }'
SUBSET="$(jq -c --arg w "$WANT" '[.[] | select(.name as $n | ($w | split(" ")) | index($n))]' <<<"$POOL")"
ok "$(jq length <<<"$SUBSET") of the wanted models are in the pool: $(jq -r '[.[].name] | join(", ")' <<<"$SUBSET")"

router_body() { # CAPACITY MODE
  jq -n --argjson cap "$1" --arg mode "$2" --argjson models "$SUBSET" --arg v "$ROUTER_VERSION" '{
    sku: {name: "GlobalStandard", capacity: $cap},
    properties: {model: {format: "OpenAI", name: "model-router", version: $v}, routing: {mode: $mode, models: $models}}}'
}

deploy_router() { # MODE
  local name="router-$1" cap="$ROUTER_CAPACITY" err no cur
  cur="$(arm GET "$FOUNDRY_ID/deployments/$name?api-version=$API" 2> /dev/null || true)"
  if [ -n "$cur" ] && [ "$(jq -r '.properties.provisioningState' <<<"$cur")" = "Succeeded" ] \
     && [ "$(jq -r '.properties.routing.mode // "balanced"' <<<"$cur")" = "$1" ] \
     && [ "$(jq -c '[.properties.routing.models[]?.name] | sort' <<<"$cur")" = "$(jq -c '[.[].name] | sort' <<<"$SUBSET")" ]; then
    ok "$name: already mode $1 on the same subset"; return 0
  fi
  for _ in 1 2 3 4 5 6 7 8; do
    if arm PUT "$FOUNDRY_ID/deployments/$name?api-version=$API" "$(router_body "$cap" "$1")" > /dev/null 2> /tmp/router.err; then
      wait_ok "$FOUNDRY_ID" "$name" || die "$name did not reach Succeeded"
      ok "$name: mode $1, $(jq length <<<"$SUBSET") models, $cap units"; return 0
    fi
    err="$(tr '\n' ' ' < /tmp/router.err)"
    if no="$(grep -oP "does not have access to the model '[^']*Name:\K[^,']+" <<<"$err")"; then
      warn "This subscription can't use $no yet - removed from the subset"
      SUBSET="$(jq -c --arg n "$no" 'map(select(.name != $n))' <<<"$SUBSET")"
    elif grep -qiE "another operation|in progress|conflict" <<<"$err"; then
      sleep 20
    elif [ "$cap" != "10" ] && grep -qiE "capacity|quota" <<<"$err"; then
      warn "Capacity $cap refused for $name; retrying with 10 units"; cap=10
    else
      die "$name failed: $(cut -c1-400 <<<"$err")"
    fi
    [ "$(jq length <<<"$SUBSET")" -ge 2 ] || die "Fewer than two models left in the subset (model router needs two to fail over)"
  done
  die "$name: gave up after retries"
}

deploy_direct() { # DEPLOYMENT MODEL_NAME
  local d="$1" n="$2" cap="$DIRECT_CAPACITY" e err
  if [ "$(state "$FOUNDRY_ID" "$d")" = "Succeeded" ]; then ok "$d: already deployed"; return 0; fi
  e="$(jq -c --arg n "$n" '[.[] | select(.name == $n)][0] // empty' <<<"$POOL")"
  if [ -z "$e" ]; then warn "$n isn't in the pool list for $LOCATION; $d skipped"; return 0; fi
  for _ in 1 2 3 4 5 6; do
    if arm PUT "$FOUNDRY_ID/deployments/$d?api-version=$API" \
         "$(jq -n --argjson e "$e" --argjson c "$cap" '{sku: {name: "GlobalStandard", capacity: $c}, properties: {model: $e}}')" \
         > /dev/null 2> /tmp/direct.err; then
      if wait_ok "$FOUNDRY_ID" "$d"; then ok "$d -> $n $(jq -r .version <<<"$e"), $cap units"; else warn "$d did not reach Succeeded"; fi
      return 0
    fi
    err="$(tr '\n' ' ' < /tmp/direct.err)"
    if grep -qiE "another operation|in progress|conflict" <<<"$err"; then sleep 20
    elif [ "$cap" -gt 10 ] && grep -qiE "capacity|quota" <<<"$err"; then warn "$d: capacity $cap refused, trying 10"; cap=10
    elif [ "$cap" -gt 1 ] && grep -qiE "capacity|quota" <<<"$err"; then warn "$d: capacity $cap refused, trying 1"; cap=1
    else warn "$d ($n) wasn't deployed: $(cut -c1-300 <<<"$err")"; return 0; fi
  done
}

step "Model router deployments (same subset, three routing modes)"
for mode in balanced quality cost; do deploy_router "$mode"; done

step "Direct deployments"
deploy_direct gpt-sol gpt-5.6-sol
deploy_direct gpt-luna gpt-5.6-luna
deploy_direct grok-fast grok-4-1-fast-reasoning

step "MAI image models on $MEDIA ($MEDIA_LOCATION)"
deploy_img() { # DEPLOYMENT MODEL VERSION CAPACITY
  if [ "$(state "$MEDIA_ID" "$1")" = "Succeeded" ]; then ok "$1: already deployed"; return 0; fi
  az cognitiveservices account deployment create -g "$RG" -n "$MEDIA" --deployment-name "$1" \
    --model-format Microsoft --model-name "$2" --model-version "$3" --sku-name GlobalStandard --sku-capacity "$4" -o none \
    && ok "$1 -> $2 ($3), capacity $4"
}
deploy_img mai-image MAI-Image-2.7 2026-11-02 4 || deploy_img mai-image MAI-Image-2.6 2026-07-31 4 || warn "mai-image wasn't deployed"
deploy_img mai-image-flash MAI-Image-2.7-Flash 2026-11-02 10 || deploy_img mai-image-flash MAI-Image-2.6-Flash 2026-07-31 10 || warn "mai-image-flash wasn't deployed"

step "Deployments"
summary "### Model deployments"
summary ""
summary "| Resource | Deployment | Model | Version | SKU | Units | Routing |"
summary "|---|---|---|---|---|---|---|"
for acct in "$FOUNDRY_ID" "$MEDIA_ID"; do
  arm GET "$acct/deployments?api-version=$API" | jq -r --arg a "${acct##*/}" '.value[] | [$a, .name, .properties.model.name, .properties.model.version, .sku.name, (.sku.capacity|tostring),
    (if .properties.routing then "\(.properties.routing.mode // "balanced"): \([.properties.routing.models[]?.name] | join(", "))" else "" end)] | @tsv' \
  | while IFS=$'\t' read -r a d m v s c r; do
      printf '  %-18s %-16s %-22s %-11s %-15s %-4s %s\n' "$a" "$d" "$m" "$v" "$s" "$c" "$r"
      summary "| $a | $d | $m | $v | $s | $c | $r |"
    done
done
