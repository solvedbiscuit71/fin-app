'use strict';

function renderAccounts(view) {
  view.innerHTML = `
    <div class="page">
      <div class="page-head">
        <h1 class="page-title">Accounts</h1>
        <div class="page-actions">
          <button class="btn btn-ghost" type="button" data-reconcile>Reconcile</button>
          <button class="btn btn-primary" type="button" data-new-account>Create account</button>
        </div>
      </div>
      <div id="accounts-body"></div>
    </div>`;

  view.querySelector('[data-new-account]').addEventListener('click', () => openAccountModal(null, view));
  view.querySelector('[data-reconcile]').addEventListener('click', () => openReconcileModal(view));

  renderAccountList(view);
}

function renderAccountList(view) {
  const body = view.querySelector('#accounts-body');

  if (!store.accounts.length) {
    body.innerHTML = emptyState('No accounts yet');
    return;
  }

  const accounts = [...store.accounts].sort((a, b) => compareNames(a.name, b.name));

  body.innerHTML = `
    <div class="card">
      <table class="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Account No</th>
            <th class="num">Balance</th>
          </tr>
        </thead>
        <tbody>
          ${accounts
            .map(
              (account) => `
            <tr tabindex="0" data-id="${escapeHtml(account.id)}">
              <td class="account-name">${escapeHtml(account.name)}</td>
              <td class="text-muted">${account.number ? escapeHtml(account.number) : '\u2014'}</td>
              <td class="num nowrap">${formatMoney(account.balance)}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>`;

  body.querySelectorAll('tbody tr').forEach((row) => {
    const open = () => openAccountModal(row.dataset.id, view);
    row.addEventListener('click', open);
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open();
      }
    });
  });
}

function openAccountModal(id, view) {
  const account = id ? getAccount(id) : null;
  const isEdit = Boolean(account);

  openModal({
    title: isEdit ? 'Edit account' : 'Create account',
    body: `
      <form class="form" id="account-form" novalidate>
        <div class="form-error" hidden></div>
        <div class="field">
          <label class="field__label" for="account-name">Name</label>
          <input class="input" id="account-name" name="name" autocomplete="off" value="${escapeHtml(account?.name ?? '')}" />
        </div>
        <div class="field">
          <label class="field__label" for="account-number">Account No</label>
          <input class="input" id="account-number" name="number" autocomplete="off" value="${escapeHtml(account?.number ?? '')}" />
        </div>
        ${isEdit ? `<div class="text-muted">Balance ${formatMoney(account.balance)}</div>` : ''}
      </form>`,
    footer: `
      ${isEdit ? '<button class="btn btn-danger btn--push" type="button" data-delete>Delete</button>' : ''}
      <button class="btn btn-ghost" type="button" data-cancel>Cancel</button>
      <button class="btn btn-primary" type="submit" form="account-form">${isEdit ? 'Save' : 'Create'}</button>`,
    onMount(dialog, close) {
      const form = dialog.querySelector('#account-form');
      const errorBox = dialog.querySelector('.form-error');

      function fail(message) {
        errorBox.textContent = message;
        errorBox.hidden = false;
      }

      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const name = form.name.value.trim();
        const number = form.number.value.trim();

        if (!name) return fail('Name is required.');

        const clash = findAccountByName(name);
        if (clash && clash.id !== id) return fail('An account with this name already exists.');

        if (isEdit) {
          updateAccount(id, { name, number });
          toast('Account updated');
        } else {
          createAccount({ name, number });
          toast('Account created');
        }

        close();
        renderAccountList(view);
      });

      dialog.querySelector('[data-cancel]').addEventListener('click', close);

      dialog.querySelector('[data-delete]')?.addEventListener('click', async () => {
        const used = accountTransactionCount(account.name);
        const message = used
          ? `${used} transaction${used === 1 ? '' : 's'} reference this account. They will be kept.`
          : 'This account will be removed.';

        if (!(await confirmDialog({ title: `Delete ${account.name}?`, message }))) return;

        deleteAccount(id);
        close();
        renderAccountList(view);
        toast('Account deleted');
      });
    },
  });
}

function openReconcileModal(view) {
  const results = store.accounts.map((account) => reconcileAccount(account.id)).filter(Boolean);
  const mismatched = results.filter((result) => result.difference !== 0);

  if (!mismatched.length) {
    toast(results.length ? 'All accounts reconciled' : 'No accounts to reconcile');
    return;
  }

  const rows = (list) =>
    list
      .map(
        (result) => `
      <tr>
        <td>${escapeHtml(result.account.name)}</td>
        <td class="num">${formatMoney(result.actual)}</td>
        <td class="num">${formatMoney(result.expected)}</td>
        <td class="num ${result.difference > 0 ? 'text-green' : 'text-red'}">${formatMoney(result.difference)}</td>
        <td class="num"><button class="btn btn-ghost" type="button" data-fix="${escapeHtml(result.account.id)}">Fix</button></td>
      </tr>`
      )
      .join('');

  openModal({
    title: 'Reconcile',
    size: 'modal--lg',
    body: `
      <table class="table table--compact">
        <thead>
          <tr>
            <th>Account</th>
            <th class="num">Balance</th>
            <th class="num">Expected</th>
            <th class="num">Difference</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${rows(mismatched)}</tbody>
      </table>`,
    footer: `
      <button class="btn btn-ghost btn--push" type="button" data-fix-all>Fix all</button>
      <button class="btn btn-primary" type="button" data-done>Done</button>`,
    onMount(dialog, close) {
      function fix(ids) {
        ids.forEach((accountId) => {
          const result = reconcileAccount(accountId);
          const account = getAccount(accountId);
          if (result && account) account.balance = result.expected;
        });
        saveStore();
        renderAccountList(view);
        close();
        toast('Balances updated');
      }

      dialog.querySelectorAll('[data-fix]').forEach((button) => {
        button.addEventListener('click', () => fix([button.dataset.fix]));
      });

      dialog.querySelector('[data-fix-all]').addEventListener('click', () => fix(mismatched.map((result) => result.account.id)));
      dialog.querySelector('[data-done]').addEventListener('click', close);
    },
  });
}
