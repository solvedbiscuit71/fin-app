# FinApp

FinApp is a private account and transaction ledger. A local Rust (Axum) server serves the browser UI and stores all data in SQLite.

## Pages

- **Dashboard:** combined balances, current-month external income and spending with net flow, six-month cash-flow history, and top spending categories, alongside account balances and recent transactions.
- **Accounts:** active and archived accounts. Selecting one opens its balance summary and a month switcher. The selected month (current month by default) drives the received/sent totals, top spending categories and receivers, activity metrics, transactions, and the six-month chart window ending at that month.
- **Account activity:** filter by sender, receiver, date, category, and transaction type. Export uses all matching rows, including those beyond the current page.

Charts are rendered as local SVG; the app has no chart-library or internet dependency. Dashboard cash flow and spending categories exclude transfers between tracked accounts. Account received/sent trends represent account movements and include transfers. Top receivers ranks this month's outgoing amount by receiver name, combining case-insensitive name variants and including transfers to tracked accounts. Balance history shows monthly closing balances for the last six months; the current month is through today.

Account history is attached to stable account IDs. Renaming an account does not detach its transactions. Accounts with history are archived rather than deleted.

## Running

```bash
cargo run
```

Open `http://127.0.0.1:13014/`. The server applies the schema at startup and binds loopback only; set `FINAPP_PORT` to change the port. There is no authentication, so do not expose the server to other hosts.

Data lives in `data/finapp.db`; set `FINAPP_DB` to use another path. The SQLite file is the backup unit: back it up to keep the ledger, or remove it for a fresh empty database. Account balances are derived from each account's opening balance plus its transaction ledger. Money is stored in integer minor units and displayed in INR.

The app has no browser storage; every read and write goes through the server on the same origin.

## Tests

```bash
cargo test
node --test tests/js/*.test.mjs
```

## CSV export

`date,type,from,to,category,amount,note`

Account activity exports the currently filtered transactions to CSV.

## Background Service (macOS)

`scripts/install-service.sh` runs the release binary under launchd as a per-user
LaunchAgent (`com.biscuit.fin-app`), on `http://127.0.0.1:13014/`, starting at
login and restarting on crash. The binary is a few MB resident, so it is cheap to
leave running.

### Install

```bash
cd /path/to/fin-app
./scripts/install-service.sh
```

The script:

- builds `target/release/finapp-server` (`cargo build --release`),
- writes `~/Library/LaunchAgents/com.biscuit.fin-app.plist` with
  `WorkingDirectory` set to the repo root (so `data/finapp.db` keeps working),
  `FINAPP_PORT=13014`, and `KeepAlive`/`RunAtLoad` enabled,
- loads the agent (falls back to `launchctl load -w` if `bootstrap` fails),
- sends stdout/stderr to `~/Library/Logs/fin-app/{out,err}.log`,
- appends an idempotent `fin-*` alias block to `~/.zshrc`.

Run `source ~/.zshrc` (or open a new shell), then verify:

```bash
fin-status
curl -sI http://127.0.0.1:13014/ | head -1
tail -f ~/Library/Logs/fin-app/out.log
```

The service starts on every login.

### Aliases

| Alias | Action |
| --- | --- |
| `fin-status` | Service state, PID, last exit code |
| `fin-logs` | Follow `out.log` / `err.log` |
| `fin-restart` | Kill and relaunch (use after rebuilding) |
| `fin-stop` | Unload the service |
| `fin-start` | Load and start the service |
| `fin-open` | Open the app in the browser |

### After code changes

```bash
cargo build --release && fin-restart
```

Moving the repo breaks the absolute paths baked into the plist; re-run
`./scripts/install-service.sh` from the new location.

### Uninstall

```bash
./scripts/uninstall-service.sh
```

This unloads the agent and removes the plist, log directory, and `fin-*` alias
block. `data/finapp.db` is left untouched.
