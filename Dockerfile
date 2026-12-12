ARG NODE_IMAGE=node:26.13.1-bookworm-slim@sha256:5df79989ed685e09f0a98019db4cebfb22fb9df1a53c0161664a011f7ff6b0f1
ARG POSTGRES_IMAGE=postgres:19.0-bookworm@sha256:f4859caf96de494e38efa69ed703b08a5bbd9605e152e604f2daec8841c87c41

FROM ${POSTGRES_IMAGE} AS postgres-tools

FROM ${NODE_IMAGE} AS dependencies

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global --no-audit --no-fund "$(node -p "require('./package.json').packageManager")" \
  && pnpm install --frozen-lockfile --ignore-scripts --store-dir /tmp/pnpm-store \
  && rm -rf /tmp/pnpm-store

FROM postgres-tools AS database-tools
WORKDIR /app
COPY --from=dependencies /usr/local/bin/node /usr/local/bin/node
COPY --from=dependencies /usr/lib/*/libatomic.so.1.* /usr/local/lib/
RUN ldconfig && node --version && psql --version
COPY --from=dependencies /app/node_modules ./node_modules
COPY --chown=postgres:postgres package.json ./
COPY --chown=postgres:postgres db ./db
COPY --chown=postgres:postgres layers ./layers
COPY --chown=postgres:postgres lib ./lib
COPY --chown=postgres:postgres scripts ./scripts
USER postgres
ENTRYPOINT ["node"]
CMD ["--version"]

FROM dependencies AS build
COPY . .
RUN pnpm exec esbuild scripts/check-postgresql.mjs --bundle --platform=node --external:pg-native --outfile=preflight.cjs
RUN pnpm build

FROM ${NODE_IMAGE} AS runtime-tools

# Use the version-matched PostgreSQL client binaries and libpq from the official image.
COPY --from=postgres-tools /usr/lib/postgresql/19/bin/pg_dump /usr/lib/postgresql/19/bin/pg_restore /usr/local/bin/
COPY --from=postgres-tools /usr/lib/*/libpq.so.5.19 /usr/local/lib/
RUN apt-get update \
  && apt-get install -y --no-install-recommends libpq5 liblz4-1 libzstd1 zlib1g \
  && rm -rf /var/lib/apt/lists/* \
  && ldconfig \
  && pg_dump --version \
  && pg_restore --version

FROM runtime-tools AS runtime

WORKDIR /app

ENV NODE_ENV=production \
  HOST=0.0.0.0 \
  PORT=3000 \
  NUXT_POSTGRES_BIN=/usr/local/bin

ARG SOURCE_REVISION=unknown
LABEL org.opencontainers.image.source="https://github.com/MangMax/ningbo-specialized-sme-platform" \
  org.opencontainers.image.revision="${SOURCE_REVISION}"

COPY --from=build --chown=node:node /app/.output/ ./.output/
COPY --from=build --chown=node:node /app/preflight.cjs ./

USER node

EXPOSE 3000

CMD ["node", ".output/server/index.mjs"]
