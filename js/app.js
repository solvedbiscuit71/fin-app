'use strict';

function currentRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'accounts' && parts[1]) return { page: 'account', accountId: decodeURIComponent(parts[1]) };
  if (parts[0] === 'accounts') return { page: 'accounts' };
  return { page: 'dashboard' };
}

function renderDashboard(view) {
  const month = todayISO().slice(0, 7);
  const monthTransactions = store.transactions.filter((item) => item.date.startsWith(month));
  const isExternalIncome = (item) => item.type === 'receive' && !item.fromAccountId && item.toAccountId;
  const isExternalSpending = (item) => item.type === 'send' && item.fromAccountId && !item.toAccountId;
  const income = monthTransactions.filter(isExternalIncome).reduce((sum, item) => sum + item.amountCents, 0);
  const spending = monthTransactions.filter(isExternalSpending).reduce((sum, item) => sum + item.amountCents, 0);
  const netFlow = income - spending;
  const monthlyFlow = lastSixMonths().map((period) => {
    const transactions = store.transactions.filter((item) => item.date.startsWith(period.monthKey));
    return {
      label: period.label,
      incomeCents: transactions.filter(isExternalIncome).reduce((sum, item) => sum + item.amountCents, 0),
      spendingCents: transactions.filter(isExternalSpending).reduce((sum, item) => sum + item.amountCents, 0),
    };
  });
  const categorySpending = new Map();
  monthTransactions.filter(isExternalSpending).forEach((item) => {
    const category = item.category || 'Uncategorized';
    categorySpending.set(category, (categorySpending.get(category) || 0) + item.amountCents);
  });
  const balance = store.accounts.filter((account) => !account.archived).reduce((sum, account) => sum + getAccountBalanceCents(account.id), 0);
  const accounts = [...store.accounts].filter((account) => !account.archived).sort((a, b) => compareNames(a.name, b.name));
  const recent = [...store.transactions].sort(sortByDateDesc).slice(0, 8);

  view.innerHTML = `
    <div class="page">
      <header class="page-head"><div><h1 class="page-title">Dashboard</h1></div><a class="btn btn-primary" href="#/accounts">View accounts</a></header>
      <section class="summary-grid summary-grid--dashboard" aria-label="Financial summary">
        <div class="summary"><span class="summary__label">Total balance</span><strong class="summary__value">${formatMoney(balance / 100)}</strong></div>
        <div class="summary"><span class="summary__label">Income this month</span><strong class="summary__value text-green">${formatMoney(income / 100)}</strong></div>
        <div class="summary"><span class="summary__label">Spending this month</span><strong class="summary__value text-red">${formatMoney(spending / 100)}</strong></div>
        <div class="summary"><span class="summary__label">Net flow this month</span><strong class="summary__value ${netFlow < 0 ? 'text-red' : 'text-green'}">${formatMoney(netFlow / 100)}</strong></div>
      </section>
      <section class="analytics-grid" aria-label="Cash flow analytics">
        <article class="chart-panel"><div class="section-head"><h2>Monthly cash flow</h2><span class="text-muted">Last 6 months</span></div><div class="chart-legend"><span><i class="chart-legend__swatch chart-legend__swatch--income"></i>Income</span><span><i class="chart-legend__swatch chart-legend__swatch--spending"></i>Spending</span></div>${renderCashFlowChart(monthlyFlow)}</article>
        <article class="chart-panel"><div class="section-head"><h2>Top spending categories</h2><span class="text-muted">This month</span></div>${renderRankedChart([...categorySpending].map(([label, amountCents]) => ({ label, amountCents })), 'Top spending categories this month', 'Top five categories for external outgoing transactions.')}</article>
      </section>
      <section class="dashboard-section">
        <div class="section-head"><h2>Accounts</h2><a class="text-link" href="#/accounts">All accounts <span aria-hidden="true">→</span></a></div>
        ${accounts.length ? `<div class="account-grid">${accounts.map((account) => `
          <a class="account-tile" href="#/accounts/${encodeURIComponent(account.id)}">
            <span class="account-tile__name">${escapeHtml(account.name)}</span>
            <span class="account-tile__number">${escapeHtml(account.number || 'Account')}</span>
            <strong class="account-tile__balance">${formatMoney(accountBalance(account.id))}</strong>
          </a>`).join('')}</div>` : emptyState('No accounts')}
      </section>
      <section class="dashboard-section">
        <div class="section-head"><h2>Recent transactions</h2><span class="text-muted">${recent.length}</span></div>
        ${recent.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Sender</th><th>Receiver</th><th>Category</th><th>Note</th><th class="num">Amount</th></tr></thead><tbody>${recent.map((item) => `
          <tr><td class="nowrap">${formatDate(item.date)}</td><td>${escapeHtml(endpointName(item, 'from') || '—')}</td><td>${escapeHtml(endpointName(item, 'to') || '—')}</td><td>${escapeHtml(item.category || '—')}</td><td class="transaction-note">${escapeHtml(item.note || '—')}</td><td class="num nowrap ${item.type === 'receive' ? 'text-green' : 'text-red'}">${item.type === 'receive' ? '+' : '−'}${formatMoney(item.amountCents / 100)}</td></tr>`).join('')}</tbody></table></div>` : emptyState('No transactions')}
      </section>
    </div>`;
}

function render() {
  const route = currentRoute();
  document.querySelectorAll('.nav-item').forEach((item) => {
    item.classList.toggle('is-active', item.dataset.route === (route.page === 'account' ? 'accounts' : route.page));
  });
  const view = document.getElementById('view');
  view.scrollTop = 0;
  if (route.page === 'accounts') renderAccounts(view);
  else if (route.page === 'account') renderAccountTransactions(view, route.accountId);
  else renderDashboard(view);
}

if (!location.hash || location.hash === '#/') history.replaceState(null, '', '#/dashboard');
window.addEventListener('hashchange', render);
loadStore().then(render).catch(() => {
  document.getElementById('view').innerHTML = `<main class="page">${emptyState('Saved data could not be loaded.')}</main>`;
});
