FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git ripgrep \
  && rm -rf /var/lib/apt/lists/*
# npm skips a platform binary that fails to download, so run each CLI to be sure that it's there.
RUN npm install -g @openai/codex@0.180.0 && codex --version && npm cache clean --force
RUN npm install -g @anthropic-ai/claude-code@2.1.356 && claude --version && npm cache clean --force
COPY egress.mjs /opt/egress.mjs
RUN mkdir /work && chown node:node /work
USER node
WORKDIR /work
CMD ["sleep", "infinity"]
