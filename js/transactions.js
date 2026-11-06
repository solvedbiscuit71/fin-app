'use strict';

const txFilters = { search: '', type: 'all', from: '', to: '', category: '' };
const FILTER_DEBOUNCE_MS = 300;

const SEND_COLORS = ['#fe8019', '#d65d0e', '#fb4934', '#fabd2f', '#d3869b', '#b16286', '#e78a4e', '#cc241d', '#a89984', '#7c6f64'];
const RECEIVE_COLORS = ['#b8bb26', '#8ec07c', '#83a598', '#458588', '#689d6a', '#98971a', '#a9b665', '#7daea3', '#d8a657', '#928374'];

const charts = { send: null, receive: null };

function destroyCharts() {
  Object.keys(charts).forEach((key) => {
    if (charts[key]) {
      charts[key].destroy();
      charts[key] = null;
    }
  });
}

function filteredTransactions() {
  const search = normalizeName(txFilters.search);
  const category = normalizeName(txFilters.category);

  return store.transactions
    .filter((transaction) => {
      if (txFilters.type !== 'all' && transaction.type !== txFilters.type) return false;
      if (txFilters.from && transaction.date < txFilters.from) return false;
      if (txFilters.to && transaction.date > txFilters.to) return false;
      if (category && !normalizeName(transaction.category).includes(category)) return false;
      if (search && !normalizeName(transaction.from).includes(search) && !normalizeName(transaction.to).includes(search)) {
        return false;
      }
      return true;
    })
    .sort(sortByDateDesc);
}

/* Totals per category for one transaction type, largest first, capped at `limit`. */
function categoryTotals(transactions, type, limit = 10) {
  const totals = new Map();

  transactions
    .filter((transaction) => transaction.type === type)
    .forEach((transaction) => {
      const key = transaction.category || 'Uncategorised';
      totals.set(key, round2((totals.get(key) || 0) + transaction.amount));
    });

  return [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

function renderTransactions(view) {
  destroyCharts();

  view.innerHTML = `
    <div class="page">
      <div class="page-head">
        <h1 class="page-title">Transactions</h1>
      </div>
      <div class="filters">
        <div class="field filters__search">
          <input class="input" data-f-search placeholder="Search by sender or recipient" autocomplete="off" value="${escapeHtml(txFilters.search)}" />
        </div>
        <div class="field"><div data-f-type></div></div>
        <div class="field filters__range"><div data-f-range></div></div>
        <div class="field filters__cat">
          <label class="field__label" for="f-cat">Category</label>
          <div class="ac">
            <input class="input" id="f-cat" data-f-cat placeholder="Category" autocomplete="off" value="${escapeHtml(txFilters.category)}" />
          </div>
        </div>
        <div class="field"><button class="btn btn-ghost" type="button" data-clear>Clear</button></div>
      </div>
      <div class="overview" id="tx-overview"></div>
      <div class="card">
        <div class="card-head">
          <span class="card-head__meta" id="tx-count"></span>
          <button class="btn btn-primary" type="button" data-new-tx>New transaction</button>
        </div>
        <div id="tx-table"></div>
      </div>
    </div>`;

  const searchInput = view.querySelector('[data-f-search]');
  const categoryInput = view.querySelector('[data-f-cat]');
  let searchFilterTimeout;
  let categoryFilterTimeout;

  const typeSegmented = createSegmented(
    [
      { value: 'all', label: 'All' },
      { value: 'send', label: 'Send' },
      { value: 'receive', label: 'Receive' },
    ],
    txFilters.type,
    (value) => {
      txFilters.type = value;
      refresh();
    }
  );
  view.querySelector('[data-f-type]').appendChild(typeSegmented);

  const rangePicker = createDateRangePicker({
    from: txFilters.from,
    to: txFilters.to,
    onChange: ({ from, to }) => {
      txFilters.from = from;
      txFilters.to = to;
      refresh();
    },
  });
  view.querySelector('[data-f-range]').appendChild(rangePicker);

  searchInput.addEventListener('input', () => {
    clearTimeout(searchFilterTimeout);
    searchFilterTimeout = setTimeout(() => {
      txFilters.search = searchInput.value;
      refresh();
    }, FILTER_DEBOUNCE_MS);
  });

  function applyCategoryFilter() {
    clearTimeout(categoryFilterTimeout);
    txFilters.category = categoryInput.value;
    refresh();
  }

  categoryInput.addEventListener('input', () => {
    clearTimeout(categoryFilterTimeout);
    categoryFilterTimeout = setTimeout(applyCategoryFilter, FILTER_DEBOUNCE_MS);
  });
  categoryInput.addEventListener('change', () => {
    applyCategoryFilter();
    categoryInput.blur();
  });

  attachAutocomplete(categoryInput, allCategories);

  view.querySelector('[data-clear]').addEventListener('click', () => {
    clearTimeout(searchFilterTimeout);
    clearTimeout(categoryFilterTimeout);
    txFilters.search = '';
    txFilters.type = 'all';
    txFilters.from = '';
    txFilters.to = '';
    txFilters.category = '';

    searchInput.value = '';
    categoryInput.value = '';
    typeSegmented.setValue('all');
    rangePicker.setValue({ from: '', to: '' });
    refresh();
  });

  view.querySelector('[data-new-tx]').addEventListener('click', () => openTransactionModal(null, view));

  function refresh() {
    renderMetrics(view);
    renderTransactionTable(view);
  }

  refresh();
}

function renderMetrics(view) {
  const transactions = filteredTransactions();
  const inflow = round2(transactions.filter((t) => t.type === 'receive').reduce((sum, t) => sum + t.amount, 0));
  const outflow = round2(transactions.filter((t) => t.type === 'send').reduce((sum, t) => sum + t.amount, 0));

  const showSend = txFilters.type !== 'receive';
  const showReceive = txFilters.type !== 'send';
  const sendEntries = showSend ? categoryTotals(transactions, 'send') : [];
  const receiveEntries = showReceive ? categoryTotals(transactions, 'receive') : [];

  const slot = (type, title, entries) => `
    <div class="chart-slot">
      <span class="chart-slot__label">${title}</span>
      <div class="chart-body">
        ${entries.length ? `<canvas data-chart="${type}"></canvas>` : '<div class="chart-empty">No data in this range</div>'}
      </div>
    </div>`;

  const slots = [
    showSend ? slot('send', 'Spending by category', sendEntries) : '',
    showReceive ? slot('receive', 'Income by category', receiveEntries) : '',
  ].filter(Boolean);

  view.querySelector('#tx-overview').innerHTML = `
    <div class="metric">
      <span class="metric__label">Cash inflow</span>
      <span class="metric__value text-green">${formatMoney(inflow)}</span>
    </div>
    <div class="metric">
      <span class="metric__label">Cash outflow</span>
      <span class="metric__value text-red">${formatMoney(outflow)}</span>
    </div>
    <div class="card chart-card">
      <div class="chart-slots${slots.length === 1 ? ' chart-slots--single' : ''}">${slots.join('')}</div>
    </div>`;

  destroyCharts();

  // Two charts put their legends on opposite ends; a lone chart keeps its legend on the right.
  const singleChart = slots.length === 1;

  if (sendEntries.length) {
    charts.send = buildCategoryChart(
      view.querySelector('[data-chart="send"]'),
      sendEntries,
      SEND_COLORS,
      singleChart ? 'right' : 'left'
    );
  }
  if (receiveEntries.length) {
    charts.receive = buildCategoryChart(view.querySelector('[data-chart="receive"]'), receiveEntries, RECEIVE_COLORS, 'right');
  }
}

function buildCategoryChart(canvas, entries, colors, legendPosition) {
  return new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels: entries.map(([label]) => label),
      datasets: [
        {
          data: entries.map(([, value]) => value),
          backgroundColor: entries.map((_, index) => colors[index % colors.length]),
          borderColor: '#282828',
          borderWidth: 2,
          hoverOffset: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: {
          position: legendPosition,
          maxWidth: 170,
          labels: {
            color: '#bdae93',
            usePointStyle: true,
            pointStyle: 'circle',
            boxWidth: 8,
            boxHeight: 8,
            padding: 9,
            font: { family: 'Inter', size: 11.5 },
          },
        },
        tooltip: {
          backgroundColor: '#3c3836',
          borderColor: '#504945',
          borderWidth: 1,
          titleColor: '#ebdbb2',
          bodyColor: '#ebdbb2',
          padding: 10,
          cornerRadius: 8,
          callbacks: { label: (context) => ` ${context.label}: ${formatMoney(context.parsed)}` },
        },
      },
    },
  });
}

