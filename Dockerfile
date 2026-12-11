# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NODE_ENV=production
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/bot/package.json apps/bot/
COPY packages/core/package.json packages/core/
COPY packages/render/package.json packages/render/
COPY packages/shared/package.json packages/shared/
COPY packages/content/package.json packages/content/
COPY apps/admin/package.json apps/admin/
RUN pnpm install --frozen-lockfile --prod=false

FROM deps AS app
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/bot apps/bot
COPY apps/admin apps/admin
RUN pnpm --filter @imat/admin build
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["pnpm", "--filter", "@imat/bot", "start"]
