.PHONY: setup dev start test import clean

FILES ?= bills/*.pdf

setup:
	cd backend && uv sync --all-extras
	cd frontend && npm install

dev:
	@trap 'kill 0' EXIT; \
	(cd backend && uv run uvicorn plutus.main:app --reload --host 127.0.0.1 --port 8000) & \
	(cd frontend && npm run dev) & \
	wait

start:
	cd frontend && npm run build
	cd backend && uv run uvicorn plutus.main:app --host 127.0.0.1 --port 8000

test:
	cd backend && uv run pytest -q
	cd frontend && npm run lint && npm run build

import:
	cd backend && uv run plutus import $(abspath $(wildcard $(FILES)))

clean:
	rm -rf frontend/dist backend/.pytest_cache
