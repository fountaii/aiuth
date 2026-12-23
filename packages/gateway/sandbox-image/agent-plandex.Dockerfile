# Plandex's own server and the database that it needs. The rest of its image, a Go toolchain and
# LiteLLM, isn't used here.
ARG SERVER=plandexai/plandex-server
FROM ${SERVER} AS server
FROM node:22-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git postgresql \
  && rm -rf /var/lib/apt/lists/*
COPY --from=server /app/server/plandex-server /opt/plandex/plandex-server
COPY --from=server /app/server/migrations /opt/plandex/migrations
# The server downloads this list of tokens when it starts, and the sandbox can't.
ENV TIKTOKEN_CACHE_DIR=/opt/tiktoken
RUN mkdir /opt/tiktoken && cd /opt/tiktoken \
  && curl -fsSL -o fb374d419588a4632f3f557e76b4b70aebbca790 https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken \
  && echo "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d  fb374d419588a4632f3f557e76b4b70aebbca790" | sha256sum -c -
COPY plandex.mjs /opt/plandex.mjs
USER node
WORKDIR /srv
CMD ["sleep", "infinity"]
