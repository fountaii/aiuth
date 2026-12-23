# OpenHands Agent Canvas, without its web page: `--backend-only` starts the agent's server and the
# automations. Those come from PyPI the first time, so the image starts it once and keeps them.
ARG UV=ghcr.io/astral-sh/uv:0.14.0
FROM ${UV} AS uv
FROM node:24-bookworm-slim
ARG VERSION
ARG NEEDS="httpxy sirv winston winston-daily-rotate-file ws @openhands/extensions"
COPY --from=uv /uv /uvx /usr/local/bin/
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git \
  && rm -rf /var/lib/apt/lists/*
# Most of the package is the web page and what builds it, close to 1 GB. The server needs these.
RUN mkdir /opt/canvas && cd /opt/canvas \
  && npm pack --silent "@openhands/agent-canvas@$VERSION" && tar -xzf ./*.tgz && rm ./*.tgz \
  && npm install --no-fund --no-audit $(node -p "const d = require('./package/package.json').dependencies; '$NEEDS'.split(' ').map((n) => n + '@' + d[n]).join(' ')") \
  && npm cache clean --force && rm -rf package/dist /tmp/node-compile-cache \
  && chmod +x package/bin/agent-canvas.mjs && ln -s /opt/canvas/package/bin/agent-canvas.mjs /usr/local/bin/agent-canvas
COPY canvas.mjs /opt/canvas.mjs
USER node
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=hardlink
# What the first start writes about itself, keys included, doesn't stay in the image.
RUN (LOCAL_BACKEND_API_KEY=build agent-canvas --backend-only > /tmp/first-run.log 2>&1 &) \
  && for i in $(seq 150); do sleep 2; curl -s -o /dev/null http://127.0.0.1:18001/ && curl -sf -o /dev/null http://127.0.0.1:8000/server_info && ok=1 && break; done; \
  [ -n "$ok" ] || { cat /tmp/first-run.log; exit 1; }; \
  pkill -f agent-canvas; sleep 2; rm -rf ~/.openhands /tmp/*
ENV UV_OFFLINE=1
WORKDIR /srv
CMD ["sleep", "infinity"]
