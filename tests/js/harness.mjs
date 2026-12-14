import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

/* Loads the browser-only scripts into an isolated VM so frontend helpers can be tested in Node. */
const SOURCES = ['utils.js', 'charts.js', 'store.js', 'transactions.js'];
const EXPORTS = [
  'currentMonthKey',
  'parseMonthKey',
  'shiftMonthKey',
  'monthRange',
  'monthTitle',
  'monthShortTitle',
  'lastSixMonths',
  'accountMonthActivity',
  'filterAccountTransactions',
  'endpointName',
  'store',
];

export function loadApp() {
  const root = new URL('../../js/', import.meta.url);
  const source = SOURCES.map((name) => readFileSync(new URL(name, root), 'utf8')).join('\n;\n');
  const context = createContext({ console });
  runInContext(`${source}\n;globalThis.__finapp = { ${EXPORTS.join(', ')} };\n`, context);
  return context.__finapp;
}
