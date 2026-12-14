'use strict';

/* Change these two values to switch currency. */
const CURRENCY = { locale: 'en-IN', code: 'INR' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const moneyFormatter = new Intl.NumberFormat(CURRENCY.locale, {
  style: 'currency',
  currency: CURRENCY.code,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const nameCollator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

function round2(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function formatMoney(value) {
  return moneyFormatter.format(round2(value));
}

function formatSignedMoney(value, type) {
  return (type === 'send' ? '\u2212' : '+') + formatMoney(Math.abs(round2(value)));
}

function toAmount(value) {
  const n = Number(String(value ?? '').trim());
  return Number.isFinite(n) ? round2(n) : NaN;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toISODate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function todayISO() {
  return toISODate(new Date());
}

function monthStartISO() {
  const now = new Date();
  return toISODate(new Date(now.getFullYear(), now.getMonth(), 1));
}

/* Month keys are 'YYYY-MM' strings. */
function currentMonthKey() {
  return todayISO().slice(0, 7);
}

function parseMonthKey(monthKey) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey ?? ''));
  if (!match) return null;
  const month = Number(match[2]) - 1;
  if (month < 0 || month > 11) return null;
  return { year: Number(match[1]), month };
}

function monthKeyOf(year, month) {
  const date = new Date(year, month, 1);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

function shiftMonthKey(monthKey, delta) {
  const parsed = parseMonthKey(monthKey) || parseMonthKey(currentMonthKey());
  return monthKeyOf(parsed.year, parsed.month + delta);
}

function monthRange(monthKey) {
  const parsed = parseMonthKey(monthKey) || parseMonthKey(currentMonthKey());
  return {
    start: toISODate(new Date(parsed.year, parsed.month, 1)),
    end: toISODate(new Date(parsed.year, parsed.month + 1, 0)),
  };
}

function monthTitle(monthKey) {
  const parsed = parseMonthKey(monthKey) || parseMonthKey(currentMonthKey());
  return `${MONTHS_LONG[parsed.month]} ${parsed.year}`;
}

function monthShortTitle(monthKey) {
  const parsed = parseMonthKey(monthKey) || parseMonthKey(currentMonthKey());
  return `${MONTHS[parsed.month]} ${parsed.year}`;
}

function fromISODate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function formatDate(iso) {
  const date = fromISODate(iso);
  if (!date) return '\u2014';
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

function formatDayMonth(iso) {
  const date = fromISODate(iso);
  if (!date) return '\u2014';
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

function uid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function normalizeName(value) {
  return String(value ?? '').trim().toLowerCase();
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function compareNames(a, b) {
  return nameCollator.compare(a, b);
}

function sortByDateDesc(a, b) {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
}
