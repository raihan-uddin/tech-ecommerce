# syntax=docker/dockerfile:1
# Storefront image (Next.js + Payload), one per client: docker build --build-arg CLIENT=<id>
# Multi-arch (linux/amd64 + linux/arm64). Build from the repo root.
#
# NOT YET TESTED: apps/storefront does not exist yet. It expects the storefront engineer to set,
# in next.config: output: "standalone" and outputFileTracingRoot = the repo root, so that
# .next/standalone holds apps/storefront/server.js plus the traced node_modules.
# The whole build runs on the target platform so native modules (sharp, etc.) match the image;
# arm64 builds run under QEMU in CI (slower; see IMAGE_PLATFORMS in release.yml).
ARG NODE_IMAGE=node:26.14.0-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c
ARG PNPM_VERSION=10.33.0

FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION
ARG CLIENT
RUN test -n "$CLIENT" || (echo "build-arg CLIENT is required" && exit 1)
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo
COPY . .
ENV CLIENT=${CLIENT} NEXT_TELEMETRY_DISABLED=1
RUN pnpm install --frozen-lockfile --filter "@technova/storefront..." \
 && pnpm exec turbo run build --filter "@technova/storefront"

FROM ${NODE_IMAGE} AS runtime
ARG CLIENT
ENV NODE_ENV=production CLIENT=${CLIENT} NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/storefront/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/storefront/.next/static ./apps/storefront/.next/static
COPY --from=build --chown=node:node /repo/apps/storefront/public ./apps/storefront/public
COPY --from=build /repo/clients ./clients
USER node
EXPOSE 3000
CMD ["node", "apps/storefront/server.js"]
