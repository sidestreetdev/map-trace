# Development tools: unit tests, lint, format, API tests, Vite, and Playwright.
# Build context: repository root.

# The digest lets a build with a full cache run without a request to the registry.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS deps
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
RUN install -d -o node -g node /app
USER node
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node packages/core/package.json packages/core/
COPY --chown=node:node packages/geo/package.json packages/geo/
COPY --chown=node:node packages/firestore/package.json packages/firestore/
COPY --chown=node:node apps/api/package.json apps/api/
COPY --chown=node:node apps/web/package.json apps/web/
RUN npm ci

# A copy, not a mount: a node_modules folder of the host cannot get in, and the tools write nothing to the host.
FROM deps AS source
COPY --chown=node:node . .

FROM deps AS e2e
USER root
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# This Playwright comes from the lock file, so the browser always matches it.
RUN npx playwright install --with-deps --only-shell chromium
# Playwright runs with the user id of the host. It first tries to delete its output folder, which is a mount. It
# accepts the error "busy", but not the error "permission denied" that a read-only parent gives.
RUN chmod 777 /app
USER node
COPY --chown=node:node playwright.config.ts playwright.site.config.ts ./
COPY --chown=node:node e2e e2e
# The login tests use the fake accounts of `make dev`.
COPY --chown=node:node apps/web/dev apps/web/dev
COPY --chown=node:node apps/web/src/local-accounts.ts apps/web/src/
COPY --chown=node:node e2e-site e2e-site
