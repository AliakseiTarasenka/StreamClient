# StreamClient

StreamClient is a Python command-line application for retrieving Ultimate Frisbee schedules and game events from the scores API at `scores.frisbee.pl`. It writes team information, rosters, scores, and scoring players to text files for livestream overlays. It also contains a countdown clock, an optional WebSocket server, and a small browser client.

The application uses asyncio, HTTPX, Pydantic Settings, aiofiles, and websockets. The entry point is [main.py](main.py).

## Current status

Schedule retrieval, game queries, and continuous file-only monitoring are implemented. Startup cleanup (R1), WebSocket connection compatibility (R3), and live-task supervision (R4) are fixed and covered by regression tests. Remaining findings in the [review report](docs/review.md) include scoring-event serialization and broadcast retry behavior.

## Setup

Use Python 3.12 or newer; [.python-version](.python-version) selects 3.12. Run commands from the repository root. With uv installed:

```bash
git clone https://github.com/AliakseiTarasenka/StreamClient.git
cd StreamClient
uv sync --locked
source .venv/bin/activate
```

For development, use `make bootstrap` after cloning instead of the two environment
commands above. It synchronizes the locked environment, installs commit and push
hooks, and creates `.env` from the example only when absent. Make targets run tools
from `.venv` through uv, so activation is optional for those commands. uv and GNU
Make are required for repository automation; CI pins uv 0.9.2 and Python 3.12.

If using pip instead of uv:

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

On Windows, activate with `.venv\Scripts\Activate.ps1` in PowerShell. Application signal handling uses process handlers and preserves existing host handlers; native Windows execution has not been verified.

Create local configuration only if `.env` does not already exist:

```bash
cp -n .env.example .env
```

Edit `API_DEFAULT_URL` to select the required scores endpoint. The template supplies the default test endpoint from the code; its availability and data were not verified against the remote service. See the [configuration reference](docs/configuration.md) for all settings and their effective behavior.

## Usage

```bash
# Show command-line help.
python main.py --help

# Print the schedule for a date.
python main.py --date 2025-10-05

# Print scoring events and save overlay files for a game.
python main.py --game 12345
```

Replace the example date and game ID with values for your event. A schedule query prints each game's ID, date, start time, teams, scores, division, and finished status. A game query prints team scores and scoring events, and overwrites the files listed below.

`--game` takes precedence when both `--game` and `--date` are supplied. `--start` only takes effect with a truthy game ID. With no game or date, the CLI prints an error and returns without an explicit nonzero exit status. Dates are passed through without format validation.

### Live monitoring

```bash
# Continuously update overlay files and the countdown clock.
python main.py --game 12345 --start
```

Live mode stays active until cancellation, a service finishes, or a service fails. Clock errors and exhausted polling retries terminate the session and propagate the error after cleanup. Press Ctrl+C to stop file-only monitoring.

Set `ENABLE_WEBSOCKET=true` to also start a WebSocket server at `ws://localhost:8765`; its normal shutdown stops the clock and polling too. Both live modes maintain overlay files. Scoring events serialize as JSON objects, failed output is retried with bounded budgets, and subscribers receive the latest snapshot when it is retained in the bounded replay cache. See the [implementation report](docs/review.md) for behavior and limits.

The example browser UI is [client/demo/index.html](client/demo/index.html). With the server running, open it in a browser, enter the monitored game ID, and click **Fetch Game**. The JavaScript connects to a hardcoded `ws://localhost:8765`. A subscription selects that game's updates and immediately replays its latest snapshot when retained; it does not start API monitoring. The CLI selects the monitored game. The previous `client/ws-client.html` address remains available.

### Select a game in the control page

Start the local control server without a game argument:

```bash
ENABLE_WEBSOCKET=true uv run python main.py
```

The terminal prints a new control token each time the server starts. In a second terminal, serve the browser pages with `python3 -m http.server 8000 --bind 127.0.0.1 --directory client`, then open `http://127.0.0.1:8000/control/index.html`. Paste the token, choose a date, find matches, and select a match to preview its rosters. **Start selected game** starts monitoring; **Stop active game** stops it. Selecting a different game stops and cleans up the previous one before starting the new one. Preview and schedule requests do not start monitoring or write overlay files. Only one game is active at a time. `GAME_DURATION` controls the clock for each game. Control mode requires a loopback WebSocket host; keep the per-run token private. The token is held in the control page only while it is open.

To make OBS follow the selection automatically, use `game_id=active` in the scorebug and roster URLs:

```text
http://127.0.0.1:8000/scorebug/index.html?game_id=active
http://127.0.0.1:8000/rosters/index.html?game_id=active
```

Both clear the previous game's display when it stops or changes and reconnect automatically. The scorebug takes the active game's clock duration from the server unless its URL supplies `duration`. Fixed numeric `game_id` URLs continue to work. Stopping a game leaves the last written text files in place; the following browser overlays clear their displayed state.

### OBS browser overlay

Add [client/scorebug/index.html](client/scorebug/index.html) as an OBS Browser Source (for example, 1920 × 1080). Point the source to the file with a query string such as `file:///path/to/StreamClient/client/scorebug/index.html?game_id=12345`. Start live monitoring for that game with `ENABLE_WEBSOCKET=true` as described above. When using OBS's local-file picker, use a file URL in the URL field if the picker does not allow query parameters. Existing `client/obs-overlay.html` URLs continue to work.

