'use strict';

const TRANSACTION_CSV_HEADERS = ['date', 'type', 'from', 'to', 'category', 'amount', 'note'];

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"' && cell === '') {
      quoted = true;
    } else if (character === ',') {
      row.push(cell);
      cell = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell);
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += character;
    }
  }

  if (quoted) throw new Error('The CSV contains an unclosed quoted field.');
  if (cell !== '' || row.length) {
    row.push(cell);
    if (row.some((value) => value !== '')) rows.push(row);
  }
  return rows;
}

function exportTransactionsCsv(from, to) {
  const transactions = store.transactions
    .filter((transaction) => (!from || transaction.date >= from) && (!to || transaction.date <= to))
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt).localeCompare(String(b.createdAt)));
  const lines = [TRANSACTION_CSV_HEADERS.join(',')];

  transactions.forEach((transaction) => {
    lines.push(
      [transaction.date, transaction.type, transaction.from, transaction.to, transaction.category, transaction.amount, transaction.note]
        .map(csvCell)
        .join(',')
    );
  });

  const blob = new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `finapp-transactions-${from || 'all'}-to-${to || 'all'}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return transactions.length;
}

function parseTransactionCsv(text) {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  if (!rows.length) throw new Error('The CSV file is empty.');

  const headers = rows[0].map((header) => header.trim().toLowerCase());
  const indexes = Object.fromEntries(TRANSACTION_CSV_HEADERS.map((header) => [header, headers.indexOf(header)]));
  const missing = TRANSACTION_CSV_HEADERS.filter((header) => indexes[header] === -1);
  if (missing.length) throw new Error(`Missing CSV column${missing.length === 1 ? '' : 's'}: ${missing.join(', ')}.`);
  if (headers.length !== new Set(headers).size) throw new Error('The CSV contains duplicate column names.');

  return rows.slice(1).map((values, index) => {
    const line = index + 2;
    const get = (header) => String(values[indexes[header]] ?? '').trim();
    const date = get('date');
    const parsedDate = fromISODate(date);
    if (!parsedDate || toISODate(parsedDate) !== date) throw new Error(`Invalid date on CSV row ${line}. Use YYYY-MM-DD.`);

    const type = get('type').toLowerCase();
    if (type !== 'send' && type !== 'receive') throw new Error(`Invalid type on CSV row ${line}. Use send or receive.`);

    const from = get('from');
    const to = get('to');
    if (!from || !to || normalizeName(from) === normalizeName(to)) {
      throw new Error(`Invalid From/To values on CSV row ${line}.`);
    }

    const amount = toAmount(get('amount'));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error(`Invalid amount on CSV row ${line}.`);

    return { date, type, from, to, category: get('category'), amount, note: get('note') };
  });
}

function importTransactionsCsv(text) {
  const transactions = parseTransactionCsv(text);
  transactions.forEach((data) => {
    store.transactions.push(normalizeTransaction({ ...data, id: uid(), createdAt: new Date().toISOString() }));
  });

  store.accounts.forEach((account) => {
    const result = reconcileAccount(account.id);
    if (result) account.balance = result.expected;
  });
  saveStore();
  return transactions.length;
}

function renderTransfer(view) {
  view.innerHTML = `
    <div class="page">
      <div class="page-head"><h1 class="page-title">Import / Export</h1></div>
      <div class="transfer-grid">
        <section class="card transfer-card">
          <div class="transfer-card__body">
            <h2 class="transfer-title">Export transactions</h2>
            <p class="text-muted">Choose a date range, then download matching transactions as a CSV file.</p>
            <div class="field transfer-range">
              <span class="field__label">Date range</span>
              <div data-export-range></div>
            </div>
            <button class="btn btn-primary" type="button" data-export>Export CSV</button>
            <p class="transfer-help" data-export-status aria-live="polite"></p>
          </div>
        </section>
        <section class="card transfer-card">
          <div class="transfer-card__body">
            <h2 class="transfer-title">Import transactions</h2>
            <p class="text-muted">Import a FinApp transactions CSV. Existing transactions are kept; imported rows are added and account balances reconciled.</p>
            <div class="field transfer-file-field">
              <span class="field__label">CSV file</span>
              <input class="transfer-file-input" id="import-file" type="file" accept=".csv,text/csv" data-import-file />
              <label class="btn btn-ghost transfer-file-button" for="import-file">Choose CSV file</label>
            </div>
            <button class="btn btn-primary" type="button" data-import disabled>Import CSV</button>
            <p class="transfer-help" data-import-status aria-live="polite">No file selected.</p>
          </div>
        </section>
      </div>
    </div>`;

  let range = { from: '', to: '' };
  const picker = createDateRangePicker({
    ...range,
    onChange: (value) => {
      range = value;
      view.querySelector('[data-export-status]').textContent = '';
    },
  });
  view.querySelector('[data-export-range]').appendChild(picker);

  view.querySelector('[data-export]').addEventListener('click', () => {
    if ((range.from && !fromISODate(range.from)) || (range.to && !fromISODate(range.to))) {
      view.querySelector('[data-export-status]').textContent = 'Select valid start and end dates.';
      return;
    }
    if (range.from && range.to && range.from > range.to) {
      view.querySelector('[data-export-status]').textContent = 'Start date must be on or before end date.';
      return;
    }
    const count = exportTransactionsCsv(range.from, range.to);
    view.querySelector('[data-export-status]').textContent = `${count} transaction${count === 1 ? '' : 's'} exported.`;
  });

  const fileInput = view.querySelector('[data-import-file]');
  const importButton = view.querySelector('[data-import]');
  fileInput.addEventListener('change', () => {
    importButton.disabled = !fileInput.files.length;
    view.querySelector('[data-import-status]').textContent = fileInput.files.length
      ? fileInput.files[0].name
      : 'No file selected.';
  });
  importButton.addEventListener('click', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    importButton.disabled = true;
    const status = view.querySelector('[data-import-status]');
    try {
      const count = importTransactionsCsv(await file.text());
      status.textContent = `${count} transaction${count === 1 ? '' : 's'} imported. Account balances reconciled.`;
      fileInput.value = '';
      importButton.disabled = true;
    } catch (error) {
      status.textContent = error.message || 'Could not read the CSV file.';
    } finally {
      importButton.disabled = !fileInput.files.length;
    }
  });
}
