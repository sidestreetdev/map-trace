# Build context: repository root (the API bundles the shared packages).
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/geo/package.json packages/geo/
COPY packages/firestore/package.json packages/firestore/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @map-trace/api --include-workspace-root
COPY tsconfig.base.json ./
COPY packages/core packages/core
COPY packages/geo packages/geo
COPY apps/api apps/api
RUN npm run -w @map-trace/api build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build /src/apps/api/dist/server.js ./dist/server.js
COPY apps/api/migrations ./migrations
USER node
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=10 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/server.js"]
