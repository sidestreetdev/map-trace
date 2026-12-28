.DEFAULT_GOAL := help
SHELL := /bin/bash

WEB_PORT ?= 8080
DB_PORT ?= 5433
export WEB_PORT DB_PORT

COMPOSE := docker compose
DEV_COMPOSE := docker compose -f compose.dev.yaml
TEST_DATABASE_URL ?= postgres://maptrace:maptrace@localhost:$(DB_PORT)/maptrace_test

.PHONY: help install up down logs build ps test test-api test-rules e2e emulators emulators-down build-dev lint fmt clean

help: ## Show this help
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Install npm packages and the Playwright browser (for test, lint, e2e)
	npm ci
	npx playwright install chromium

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

test: ## Run unit tests (geo math, closed-ring rule, formatting)
	npx vitest run --project unit

test-api: up ## Run API integration tests against PostGIS from compose
	$(COMPOSE) exec -T db psql -U maptrace -d maptrace -tAc \
	  "SELECT 1 FROM pg_database WHERE datname = 'maptrace_test'" | grep -q 1 \
	  || $(COMPOSE) exec -T db createdb -U maptrace maptrace_test
	TEST_DATABASE_URL=$(TEST_DATABASE_URL) npx vitest run --project api

test-rules: ## Run the Firestore security rule tests in a container
	$(DEV_COMPOSE) run --rm test-rules

emulators: ## Start the login and Firestore emulators (AUTH_PORT, FIRESTORE_PORT)
	$(DEV_COMPOSE) up -d --wait emulators
	@echo "Login: http://$$($(DEV_COMPOSE) port emulators 9099)"
	@echo "Firestore: http://$$($(DEV_COMPOSE) port emulators 8085)"

emulators-down: ## Stop the emulators (keeps their data)
	$(DEV_COMPOSE) down

build-dev: ## Build the emulator image again, after a change of its Dockerfile or packages
	$(DEV_COMPOSE) build emulators

e2e: up ## Run Playwright tests in Chromium against the running app
	BASE_URL=http://localhost:$(WEB_PORT) npx playwright test

lint: ## Lint, format check, and type check
	npx biome check .
	npx tsc -b

fmt: ## Format and fix lint issues
	npx biome check --write .

clean: ## Stop the app and DELETE all saved traces (removes the DB volume)
	$(COMPOSE) down -v
