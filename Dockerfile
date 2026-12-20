# One image: the proxy serves the built web app, the public packs and the metered assistant route.
# Build context is the repository root. The web build step requires apps/web to exist and build
# with `pnpm -F @planner/web build` (Vite, output apps/web/dist).
#
#   docker build --build-arg APP_VERSION=v0.1.0 -t planner:dev .
#   docker run --rm -p 8080:8080 -e MODEL_PROVIDER_KEY=... planner:dev

FROM node:22-alpine AS manifests
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/packs/package.json packages/packs/
COPY packages/tax/package.json packages/tax/
COPY packages/estimators/package.json packages/estimators/
COPY packages/storage/package.json packages/storage/
COPY packages/advice/package.json packages/advice/
COPY apps/web/package.json apps/web/
COPY apps/proxy/package.json apps/proxy/

# Production dependencies for the proxy alone, in the same workspace layout the runtime keeps.
FROM manifests AS deps
RUN corepack enable && pnpm install --frozen-lockfile --prod --filter @planner/proxy

# Full install and build of packs, web and proxy.
FROM manifests AS build
RUN corepack enable && pnpm install --frozen-lockfile
COPY . .
RUN pnpm pack:check \
 && pnpm -F @planner/web build \
 && pnpm -F @planner/proxy build \
 && node apps/proxy/dist/conformance/run.js

FROM node:22-alpine AS runtime
ARG APP_VERSION=dev
ENV NODE_ENV=production \
    PORT=8080 \
    WEB_DIST=/app/apps/web/dist \
    PACKS_DIR=/app/packs \
    APP_VERSION=${APP_VERSION}
WORKDIR /app
COPY --from=deps --chown=node:node /repo/node_modules ./node_modules
COPY --from=deps --chown=node:node /repo/apps/proxy/node_modules ./apps/proxy/node_modules
COPY --from=deps --chown=node:node /repo/apps/proxy/package.json ./apps/proxy/package.json
COPY --from=build --chown=node:node /repo/apps/proxy/dist ./apps/proxy/dist
COPY --from=build --chown=node:node /repo/apps/proxy/conformance.json ./apps/proxy/conformance.json
COPY --from=build --chown=node:node /repo/apps/web/dist ./apps/web/dist
COPY --from=build --chown=node:node /repo/packs ./packs
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "apps/proxy/dist/server.js"]
