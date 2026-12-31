.DEFAULT_GOAL := help
SHELL := /bin/bash

WEB_PORT ?= 8080
DB_PORT ?= 5433
export WEB_PORT DB_PORT

COMPOSE := docker compose

# Development targets never use the project of the app. For a second worktree, set another DEV_PROJECT.
APP_PROJECT := map-trace
DEV_PROJECT ?= $(or $(COMPOSE_PROJECT_NAME),map-trace-dev)
SAFE_DEV_PROJECT = $(if $(filter $(APP_PROJECT),$(DEV_PROJECT)),$(error DEV_PROJECT cannot be $(APP_PROJECT), because that project holds the saved traces),$(DEV_PROJECT))
DEV_COMPOSE = docker compose -p $(SAFE_DEV_PROJECT) -f compose.dev.yaml
TEST_API_COMPOSE = docker compose -p $(SAFE_DEV_PROJECT)-test-api -f compose.yaml -f compose.test.yaml
TEST_STORE_COMPOSE = docker compose -p $(SAFE_DEV_PROJECT)-test-store -f compose.dev.yaml
E2E_LOGIN_COMPOSE = docker compose -p $(SAFE_DEV_PROJECT)-e2e-login -f compose.dev.yaml
E2E_COMPOSE = docker compose -p $(SAFE_DEV_PROJECT)-e2e -f compose.yaml -f compose.test.yaml
# Files that a container writes to the source folder get the owner of the host user.
AS_HOST_USER = --user "$$(id -u):$$(id -g)"

SITE_VARIABLES := VITE_FIREBASE_API_KEY VITE_FIREBASE_AUTH_DOMAIN VITE_FIREBASE_PROJECT_ID VITE_FIREBASE_APP_ID
EMULATOR_VARIABLES := VITE_AUTH_EMULATOR_URL VITE_FIRESTORE_EMULATOR_HOST VITE_FIRESTORE_EMULATOR_PORT

.PHONY: help up down logs build ps test test-build test-api test-rules test-store e2e e2e-login e2e-move site test-site compare-backups dev dev-down dev-clean lint fmt clean

help: ## Show this help
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

up: ## Build and start the app at http://localhost:WEB_PORT (default 8080)
	$(COMPOSE) up -d --build --wait
	@echo "map-trace is up at http://localhost:$(WEB_PORT)"

down: ## Stop the app (keeps saved traces)
	$(COMPOSE) down

logs: ## Follow the logs of all services
	$(COMPOSE) logs -f

ps: ## Show service status
	$(COMPOSE) ps

build: ## Build the container images
	$(COMPOSE) build

dev: ## Start the web app with live reload and the emulators (DEV_WEB_PORT, AUTH_PORT, FIRESTORE_PORT)
	$(DEV_COMPOSE) up -d --build --wait
	@$(DEV_COMPOSE) exec -T web node dev/seed.ts
	@echo "Web: http://$$($(DEV_COMPOSE) port web 5173)"
	@echo "Login emulator: http://$$($(DEV_COMPOSE) port emulators 9099)"
	@echo "Firestore emulator: http://$$($(DEV_COMPOSE) port emulators 8085)"

dev-down: ## Stop make dev (keeps the emulator data)
	$(DEV_COMPOSE) down

dev-clean: ## Stop make dev and DELETE the emulator data (keeps the saved traces of make up)
	$(DEV_COMPOSE) down -v

test: ## Run unit tests (geo math, closed-ring rule, formatting)
	$(DEV_COMPOSE) run --rm --build tools npm test

test-build: ## Make sure that a production build has no fake accounts, and that a build without login has no Firebase
	$(DEV_COMPOSE) run --rm --build tools npm run test:build

test-api: ## Run API integration tests against a temporary PostGIS
	@trap '$(TEST_API_COMPOSE) down' EXIT; \
	$(TEST_API_COMPOSE) up -d --build --wait db \
	  && $(TEST_API_COMPOSE) run --rm --build test-api

test-rules: ## Run the Firestore security rule tests
	$(DEV_COMPOSE) run --rm --build test-rules

test-store: ## Run the Firestore store tests with the security rules, against a temporary emulator
	@trap '$(TEST_STORE_COMPOSE) --profile test down' EXIT; \
	$(TEST_STORE_COMPOSE) up -d --build --wait test-emulator \
	  && $(TEST_STORE_COMPOSE) run --rm --build test-store

