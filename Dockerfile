FROM node:24.24.0-bookworm-slim AS node
WORKDIR /srv

FROM node AS manifests
RUN npm install -g pnpm@12.28.0 --no-audit --no-fund
ENV RAYON_NUM_THREADS=1 GOMAXPROCS=1 UV_THREADPOOL_SIZE=2
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/app/package.json apps/app/
COPY apps/worker/package.json apps/worker/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/documents/package.json packages/documents/
COPY packages/ui/package.json packages/ui/

FROM manifests AS build
RUN --mount=type=cache,target=/pnpm,sharing=locked \
    pnpm --filter @cinkbot/app... --filter @cinkbot/worker... install --frozen-lockfile --store-dir=/pnpm --network-concurrency=4 --child-concurrency=1
COPY apps apps
COPY packages packages
RUN pnpm --filter @cinkbot/app build && pnpm --filter @cinkbot/worker build

FROM manifests AS production
RUN --mount=type=cache,target=/pnpm,sharing=locked \
    pnpm --filter @cinkbot/app... --filter @cinkbot/worker... install --prod --frozen-lockfile --store-dir=/pnpm --network-concurrency=4 --child-concurrency=1

FROM node AS runtime
ENV NODE_ENV=production NODE_PATH=/srv/node_modules/.pnpm/node_modules
COPY --from=production /srv/ ./
COPY --from=build /srv/apps/app/build apps/app/build
COPY --from=build /srv/apps/worker/dist apps/worker/dist
COPY packages/core/src packages/core/src
COPY packages/db packages/db
COPY packages/ui/LICENSE.shadcn-svelte packages/ui/src/fonts/OFL.txt licenses/
COPY apps/app/scripts/server.mjs apps/app/scripts/
COPY apps/app/src/lib/server/services.ts apps/app/src/lib/server/
COPY packages/core/scripts/assets.mjs packages/core/scripts/mail-check.mjs packages/core/scripts/mail-bounce.mjs packages/core/scripts/
USER node
CMD ["node", "apps/app/scripts/server.mjs"]
