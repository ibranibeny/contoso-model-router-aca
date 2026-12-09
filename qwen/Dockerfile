# Qwen for the lab: Ollama with the model baked into the image, so a new replica never downloads weights at start-up.
# Qwen isn't in the Microsoft Foundry model router pool and Foundry has no pay-per-token Qwen offer (Dec 2026),
# so this lab self-hosts a small Qwen model on Azure Container Apps (CPU, scale to zero) behind the gateway.
FROM ollama/ollama:0.40.21

ARG QWEN_MODEL=qwen3:4b-instruct-2507-q4_K_M
ENV OLLAMA_HOST=127.0.0.1:11434 \
    OLLAMA_KEEP_ALIVE=24h \
    OLLAMA_NUM_PARALLEL=1 \
    OLLAMA_MAX_LOADED_MODELS=1

RUN set -eu; \
    ollama serve > /tmp/ollama.log 2>&1 & \
    pid=$!; \
    for i in $(seq 1 60); do ollama list > /dev/null 2>&1 && break; sleep 1; done; \
    ollama pull "$QWEN_MODEL"; \
    ollama list; \
    kill "$pid"; \
    wait "$pid" || true
