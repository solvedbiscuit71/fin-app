'use strict';

const DATABASE_NAME = 'finapp';
const DATABASE_VERSION = 2;
const ACCOUNTS_STORE = 'accounts';
const TRANSACTIONS_STORE = 'transactions';
const LEGACY_STORAGE_KEY = 'finapp.v1';

let databasePromise = null;

const store = { accounts: [], transactions: [] };

function amountToCents(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round((amount + Number.EPSILON) * 100) : 0;
}

function normalizeAccount(raw) {
  const openingBalanceCents = Number.isInteger(raw.openingBalanceCents)
    ? raw.openingBalanceCents
    : amountToCents(raw.openingBalance ?? raw.balance);
  return {
    id: raw.id || uid(),
    name: String(raw.name ?? '').trim(),
    number: String(raw.number ?? '').trim(),
    openingBalanceCents,
    archived: Boolean(raw.archived),
    createdAt: raw.createdAt || new Date().toISOString(),
  };
}

function findAccountIn(accounts, id) {
  return accounts.find((account) => account.id === id) || null;
}

function findAccountByNameIn(accounts, name) {
  const key = normalizeName(name);
  return key ? accounts.find((account) => normalizeName(account.name) === key) || null : null;
}

function normalizeTransaction(raw, accounts = store.accounts) {
  const legacyShape = !Object.prototype.hasOwnProperty.call(raw, 'fromAccountId') && !Object.prototype.hasOwnProperty.call(raw, 'toAccountId');
  const fromMatch = raw.fromAccountId ? findAccountIn(accounts, raw.fromAccountId) : (legacyShape ? findAccountByNameIn(accounts, raw.from) : null);
  const toMatch = raw.toAccountId ? findAccountIn(accounts, raw.toAccountId) : (legacyShape ? findAccountByNameIn(accounts, raw.to) : null);
  return {
    id: raw.id || uid(),
    date: fromISODate(raw.date) ? raw.date : todayISO(),
    type: raw.type === 'receive' ? 'receive' : 'send',
    fromAccountId: fromMatch?.id || null,
    toAccountId: toMatch?.id || null,
    from: fromMatch ? '' : String(raw.from ?? '').trim(),
    to: toMatch ? '' : String(raw.to ?? '').trim(),
    category: String(raw.category ?? '').trim(),
    amountCents: Number.isInteger(raw.amountCents) ? raw.amountCents : amountToCents(raw.amount),
    note: String(raw.note ?? '').trim(),
    createdAt: raw.createdAt || new Date().toISOString(),
  };
}

function migrateLegacyState(data) {
  const oldAccounts = Array.isArray(data?.accounts) ? data.accounts : [];
  const accounts = oldAccounts.map((raw) => normalizeAccount({ ...raw, openingBalanceCents: 0 }));
  const transactions = (Array.isArray(data?.transactions) ? data.transactions : []).map((raw) => normalizeTransaction(raw, accounts));
  const ledger = new Map(accounts.map((account) => [account.id, 0]));

  transactions.forEach((transaction) => {
    if (transaction.fromAccountId) ledger.set(transaction.fromAccountId, ledger.get(transaction.fromAccountId) - transaction.amountCents);
    if (transaction.toAccountId) ledger.set(transaction.toAccountId, ledger.get(transaction.toAccountId) + transaction.amountCents);
  });

  accounts.forEach((account, index) => {
    const legacyBalance = amountToCents(oldAccounts[index]?.balance);
    account.openingBalanceCents = legacyBalance - ledger.get(account.id);
  });
  return { accounts, transactions };
}

