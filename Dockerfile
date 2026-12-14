# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.4.1 --activate

FROM base AS builder
WORKDIR /workspace

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/domain/package.json packages/domain/
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

RUN pnpm install --frozen-lockfile

COPY packages/ packages/
COPY apps/ apps/

RUN pnpm build \
  && pnpm --filter @qflow/web check:prod-isolation \
  && pnpm --filter @qflow/api --prod deploy --legacy /prod/api

FROM node:24-bookworm-slim AS runner
WORKDIR /app

RUN addgroup --system --gid 1001 qflow \
  && adduser --system --uid 1001 --ingroup qflow qflow

COPY --from=builder --chown=qflow:qflow /prod/api /app
COPY --from=builder --chown=qflow:qflow /workspace/apps/api/src/db/migrations /app/src/db/migrations
COPY --from=builder --chown=qflow:qflow /workspace/apps/api/src/db/rls.sql /app/src/db/rls.sql
COPY --from=builder --chown=qflow:qflow /workspace/apps/web/dist /app/apps/web/dist

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV WEB_DIST_DIR=/app/apps/web/dist

USER qflow
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "dist/index.js"]
