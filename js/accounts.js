'use strict';

function renderAccounts(view) {
  const active = [...store.accounts].filter((account) => !account.archived).sort((a, b) => compareNames(a.name, b.name));
  const archived = [...store.accounts].filter((account) => account.archived).sort((a, b) => compareNames(a.name, b.name));
  const total = active.reduce((sum, account) => sum + getAccountBalanceCents(account.id), 0);
  view.innerHTML = `
    <div class="page">
      <header class="page-head"><div><h1 class="page-title">Accounts</h1></div><button class="btn btn-primary" type="button" data-new-account>New account</button></header>
      <section class="summary-grid summary-grid--compact"><div class="summary"><span class="summary__label">Total balance</span><strong class="summary__value">${formatMoney(total / 100)}</strong></div><div class="summary"><span class="summary__label">Active accounts</span><strong class="summary__value">${active.length}</strong></div></section>
      <section class="dashboard-section"><div class="section-head"><h2>Active</h2><span class="text-muted">${active.length}</span></div>${active.length ? accountRows(active) : emptyState('No accounts')}</section>
      ${archived.length ? `<section class="dashboard-section"><div class="section-head"><h2>Archived</h2><span class="text-muted">${archived.length}</span></div>${accountRows(archived)}</section>` : ''}
    </div>`;
  view.querySelector('[data-new-account]').addEventListener('click', () => openAccountModal(null));
  const handleAccountContext = (event) => {
    const row = event.target.closest('.account-row[data-account-id]');
    if (!row || !view.contains(row)) return;
    const account = getAccount(row.dataset.accountId);
    if (account) showContextMenu(event, accountContextItems(account));
  };
  view.querySelectorAll('.account-list').forEach((list) => {
    list.addEventListener('contextmenu', handleAccountContext);
    list.addEventListener('keydown', (event) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) handleAccountContext(event);
    });
  });
}

function accountRows(accounts) {
  return `<div class="account-list">${accounts.map((account) => `
    <a class="account-row" href="#/accounts/${encodeURIComponent(account.id)}" data-account-id="${escapeHtml(account.id)}">
      <span class="account-row__main">
        <span class="account-row__title">${escapeHtml(account.name)}</span>
        <span class="account-row__meta">${escapeHtml(account.number || (account.archived ? 'Archived' : 'Account'))}</span>
      </span>
      <span class="account-row__balance">${formatMoney(accountBalance(account.id))}</span>
    </a>`).join('')}</div>`;
}

function accountContextItems(account) {
  return [
    { label: 'Edit', action: () => openAccountModal(account.id) },
    { label: account.archived ? 'Restore' : 'Archive', danger: !account.archived, action: () => updateAccountArchive(account.id) },
  ];
}

async function updateAccountArchive(id, closeModal = () => {}) {
  const account = getAccount(id);
  if (!account) return;
  const archived = !account.archived;
  const confirmed = await confirmDialog({ title: `${archived ? 'Archive' : 'Restore'} ${account.name}?`, message: archived ? 'The account will remain available in its history.' : 'The account will appear in active accounts.', confirmLabel: archived ? 'Archive' : 'Restore', danger: archived });
  if (!confirmed) return;
  try {
    await setAccountArchived(id, archived);
    closeModal();
    render();
    toast(archived ? 'Account archived' : 'Account restored');
  } catch (failure) { toast(failure.message || 'Could not update account.', 'error'); }
}

function openAccountModal(id) {
  const account = id ? getAccount(id) : null;
  if (id && !account) return;
  const editing = Boolean(account);
  openModal({
    title: editing ? 'Edit account' : 'New account',
    body: `<form class="form" id="account-form" novalidate>
      <div class="form-error" hidden></div>
      <label class="field"><span class="field__label">Name</span><input class="input" name="name" autocomplete="off" required value="${escapeHtml(account?.name || '')}"></label>
      <label class="field"><span class="field__label">Account number</span><input class="input" name="number" autocomplete="off" value="${escapeHtml(account?.number || '')}"></label>
      <label class="field"><span class="field__label">Opening balance</span><input class="input" name="openingBalance" type="number" step="0.01" value="${editing ? (account.openingBalanceCents / 100).toFixed(2) : '0'}"></label>
      ${editing ? `<div class="account-balance-line"><span>Balance</span><strong>${formatMoney(accountBalance(account.id))}</strong></div>` : ''}
    </form>`,
    footer: `${editing ? `<button class="btn btn-quiet btn--push" type="button" data-archive>${account.archived ? 'Restore' : 'Archive'}</button>` : ''}<button class="btn btn-quiet" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="submit" form="account-form">${editing ? 'Save' : 'Create account'}</button>`,
    onMount(dialog, close) {
      const form = dialog.querySelector('#account-form');
      const error = dialog.querySelector('.form-error');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const name = form.elements.namedItem('name').value.trim();
        const number = form.elements.namedItem('number').value.trim();
        const openingBalance = form.elements.namedItem('openingBalance').value;
        if (!name) { error.textContent = 'Name is required.'; error.hidden = false; return; }
        const duplicate = findAccountByName(name);
        if (duplicate && duplicate.id !== id) { error.textContent = 'An account with this name already exists.'; error.hidden = false; return; }
        try {
          if (editing) await updateAccount(id, { name, number, openingBalance });
          else await createAccount({ name, number, openingBalance });
          close();
          render();
          toast(editing ? 'Account updated' : 'Account created');
        } catch (failure) { error.textContent = failure.message || 'Could not save account.'; error.hidden = false; }
      });
      dialog.querySelector('[data-cancel]').addEventListener('click', close);
      dialog.querySelector('[data-archive]')?.addEventListener('click', () => updateAccountArchive(id, close));
    },
  });
}
