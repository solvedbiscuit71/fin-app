'use strict';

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

async function loadStore() {
  try {
    const state = await apiRequest('/state');
    store.accounts = state.accounts.map(normalizeAccount);
    store.transactions = state.transactions.map((transaction) => normalizeTransaction(transaction, store.accounts));
  } catch (error) {
    console.error('Could not load stored data.', error);
    toast('Could not load saved data', 'error');
    throw error;
  }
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
  const saved = await apiRequest('/accounts', {
    method: 'POST',
    body: { name, number, openingBalanceCents: amountToCents(openingBalance) },
  });
  const account = normalizeAccount(saved);
  store.accounts.push(account);
  return account;
}

async function updateAccount(id, { name, number, openingBalance }) {
  const account = getAccount(id);
  if (!account) return null;
  const body = { name, number };
  if (openingBalance !== undefined) body.openingBalanceCents = amountToCents(openingBalance);
  const saved = await apiRequest(`/accounts/${id}`, {
    method: 'PATCH',
    body,
  });
  Object.assign(account, normalizeAccount(saved));
  return account;
}

async function setAccountArchived(id, archived) {
  const account = getAccount(id);
  if (!account) return null;
  const saved = await apiRequest(`/accounts/${id}`, {
    method: 'PATCH',
    body: { archived: Boolean(archived) },
  });
  Object.assign(account, normalizeAccount(saved));
  return account;
}

async function deleteAccount(id) {
  if (accountTransactionCount(id)) throw new Error('Accounts with transaction history must be archived.');
  const account = getAccount(id);
  if (!account) return false;
  await apiRequest(`/accounts/${id}`, { method: 'DELETE' });
  store.accounts = store.accounts.filter((item) => item.id !== id);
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

function transactionPayload(data) {
  const amountCents = data.amount === undefined ? data.amountCents : amountToCents(data.amount);
  return {
    type: data.type,
    date: data.date,
    fromAccountId: data.fromAccountId || null,
    toAccountId: data.toAccountId || null,
    from: data.from ?? '',
    to: data.to ?? '',
    category: data.category ?? '',
    amountCents,
    note: data.note ?? '',
  };
}

async function addTransaction(data) {
  const error = validateTransaction(data);
  if (error) throw new Error(error);
  const saved = await apiRequest('/transactions', {
    method: 'POST',
    body: transactionPayload(data),
  });
  const transaction = normalizeTransaction(saved, store.accounts);
  store.transactions.push(transaction);
  return transaction;
}

async function updateTransaction(id, data) {
  const index = store.transactions.findIndex((transaction) => transaction.id === id);
  if (index < 0) return null;
  const previous = store.transactions[index];
  const error = validateTransaction(data, id);
  if (error) throw new Error(error);
  const saved = await apiRequest(`/transactions/${id}`, {
    method: 'PUT',
    body: transactionPayload({ ...previous, ...data }),
  });
  const transaction = normalizeTransaction(saved, store.accounts);
  store.transactions[index] = transaction;
  return transaction;
}

async function deleteTransaction(id) {
  const index = store.transactions.findIndex((transaction) => transaction.id === id);
  if (index < 0) return false;
  await apiRequest(`/transactions/${id}`, { method: 'DELETE' });
  store.transactions.splice(index, 1);
  return true;
}

async function getTransactionsForAccount(accountId) {
  const records = await apiRequest(`/accounts/${accountId}/transactions`);
  return records.map((item) => normalizeTransaction(item, store.accounts)).sort(sortByDateDesc);
}

function allCategories() {
  return [...new Set(store.transactions.map((transaction) => transaction.category).filter(Boolean))].sort(compareNames);
}

/* Distinct external counterparties already used for one side (`from` = sender, `to` = receiver). */
function allCounterparties(side) {
  return [...new Set(store.transactions.map((transaction) => transaction[side]).filter(Boolean))].sort(compareNames);
}