function renderTransactionTable(view) {
  const transactions = filteredTransactions();
  const count = view.querySelector('#tx-count');
  const container = view.querySelector('#tx-table');

  count.textContent = transactions.length
    ? `${transactions.length} transaction${transactions.length === 1 ? '' : 's'}`
    : '';

  if (!transactions.length) {
    container.innerHTML = emptyState(store.transactions.length ? 'No transactions match these filters' : 'No transactions yet');
    return;
  }

  container.innerHTML = `
    <table class="table">
      <thead>
        <tr>
          <th>Date</th>
          <th>Type</th>
          <th>From</th>
          <th>To</th>
          <th>Category</th>
          <th class="num">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${transactions
          .map(
            (transaction) => `
          <tr tabindex="0" data-id="${escapeHtml(transaction.id)}">
            <td class="nowrap">${formatDate(transaction.date)}</td>
            <td><span class="pill pill--${transaction.type}">${transaction.type === 'send' ? 'Send' : 'Receive'}</span></td>
            <td>${escapeHtml(transaction.from)}</td>
            <td>${escapeHtml(transaction.to)}</td>
            <td>${transaction.category ? escapeHtml(transaction.category) : '<span class="text-muted">\u2014</span>'}</td>
            <td class="num nowrap ${transaction.type === 'send' ? 'text-red' : 'text-green'}">${formatSignedMoney(transaction.amount, transaction.type)}</td>
          </tr>`
          )
          .join('')}
      </tbody>
    </table>`;

  container.querySelectorAll('tbody tr').forEach((row) => {
    const open = () => openTransactionModal(row.dataset.id, view);
    row.addEventListener('click', open);
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open();
      }
    });
  });
}

