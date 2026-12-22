.PHONY: setup dev backend frontend start test import clean

FILES ?= bills/*.pdf
BACKEND_HOST ?= 127.0.0.1
BACKEND_PORT ?= 8000
FRONTEND_PORT ?= 5173

setup:
	cd backend && uv sync --all-extras
	cd frontend && pnpm install

dev:
	@RESOLVED_PORT=$$(cd backend && uv run --no-sync plutus free-port --host $(BACKEND_HOST) --port $(BACKEND_PORT)); \
	if [ "$$RESOLVED_PORT" != "$(BACKEND_PORT)" ]; then \
		echo "[plutus] Port $(BACKEND_PORT) is already in use; using backend port $$RESOLVED_PORT"; \
	fi; \
	trap 'kill 0' EXIT INT TERM; \
	(cd backend && uv run --no-sync plutus serve --reload --host $(BACKEND_HOST) --port $$RESOLVED_PORT --strict-port) & \
	BACKEND_PID=$$!; \
	(cd frontend && BACKEND_HOST=$(BACKEND_HOST) BACKEND_PORT=$$RESOLVED_PORT FRONTEND_PORT=$(FRONTEND_PORT) pnpm run dev) & \
	FRONTEND_PID=$$!; \
	while kill -0 $$BACKEND_PID 2>/dev/null && kill -0 $$FRONTEND_PID 2>/dev/null; do \
		sleep 1; \
	done

backend:
	cd backend && uv run --no-sync plutus serve --reload --host $(BACKEND_HOST) --port $(BACKEND_PORT)

frontend:
	cd frontend && FRONTEND_PORT=$(FRONTEND_PORT) pnpm run dev

start:
	cd frontend && pnpm run build
	cd backend && uv run --no-sync plutus serve --host $(BACKEND_HOST) --port $(BACKEND_PORT)

test:
	cd backend && uv run --no-sync pytest -q
	cd frontend && pnpm run format:check && pnpm run lint && pnpm run coverage && pnpm run build

import:
	cd backend && uv run --no-sync plutus import $(abspath $(wildcard $(FILES)))

clean:
	rm -rf frontend/dist backend/.pytest_cache
