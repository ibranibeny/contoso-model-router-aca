#!/usr/bin/env bash
# Builds and pushes the two images to the lab registry. Sign-in is Microsoft Entra ID (az acr login): no registry password.
#   chat:<git sha>        the chat app (also the Qwen gate container)
#   qwen:<content hash>   Ollama + the Qwen model; rebuilt only when qwen/ changes
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
load_names
: "${IMAGE_TAG:=$(git -C "$ROOT" rev-parse --short=12 HEAD)}"
az acr login -n "$ACR"

CHAT_IMAGE="$ACR_SERVER/chat:$IMAGE_TAG"
step "Build $CHAT_IMAGE"
docker build --pull -t "$CHAT_IMAGE" "$ROOT/app"
docker push "$CHAT_IMAGE"

QWEN_TAG="$(git -C "$ROOT" ls-files -s qwen | sha256sum | cut -c1-12)"
QWEN_IMAGE="$ACR_SERVER/qwen:$QWEN_TAG"
step "Qwen image $QWEN_IMAGE"
if az acr repository show -n "$ACR" --image "qwen:$QWEN_TAG" -o none 2> /dev/null; then
  ok "already in the registry"
else
  docker build --pull -t "$QWEN_IMAGE" "$ROOT/qwen"
  docker push "$QWEN_IMAGE"
fi
out chat_image "$CHAT_IMAGE"
out qwen_image "$QWEN_IMAGE"
summary "Images: \`$CHAT_IMAGE\`, \`$QWEN_IMAGE\`"
