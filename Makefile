.PHONY: bootstrap hooks deps-export deps-check lint typecheck test test-live format format-check ci
.DEFAULT_GOAL := lint

RUN = uv run --locked --no-sync
PYTHON_PATHS = src/ tests/ config/ scripts/ main.py
PYTEST_ARGS ?=

bootstrap:
	uv sync --locked --group dev
	$(MAKE) hooks
	$(RUN) python scripts/bootstrap.py

hooks:
	$(RUN) pre-commit install --hook-type pre-commit --hook-type pre-push

deps-export:
	$(RUN) python scripts/check_dependencies.py --write

deps-check:
	$(RUN) python scripts/check_dependencies.py

lint:
	$(RUN) pre-commit run --all-files --hook-stage pre-commit --show-diff-on-failure
	$(RUN) pylint src/ config/ scripts/ main.py --rcfile=.pylintrc --output-format=colorized --score=yes

typecheck:
	$(RUN) python -m mypy src/ config/ scripts/ main.py --ignore-missing-imports

test:
	$(RUN) pytest tests/ -v -W error --cov=src $(PYTEST_ARGS)

test-live:
	$(RUN) pytest -v -W error \
		tests/unit/test_active_game.py \
		tests/unit/test_live_session.py \
		tests/unit/test_main.py \
		tests/unit/test_signals.py \
		tests/unit/test_game_clock.py \
		tests/unit/test_streamer.py \
		tests/integration/test_integration.py \
		tests/integration/test_control_mode.py \
		tests/integration/test_live_mode.py \
		tests/integration/test_live_outputs.py \
		tests/integration/test_websocket_server.py

format:
	$(RUN) black --line-length 100 $(PYTHON_PATHS)

format-check:
	$(RUN) black --check --line-length 100 $(PYTHON_PATHS)

ci:
	$(MAKE) deps-check
	$(MAKE) format-check
	$(MAKE) lint
	$(MAKE) typecheck
	$(MAKE) test