The overlay defaults to a 25-minute clock, matching the default `GAME_DURATION`. If you change that setting, supply the same duration in seconds, for example `?game_id=12345&duration=2700`. Other optional parameters are `name_mode=full` and `ws=ws%3A%2F%2Flocalhost%3A8765` (URL-encode the WebSocket URL). The game ID is required. Team names, scores, and the latest point come from published snapshots. The latest point appears for five seconds on the first snapshot and when it changes; it reappears if scorer or assist information changes, but not for repeated identical snapshots. The clock uses the browser computer's system time, so synchronize it with the server. It displays `--:--` when timing data is incomplete or the connection is lost; the last score remains visible. Connection and configuration messages appear in the browser console. A running connection alone cannot indicate whether upstream data has stopped updating.

Set team colors with `home_color` and `away_color`, for example `?game_id=12345&home_color=orange&away_color=black`. Available presets are `red`, `blue`, `black`, `white`, `green`, and `orange`; names are case-insensitive. They apply to the scorebug borders and point banners, with a contrasting badge text color. Black has a light outline for visibility. Home defaults to white and away to black; an unknown color falls back to that team's default and logs a warning.

### OBS roster overlay

Add [client/rosters/index.html](client/rosters/index.html) as a separate 1920 × 1080 Browser Source, for example `http://127.0.0.1:8000/rosters/index.html?game_id=1036&home_color=white&away_color=black`. Existing `client/obs-rosters.html` URLs continue to work. Use the same local HTTP server, game ID, WebSocket URL, and color settings as the scorebug. Full team names are shown by default; add `&name_mode=abbr` to prefer abbreviations. Both rosters update from matching game snapshots, and an empty roster displays “Roster unavailable”. Player numbers are sorted naturally; long names may be truncated to fit. The roster reflects the supplied player lists, not current on-field lineups. If disconnected, it retains the last received roster until it reconnects.

Use OBS's source visibility controls to show or hide the roster without affecting the scorebug. You can assign show and hide shortcuts under OBS **Settings → Hotkeys**. The overlay reconnects and receives the latest published snapshot when the source is recreated or shown again; a subscription does not start game monitoring.

### OBS match schedule

Add [client/schedule/index.html](client/schedule/index.html) as a separate 1920 × 1080 Browser Source. With the local HTTP server and live StreamClient WebSocket server running, use `http://127.0.0.1:8000/schedule/index.html?date=2025-10-05` for a specific day. Omit `date` to use the browser computer's local date; the page checks again after midnight. The optional `ws` parameter selects a different WebSocket URL, just as for the other overlays.

The schedule displays names, scores, start times and divisions from the configured upstream endpoint. It requests fresh data every 60 seconds (subject to the configured API cache) and rotates through pages of eight matches every 10 seconds. The page reports unavailable or empty results, and reconnects after a WebSocket disconnect. The WebSocket server runs during `--start` live monitoring; requesting a schedule does not start monitoring a game.

Run the focused browser-logic checks with `node --test tests/client/*.test.js` when Node.js is available.

## Overlay files

`OUTPUT_PATH` defaults to `output`, relative to the process working directory. Files use UTF-8 and are replaced on each persisted snapshot.

| File | Contents |
| --- | --- |
| `home_roster.txt`, `away_roster.txt` | One `player_id: player_name` entry per line |
| `home_name.txt`, `away_name.txt` | Team abbreviations |
| `home_name_full.txt`, `away_name_full.txt` | Full team names |
| `home_score.txt`, `away_score.txt` | Current scores as text |
| `scorer.txt`, `assist.txt` | Latest scorer and assister names; a single space if unavailable |
| `clock.txt` | Remaining time in `MM:SS`, written by the clock task in live mode |

A single `--game` query writes ten files, excluding `clock.txt`. Both live modes maintain those ten files and the separate clock maintains `clock.txt`. File-only mode rewrites every successful poll; WebSocket mode writes changed or failed/pending snapshots. Files have fixed names, so multiple games or processes sharing the same output directory overwrite each other's data. Writes are sequential and not atomic; consumers can observe partial updates.

## Development and documentation

```bash
python -m pytest tests/ -v --cov=src
```

The suite has 103 cases covering CLI routing, lifecycle contracts, signals/resource cleanup, HTTP/cache/TLS behavior, parsing, clock timing, overlay persistence, output retries, real loopback WebSocket delivery/replay/shutdown, and development automation. Source coverage is 95%. Remote tournament data and browser interaction have not been independently verified.

Run `make ci` for dependency synchronization, formatting, lint, type checking, and
the complete test suite with warnings treated as errors. `make test-live` runs the
focused live regressions with the same warning policy. After dependency changes,
run `uv lock`, `make deps-export`, and `make deps-check`; keep the Black and Flake8
hook pins aligned with the lock. See the [development workflow](docs/development.md)
for hook behavior and dependency-update details.

- [Architecture and execution flow](docs/architecture.md)
- [SOLID design and service lifecycle: startup, shutdown, wait, and gather](docs/lifecycle.md)
- [Environment configuration](docs/configuration.md)
- [Upstream API and WebSocket protocol](docs/protocols.md)
- [Development workflow and verification](docs/development.md)
- [Project review and prioritized findings](docs/review.md)

## License

[MIT](LICENSE).
