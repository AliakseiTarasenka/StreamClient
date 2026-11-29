# Development and verification

[Back to README](../README.md)

## Local commands

Use Python 3.12, uv, and GNU Make from the repository root. Metadata and dependency
groups are in [pyproject.toml](../pyproject.toml), with resolved versions in
[uv.lock](../uv.lock). CI pins uv 0.9.2. Make targets execute the existing `.venv`
through `uv run --locked --no-sync`; they do not silently update the environment
and do not require shell activation. Synchronize it with `make bootstrap` or
`uv sync --locked --group dev` before running checks.

```bash
# Install the locked environment, commit/push hooks, and absent local config.
make bootstrap

# Install or refresh both hooks in an existing development environment.
make hooks

# Check lock freshness, requirements export, and isolated hook versions.
make deps-check

# Regenerate requirements.txt from the current lock; modifies that file.
make deps-export

# Full tests and coverage, with warnings treated as errors.
make test

# Lifecycle, construction cleanup, clock/polling, and WebSocket regressions.
# Warnings are treated as errors; no coverage report is generated.
make test-live

# Commit hooks (Flake8, Black check, dependency sync) and Pylint.
make lint

# MyPy with the same command used in GitHub Actions.
make typecheck

# Apply Black formatting; modifies Python files.
make format

# Check formatting without changing files.
make format-check

# Dependency sync, formatting, lint, type checking, and strict full tests.
make ci
```

`make bootstrap` uses the Python version selected by `.python-version`. It never
replaces an existing `.env`, including symlinks, and does not start the application
or touch overlay output. Existing custom Git hooks are preserved through
pre-commit's migration behavior. If `core.hooksPath` is configured, pre-commit
refuses installation; reconcile that configuration explicitly rather than having
bootstrap overwrite it. Re-running bootstrap refreshes the managed hooks and
preserves local configuration.

The pip installation path remains available through
[requirements.txt](../requirements.txt) for running the application. Repository
automation, including dependency checks and hooks, requires uv.

`make test-live` selects the session, main, signal, clock, and monitor unit tests,
plus query/persistence, live-mode, composed live-output, and WebSocket integration
tests. Its 62 cases check partial startup, resource cleanup, signal ownership,
controlled clock behavior, fetch/output retries, snapshot reversions, scoring
delivery/replay, and shutdown using temporary directories and loopback connections.

## Commit and push hooks

Use `make bootstrap` once per checkout, or synchronize the environment and install
the hooks separately:

```bash
uv sync --locked --group dev
make hooks
uv run --locked --no-sync pre-commit run --all-files --hook-stage pre-commit
uv run --locked --no-sync pre-commit run --all-files --hook-stage pre-push
```

[.pre-commit-config.yaml](../.pre-commit-config.yaml) installs both stages:

- Before commit: project-wide Flake8, Black in check mode, and dependency
  synchronization. Flake8 7.5.0 and Black 26.10.1 run in isolated hook environments.
  Checks cover `src/`, `tests/`, `config/`, `scripts/`, and `main.py`, including
  untracked Python files under those directories. They run even for non-Python
  changes and do not rewrite source or dependency files.
- Before push: `make typecheck test-live`, using the existing locked environment.
  It runs once per hook invocation, without passing changed filenames. It does
  not invoke `make lint` or recurse into the push hook.

`make lint` runs the commit-stage hooks and Pylint. `make format` applies Black
formatting only when requested. `make ci` runs dependency checks, formatting,
lint, types, and strict full tests in sequence. Targets are phony, and plain
`make` retains the default lint behavior.

## Dependency synchronization and CI

`pyproject.toml` defines dependency inputs and `uv.lock` records resolved versions.
`requirements.txt` is a generated pip-compatible export of runtime and development
dependencies, including transitive dependencies and platform markers. The export
omits the local project, hashes, and comments so it is stable and remains suitable
for the documented pip installation path. It is not a hash-enforced pip lock.

After an intentional dependency edit:

```bash
uv lock
make deps-export
# If Black or Flake8 changed, update additional_dependencies in the hook config.
uv sync --locked --group dev
make deps-check
make ci
```

