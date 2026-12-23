# The image of one CLI from PyPI. `bun run sandbox:build hermes` fills in the arguments.
FROM node:22-bookworm-slim AS node
FROM python:3.12-slim-bookworm
ARG PIP BIN
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN pip install --no-cache-dir "$PIP" && HOME=/tmp/first-run "$BIN" --version && rm -rf /tmp/first-run
COPY run_aider.py /opt/run_aider.py
RUN useradd --create-home --uid 1000 node
USER node
WORKDIR /srv
CMD ["sleep", "infinity"]
