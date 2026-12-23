# Everything in one container: website, API, example app and MongoDB.
FROM oven/bun:1.4.3 AS builder
WORKDIR /app
COPY . .
ARG API_URL
# Only so that the build passes validation. The real secrets are made on the server's first start.
ENV BETTER_AUTH_SECRET=build-only-build-only-build-only-0000 VAULT_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= \
  DATABASE_URL=mongodb://127.0.0.1:27017/oauth BETTER_AUTH_URL=${API_URL} CORS_ORIGIN=${API_URL} VITE_SERVER_URL=${API_URL}
RUN bun install --frozen-lockfile
ENV NODE_ENV=production
RUN bun run --cwd apps/web build && bun run --cwd apps/server build

FROM mongo:9
COPY --from=oven/bun:1.4.3 /usr/local/bin/bun /usr/local/bin/bun
COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=docker:29-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker:29-cli /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
RUN useradd --system --create-home aiuth && useradd --system --create-home site
COPY --from=builder /app /app
WORKDIR /app
ENV NODE_ENV=production
EXPOSE 3000 3001 3002
ENTRYPOINT ["node", "/app/deploy/start.mjs"]
HEALTHCHECK --interval=15s --timeout=5s --start-period=180s --retries=5 \
  CMD node -e "Promise.all([3000,3001,3002].map((p)=>fetch('http://127.0.0.1:'+p+'/').then((r)=>{if(!r.ok)throw 1}))).catch(()=>process.exit(1))"
