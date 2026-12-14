import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

const ACCOUNT_ID = 'acc-bank';
const SAVINGS_ID = 'acc-savings';

function setup() {
  const app = loadApp();
  app.store.accounts.push(
    { id: ACCOUNT_ID, name: 'HDFC Saving Account', number: '', openingBalanceCents: 1000000, archived: false, createdAt: '2026-01-01T00:00:00.000Z' },
    { id: SAVINGS_ID, name: 'Savings', number: '', openingBalanceCents: 0, archived: false, createdAt: '2026-01-01T00:00:00.000Z' },
  );
  const ledger = [
    { id: 'n1', date: '2025-11-03', type: 'receive', fromAccountId: null, toAccountId: ACCOUNT_ID, from: 'Salary', to: '', category: 'Income', amountCents: 500000, note: '', createdAt: '2025-11-03T10:00:00.000Z' },
    { id: 'n2', date: '2025-11-05', type: 'send', fromAccountId: ACCOUNT_ID, toAccountId: null, from: '', to: 'Swiggy', category: 'Food & Dining', amountCents: 12000, note: '', createdAt: '2025-11-05T10:00:00.000Z' },
    { id: 'n3', date: '2025-11-06', type: 'send', fromAccountId: ACCOUNT_ID, toAccountId: null, from: '', to: 'SWIGGY', category: 'Food & Dining', amountCents: 3000, note: '', createdAt: '2025-11-06T10:00:00.000Z' },
    { id: 'n4', date: '2025-11-09', type: 'send', fromAccountId: ACCOUNT_ID, toAccountId: null, from: '', to: 'Home', category: 'Home', amountCents: 90000, note: '', createdAt: '2025-11-09T10:00:00.000Z' },
    { id: 'n5', date: '2025-11-11', type: 'send', fromAccountId: ACCOUNT_ID, toAccountId: SAVINGS_ID, from: '', to: '', category: 'Transfer', amountCents: 40000, note: '', createdAt: '2025-11-11T10:00:00.000Z' },
    { id: 'd1', date: '2025-12-02', type: 'receive', fromAccountId: null, toAccountId: ACCOUNT_ID, from: 'Client', to: '', category: 'Income', amountCents: 700000, note: '', createdAt: '2025-12-02T10:00:00.000Z' },
    { id: 'd2', date: '2025-12-04', type: 'send', fromAccountId: ACCOUNT_ID, toAccountId: null, from: '', to: 'AWS', category: 'Utilities', amountCents: 20000, note: '', createdAt: '2025-12-04T10:00:00.000Z' },
  ];
  return { app, ledger };
}

const asObject = (items) => Object.fromEntries(items.map((item) => [item.label, item.amountCents]));
/* Values created inside the VM context have foreign prototypes; compare plain copies. */
const plain = (value) => JSON.parse(JSON.stringify(value));

test('month helpers step across year boundaries and build exact ranges', () => {
  const { app } = setup();
  assert.deepEqual(plain(app.monthRange('2025-11')), { start: '2025-11-01', end: '2025-11-30' });
  assert.deepEqual(plain(app.monthRange('2024-02')), { start: '2024-02-01', end: '2024-02-29' });
  assert.equal(app.shiftMonthKey('2025-01', -1), '2024-12');
  assert.equal(app.shiftMonthKey('2025-12', 1), '2026-01');
  assert.equal(app.monthTitle('2025-11'), 'November 2025');
  assert.equal(app.monthShortTitle('2025-11'), 'Nov 2025');
  assert.equal(app.parseMonthKey('2025-13'), null);
  assert.deepEqual(plain(app.monthRange('not-a-month')), plain(app.monthRange(app.currentMonthKey())));
});

test('six-month window ends at the selected month', () => {
  const { app } = setup();
  const periods = app.lastSixMonths('2025-11');
  assert.deepEqual(plain(periods.map((period) => period.monthKey)), ['2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11']);
  assert.deepEqual(plain(periods.map((period) => period.label)), ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov']);
  assert.equal(periods[5].endDate, '2025-11-30');

  const crossing = app.lastSixMonths('2026-02');
  assert.deepEqual(plain(crossing.map((period) => period.monthKey)), ['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02']);
  assert.equal(crossing[4].endDate, '2026-01-31');
  assert.equal(crossing[5].endDate, '2026-02-28');
});

test('month activity only counts the selected month', () => {
  const { app, ledger } = setup();

  const november = app.accountMonthActivity(ledger, ACCOUNT_ID, '2025-11');
  assert.equal(november.receivedCents, 500000);
  assert.equal(november.sentCents, 145000);
  assert.equal(november.netCents, 355000);
  assert.equal(november.count, 5);
  assert.equal(november.averageCents, 129000);
  assert.deepEqual(asObject(november.categories), { 'Food & Dining': 15000, Home: 90000 });
  assert.deepEqual(asObject(november.receivers), { Swiggy: 15000, Home: 90000, Savings: 40000 });

  const december = app.accountMonthActivity(ledger, ACCOUNT_ID, '2025-12');
  assert.equal(december.receivedCents, 700000);
  assert.equal(december.sentCents, 20000);
  assert.equal(december.netCents, 680000);
  assert.equal(december.count, 2);
  assert.equal(december.averageCents, 360000);
  assert.deepEqual(asObject(december.categories), { Utilities: 20000 });
  assert.deepEqual(asObject(december.receivers), { AWS: 20000 });

  const empty = app.accountMonthActivity(ledger, ACCOUNT_ID, '2025-10');
  assert.deepEqual(plain(empty), { receivedCents: 0, sentCents: 0, netCents: 0, count: 0, averageCents: 0, categories: [], receivers: [] });
});

test('transactions are scoped to the selected month and combine with filters', () => {
  const { app, ledger } = setup();
  const ids = (filters) => app.filterAccountTransactions(ledger, filters).map((transaction) => transaction.id);

  assert.deepEqual(plain(ids({ month: '2025-11' })), ['n5', 'n4', 'n3', 'n2', 'n1']);
  assert.deepEqual(plain(ids({ month: '2025-12' })), ['d2', 'd1']);
  assert.deepEqual(plain(ids({ month: '2025-11', search: 'SWIGGY' })), ['n3', 'n2']);
  assert.deepEqual(plain(ids({ month: '2025-11', search: 'savings' })), ['n5']);
  assert.deepEqual(plain(ids({ month: '2025-11', type: 'receive' })), ['n1']);
  assert.deepEqual(plain(ids({ month: '2025-11', category: 'Home' })), ['n4']);
  assert.deepEqual(plain(ids({ month: '2025-11', fromDate: '2025-11-05', toDate: '2025-11-09' })), ['n4', 'n3', 'n2']);
  assert.deepEqual(plain(ids({ month: '2025-11', toDate: '2025-11-05' })), ['n2', 'n1']);
  assert.deepEqual(plain(ids({ month: '2025-12', search: 'swiggy' })), []);
  assert.equal(app.filterAccountTransactions(ledger, {}).length, 7);
});
