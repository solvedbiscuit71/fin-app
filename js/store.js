'use strict';

const STORAGE_KEY = 'finapp.v1';

const store = {
  accounts: [],
  transactions: [],
};

function normalizeAccount(raw) {
  return {
    id: raw.id || uid(),
    name: String(raw.name ?? '').trim(),
    number: String(raw.number ?? '').trim(),
    balance: round2(raw.balance),
    createdAt: raw.createdAt || new Date().toISOString(),
  };
}

function normalizeTransaction(raw) {
  return {
    id: raw.id || uid(),
    date: fromISODate(raw.date) ? raw.date : todayISO(),
    type: raw.type === 'receive' ? 'receive' : 'send',
    from: String(raw.from ?? '').trim(),
    to: String(raw.to ?? '').trim(),
    category: String(raw.category ?? '').trim(),
    amount: round2(raw.amount),
    note: String(raw.note ?? '').trim(),
    createdAt: raw.createdAt || new Date().toISOString(),
  };
}

function loadStore() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    console.warn('Local storage is unavailable.', error);
  }

  if (!raw) return;

  try {
    const data = JSON.parse(raw);
    store.accounts = Array.isArray(data.accounts) ? data.accounts.map(normalizeAccount) : [];
    store.transactions = Array.isArray(data.transactions) ? data.transactions.map(normalizeTransaction) : [];
  } catch (error) {
    console.warn('Stored data could not be read; starting empty.', error);
    store.accounts = [];
    store.transactions = [];
  }
}

function saveStore() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: 1, accounts: store.accounts, transactions: store.transactions })
    );
  } catch (error) {
    console.error('Could not persist data.', error);
    toast('Could not save to local storage', 'error');
  }
}

/* ---------- Accounts ---------- */

function getAccount(id) {
  return store.accounts.find((account) => account.id === id) || null;
}

function findAccountByName(name) {
  const key = normalizeName(name);
  if (!key) return null;
  return store.accounts.find((account) => normalizeName(account.name) === key) || null;
}

function createAccount({ name, number }) {
  const account = normalizeAccount({ name, number, balance: 0 });
  store.accounts.push(account);
  saveStore();
  return account;
}

function updateAccount(id, { name, number }) {
  const account = getAccount(id);
  if (!account) return null;
  account.name = String(name ?? '').trim();
  account.number = String(number ?? '').trim();
  saveStore();
  return account;
}

function deleteAccount(id) {
  store.accounts = store.accounts.filter((account) => account.id !== id);
  saveStore();
}

function accountNames() {
  return store.accounts.map((account) => account.name);
}

/* ---------- Transactions ---------- */

function getTransaction(id) {
  return store.transactions.find((transaction) => transaction.id === id) || null;
}

/* Net effect a transaction has on one account's balance. */
function accountDelta(transaction, accountName) {
  const key = normalizeName(accountName);
  if (!key) return 0;

  let delta = 0;
  if (normalizeName(transaction.from) === key) delta -= round2(transaction.amount);
  if (normalizeName(transaction.to) === key) delta += round2(transaction.amount);
  return round2(delta);
}

/*
 * Applies (sign = 1) or reverts (sign = -1) a transaction's effect on owned account balances.
 * Money always moves From -> To; `type` only classifies the movement as income or expense.
 */
function applyBalanceDelta(transaction, sign) {
  const amount = round2(transaction.amount) * sign;
  const from = findAccountByName(transaction.from);
  const to = findAccountByName(transaction.to);

  if (from) from.balance = round2(from.balance - amount);
  if (to) to.balance = round2(to.balance + amount);
}

/*
 * Balance an owned account can spend right now. Returns null for external payees,
 * which have no balance to check. `excludeId` reverts an existing transaction so
 * editing it does not count its own effect twice.
 */
function availableBalance(accountName, excludeId = null) {
  const account = findAccountByName(accountName);
  if (!account) return null;

  let balance = round2(account.balance);
  if (excludeId) {
    const existing = getTransaction(excludeId);
    if (existing) balance = round2(balance - accountDelta(existing, accountName));
  }
  return balance;
}

/* Returns an error message, or null when the transaction is valid. */
function validateTransaction(data, excludeId = null) {
  const from = String(data.from ?? '').trim();
  const to = String(data.to ?? '').trim();
  const amount = toAmount(data.amount);

  if (!from) return 'From is required.';
  if (!to) return 'To is required.';
  if (normalizeName(from) === normalizeName(to)) return 'From and To must be different.';
  if (!Number.isFinite(amount) || amount <= 0) return 'Amount must be greater than zero.';

  const available = availableBalance(from, excludeId);
  if (available !== null && amount > available) {
    const account = findAccountByName(from);
    return `Insufficient balance in ${account.name} \u2014 available ${formatMoney(available)}.`;
  }

  return null;
}

function addTransaction(data) {
  const transaction = normalizeTransaction({ ...data, id: uid(), createdAt: new Date().toISOString() });
  applyBalanceDelta(transaction, 1);
  store.transactions.push(transaction);
  saveStore();
  return transaction;
}

function updateTransaction(id, data) {
  const index = store.transactions.findIndex((transaction) => transaction.id === id);
  if (index === -1) return null;

  applyBalanceDelta(store.transactions[index], -1);
  const next = normalizeTransaction({ ...store.transactions[index], ...data, id });
  applyBalanceDelta(next, 1);
  store.transactions[index] = next;
  saveStore();
  return next;
}

function deleteTransaction(id) {
  const index = store.transactions.findIndex((transaction) => transaction.id === id);
  if (index === -1) return false;

  applyBalanceDelta(store.transactions[index], -1);
  store.transactions.splice(index, 1);
  saveStore();
  return true;
}

/* ---------- Derived data ---------- */

function allPayees() {
  const names = new Set();
  store.accounts.forEach((account) => names.add(account.name));
  store.transactions.forEach((transaction) => {
    if (transaction.from) names.add(transaction.from);
    if (transaction.to) names.add(transaction.to);
  });
  return [...names].filter(Boolean).sort(compareNames);
}

function allCategories() {
  const categories = new Set();
  store.transactions.forEach((transaction) => {
    if (transaction.category) categories.add(transaction.category);
  });
  return [...categories].sort(compareNames);
}

function accountTransactionCount(name) {
  const key = normalizeName(name);
  if (!key) return 0;
  return store.transactions.filter(
    (transaction) => normalizeName(transaction.from) === key || normalizeName(transaction.to) === key
  ).length;
}

/* Recomputes what an account's balance should be from its transaction history. */
function reconcileAccount(id) {
  const account = getAccount(id);
  if (!account) return null;

  const key = normalizeName(account.name);
  let expected = 0;
  let count = 0;

  store.transactions.forEach((transaction) => {
    const isFrom = normalizeName(transaction.from) === key;
    const isTo = normalizeName(transaction.to) === key;
    if (!isFrom && !isTo) return;

    count += 1;
    const amount = round2(transaction.amount);
    if (isFrom) expected -= amount;
    if (isTo) expected += amount;
  });

  expected = round2(expected);
  return {
    account,
    expected,
    actual: round2(account.balance),
    difference: round2(account.balance - expected),
    count,
  };
}
