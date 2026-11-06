# FinApp

FinApp is a lightweight, browser-based personal finance tracker for recording account balances and the flow of money between accounts and external payees. It provides a dashboard for reviewing transactions, tracking income and spending by category, and correcting balances against transaction history. The app is self-contained and can be opened directly from `index.html`; it does not require a server or build step.

## Architecture

FinApp is a client-side single-page application built with plain HTML, CSS, and JavaScript. It uses hash-based navigation to switch between the accounts, transactions, and data-transfer views without page reloads. The application keeps normalized account and transaction records in a shared in-memory state, and derives summaries, filters, charts, and balance information from that data.

The design favors a small, dependency-light application: browser APIs handle persistence, downloads, and file reading, while reusable UI helpers provide dialogs, feedback, and form interactions. Money values are rounded to two decimal places, and account names are compared case-insensitively when applying money movements.

## Features

### Accounts

Create, edit, and delete named accounts, with an optional account number and a running balance. Deleting an account does not remove transactions that refer to it. Accounts represent balances owned and tracked by the user; other names in a transaction can represent external payees.

### Transactions

Record money movements with a date, type (`send` or `receive`), source, destination, amount, category, and optional note. Transactions can be added, edited, deleted, searched, filtered, and reviewed through income and spending summaries. The `From` and `To` fields describe the direction of the money movement; the type classifies it as income or spending. A movement decreases a matching owned account at `From` and increases a matching owned account at `To`. When the source is an owned account, the app checks that the available balance covers the amount.

### Account reconciliation

Reconciliation recalculates an account's expected balance from its transaction history. Each transaction whose `From` matches the account subtracts its amount; each whose `To` matches adds its amount. FinApp compares this expected value with the stored running balance and shows any difference. You can correct an individual account or fix all mismatched accounts, setting their balances to the calculated values. Transactions are retained.

## Storage

FinApp stores its account and transaction state in the browser's IndexedDB, which is designed for larger structured data than LocalStorage's small string quota. The database is created and accessed by the app in the browser, including when the page is opened directly using `file://`; no server is required. Browser storage is specific to the browser and local file origin/profile, and clearing browser data can remove it. Existing data saved under the earlier `finapp.v1` LocalStorage key is migrated to IndexedDB on startup when possible.

The **Import / Export** view supports transaction CSV files. Export downloads transactions for an optional date range. Import validates the CSV columns and transaction values, adds its rows to existing transactions (it does not replace them), and reconciles account balances after the import. The CSV columns are `date`, `type`, `from`, `to`, `category`, `amount`, and `note`.
