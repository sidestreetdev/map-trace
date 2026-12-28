# Build context: repository root (the lock file pins firebase-tools and the test packages).
# The digests let a build with a full cache run without a request to the registry.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS node

# The Firestore emulator needs Java 25 or later.
FROM eclipse-temurin:25-jdk@sha256:a3004be8af9de358fb952d3535a3c3475d16d32430b9dff29f91a6fb8f9c8677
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
