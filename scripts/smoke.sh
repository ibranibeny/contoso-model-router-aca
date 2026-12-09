#!/usr/bin/env bash
# Smoke tests after a deployment. Calls go through the gateways exactly as the chat app's do, signed in as the GitHub
# Actions identity (API Management allows its client ID). Results: out/smoke.json, out/smoke-image.png, job summary.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
load_names
OUTDIR="${OUTDIR:-$ROOT/out}"
mkdir -p "$OUTDIR"
GW="$APIM_GATEWAY/ai"
TOKEN="$(az account get-access-token --resource https://cognitiveservices.azure.com --query accessToken -o tsv)"
mask "$TOKEN"
FAIL=0
RESULTS="[]"
PROMPT='In two sentences: what does a model router do, and when would you not use one?'

call() { # TARGET [EXTRA_JSON] -> sets R (body), CODE, MS
  local body t0 extra="${2:-}"
  [ -n "$extra" ] || extra='{}'
  body="$(jq -n --arg t "$1" --arg p "$PROMPT" --argjson x "$extra" '{target: $t, messages: [{role: "user", content: $p}], max_completion_tokens: 400} + $x')"
  t0=$(date +%s%3N)
  CODE="$(curl -sS -o /tmp/r.json -w '%{http_code}' -X POST "$GW/chat" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$body" --max-time 240 || echo 000)"
  MS=$(( $(date +%s%3N) - t0 ))
  R="$(cat /tmp/r.json 2> /dev/null || true)"
}

record() { # TARGET NOTE
  local model usage
  model="$(jq -r '.model // ""' <<<"$R" 2> /dev/null || true)"
  usage="$(jq -c '.usage // {}' <<<"$R" 2> /dev/null || echo '{}')"
  RESULTS="$(jq -c --arg t "$1" --arg n "${2:-}" --arg c "$CODE" --arg m "$model" --argjson u "$usage" --argjson ms "$MS" \
    '. + [{target: $t, note: $n, http: $c, model: $m, usage: $u, ms: $ms}]' <<<"$RESULTS")"
  if [ "$CODE" = "200" ] && [ -n "$model" ]; then
    ok "$(printf '%-16s %-32s %6s ms  %s' "$1" "$model" "$MS" "${2:-}")"
  else
    FAIL=$((FAIL + 1)); warn "$1 ${2:-}: HTTP $CODE $(head -c 300 <<<"$R")"
  fi
}

step "API Management: $GW"
CODE="$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$GW/chat" -H "Content-Type: application/json" -d '{"target":"router-cost","messages":[{"role":"user","content":"hi"}]}')"
if [ "$CODE" = "401" ]; then ok "no token -> 401"; else FAIL=$((FAIL + 1)); warn "no token returned $CODE (expected 401)"; fi

curl -sS "$GW/info" -H "Authorization: Bearer $TOKEN" -o "$OUTDIR/info.json" --max-time 60 || true
jq -r '.accounts[]? | .name as $a | .deployments[]? | "  \($a)/\(.name): \(.model.name) \(.model.version) \(if .routing then "mode=" + (.routing.mode // "balanced") + " models=" + ([.routing.models[]?.name] | join(",")) else "" end)"' "$OUTDIR/info.json" || warn "GET /info failed"

step "Chat targets"
for t in router-balanced router-quality router-cost gpt-sol gpt-luna grok-fast; do call "$t"; record "$t"; done
call router-balanced '{"mode":"cost"}'; record router-balanced "per-request mode=cost (preview)"
call router-balanced '{"models":["gpt-5.6-luna","grok-4-1-fast-reasoning"]}'; record router-balanced "per-request models subset (preview)"

step "Qwen on Container Apps (scale from zero can take a few minutes)"
for i in 1 2 3 4 5; do
  call qwen
  if [ "$CODE" = "200" ]; then break; fi
  echo "  attempt $i: HTTP $CODE, waiting for the replica"; sleep 45
done
record qwen "self-hosted"

step "MAI image (flash)"
t0=$(date +%s%3N)
CODE="$(curl -sS -o /tmp/img.json -w '%{http_code}' -X POST "$GW/image" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"prompt":"An isometric illustration of a glowing router choosing between several AI models, soft Azure blue","size":"1024x1024","quality":"flash"}' --max-time 240 || echo 000)"
MS=$(( $(date +%s%3N) - t0 ))
if [ "$CODE" = "200" ] && jq -e '.data[0].b64_json' /tmp/img.json > /dev/null 2>&1; then
  jq -r '.data[0].b64_json' /tmp/img.json | base64 -d > "$OUTDIR/smoke-image.png"
  ok "mai-image-flash -> smoke-image.png ($(stat -c %s "$OUTDIR/smoke-image.png") bytes, $MS ms)"
  RESULTS="$(jq -c --argjson ms "$MS" '. + [{target: "image", http: "200", model: "mai-image-flash", ms: $ms}]' <<<"$RESULTS")"
else
  FAIL=$((FAIL + 1)); warn "image: HTTP $CODE $(head -c 300 /tmp/img.json)"
fi

if [ -n "${AIGW_BASE:-}" ] && [ -n "${AIGW_API_KEY:-}" ]; then
  step "Azure AI Gateway: $AIGW_BASE"
  for a in auto-balanced auto-quality auto-cost; do
    t0=$(date +%s%3N)
    CODE="$(curl -sS -o /tmp/r.json -w '%{http_code}' -X POST "$AIGW_BASE/models/openai/v1/chat/completions" \
      -H "Authorization: Bearer $AIGW_API_KEY" -H "Content-Type: application/json" \
      -d "$(jq -n --arg a "$a" --arg p "$PROMPT" '{model: $a, messages: [{role: "user", content: $p}]}')" --max-time 240 || echo 000)"
    MS=$(( $(date +%s%3N) - t0 )); R="$(cat /tmp/r.json)"
    record "aigw:$a" "automatic model selection (preview)"
  done
fi

if [ -n "${CHAT_URL:-}" ]; then
  step "Chat app: $CHAT_URL"
  if curl -fsS "$CHAT_URL/healthz" --max-time 120 > /dev/null; then ok "healthz"; else FAIL=$((FAIL + 1)); warn "chat app health check failed"; fi
  curl -fsS "$CHAT_URL/api/config" --max-time 60 | jq -c '{version, apim: .routes.apim.enabled, aigw: .routes.aigw.enabled}' || true
fi

jq -n --argjson r "$RESULTS" --arg at "$(date -u +%FT%TZ)" --argjson fail "$FAIL" '{at: $at, failures: $fail, results: $r}' > "$OUTDIR/smoke.json"
summary "### Smoke tests ($FAIL failed)"
summary ""
summary "| Target | Note | HTTP | Model that answered | Tokens in/out | ms |"
summary "|---|---|---|---|---|---|"
jq -r '.results[] | "| \(.target) | \(.note // "") | \(.http) | \(.model) | \(.usage.prompt_tokens // "")/\(.usage.completion_tokens // "") | \(.ms) |"' "$OUTDIR/smoke.json" \
  | while read -r line; do summary "$line"; done
[ "$FAIL" -eq 0 ] || die "$FAIL smoke test(s) failed"
