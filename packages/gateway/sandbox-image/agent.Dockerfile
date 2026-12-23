# The image of one CLI, from npm or from its company's own download. `bun run sandbox:build grok`
# fills in the arguments from src/sandbox/agent-images.ts.
ARG NODE=22
FROM node:${NODE}-bookworm-slim
ARG NPM="" ARCHIVE="" SHA256="" BIN_PATH="" ONLY="" PACKAGES="" BIN
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates $([ -z "$ARCHIVE" ] || echo curl bzip2 zstd) \
  && rm -rf /var/lib/apt/lists/*
# Running the CLI once shows that the binary for this machine is really there.
RUN if [ -n "$NPM" ]; then \
    npm install -g --no-fund --no-audit "$NPM" && npm cache clean --force; \
  else \
    curl -fsSL -o /tmp/cli "$ARCHIVE" && echo "$SHA256  /tmp/cli" | sha256sum -c - \
    && mkdir /opt/cli && tar -xaf /tmp/cli -C /opt/cli --no-same-owner $ONLY && rm /tmp/cli \
    && if [ -n "$PACKAGES" ]; then npm install --prefix /opt/cli --no-fund --no-audit $PACKAGES && npm cache clean --force; fi \
    && ln -s /opt/cli/$BIN_PATH "/usr/local/bin/$BIN"; \
  fi && HOME=/tmp/first-run "$BIN" --version && rm -rf /tmp/first-run
COPY ollama.mjs /opt/ollama.mjs
USER node
WORKDIR /srv
CMD ["sleep", "infinity"]
