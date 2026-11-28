# FinApp

FinApp is a private, browser-based account and transaction ledger. It runs directly from `index.html` and stores data in IndexedDB.

## Pages

- **Dashboard:** combined balances, current-month external income and spending with net flow, six-month cash-flow history, and top spending categories, alongside account balances and recent transactions.
- **Accounts:** active and archived accounts. Selecting one opens its balance summary, six-month running balance and received/sent trends, current-month top spending categories and receivers, activity metrics, and paginated transactions.
- **Account activity:** filter by sender, receiver, date, category, and transaction type. Export uses all matching rows, including those beyond the current page.

Charts are rendered as local SVG; the app has no chart-library or internet dependency. Dashboard cash flow and spending categories exclude transfers between tracked accounts. Account received/sent trends represent account movements and include transfers. Top receivers ranks this month's outgoing amount by receiver name, combining case-insensitive name variants and including transfers to tracked accounts. Balance history shows monthly closing balances for the last six months; the current month is through today.

Account history is attached to stable account IDs. Renaming an account does not detach its transactions. Accounts with history are archived rather than deleted.

## Data and migration

IndexedDB contains separate `accounts` and `transactions` object stores. Transactions are individual records indexed by source account, destination account, and date. Account balances are derived from each account's opening balance and its transaction ledger. Money is stored in integer minor units and displayed in INR, matching the previous version.

On upgrade, FinApp migrates the v1 `state/current` record into the two stores and removes the old state store only inside the successful version-change transaction. If IndexedDB has no records, the former `finapp.v1` LocalStorage record is also migrated. Legacy balances are preserved by deriving an opening balance from the old balance and matched transaction history.

IndexedDB belongs to the browser profile and local file origin. Clearing browser data may erase it. No server or build step is required.

## CSV export

`date,type,from,to,category,amount,note`

Account activity exports the currently filtered transactions to CSV.
