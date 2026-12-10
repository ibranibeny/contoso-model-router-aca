#!/usr/bin/env bash
# Smoke tests after a deployment, through Azure AI Gateway exactly as the chat app calls it: Chat Completions on
# <gateway>/default/models/openai/v1, an alias in "model", and a Microsoft Entra token (resource
# https://ai.gateway.azure.com) of the GitHub Actions identity, which has AI Gateway Models User. No API keys.
# Then the chat app itself: chat, MAI image and the routing settings view. Results: out/smoke.json, out/smoke-image.png.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
load_names
OUTDIR="${OUTDIR:-$ROOT/out}"
mkdir -p "$OUTDIR"
URL="$AIGW_BASE/models/openai/v1/chat/completions"
TOKEN="$(gw_token)" || die "No Microsoft Entra token for https://ai.gateway.azure.com (see bootstrap/bootstrap.sh)"
mask "$TOKEN"
FAIL=0
RESULTS="[]"
PROMPT='In two sentences: what does a model router do, and when would you not use one?'

hdr() { grep -i "^$1:" /tmp/h.txt | head -1 | cut -d' ' -f2- | tr -d '\r' || true; }

call() { # ALIAS [EXTRA_JSON] -> sets R (body), CODE, MS and the routing headers
  local body t0 extra="${2:-}"
  [ -n "$extra" ] || extra='{}'
  body="$(jq -n --arg m "$1" --arg p "$PROMPT" --argjson x "$extra" '{model: $m, messages: [{role: "user", content: $p}]} + $x')"
  t0=$(date +%s%3N)
  CODE="$(curl -sS -D /tmp/h.txt -o /tmp/r.json -w '%{http_code}' -X POST "$URL" -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/json" -d "$body" --max-time 240 || echo 000)"
  MS=$(( $(date +%s%3N) - t0 ))
  R="$(cat /tmp/r.json 2> /dev/null || true)"
  SERVED="$(hdr x-ms-served-model)"; PICKED="$(hdr x-ms-model-router-model)"; MODE="$(hdr x-ms-model-router-mode)"
}

record() { # ALIAS NOTE
  local model usage
  model="$(jq -r '.model // ""' <<<"$R" 2> /dev/null || true)"
  usage="$(jq -c '.usage // {}' <<<"$R" 2> /dev/null || echo '{}')"
  RESULTS="$(jq -c --arg t "$1" --arg n "${2:-}" --arg c "$CODE" --arg m "$model" --argjson u "$usage" --argjson ms "$MS" \
    --arg served "$SERVED" --arg picked "$PICKED" --arg mode "$MODE" \
    '. + [{target: $t, note: $n, http: $c, model: $m, servedModel: $served, routerPick: $picked, routerMode: $mode, usage: $u, ms: $ms}]' <<<"$RESULTS")"
  if [ "$CODE" = "200" ] && [ -n "$model" ]; then
    ok "$(printf '%-16s %-34s %6s ms  %s %s' "$1" "$model" "$MS" "${MODE:+[$MODE -> $PICKED]}" "${2:-}")"
  else
    FAIL=$((FAIL + 1)); warn "$1 ${2:-}: HTTP $CODE $(head -c 300 <<<"$R")"
  fi
}

step "Azure AI Gateway: $AIGW_BASE"
CODE="$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$URL" -H "Content-Type: application/json" \
  -d '{"model":"router-cost","messages":[{"role":"user","content":"hi"}]}' || echo 000)"
if [ "$CODE" = "401" ]; then ok "no token -> 401"; else FAIL=$((FAIL + 1)); warn "no token returned $CODE (expected 401)"; fi

step "Aliases (the role takes a minute to apply after the first deployment)"
for i in 1 2 3 4 5 6; do
  call router-cost
  if [ "$CODE" = "200" ]; then break; fi
  echo "  attempt $i: HTTP $CODE $(head -c 200 <<<"$R"), waiting for the role assignments"; sleep 30
done
for a in $ALIASES; do
  [ "$a" = "qwen" ] && continue
  call "$a"; record "$a"
done
case " $ALIASES " in
  *" auto-balanced "*) call auto-balanced '{"auto_model_selection":{"objective":"quality"}}'; record auto-balanced "per-request objective quality (preview)" ;;
esac

