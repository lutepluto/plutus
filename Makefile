.PHONY: setup dev start test import clean

FILES ?= bills/*.pdf
BACKEND_HOST ?= 127.0.0.1
BACKEND_PORT ?= 8000
FRONTEND_PORT ?= 5173

setup:
	cd backend && uv sync --all-extras
	cd frontend && pnpm install

dev:
	@trap 'kill 0' EXIT; \
	(cd backend && uv run --no-sync uvicorn plutus.main:app --reload --host $(BACKEND_HOST) --port $(BACKEND_PORT)) & \
	(cd frontend && BACKEND_HOST=$(BACKEND_HOST) BACKEND_PORT=$(BACKEND_PORT) FRONTEND_PORT=$(FRONTEND_PORT) pnpm run dev) & \
	wait

start:
	cd frontend && pnpm run build
	cd backend && uv run --no-sync uvicorn plutus.main:app --host $(BACKEND_HOST) --port $(BACKEND_PORT)

test:
	cd backend && uv run --no-sync pytest -q
	cd frontend && pnpm run format:check && pnpm run lint && pnpm run build

import:
	cd backend && uv run --no-sync plutus import $(abspath $(wildcard $(FILES)))

clean:
	rm -rf frontend/dist backend/.pytest_cache
