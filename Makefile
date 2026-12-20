.PHONY: setup dev start test import clean

FILES ?= bills/*.pdf

setup:
	cd backend && uv sync --all-extras
	cd frontend && pnpm install

dev:
	@trap 'kill 0' EXIT; \
	(cd backend && uv run --no-sync uvicorn plutus.main:app --reload --host 127.0.0.1 --port 8000) & \
	(cd frontend && pnpm run dev) & \
	wait

start:
	cd frontend && pnpm run build
	cd backend && uv run --no-sync uvicorn plutus.main:app --host 127.0.0.1 --port 8000

test:
	cd backend && uv run --no-sync pytest -q
	cd frontend && pnpm run lint && pnpm run build

import:
	cd backend && uv run --no-sync plutus import $(abspath $(wildcard $(FILES)))

clean:
	rm -rf frontend/dist backend/.pytest_cache
