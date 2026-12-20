FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* \
    && npm install -g pnpm@12.30.1

FROM base AS builder
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.json tsconfig.typecheck.json .npmrc ./
COPY packages/ packages/
COPY e2e/ e2e/
RUN pnpm install --frozen-lockfile && pnpm build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml /app/turbo.json /app/tsconfig.json /app/.npmrc ./
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/e2e ./e2e
RUN pnpm install --prod --frozen-lockfile \
    && npm uninstall -g pnpm \
    && rm -rf /root/.local/share/pnpm /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    && addgroup --gid 1001 nodejs \
    && adduser --uid 1001 --gid 1001 --disabled-password --gecos "" nodejs
USER nodejs
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node packages/cli/dist/cli.js --version || exit 1
CMD ["node", "packages/cli/dist/cli.js"]
