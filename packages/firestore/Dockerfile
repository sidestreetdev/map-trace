# Build context: repository root (the lock file pins firebase-tools and the test packages).
FROM node:24-bookworm-slim AS node

# The Firestore emulator needs Java 25 or later.
FROM eclipse-temurin:25-jdk
COPY --from=node /usr/local/ /usr/local/
RUN useradd --create-home dev && mkdir /app /data && chown dev:dev /app /data
USER dev
WORKDIR /app
COPY --chown=dev:dev package.json package-lock.json ./
COPY --chown=dev:dev packages/core/package.json packages/core/
COPY --chown=dev:dev packages/geo/package.json packages/geo/
COPY --chown=dev:dev packages/firestore/package.json packages/firestore/
COPY --chown=dev:dev apps/api/package.json apps/api/
COPY --chown=dev:dev apps/web/package.json apps/web/
RUN npm ci --workspace @map-trace/firestore --include-workspace-root \
  && npx firebase setup:emulators:firestore
# The emulators write their logs to the working directory, and the mounted source is read-only.
WORKDIR /home/dev
