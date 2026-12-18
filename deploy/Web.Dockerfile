FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 SENTIO_WIDGET_BACKEND_URL=http://api:8880
RUN npm install -g pnpm@9
COPY web/package.json web/pnpm-lock.yaml web/.npmrc ./
RUN pnpm install --frozen-lockfile
COPY web/ ./
RUN pnpm exec tsc --noEmit && pnpm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1 SENTIO_WIDGET_BACKEND_URL=http://api:8880
COPY --from=build --chown=node:node /app/dist/standalone ./
COPY --from=build --chown=node:node /app/dist/static ./dist/static
COPY --from=build --chown=node:node /app/public ./public
USER node
CMD ["node","server.js"]