e2e: ## Run Playwright tests in Chromium against a temporary copy of the app
	@mkdir -p test-results/http
	@trap '$(E2E_COMPOSE) down' EXIT; \
	$(E2E_COMPOSE) up -d --build --wait web \
	  && $(E2E_COMPOSE) run --rm --build $(AS_HOST_USER) e2e

e2e-login: ## Run Playwright tests of the version with login, against temporary emulators
	@mkdir -p test-results/login
	@trap '$(E2E_LOGIN_COMPOSE) --profile test down' EXIT; \
	$(E2E_LOGIN_COMPOSE) up -d --build --wait test-web \
	  && $(E2E_LOGIN_COMPOSE) run --rm --build $(AS_HOST_USER) e2e-login

# It uses the projects of e2e and e2e-login, so do not run it at the same time as one of them.
e2e-move: MOVE_RUN = run --rm --build $(AS_HOST_USER) -v "$(CURDIR)/test-results/move:/move"
e2e-move: ## Move traces from the version without login to the version with login, and compare the two exports
	@mkdir -p test-results/http test-results/login test-results/move
	@trap '$(E2E_COMPOSE) down' EXIT; \
	$(E2E_COMPOSE) up -d --build --wait web \
	  && $(E2E_COMPOSE) $(MOVE_RUN) e2e npx playwright test --project move-export
	@trap '$(E2E_LOGIN_COMPOSE) --profile test down' EXIT; \
	$(E2E_LOGIN_COMPOSE) up -d --build --wait test-web \
	  && $(E2E_LOGIN_COMPOSE) $(MOVE_RUN) e2e-login npx playwright test --project move-import
	@$(MAKE) --no-print-directory compare-backups OLD=test-results/move/old.json NEW=test-results/move/new.json

# Without the four variables, Vite builds a site that has no login. The variables go to the container by name only, so
# that no value is in a command or a log. The emulator variables also go in, because the Vite configuration then stops the
# build if one is set. Without them, the build ignores the mistake.
site: ## Build the static site into dist/ (needs the four VITE_FIREBASE_ variables)
	@missing=0; \
	for name in $(SITE_VARIABLES); do \
	  if [ -z "$${!name}" ]; then echo "make site: $$name is missing or empty" >&2; missing=1; fi; \
	done; \
	exit $$missing
	@mkdir -p dist
	$(DEV_COMPOSE) run --rm --build $(AS_HOST_USER) $(addprefix -e ,$(SITE_VARIABLES) $(EMULATOR_VARIABLES)) \
	  -v "$(CURDIR)/dist:/site" -w /app/apps/web tools \
	  npx vite build --configLoader native --outDir /site --emptyOutDir

test-site: ## Test the static site in dist/ (run make site first)
	@test -f dist/index.html || { echo "make test-site: dist/ has no site. Run make site first." >&2; exit 1; }
	@mkdir -p test-results/site
	$(DEV_COMPOSE) run --rm --build $(AS_HOST_USER) test-site

# The shell reads the two paths from the environment, so a path can have spaces.
compare-backups: export OLD := $(OLD)
compare-backups: export NEW := $(NEW)
compare-backups: ## Compare two exported files: make compare-backups OLD=<file> NEW=<file>
	@old="$${OLD/#\~/$$HOME}"; new="$${NEW/#\~/$$HOME}"; \
	for file in "$$old" "$$new"; do \
	  if [ ! -f "$$file" ]; then echo "make compare-backups: no file at \"$$file\". Set OLD and NEW." >&2; exit 1; fi; \
	done; \
	absolute() { echo "$$(cd "$$(dirname "$$1")" && pwd)/$$(basename "$$1")"; }; \
	$(DEV_COMPOSE) run --rm --build $(AS_HOST_USER) \
	  -v "$$(absolute "$$old"):/backups/old.json:ro" -v "$$(absolute "$$new"):/backups/new.json:ro" tools \
	  node packages/core/src/compare-backups-cli.ts /backups/old.json /backups/new.json

lint: ## Lint, format check, and type check
	$(DEV_COMPOSE) run --rm --build tools npm run lint

# Biome comes from the image, because a node_modules folder of the host can hold a program for another system.
fmt: ## Format and fix lint issues
	$(DEV_COMPOSE) run --rm --build $(AS_HOST_USER) -v "$(CURDIR):/src" -w /src tools \
	  /app/node_modules/.bin/biome check --write .

clean: ## Stop the app and DELETE all saved traces (removes the DB volume)
	$(COMPOSE) down -v