function openDatabase() {
  if (databasePromise) return databasePromise;
  if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB is unavailable.'));

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = (event) => {
      const database = request.result;
      const upgrade = request.transaction;
      const accounts = database.objectStoreNames.contains(ACCOUNTS_STORE)
        ? upgrade.objectStore(ACCOUNTS_STORE)
        : database.createObjectStore(ACCOUNTS_STORE, { keyPath: 'id' });
      const transactions = database.objectStoreNames.contains(TRANSACTIONS_STORE)
        ? upgrade.objectStore(TRANSACTIONS_STORE)
        : database.createObjectStore(TRANSACTIONS_STORE, { keyPath: 'id' });

      if (!transactions.indexNames.contains('fromAccountId')) transactions.createIndex('fromAccountId', 'fromAccountId');
      if (!transactions.indexNames.contains('toAccountId')) transactions.createIndex('toAccountId', 'toAccountId');
      if (!transactions.indexNames.contains('date')) transactions.createIndex('date', 'date');

      if (event.oldVersion < 2 && database.objectStoreNames.contains('state')) {
        const legacyStore = upgrade.objectStore('state');
        const legacyRequest = legacyStore.get('current');
        legacyRequest.onsuccess = () => {
          try {
            const legacy = legacyRequest.result;
            if (legacy) {
              const migrated = migrateLegacyState(legacy);
              migrated.accounts.forEach((account) => accounts.put(account));
              migrated.transactions.forEach((transaction) => transactions.put(transaction));
            }
            database.deleteObjectStore('state');
          } catch (error) {
            console.error('Could not migrate the existing IndexedDB data.', error);
            upgrade.abort();
          }
        };
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || new Error('Could not open IndexedDB.'));
    request.onblocked = () => reject(new Error('IndexedDB upgrade is blocked. Close other FinApp tabs and reload.'));
  }).catch((error) => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('IndexedDB write failed.'));
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB write was aborted.'));
  });
}

async function loadStore() {
  try {
    const database = await openDatabase();
    const read = database.transaction([ACCOUNTS_STORE, TRANSACTIONS_STORE], 'readonly');
    const [accountRecords, transactionRecords] = await Promise.all([
      requestResult(read.objectStore(ACCOUNTS_STORE).getAll()),
      requestResult(read.objectStore(TRANSACTIONS_STORE).getAll()),
    ]);

    if (!accountRecords.length && !transactionRecords.length) {
      let legacyRaw = null;
      try { legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY); } catch (error) {
        console.warn('Legacy local storage is unavailable.', error);
      }
      if (legacyRaw) {
        const migrated = migrateLegacyState(JSON.parse(legacyRaw));
        const write = database.transaction([ACCOUNTS_STORE, TRANSACTIONS_STORE], 'readwrite');
        migrated.accounts.forEach((account) => write.objectStore(ACCOUNTS_STORE).put(account));
        migrated.transactions.forEach((transaction) => write.objectStore(TRANSACTIONS_STORE).put(transaction));
        await transactionDone(write);
        try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch (error) {
          console.warn('Migrated LocalStorage data could not be removed.', error);
        }
        store.accounts = migrated.accounts;
        store.transactions = migrated.transactions;
        return;
      }
    }

    store.accounts = accountRecords.map(normalizeAccount);
    store.transactions = transactionRecords.map((transaction) => normalizeTransaction(transaction, store.accounts));
  } catch (error) {
    console.error('Could not load stored data.', error);
    toast('Could not load saved data', 'error');
    throw error;
  }
}

