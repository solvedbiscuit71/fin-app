'use strict';

const routes = {
  accounts: renderAccounts,
  transactions: renderTransactions,
  transfer: renderTransfer,
};

function currentRoute() {
  const name = location.hash.replace(/^#\/?/, '');
  return Object.prototype.hasOwnProperty.call(routes, name) ? name : 'accounts';
}

function render() {
  const route = currentRoute();

  document.querySelectorAll('.nav-item').forEach((item) => {
    item.classList.toggle('is-active', item.dataset.route === route);
  });

  destroyCharts();

  const view = document.getElementById('view');
  view.innerHTML = '';
  view.scrollTop = 0;
  routes[route](view);
}

if (!location.hash) history.replaceState(null, '', '#/accounts');

window.addEventListener('hashchange', render);

loadStore().then(render);
