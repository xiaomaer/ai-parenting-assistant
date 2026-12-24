# syntax=docker/dockerfile:1
FROM node:24.15.0-bookworm-slim@sha256:4e6b70dd6cbfc88c8157ba19aa3d9f9cce6ba4703576d55459e45efcbc9c5f5d AS node

FROM node AS workspace
ENV PNPM_HOME=/pnpm
ENV PATH="/pnpm:$PATH"
WORKDIR /workspace

COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN npm install --global pnpm@10.20.0

FROM workspace AS build
RUN --mount=type=cache,target=/pnpm/store,sharing=locked pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM workspace AS production-dependencies
RUN --mount=type=cache,target=/pnpm/store,sharing=locked \
    pnpm --filter @parenting/backend... install --prod --frozen-lockfile

FROM node AS api
ARG RELEASE_VERSION=local
LABEL org.opencontainers.image.title="AI Parenting Assistant" \
      org.opencontainers.image.version="$RELEASE_VERSION"
ENV NODE_ENV=production \
    BACKEND_HOST=0.0.0.0 \
    BACKEND_PORT=3000
WORKDIR /app/apps/backend
RUN install -d -m 0700 -o node -g node /var/lib/parenting/auth /var/lib/parenting/recovery /var/lib/parenting/library
ENV KNOWLEDGE_STORAGE_DIR=/var/lib/parenting/library
COPY --from=production-dependencies /workspace/node_modules /app/node_modules
COPY --from=production-dependencies /workspace/apps/backend/node_modules ./node_modules
COPY --from=build /workspace/packages/contracts/package.json /app/packages/contracts/package.json
COPY --from=build /workspace/packages/contracts/dist /app/packages/contracts/dist
COPY --from=build /workspace/apps/backend/package.json ./package.json
COPY --from=build /workspace/apps/backend/dist ./dist
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]

FROM nginx/nginx-unprivileged:1.30.9-alpine@sha256:4d4a6da0f8f556d28219a23cf9560936a6c340575989adb5446e56847bf74829 AS web
ARG RELEASE_VERSION=local
LABEL org.opencontainers.image.title="AI Parenting Assistant Web" \
      org.opencontainers.image.version="$RELEASE_VERSION"
COPY apps/frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /workspace/apps/frontend/dist /usr/share/nginx/html

FROM api AS runtime
ENV FRONTEND_DIST_DIR=/app/frontend
COPY --from=build /workspace/apps/frontend/dist /app/frontend
