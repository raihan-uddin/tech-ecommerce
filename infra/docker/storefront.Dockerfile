# syntax=docker/dockerfile:1
# Storefront image (Next.js + Payload), one per client: docker build --build-arg CLIENT=<id>
# Multi-arch (linux/amd64 + linux/arm64). Build from the repo root.
#
# Needs, in next.config: output: "standalone" and outputFileTracingRoot = the repo root, so that
# .next/standalone holds apps/storefront/server.js plus the traced node_modules. Built and run
# in the full Compose stack (arm64, CLIENT=arvex) on 12 Dec 2026 (infra/README.md §8).
# The whole build runs on the target platform so native modules (sharp, etc.) match the image;
# arm64 builds run under QEMU in CI (slower; see IMAGE_PLATFORMS in release.yml).
ARG NODE_IMAGE=node:26.14.0-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c
ARG PNPM_VERSION=10.33.0

FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION
ARG CLIENT
# "on" = the image optimiser also answers AVIF (issue 22). Fixed at build: the standalone server
# carries the Next config it was built with. Empty (the default) = WebP only.
ARG IMAGE_AVIF=
RUN test -n "$CLIENT" || (echo "build-arg CLIENT is required" && exit 1)
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo
COPY . .
ENV CLIENT=${CLIENT} IMAGE_AVIF=${IMAGE_AVIF} NEXT_TELEMETRY_DISABLED=1
RUN pnpm install --frozen-lockfile --filter "@technova/storefront..."
# next_actions_key (optional build secret): keeps the server actions' ids from release to release
# (issue 1847). Without it Next makes a random key. next.config.ts checks its length. Next writes
# the key into the server files, so whoever has the image can read it: it is no secret, only the
# same every time. Docker does not notice a changed one: build with --no-cache then.
RUN --mount=type=secret,id=next_actions_key \
    key="$(cat /run/secrets/next_actions_key 2>/dev/null || true)" \
 && if [ -n "$key" ]; then export NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="$key"; fi \
 && pnpm exec turbo run build --filter "@technova/storefront"

FROM ${NODE_IMAGE} AS runtime
ARG CLIENT
ENV NODE_ENV=production CLIENT=${CLIENT} NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/storefront/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/storefront/.next/static ./apps/storefront/.next/static
COPY --from=build --chown=node:node /repo/apps/storefront/public ./apps/storefront/public
# This client's folder only (security review L4): another client's content, filter pages and
# import config never ship in this image. The storefront reads clients/$CLIENT and nothing else.
COPY --from=build /repo/clients/${CLIENT} ./clients/${CLIENT}
USER node
EXPOSE 3000
CMD ["node", "apps/storefront/server.js"]
