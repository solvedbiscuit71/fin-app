'use strict';

const DEFAULT_PAGE_SIZE = 25;

const TRANSACTION_CSV_HEADERS = ['date', 'type', 'from', 'to', 'category', 'amount', 'note'];

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/* Serialises the given transactions as CSV, oldest first, and downloads them. Returns the row count. */
function exportTransactionsCsv(transactions, filenameBase) {
  const rows = [...transactions].sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
  const lines = [TRANSACTION_CSV_HEADERS.join(',')];
  rows.forEach((transaction) => {
    lines.push([
      transaction.date,
      transaction.type,
      endpointName(transaction, 'from'),
      endpointName(transaction, 'to'),
      transaction.category,
      (transaction.amountCents / 100).toFixed(2),
      transaction.note,
    ].map(csvCell).join(','));
  });
  const blob = new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeName = String(filenameBase || 'transactions').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  link.href = url;
  link.download = `${safeName || 'transactions'}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return rows.length;
}

function accountMonthActivity(transactions, accountId, monthKey) {
  const monthTransactions = transactions.filter((item) => item.date.startsWith(monthKey));
  const receivedCents = monthTransactions.filter((item) => item.toAccountId === accountId).reduce((sum, item) => sum + item.amountCents, 0);
  const sentCents = monthTransactions.filter((item) => item.fromAccountId === accountId).reduce((sum, item) => sum + item.amountCents, 0);
  const count = monthTransactions.length;
  const averageCents = count ? Math.round(monthTransactions.reduce((sum, item) => sum + item.amountCents, 0) / count) : 0;
  const categories = new Map();
  monthTransactions.filter((item) => item.fromAccountId === accountId && !item.toAccountId).forEach((item) => {
    const category = item.category || 'Uncategorized';
    categories.set(category, (categories.get(category) || 0) + item.amountCents);
  });
  const receivers = new Map();
  monthTransactions.filter((item) => item.fromAccountId === accountId).forEach((item) => {
    const label = endpointName(item, 'to') || 'Unknown receiver';
    const key = normalizeName(label);
    const existing = receivers.get(key);
    if (existing) existing.amountCents += item.amountCents;
    else receivers.set(key, { label, amountCents: item.amountCents });
  });
  return {
    receivedCents,
    sentCents,
    netCents: receivedCents - sentCents,
    count,
    averageCents,
    categories: [...categories].map(([label, amountCents]) => ({ label, amountCents })),
    receivers: [...receivers.values()],
  };
}

/* Month-scoped table filters: `month` is the hard scope, dates narrow within it. */
function filterAccountTransactions(transactions, { month, search = '', fromDate = '', toDate = '', category = '', type = 'all' } = {}) {
  const needle = normalizeName(search);
  return transactions.filter((transaction) => {
    const from = normalizeName(endpointName(transaction, 'from'));
    const to = normalizeName(endpointName(transaction, 'to'));
    return (!month || transaction.date.startsWith(month)) &&
      (!needle || from.includes(needle) || to.includes(needle)) &&
      (!fromDate || transaction.date >= fromDate) &&
      (!toDate || transaction.date <= toDate) &&
      (!category || transaction.category === category) &&
      (type === 'all' || transaction.type === type);
  }).sort(sortByDateDesc);
}

function renderAccountTransactions(view, accountId) {
  const account = getAccount(accountId);
  if (!account) { view.innerHTML = `<div class="page">${emptyState('Account not found')}</div>`; return; }

  let activeMonth = currentMonthKey();
  const initialRange = monthRange(activeMonth);
  const initialMonth = monthShortTitle(activeMonth);
  const related = store.transactions.filter((item) => item.fromAccountId === accountId || item.toAccountId === accountId);
  const initialActivity = accountMonthActivity(related, accountId, activeMonth);
  let transactions = related;
  function drawAccountAnalytics(accountTransactions) {
    const monthName = monthTitle(activeMonth);
    const monthShort = monthShortTitle(activeMonth);
    const activity = accountMonthActivity(accountTransactions, accountId, activeMonth);
    const periods = lastSixMonths(activeMonth);
    const monthlyActivity = periods.map((period) => {
      const monthTransactions = accountTransactions.filter((item) => item.date.startsWith(period.monthKey));
      return {
        label: period.label,
        incomeCents: monthTransactions.filter((item) => item.toAccountId === accountId).reduce((sum, item) => sum + item.amountCents, 0),
        spendingCents: monthTransactions.filter((item) => item.fromAccountId === accountId).reduce((sum, item) => sum + item.amountCents, 0),
      };
    });
    const firstBalanceDate = `${periods[0].monthKey}-01`;
    const balancePoints = [{
      label: 'Start',
      balanceCents: account.openingBalanceCents + accountTransactions.filter((item) => item.date < firstBalanceDate).reduce((sum, item) => sum + (item.toAccountId === accountId ? item.amountCents : 0) - (item.fromAccountId === accountId ? item.amountCents : 0), 0),
    }, ...periods.map((period) => ({
      label: period.label,
      balanceCents: account.openingBalanceCents + accountTransactions.filter((item) => item.date <= period.endDate).reduce((sum, item) => sum + (item.toAccountId === accountId ? item.amountCents : 0) - (item.fromAccountId === accountId ? item.amountCents : 0), 0),
    }))];
    view.querySelector('[data-account-balance-chart]').innerHTML = renderBalanceChart(balancePoints);
    view.querySelector('[data-account-flow-chart]').innerHTML = renderCashFlowChart(monthlyActivity, 'Received', 'Sent');
    view.querySelector('[data-account-category-chart]').innerHTML = renderRankedChart(activity.categories, `Top spending categories for ${account.name} in ${monthName}`, 'Top five categories for outgoing transactions to external recipients from this account.', `No categorized spending in ${monthShort}`);
    view.querySelector('[data-account-receiver-chart]').innerHTML = renderRankedChart(activity.receivers, `Top receivers for ${account.name} in ${monthName}`, 'Top five destinations for outgoing transactions from this account.', `No receiver activity in ${monthShort}`);
    view.querySelector('[data-account-received-label]').textContent = `Received in ${monthShort}`;
    view.querySelector('[data-account-sent-label]').textContent = `Sent in ${monthShort}`;
    view.querySelector('[data-account-received]').textContent = formatMoney(activity.receivedCents / 100);
    view.querySelector('[data-account-sent]').textContent = formatMoney(activity.sentCents / 100);
    view.querySelector('[data-balance-window]').textContent = `Monthly closing · 6 months to ${monthShort}`;
    view.querySelector('[data-flow-window]').textContent = `6 months to ${monthShort}`;
    view.querySelectorAll('[data-month-short]').forEach((node) => { node.textContent = monthShort; });
    view.querySelector('[data-activity-section]').setAttribute('aria-label', `${monthName} activity`);
    view.querySelector('[data-activity-count]').textContent = String(activity.count);
    view.querySelector('[data-activity-average]').textContent = formatMoney(activity.averageCents / 100);
    const netMetric = view.querySelector('[data-activity-net]');
    netMetric.textContent = formatMoney(activity.netCents / 100);
    netMetric.classList.toggle('text-red', activity.netCents < 0);
    netMetric.classList.toggle('text-green', activity.netCents >= 0);
  }
  view.innerHTML = `
    <div class="page account-page">
      <header class="page-head account-page-head">
        <div><a class="back-link" href="#/accounts"><span aria-hidden="true">←</span><span>Accounts</span></a><h1 class="page-title">${escapeHtml(account.name)}</h1><p class="account-subtitle">${escapeHtml(account.number || (account.archived ? 'Archived' : ''))}</p></div>
      </header>
      <div class="page-toolbar">
        <div class="month-switcher" role="group" aria-label="Selected month">
          <button class="month-switcher__btn" type="button" data-month-prev aria-label="Previous month">‹</button>
          <span class="month-switcher__label" data-month-label aria-live="polite">${monthTitle(activeMonth)}</span>
          <button class="month-switcher__btn" type="button" data-month-next aria-label="Next month" ${activeMonth === currentMonthKey() ? 'disabled' : ''}>›</button>
        </div>
        <div class="page-actions"><button class="btn btn-quiet" type="button" data-edit-account>Edit</button><button class="btn btn-quiet" type="button" data-export>Export CSV</button><button class="btn btn-primary" type="button" data-add-transaction ${account.archived ? 'disabled' : ''}>New transaction</button></div>
      </div>
      <section class="account-overview">
        <div class="account-balance"><span class="summary__label">Current balance</span><strong data-account-balance>${formatMoney(accountBalance(accountId))}</strong></div>
        <div class="account-stat"><span class="summary__label" data-account-received-label>Received in ${initialMonth}</span><strong data-account-received class="text-green">${formatMoney(initialActivity.receivedCents / 100)}</strong></div>
        <div class="account-stat"><span class="summary__label" data-account-sent-label>Sent in ${initialMonth}</span><strong data-account-sent class="text-red">${formatMoney(initialActivity.sentCents / 100)}</strong></div>
      </section>
      <section class="analytics-grid" aria-label="Account activity analytics">
        <article class="chart-panel"><div class="section-head"><h2>Running balance</h2><span class="text-muted" data-balance-window>Monthly closing · 6 months to ${initialMonth}</span></div><div data-account-balance-chart></div></article>
        <article class="chart-panel"><div class="section-head"><h2>Received vs. sent</h2><span class="text-muted" data-flow-window>6 months to ${initialMonth}</span></div><div class="chart-legend"><span><i class="chart-legend__swatch chart-legend__swatch--income"></i>Received</span><span><i class="chart-legend__swatch chart-legend__swatch--spending"></i>Sent</span></div><div data-account-flow-chart></div></article>
        <article class="chart-panel"><div class="section-head"><h2>Top spending categories</h2><span class="text-muted" data-month-short>${initialMonth}</span></div><div data-account-category-chart></div></article>
        <article class="chart-panel"><div class="section-head"><h2>Top receivers</h2><span class="text-muted" data-month-short>${initialMonth}</span></div><div data-account-receiver-chart></div></article>
      </section>
      <div class="section-head activity-head"><h2>Activity</h2><span class="text-muted" data-month-short>${initialMonth}</span></div>
      <section class="activity-metrics" data-activity-section aria-label="${monthTitle(activeMonth)} activity">
        <div class="activity-metric"><span class="summary__label">Transactions</span><strong data-activity-count></strong></div>
        <div class="activity-metric"><span class="summary__label">Average transaction</span><strong data-activity-average></strong></div>
        <div class="activity-metric"><span class="summary__label">Net movement</span><strong data-activity-net></strong></div>
      </section>
      <section class="dashboard-section transaction-section">
        <div class="section-head"><h2>Transactions</h2><span class="text-muted"><span data-month-short>${initialMonth}</span> · <span data-result-count></span></span></div>
        <form class="filters" id="account-transactions-filters" role="search">
          <label class="field filters__field"><span class="field__label">Sender or receiver</span><input class="input" name="search" placeholder="Search sender or receiver"></label>
          <label class="field filters__field"><span class="field__label">From</span><input class="input" name="fromDate" type="date" value="${initialRange.start}" min="${initialRange.start}" max="${initialRange.end}"></label>
          <label class="field filters__field"><span class="field__label">To</span><input class="input" name="toDate" type="date" value="${initialRange.end}" min="${initialRange.start}" max="${initialRange.end}"></label>
          <label class="field filters__field"><span class="field__label">Category</span><select class="input" name="category"><option value="">All categories</option>${allCategories().map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('')}</select></label>
          <label class="field filters__field"><span class="field__label">Type</span><select class="input" name="type"><option value="all">All types</option><option value="send">Sent</option><option value="receive">Received</option></select></label>
          <button class="btn btn-quiet filters__clear" type="reset">Clear</button>
        </form>
        <div id="transaction-results">${emptyState('Loading transactions')}</div>
      </section>
    </div>`;
  drawAccountAnalytics(related);

  const filterForm = view.querySelector('#account-transactions-filters');
  const results = view.querySelector('#transaction-results');
  const showTransactionContext = (event) => {
    const row = event.target.closest('tr[data-transaction-id]');
    if (!row || !results.contains(row)) return;
    const id = row.dataset.transactionId;
    showContextMenu(event, [
      { label: 'Edit', action: () => openTransactionModal(id, accountId, refresh) },
      { label: 'Delete', danger: true, action: () => removeTransaction(id, refresh) },
    ]);
  };
  results.addEventListener('contextmenu', showTransactionContext);
  results.addEventListener('keydown', (event) => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) showTransactionContext(event);
  });
  let page = 1;
  let pageSize = DEFAULT_PAGE_SIZE;

  const getFiltered = () => {
    const form = filterForm.elements;
    return filterAccountTransactions(transactions, {
      month: activeMonth,
      search: form.namedItem('search').value,
      fromDate: form.namedItem('fromDate').value,
      toDate: form.namedItem('toDate').value,
      category: form.namedItem('category').value,
      type: form.namedItem('type').value,
    });
  };

  function drawResults() {
    const filtered = getFiltered();
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
    page = Math.min(page, pages);
    const start = (page - 1) * pageSize;
    const current = filtered.slice(start, start + pageSize);
    view.querySelector('[data-result-count]').textContent = `${filtered.length} transaction${filtered.length === 1 ? '' : 's'}`;
    results.innerHTML = `${current.length ? `<div class="table-wrap"><table class="table transaction-table"><thead><tr><th>Date</th><th>Sender</th><th>Receiver</th><th>Category</th><th>Note</th><th class="num">Amount</th></tr></thead><tbody>${current.map((transaction) => transactionRow(transaction, accountId)).join('')}</tbody></table></div>` : emptyState('No transactions match these filters')}
      <footer class="pagination"><span class="pagination__status">${filtered.length ? `${start + 1}–${Math.min(start + pageSize, filtered.length)} of ${filtered.length}` : '0 results'}</span><div class="pagination__controls"><label class="pagination__size">Rows <select class="input input--small" data-page-size><option value="25">25</option><option value="50">50</option><option value="100">100</option></select></label><button class="btn btn-quiet" type="button" data-prev ${page <= 1 ? 'disabled' : ''}>Previous</button><span class="pagination__page">${page} / ${pages}</span><button class="btn btn-quiet" type="button" data-next ${page >= pages ? 'disabled' : ''}>Next</button></div></footer>`;
    results.querySelector('[data-page-size]').value = String(pageSize);
    results.querySelector('[data-page-size]').addEventListener('change', (event) => { pageSize = Number(event.target.value); page = 1; drawResults(); });
    results.querySelector('[data-prev]').addEventListener('click', () => { page -= 1; drawResults(); });
    results.querySelector('[data-next]').addEventListener('click', () => { page += 1; drawResults(); });
  }

  async function refresh() {
    try {
      transactions = await getTransactionsForAccount(accountId);
      view.querySelector('[data-account-balance]').textContent = formatMoney(accountBalance(accountId));
      drawAccountAnalytics(transactions);
      drawResults();
    } catch (error) {
      results.innerHTML = emptyState('Could not load transactions');
      toast(error.message || 'Could not load transactions.', 'error');
    }
  }

  function applyMonthBounds() {
    const range = monthRange(activeMonth);
    ['fromDate', 'toDate'].forEach((name) => {
      const input = filterForm.elements.namedItem(name);
      input.min = range.start;
      input.max = range.end;
    });
    filterForm.elements.namedItem('fromDate').value = range.start;
    filterForm.elements.namedItem('toDate').value = range.end;
  }

  function setMonth(monthKey) {
    if (monthKey === activeMonth || monthKey > currentMonthKey()) return;
    activeMonth = monthKey;
    view.querySelector('[data-month-label]').textContent = monthTitle(activeMonth);
    view.querySelector('[data-month-next]').disabled = activeMonth >= currentMonthKey();
    applyMonthBounds();
    page = 1;
    drawAccountAnalytics(transactions);
    drawResults();
  }

  view.querySelector('[data-month-prev]').addEventListener('click', () => setMonth(shiftMonthKey(activeMonth, -1)));
  view.querySelector('[data-month-next]').addEventListener('click', () => setMonth(shiftMonthKey(activeMonth, 1)));
  filterForm.addEventListener('input', () => { page = 1; drawResults(); });
  filterForm.addEventListener('change', () => { page = 1; drawResults(); });
  filterForm.addEventListener('reset', () => setTimeout(() => { applyMonthBounds(); page = 1; drawResults(); }, 0));
  view.querySelector('[data-edit-account]').addEventListener('click', () => openAccountModal(accountId));
  view.querySelector('[data-add-transaction]').addEventListener('click', () => openTransactionModal(null, accountId, refresh));
  view.querySelector('[data-export]').addEventListener('click', () => {
    const exported = getFiltered();
    exportTransactionsCsv(exported, `account-${account.name}`);
    toast(`Exported ${exported.length} transaction${exported.length === 1 ? '' : 's'}`);
  });
  refresh();
}

function transactionRow(transaction, accountId) {
  const amountPositive = accountId ? transaction.toAccountId === accountId : transaction.type === 'receive';
  const amountPrefix = amountPositive ? '+' : '−';
  const amountClass = amountPositive ? 'text-green' : 'text-red';
  return `<tr tabindex="0" data-transaction-id="${escapeHtml(transaction.id)}" aria-haspopup="menu">
    <td class="nowrap">${formatDate(transaction.date)}</td>
    <td>${escapeHtml(endpointName(transaction, 'from') || '—')}</td>
    <td>${escapeHtml(endpointName(transaction, 'to') || '—')}</td>
    <td>${escapeHtml(transaction.category || '—')}</td>
    <td class="transaction-note">${escapeHtml(transaction.note || '—')}</td>
    <td class="num nowrap ${amountClass}">${amountPrefix}${formatMoney(transaction.amountCents / 100)}</td>
  </tr>`;
}

function transactionAccountOptions(selectedId) {
  return store.accounts.filter((account) => !account.archived || account.id === selectedId).sort((a, b) => compareNames(a.name, b.name))
    .map((account) => `<option value="${escapeHtml(account.id)}" ${account.id === selectedId ? 'selected' : ''}>${escapeHtml(account.name)}${account.archived ? ' (archived)' : ''}</option>`).join('');
}

function openTransactionModal(id, contextAccountId, onSaved) {
  const transaction = id ? getTransaction(id) : null;
  if (id && !transaction) return;
  const editing = Boolean(transaction);
  const context = contextAccountId ? getAccount(contextAccountId) : null;
  const initialType = transaction?.type || 'send';
  const fromId = transaction?.fromAccountId || (context && !editing && initialType !== 'receive' ? context.id : '');
  const toId = transaction?.toAccountId || (context && !editing && initialType === 'receive' ? context.id : '');
  const formId = 'transaction-form';
  openModal({
    title: editing ? 'Edit transaction' : 'New transaction',
    size: 'modal--wide',
    body: `<form class="form" id="${formId}" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-row"><label class="field"><span class="field__label">Type</span><select class="input" name="type"><option value="send" ${initialType !== 'receive' ? 'selected' : ''}>Sent</option><option value="receive" ${initialType === 'receive' ? 'selected' : ''}>Received</option></select></label><label class="field"><span class="field__label">Date</span><input class="input" type="date" name="date" value="${escapeHtml(transaction?.date || todayISO())}" required></label></div>
      <div class="form-row"><div class="field"><label class="field__label" for="from-account">From account</label><select class="input" id="from-account" name="fromAccountId"><option value="">External sender</option>${transactionAccountOptions(fromId)}</select><label class="field field--external" data-external="from" ${fromId ? 'hidden' : ''}><span class="field__label">Sender</span><input class="input" name="from" list="transaction-senders" value="${escapeHtml(transaction?.from || '')}" autocomplete="off"><datalist id="transaction-senders">${allCounterparties('from').map((name) => `<option value="${escapeHtml(name)}"></option>`).join('')}</datalist></label></div><div class="field"><label class="field__label" for="to-account">To account</label><select class="input" id="to-account" name="toAccountId"><option value="">External receiver</option>${transactionAccountOptions(toId)}</select><label class="field field--external" data-external="to" ${toId ? 'hidden' : ''}><span class="field__label">Receiver</span><input class="input" name="to" list="transaction-receivers" value="${escapeHtml(transaction?.to || '')}" autocomplete="off"><datalist id="transaction-receivers">${allCounterparties('to').map((name) => `<option value="${escapeHtml(name)}"></option>`).join('')}</datalist></label></div></div>
      <div class="form-row"><label class="field"><span class="field__label">Amount</span><input class="input" type="number" name="amount" min="0.01" step="0.01" value="${transaction ? (transaction.amountCents / 100).toFixed(2) : ''}" required></label><label class="field"><span class="field__label">Category</span><input class="input" name="category" list="transaction-categories" value="${escapeHtml(transaction?.category || '')}" autocomplete="off"><datalist id="transaction-categories">${allCategories().map((category) => `<option value="${escapeHtml(category)}"></option>`).join('')}</datalist></label></div>
      <label class="field"><span class="field__label">Note</span><input class="input" name="note" value="${escapeHtml(transaction?.note || '')}"></label>
    </form>`,
    footer: `<button class="btn btn-quiet" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="submit" form="${formId}">${editing ? 'Save' : 'Add transaction'}</button>`,
    onMount(dialog, close) {
      const form = dialog.querySelector(`#${formId}`);
      const error = dialog.querySelector('.form-error');
      ['from', 'to'].forEach((side) => dialog.querySelector(`[name="${side}AccountId"]`).addEventListener('change', (event) => {
        dialog.querySelector(`[data-external="${side}"]`).hidden = Boolean(event.target.value);
      }));
      if (context && !editing) {
        form.elements.namedItem('type').addEventListener('change', (event) => {
          const side = event.target.value === 'receive' ? 'to' : 'from';
          const other = side === 'to' ? 'from' : 'to';
          form.elements.namedItem(`${side}AccountId`).value = context.id;
          form.elements.namedItem(`${other}AccountId`).value = '';
          dialog.querySelector(`[data-external="${side}"]`).hidden = true;
          dialog.querySelector(`[data-external="${other}"]`).hidden = false;
        });
      }
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = {
          type: form.elements.namedItem('type').value,
          date: form.elements.namedItem('date').value,
          fromAccountId: form.elements.namedItem('fromAccountId').value || null,
          toAccountId: form.elements.namedItem('toAccountId').value || null,
          from: form.elements.namedItem('from').value.trim(),
          to: form.elements.namedItem('to').value.trim(),
          amount: form.elements.namedItem('amount').value,
          category: form.elements.namedItem('category').value.trim(),
          note: form.elements.namedItem('note').value.trim(),
        };
        const message = validateTransaction(data, id);
        if (message) { error.textContent = message; error.hidden = false; return; }
        try {
          if (editing) await updateTransaction(id, data);
          else await addTransaction(data);
          close();
          toast(editing ? 'Transaction updated' : 'Transaction added');
          onSaved?.();
        } catch (failure) { error.textContent = failure.message || 'Could not save transaction.'; error.hidden = false; }
      });
      dialog.querySelector('[data-cancel]').addEventListener('click', close);
    },
  });
}

async function removeTransaction(id, onRemoved) {
  const transaction = getTransaction(id);
  if (!transaction) return;
  const confirmed = await confirmDialog({ title: 'Delete transaction?', message: `${formatDate(transaction.date)} · ${formatMoney(transaction.amountCents / 100)}`, confirmLabel: 'Delete' });
  if (!confirmed) return;
  try { await deleteTransaction(id); toast('Transaction deleted'); onRemoved?.(); }
  catch (error) { toast(error.message || 'Could not delete transaction.', 'error'); }
}