case " $ALIASES " in
  *" qwen "*)
    step "Qwen on Container Apps (scale from zero can take a few minutes)"
    for i in 1 2 3 4 5 6; do
      call qwen
      if [ "$CODE" = "200" ]; then break; fi
      echo "  attempt $i: HTTP $CODE, waiting for the replica"; sleep 45
    done
    record qwen "self-hosted, custom provider" ;;
esac

if [ -n "${CHAT_URL:-}" ]; then
  step "Chat app: $CHAT_URL"
  if curl -fsS "$CHAT_URL/healthz" --max-time 120 > /dev/null; then ok "healthz"; else FAIL=$((FAIL + 1)); warn "chat app health check failed"; fi
  curl -fsS "$CHAT_URL/api/config" --max-time 60 -o "$OUTDIR/config.json" && jq -c '{version, gateway: .gateway.enabled, targets: [.targets[].id]}' "$OUTDIR/config.json" || true

  t0=$(date +%s%3N)
  CODE="$(curl -sS -o /tmp/c.json -w '%{http_code}' -X POST "$CHAT_URL/api/chat" -H "Content-Type: application/json" \
    -d '{"target":"router-cost","messages":[{"role":"user","content":"Say hello in one short sentence."}]}' --max-time 240 || echo 000)"
  MS=$(( $(date +%s%3N) - t0 ))
  if [ "$CODE" = "200" ]; then ok "chat app -> gateway (managed identity): $(jq -r .model /tmp/c.json), $MS ms"
  else FAIL=$((FAIL + 1)); warn "chat app /api/chat: HTTP $CODE $(head -c 300 /tmp/c.json)"; fi

  t0=$(date +%s%3N)
  CODE="$(curl -sS -o /tmp/img.json -w '%{http_code}' -X POST "$CHAT_URL/api/image" -H "Content-Type: application/json" \
    -d '{"prompt":"An isometric illustration of a glowing router choosing between several AI models, soft Azure blue","size":"1024x1024","quality":"flash"}' \
    --max-time 240 || echo 000)"
  MS=$(( $(date +%s%3N) - t0 ))
  if [ "$CODE" = "200" ] && jq -e '.b64' /tmp/img.json > /dev/null 2>&1; then
    jq -r '.b64' /tmp/img.json | base64 -d > "$OUTDIR/smoke-image.png"
    ok "MAI image ($(jq -r .model /tmp/img.json)) -> smoke-image.png ($(stat -c %s "$OUTDIR/smoke-image.png") bytes, $MS ms)"
    RESULTS="$(jq -c --argjson ms "$MS" --arg m "$(jq -r .model /tmp/img.json)" '. + [{target: "image", http: "200", model: $m, ms: $ms}]' <<<"$RESULTS")"
  else
    FAIL=$((FAIL + 1)); warn "chat app /api/image: HTTP $CODE $(head -c 300 /tmp/img.json)"
  fi

  if curl -fsS "$CHAT_URL/api/info" --max-time 60 -o "$OUTDIR/info.json"; then
    jq -r '(.deployments // [])[] | "  deployment \(.account)/\(.name): \(.model) \(.version)\(if .routing then " mode=" + (.routing.mode // "balanced") else "" end)"' "$OUTDIR/info.json" || true
    jq -r '(.aliases // [])[] | "  alias \(.name): \(.backends | join(", "))\(if .objective then " objective=" + .objective else "" end)"' "$OUTDIR/info.json" || true
  else
    FAIL=$((FAIL + 1)); warn "chat app /api/info failed"
  fi
fi

jq -n --argjson r "$RESULTS" --arg at "$(date -u +%FT%TZ)" --argjson fail "$FAIL" '{at: $at, failures: $fail, results: $r}' > "$OUTDIR/smoke.json"
summary "### Smoke tests ($FAIL failed)"
summary ""
summary "| Alias | Note | HTTP | Model that answered | Model router pick (mode) | Tokens in/out | ms |"
summary "|---|---|---|---|---|---|---|"
jq -r '.results[] | "| \(.target) | \(.note // "") | \(.http) | \(.model) | \(if (.routerPick // "") != "" then "\(.routerPick) (\(.routerMode))" else "" end) | \(.usage.prompt_tokens // "")/\(.usage.completion_tokens // "") | \(.ms) |"' "$OUTDIR/smoke.json" \
  | while read -r line; do summary "$line"; done
[ "$FAIL" -eq 0 ] || die "$FAIL smoke test(s) failed"