`make deps-check` invokes `uv export --locked` to reject stale lock metadata,
compares its output with requirements.txt, and verifies that each isolated Black
and Flake8 hook has the exact locked tool version. It reports a diff or required
pin and exits nonzero on drift without modifying project files. `make deps-export`
also rejects stale locks; only the explicit `--write` path writes requirements.
The checker uses PyYAML already installed by pre-commit and adds no dependency.

The [CI workflow](../.github/workflows/ci.yml) runs for pull requests targeting
main. Both jobs read Python 3.12 from `.python-version`, install the pinned uv
version using an immutable setup-action reference, run `uv sync --locked --group
dev`, and validate the environment with `uv pip check`. No unlocked test plugin
is installed. The quality job runs `make deps-check` and the shared formatting,
lint, and type targets. Its dependent test job runs the full suite once with
`-W error`, source coverage, and terminal/XML reports through `make test`.
`PYTEST_ARGS` allows explicit extra pytest arguments, such as CI's report formats.

Verification on 2026-10-31 used Python 3.12.3 and uv 0.9.2 on macOS:

- `make ci` passed: dependency sync, Black, commit hooks, Pylint, MyPy (38 files),
  and 103 tests with warnings as errors; source coverage remained 95%.
- `pre-commit validate-config` and the push-stage hook passed; the latter ran
  MyPy and the 62 strict live regressions.
- `make bootstrap` ran twice, preserving the existing `.env` and installing both
  hooks. Isolated tests also covered absent config and a dangling symlink.
- A clean temporary Python 3.12 environment installed requirements.txt offline,
  passed `uv pip check`, and imported the application and development libraries.
- Existing lower-priority Pylint diagnostics remain. GitHub-hosted CI and native
  Windows execution were not run locally.

## MyPy dependency compatibility

MyPy 2.4.0 requires pathspec >=1.0.0. The previous workflow installed a current MyPy first and then installed requirements.txt, which downgraded pathspec to 0.12.1. This reproduced `ModuleNotFoundError: No module named 'pathspec.patterns.gitignore'` before type checking began. The `--ignore-missing-imports` flag does not fix missing dependencies of MyPy itself.

The development group, requirements.txt, and uv.lock select MyPy 2.4.1 and pathspec
1.1.1. CI synchronizes the lock and checks the result, preventing the old two-step
downgrade. After synchronization, the equivalent local checks are:

```bash
uv pip check
make typecheck
```

`uv pip check` also works when the environment has no pip module. Existing
annotation errors exposed after fixing the import crash were corrected without
suppressing MyPy diagnostics; scripts now participate in type checks as well.

## Existing tests

The original suite had two `assert True` placeholders and 0% source coverage.
The unit placeholder was removed in favor of focused modules; the integration
placeholder now tests the actual HTTP-to-overlay path. The current suite has
103 cases and 95% source coverage.

| Tests | Behavioral coverage |
| --- | --- |
| [HTTP/cache](../tests/unit/test_api_client.py) | Forms/headers/timeouts, resource closure, cache hit/empty body/bypass/expiry/invalidation, HTTP/connection retry/exhaustion/cancellation, real self-signed local TLS rejection. |
| [Parsers](../tests/unit/test_parsers.py) | Scoring/rosters/unknown players, ordering and score fallback, malformed structures, schedule fields/defaults/skipped entries. |
| [CLI](../tests/unit/test_cli.py) | Seven query/live routing, precedence, error-display, and cancellation cases using application interfaces. |
| [Session](../tests/unit/test_live_session.py) | Seven partial-start/runtime/cleanup cases; actual task completion checked before loop shutdown. |
| [Main](../tests/unit/test_main.py) and [signals](../tests/unit/test_signals.py) | Construction/HTTP cleanup, effective timeout, primary-error preservation, signal restoration/host ownership/unsupported registration, isolated real loop-owned SIGTERM. |
| [Clock](../tests/unit/test_game_clock.py) | Controlled tenths conversion, stopped/running countdown, duplicate ticks, refresh boundaries, zero clamp, cancellation. |
| [Monitor](../tests/unit/test_streamer.py) | Independent retry budgets, unchanged-state recovery, persistence before publication, A→B(partial failure)→A repair, rewrite compatibility, backoff cancellation. |
| [Query/output integration](../tests/integration/test_integration.py) | All ten overlay filenames/contents with scoring snapshots in query and both live modes, without duplicate fetches. |
| [Live lifecycle](../tests/integration/test_live_mode.py) | Repeated file updates, clock/fetch/WebSocket failures, sibling cleanup, normal server shutdown. |
| [Composed live output](../tests/integration/test_live_outputs.py) | Real clock/monitor/server with mocked HTTP, repeated scoring overlays, late replay, delivery, and task/listener cleanup. |
| [WebSocket](../tests/integration/test_websocket_server.py) | Real delivery, stale/failed peers, scoring/null serialization, immutable replay, routing/validation/order, bounded sends, cancellation/reuse/bind failure. |
| [Development tools](../tests/unit/test_development_tools.py) | Real offline uv export, drift detection/repair, stale-lock rejection, unchanged checks, hook-version mismatch, and preservation of local config/symlinks. |

