'use strict';

const DATABASE_NAME = 'finapp';
const DATABASE_VERSION = 1;
const OBJECT_STORE_NAME = 'state';
const STORE_RECORD_KEY = 'current';
const LEGACY_STORAGE_KEY = 'finapp.v1';

let databasePromise = null;
let saveQueue = Promise.resolve();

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

function openDatabase() {
  if (databasePromise) return databasePromise;
  if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB is unavailable.'));

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(OBJECT_STORE_NAME)) {
        database.createObjectStore(OBJECT_STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || new Error('Could not open IndexedDB.'));
    request.onblocked = () => reject(new Error('IndexedDB upgrade is blocked.'));
  }).catch((error) => {
    databasePromise = null;
    throw error;
  });

  return databasePromise;
}

function readStoredState(database) {
  return new Promise((resolve, reject) => {
    const request = database.transaction(OBJECT_STORE_NAME, 'readonly').objectStore(OBJECT_STORE_NAME).get(STORE_RECORD_KEY);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Could not read from IndexedDB.'));
  });
}

function writeStoredState(database, record) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(OBJECT_STORE_NAME, 'readwrite');
    transaction.objectStore(OBJECT_STORE_NAME).put(record);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Could not write to IndexedDB.'));
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB write was aborted.'));
  });
}

function applyStoredState(data) {
  store.accounts = Array.isArray(data?.accounts) ? data.accounts.map(normalizeAccount) : [];
  store.transactions = Array.isArray(data?.transactions) ? data.transactions.map(normalizeTransaction) : [];
}

async function loadStore() {
  try {
    const database = await openDatabase();
    const data = await readStoredState(database);
    if (data) {
      applyStoredState(data);
      return;
    }

    let legacyRaw = null;
    try {
      legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
    } catch (error) {
      console.warn('Legacy local storage is unavailable.', error);
      return;
    }
    if (!legacyRaw) return;

    try {
      const legacyData = JSON.parse(legacyRaw);
      applyStoredState(legacyData);
      await writeStoredState(database, {
        id: STORE_RECORD_KEY,
        version: 1,
        accounts: store.accounts,
        transactions: store.transactions,
      });
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch (error) {
      console.warn('Legacy stored data could not be migrated.', error);
    }
  } catch (error) {
    console.error('Could not load stored data.', error);
    store.accounts = [];
    store.transactions = [];
    toast('Could not load saved data', 'error');
  }
}

function saveStore() {
  const record = {
    id: STORE_RECORD_KEY,
    version: 1,
    accounts: store.accounts,
    transactions: store.transactions,
  };
  saveQueue = saveQueue
    .then(async () => writeStoredState(await openDatabase(), record))
    .catch((error) => {
      console.error('Could not persist data.', error);
      toast('Could not save data to IndexedDB', 'error');
    });
  return saveQueue;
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
