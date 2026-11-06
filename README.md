# 💸 FinApp

> A simple, private-by-default way to keep tabs on your money; right in your browser.

FinApp helps you track balances and money moving between your accounts and external payees.

- See income and spending at a glance.
- Organize transactions by category.
- Reconcile balances against transaction history.
- Open `index.html` directly; no server or build step needed.

## 🧩 Architecture

FinApp is a lightweight, client-side single-page app built with plain HTML, CSS, and JavaScript.

- Hash-based navigation switches views without reloading the page.
- A shared in-memory state holds normalized accounts and transactions.
- Summaries, filters, charts, and balances are derived from that state.
- Browser APIs provide IndexedDB persistence, file reading, and downloads.
- Money values are rounded to two decimal places; account names are matched without case sensitivity.

## ✨ Features

### 🏦 Accounts

- Create, edit, and delete accounts with a name, optional account number, and running balance.
- Use account names to represent balances you own; other names in transactions can represent external payees.
- Deleting an account keeps its referenced transactions.

### 🔄 Transactions

Record each movement with a date, type (`send` or `receive`), source, destination, amount, category, and optional note.

- Add, edit, and delete transactions.
- Filter by transaction type and date range; narrow by category.
- Search by sender or recipient. Search and category filters apply after a short typing pause.
- Review cash inflow and outflow totals, plus category charts for spending and income.
- Transfers reduce the matching owned account at `From` and increase the matching owned account at `To`.
- FinApp checks available balance when the source is one of your accounts.

### 🧮 Account reconciliation

Reconciliation checks whether the stored account balance matches its transaction history:

1. Start from zero and process every transaction that names the account.
2. Subtract amounts where the account is `From`; add amounts where it is `To`.
3. Compare the calculated balance with the current balance and show any difference.
4. Fix one account or all mismatches by setting balances to the calculated amounts. Transactions remain unchanged.

## 💾 Storage & data transfer

### IndexedDB

- Account and transaction data is stored in your browser's IndexedDB, which supports larger structured data than LocalStorage's small string quota.
- FinApp can be opened directly with `file://`; no server is required.
- Storage belongs to the browser profile and local file origin. Clearing browser data may erase it.
- Existing data under the former `finapp.v1` LocalStorage key is migrated to IndexedDB on startup when possible.

### 📥 Import & 📤 Export

- **Export:** Download transactions as CSV, optionally limited to a date range.
- **Import:** Validate and add CSV rows to existing transactions; imports do not replace existing records. Account balances are reconciled after import.
- CSV columns: `date`, `type`, `from`, `to`, `category`, `amount`, `note`.

