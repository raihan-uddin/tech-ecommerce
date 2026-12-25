# syntax=docker/dockerfile:1
# Medusa backend image: one image for medusa-server and medusa-worker (MEDUSA_WORKER_MODE).
# Multi-arch (linux/amd64 + linux/arm64). The JS and the admin are built once on the build
# platform (fast, no emulation); only the production install runs on the target platform.
# Build from the repo root: docker build -f infra/docker/backend.Dockerfile .
ARG NODE_IMAGE=node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
ARG PNPM_VERSION=10.33.0

FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter "@technova/backend..." \
 && node tools/guardrails/check-patches.mjs \
 && pnpm --filter @technova/tokens build \
 && pnpm --filter @technova/backend build
# `medusa build` always writes inline source maps (file paths and line mappings) unless
# tsconfig asks for .map files. They are never served, and nothing reads them in production
# (no --enable-source-maps, no Sentry upload): dropped from the image (security review L7).
RUN find apps/backend/.medusa/server -name "*.js" -not -path "*/node_modules/*" \
      -exec sed -i '/^\/\/# sourceMappingURL=data:/d' {} + \
 && ! grep -rlq "sourceMappingURL=data:" apps/backend/.medusa/server --include="*.js"
# Workspace manifests only, so the runtime install matches the lockfile. `patches/` too:
# pnpm refuses to install when a patchedDependencies file is missing (admin logout fix).
RUN mkdir /manifests \
 && cp package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc /manifests/ \
 && cp -r patches tools/guardrails/check-patches.mjs /manifests/ \
 && find apps packages e2e -name package.json -not -path "*/node_modules/*" \
      -exec cp --parents {} /manifests/ \;

FROM ${NODE_IMAGE} AS runtime
ARG PNPM_VERSION
ENV NODE_ENV=production
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app
COPY --from=build /manifests/ ./
RUN pnpm install --prod --frozen-lockfile --filter "@technova/backend..." \
 && node check-patches.mjs && rm check-patches.mjs \
 && pnpm store prune && rm -rf /root/.cache /root/.npm
# Workspace TS packages are loaded through Node type stripping, so they keep their
# monorepo paths (outside node_modules); clients/ holds the per-client seed config.
COPY --from=build /repo/clients ./clients
COPY --from=build /repo/packages/clients/src ./packages/clients/src
# formatPrice for order emails (#487)
COPY --from=build /repo/packages/ui/src/format.ts ./packages/ui/src/format.ts
# The design tokens' resolved colours (every palette: built without CLIENT), for the builder's
# PDF quotation (#597): headings in the palette's colours, as in Figma P-10.
COPY --from=build /repo/packages/tokens/dist/tokens.json ./packages/tokens/dist/tokens.json
# The district list for payment rules (#494) and the role matrix: without them no medusa
# command starts in the image ("Cannot find module …/bd-geo.ts", found in #113).
COPY --from=build /repo/packages/ui/src/data/bd-geo.ts ./packages/ui/src/data/bd-geo.ts
COPY --from=build /repo/packages/permissions/src ./packages/permissions/src
COPY --from=build /repo/packages/permissions/default-matrix.json ./packages/permissions/default-matrix.json
COPY --from=build /repo/apps/backend/.medusa/server ./apps/backend/.medusa/server
WORKDIR /app/apps/backend/.medusa/server
ENV PATH=/app/apps/backend/node_modules/.bin:$PATH
USER node
EXPOSE 9000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:9000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["medusa", "start"]