function openTransactionModal(id, view) {
  const transaction = id ? getTransaction(id) : null;
  const isEdit = Boolean(transaction);
  let type = transaction?.type ?? 'send';

  openModal({
    title: isEdit ? 'Edit transaction' : 'New transaction',
    size: 'modal--lg',
    body: `
      <form class="form" id="tx-form" novalidate>
        <div class="form-error" hidden></div>
        <div class="form-row">
          <div class="field">
            <span class="field__label">Date</span>
            <div data-date-picker></div>
          </div>
          <div class="field">
            <label class="field__label" for="tx-amount">Amount</label>
            <input class="input" id="tx-amount" name="amount" type="number" step="0.01" min="0" placeholder="0.00"
              value="${transaction ? transaction.amount.toFixed(2) : ''}" />
          </div>
        </div>
        <div class="field">
          <label class="field__label">Type</label>
          <div data-type-toggle></div>
        </div>
        <div class="form-row">
          <div class="field">
            <label class="field__label" for="tx-from">From</label>
            <div class="ac"><input class="input" id="tx-from" name="from" autocomplete="off" value="${escapeHtml(transaction?.from ?? '')}" /></div>
            <span class="field__hint" data-from-hint></span>
          </div>
          <div class="field">
            <label class="field__label" for="tx-to">To</label>
            <div class="ac"><input class="input" id="tx-to" name="to" autocomplete="off" value="${escapeHtml(transaction?.to ?? '')}" /></div>
          </div>
        </div>
        <div class="form-row">
          <div class="field">
            <label class="field__label" for="tx-category">Category</label>
            <div class="ac"><input class="input" id="tx-category" name="category" autocomplete="off" value="${escapeHtml(transaction?.category ?? '')}" /></div>
          </div>
          <div class="field">
            <label class="field__label" for="tx-note">Note</label>
            <input class="input" id="tx-note" name="note" autocomplete="off" value="${escapeHtml(transaction?.note ?? '')}" />
          </div>
        </div>
      </form>`,
    footer: `
      ${isEdit ? '<button class="btn btn-danger btn--push" type="button" data-delete>Delete</button>' : ''}
      <button class="btn btn-ghost" type="button" data-cancel>Cancel</button>
      <button class="btn btn-primary" type="submit" form="tx-form">${isEdit ? 'Save' : 'Add'}</button>`,
    onMount(dialog, close) {
      const form = dialog.querySelector('#tx-form');
      const errorBox = dialog.querySelector('.form-error');

      const toggle = createSegmented(
        [
          { value: 'send', label: 'Send' },
          { value: 'receive', label: 'Receive' },
        ],
        type,
        (value) => {
          type = value;
        }
      );
      toggle.classList.add('segmented--block');
      dialog.querySelector('[data-type-toggle]').appendChild(toggle);

      attachAutocomplete(form.from, allPayees);
      attachAutocomplete(form.to, allPayees);
      attachAutocomplete(form.category, allCategories);

      const hint = dialog.querySelector('[data-from-hint]');

      const datePicker = createDatePicker({
        value: transaction?.date ?? todayISO(),
        onChange: clearError,
      });
      dialog.querySelector('[data-date-picker]').appendChild(datePicker);

      function fail(message) {
        errorBox.textContent = message;
        errorBox.hidden = false;
      }

      function clearError() {
        errorBox.hidden = true;
      }

      /* Shows what the From account can spend, so the limit is visible before submitting. */
      function updateHint() {
        const name = form.from.value.trim();
        const available = name ? availableBalance(name, id) : null;

        if (available === null) {
          hint.textContent = name ? 'External payee' : '';
          hint.classList.remove('field__hint--warn');
          return;
        }

        hint.textContent = `Available ${formatMoney(available)}`;
        hint.classList.toggle('field__hint--warn', available <= 0);
      }

      form.from.addEventListener('input', updateHint);
      form.from.addEventListener('change', updateHint);
      form.addEventListener('input', clearError);
      updateHint();

      form.addEventListener('submit', (event) => {
        event.preventDefault();

        const data = {
          date: datePicker.getValue() || todayISO(),
          type,
          from: form.from.value.trim(),
          to: form.to.value.trim(),
          category: form.category.value.trim(),
          amount: toAmount(form.amount.value),
          note: form.note.value.trim(),
        };

        const error = validateTransaction(data, id);
        if (error) {
          fail(error);
          updateHint();
          return;
        }

        if (isEdit) {
          updateTransaction(id, data);
          toast('Transaction updated');
        } else {
          addTransaction(data);
          toast('Transaction added');
        }

        close();
        renderMetrics(view);
        renderTransactionTable(view);
      });

      dialog.querySelector('[data-cancel]').addEventListener('click', close);

      dialog.querySelector('[data-delete]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Delete transaction?', message: 'This cannot be undone.' }))) return;

        deleteTransaction(id);
        close();
        renderMetrics(view);
        renderTransactionTable(view);
        toast('Transaction deleted');
      });
    },
  });
}