async function persistRecord(storeName, record) {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, 'readwrite');
  transaction.objectStore(storeName).put(record);
  await transactionDone(transaction);
}
async function persistCheckedTransaction(record, excludeId = null) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction([ACCOUNTS_STORE, TRANSACTIONS_STORE], 'readwrite');
    let account = null;
    let accountReady = !record.fromAccountId;
    let records = null;
    let failure = null;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve();
    };
    const abort = (error) => {
      failure = error;
      try { transaction.abort(); } catch (_) { finish(error); }
    };
    const commitWhenReady = () => {
      if (!accountReady || !records || failure) return;
      if (record.fromAccountId) {
        if (!account) { abort(new Error('The source account no longer exists.')); return; }
        let available = account.openingBalanceCents;
        records.forEach((item) => {
          if (item.id === excludeId) return;
          if (item.fromAccountId === record.fromAccountId) available -= item.amountCents;
          if (item.toAccountId === record.fromAccountId) available += item.amountCents;
        });
        if (record.amountCents > available) {
          abort(new Error(`Insufficient balance in ${account.name} — available ${formatMoney(available / 100)}.`));
          return;
        }
      }
      transaction.objectStore(TRANSACTIONS_STORE).put(record);
    };
    transaction.oncomplete = () => finish();
    transaction.onerror = () => finish(failure || transaction.error || new Error('Could not save transaction.'));
    transaction.onabort = () => finish(failure || transaction.error || new Error('Transaction write was aborted.'));
    if (record.fromAccountId) {
      const accountRequest = transaction.objectStore(ACCOUNTS_STORE).get(record.fromAccountId);
      accountRequest.onsuccess = () => { account = accountRequest.result || null; accountReady = true; commitWhenReady(); };
      accountRequest.onerror = () => abort(accountRequest.error || new Error('Could not check account balance.'));
    }
    const recordsRequest = transaction.objectStore(TRANSACTIONS_STORE).getAll();
    recordsRequest.onsuccess = () => { records = recordsRequest.result; commitWhenReady(); };
    recordsRequest.onerror = () => abort(recordsRequest.error || new Error('Could not check transaction history.'));
  });
}


async function removeRecord(storeName, id) {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, 'readwrite');
  transaction.objectStore(storeName).delete(id);
  await transactionDone(transaction);
}

function getAccount(id) {
  return findAccountIn(store.accounts, id);
}

function findAccountByName(name) {
  return findAccountByNameIn(store.accounts, name);
}


function getAccountBalanceCents(accountId) {
  const account = getAccount(accountId);
  if (!account) return 0;
  let balance = account.openingBalanceCents;
  store.transactions.forEach((transaction) => {
    if (transaction.fromAccountId === accountId) balance -= transaction.amountCents;
    if (transaction.toAccountId === accountId) balance += transaction.amountCents;
  });
  return balance;
}

function accountBalance(accountId) {
  return getAccountBalanceCents(accountId) / 100;
}

function accountTransactionCount(accountId) {
  return store.transactions.filter((transaction) => transaction.fromAccountId === accountId || transaction.toAccountId === accountId).length;
}

async function createAccount({ name, number, openingBalance }) {
  const account = normalizeAccount({ name, number, openingBalanceCents: amountToCents(openingBalance), createdAt: new Date().toISOString() });
  store.accounts.push(account);
  try { await persistRecord(ACCOUNTS_STORE, account); } catch (error) {
    store.accounts = store.accounts.filter((item) => item.id !== account.id);
    throw error;
  }
  return account;
}

async function updateAccount(id, { name, number }) {
  const account = getAccount(id);
  if (!account) return null;
  const previous = { ...account };
  account.name = String(name ?? '').trim();
  account.number = String(number ?? '').trim();
  try { await persistRecord(ACCOUNTS_STORE, account); } catch (error) {
    Object.assign(account, previous);
    throw error;
  }
  return account;
}

async function setAccountArchived(id, archived) {
  const account = getAccount(id);
  if (!account) return null;
  const previous = account.archived;
  account.archived = Boolean(archived);
  try { await persistRecord(ACCOUNTS_STORE, account); } catch (error) {
    account.archived = previous;
    throw error;
  }
  return account;
}

async function deleteAccount(id) {
  if (accountTransactionCount(id)) throw new Error('Accounts with transaction history must be archived.');
  const account = getAccount(id);
  if (!account) return false;
  store.accounts = store.accounts.filter((item) => item.id !== id);
  try { await removeRecord(ACCOUNTS_STORE, id); } catch (error) {
    store.accounts.push(account);
    throw error;
  }
  return true;
}

function endpointName(transaction, side) {
  const accountId = transaction[`${side}AccountId`];
  return accountId ? (getAccount(accountId)?.name || 'Archived account') : transaction[side];
}

