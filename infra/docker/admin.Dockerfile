# syntax=docker/dockerfile:1
# The new admin (apps/admin, B · Modern), one image per client: docker build --build-arg CLIENT=<id>
# Served at panel.<domain> (issue 2308, docs/runbooks/new-admin.md). Multi-arch. Build from the
# repo root. next.config.ts bakes the client's palette and shop host in at build time and needs
# output: "standalone" with outputFileTracingRoot = the repo root.
ARG NODE_IMAGE=node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
ARG PNPM_VERSION=10.33.0

FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION
ARG CLIENT
RUN test -n "$CLIENT" || (echo "build-arg CLIENT is required" && exit 1)
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo
COPY . .
ENV CLIENT=${CLIENT} NEXT_TELEMETRY_DISABLED=1
RUN pnpm install --frozen-lockfile --filter "@technova/admin..."
RUN pnpm exec turbo run build --filter "@technova/admin"

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3100 HOSTNAME=0.0.0.0
WORKDIR /app
# Everything the app reads at run time is in the build output: no client folder is copied.
COPY --from=build --chown=node:node /repo/apps/admin/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/admin/.next/static ./apps/admin/.next/static
USER node
EXPOSE 3100
CMD ["node", "apps/admin/server.js"]