Tests use asyncio.run() and require no pytest-asyncio plugin. TLS fixtures in
tests/fixtures/tls contain a public test-only certificate/private key and never
authenticate a deployment. Tests do not contact the remote scores API or write
real overlay output. Native Windows and browser interaction were not verified.

## Review validation

This section retains the **historical** review and earlier implementation checks.
For the 2026-10-24 fixes, current checks, and remaining limits, see the
[implementation report](review.md#verification-on-2026-10-24).

The documentation review used Python 3.12.3, HTTPX 0.28.1, websockets 15.0.1, pytest 8.4.2, and uv 0.9.2 from the local environment.

| Check | Result |
| --- | --- |
| `uv sync --locked --dry-run --offline` | Lock resolved without changing the environment |
| CLI argument parser `--help` | Advertised game, date, and start options |
| `python -m pytest tests/ -v --cov=src` | Two placeholder tests passed; 0% source coverage |
| Synthetic game response through persistence command | Parsed scores/names and wrote ten expected files in a temporary directory |
| Default `Settings(_env_file=None)` | poll_interval exists; polling_interval does not |
| JSON encoding GameState.to_dict() | Empty events serialize; a GameEvent raises TypeError |
| Loopback WebSocket connection and subscribe message | Subscription acknowledgment received |
| Broadcast over that connection | AttributeError: connection has no .open attribute |
| CLI coordination with mocked starters and a polling alias | Returned and called cleanup immediately without a WebSocket task |

Focused checks were temporary review probes, not additions to the test suite. No requests were sent to the remote scores API. Remote availability, clock units, real event data, browser behavior, and full CI checks were not validated.

The table records the original documentation review. Following the R3 implementation, the broadcast failure is resolved and covered by committed regression tests. The changed server passes Pylint and both changed Python files pass Black's formatting check.

R1's follow-up also protects starter task creation with cleanup and adds regression tests. The changed CLI passes Pylint; the CLI and its regression tests pass Black's formatting check. Settings and APIConfig now use model_config with SettingsConfigDict, removing the Pydantic class-based configuration deprecation warnings.

R4 supervises the returned clock and polling tasks alongside the WebSocket server. After the SOLID refactor, LiveGameSession owns supervision and the CLI delegates through an application Protocol. Verification uses `python -m pytest tests/ -v -W error`; all 27 cases pass. The changed presentation, application interfaces/session, and composition root pass Pylint, and changed Python files pass Black's formatting check. See the [lifecycle guide](lifecycle.md) for startup/shutdown behavior and asyncio semantics.

## Follow-up validation priorities

The 2026-10-24 implementation covers synthetic field mapping, unknown players,
malformed structures, cache expiration, scoring-event output, independent retries,
and unchanged-state recovery. Future validation should focus on real upstream
fixtures for clock units/event ordering, native platform/browser behavior, and any
chosen persistence-consistency guarantees. Keep automated checks deterministic
and independent of a live tournament.

Keep protocol examples synchronized with [protocols.md](protocols.md), settings with [.env.example](../.env.example), and behavior changes with the [review report](review.md).