function validateTransaction(data, excludeId = null) {
  const fromAccountId = data.fromAccountId || null;
  const toAccountId = data.toAccountId || null;
  const from = String(data.from ?? '').trim();
  const to = String(data.to ?? '').trim();
  const amountCents = amountToCents(data.amount);
  if (!fromAccountId && !from) return 'Select a source account or enter a sender.';
  if (!toAccountId && !to) return 'Select a destination account or enter a receiver.';
  if (!fromAccountId && !toAccountId) return 'A transaction must belong to at least one account.';
  if (fromAccountId && fromAccountId === toAccountId) return 'Source and destination accounts must be different.';
  if (!fromAccountId && !toAccountId && normalizeName(from) === normalizeName(to)) return 'Sender and receiver must be different.';
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) return 'Amount must be greater than zero.';
  if (!fromISODate(data.date) || toISODate(fromISODate(data.date)) !== data.date) return 'Enter a valid date.';
  if (fromAccountId && !getAccount(fromAccountId)) return 'The source account no longer exists.';
  if (toAccountId && !getAccount(toAccountId)) return 'The destination account no longer exists.';
  if (fromAccountId) {
    const available = getAccountBalanceCents(fromAccountId) + (excludeId ? deltaForAccount(getTransaction(excludeId), fromAccountId) : 0);
    if (amountCents > available) return `Insufficient balance in ${getAccount(fromAccountId).name} — available ${formatMoney(available / 100)}.`;
  }
  return null;
}

function deltaForAccount(transaction, accountId) {
  if (!transaction) return 0;
  return (transaction.toAccountId === accountId ? transaction.amountCents : 0) - (transaction.fromAccountId === accountId ? transaction.amountCents : 0);
}

function getTransaction(id) {
  return store.transactions.find((transaction) => transaction.id === id) || null;
}

async function addTransaction(data) {
  const error = validateTransaction(data);
  if (error) throw new Error(error);
  const transaction = normalizeTransaction({ ...data, id: uid(), createdAt: new Date().toISOString() });
  store.transactions.push(transaction);
  try { await persistCheckedTransaction(transaction); } catch (persistError) {
    store.transactions = store.transactions.filter((item) => item.id !== transaction.id);
    throw persistError;
  }
  return transaction;
}

async function updateTransaction(id, data) {
  const index = store.transactions.findIndex((transaction) => transaction.id === id);
  if (index < 0) return null;
  const previous = store.transactions[index];
  const error = validateTransaction(data, id);
  if (error) throw new Error(error);
  const transaction = normalizeTransaction({ ...previous, ...data, id });
  store.transactions[index] = transaction;
  try { await persistCheckedTransaction(transaction, id); } catch (persistError) {
    store.transactions[index] = previous;
    throw persistError;
  }
  return transaction;
}

async function deleteTransaction(id) {
  const index = store.transactions.findIndex((transaction) => transaction.id === id);
  if (index < 0) return false;
  const [transaction] = store.transactions.splice(index, 1);
  try { await removeRecord(TRANSACTIONS_STORE, id); } catch (error) {
    store.transactions.splice(index, 0, transaction);
    throw error;
  }
  return true;
}

async function getTransactionsForAccount(accountId) {
  const database = await openDatabase();
  const transaction = database.transaction(TRANSACTIONS_STORE, 'readonly');
  const objectStore = transaction.objectStore(TRANSACTIONS_STORE);
  const [outgoing, incoming] = await Promise.all([
    requestResult(objectStore.index('fromAccountId').getAll(accountId)),
    requestResult(objectStore.index('toAccountId').getAll(accountId)),
  ]);
  const records = new Map();
  outgoing.concat(incoming).forEach((item) => records.set(item.id, item));
  return [...records.values()].map((item) => normalizeTransaction(item, store.accounts)).sort(sortByDateDesc);
}

function allCategories() {
  return [...new Set(store.transactions.map((transaction) => transaction.category).filter(Boolean))].sort(compareNames);
}
