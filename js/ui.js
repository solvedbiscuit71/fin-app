'use strict';

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

function toast(message, type = 'info') {
  const root = document.getElementById('toast-root');
  const element = document.createElement('div');
  element.className = 'toast' + (type === 'error' ? ' toast--error' : '');
  element.textContent = message;
  root.appendChild(element);

  setTimeout(() => {
    element.style.transition = 'opacity 0.2s ease';
    element.style.opacity = '0';
    setTimeout(() => element.remove(), 220);
  }, 2600);
}

function openModal({ title, body = '', footer = '', size = '', onMount }) {
  const previouslyFocused = document.activeElement;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal ${size}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="modal-head">
        <h2 class="modal-title">${escapeHtml(title)}</h2>
        <button class="icon-btn" type="button" data-modal-close aria-label="Close">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>`;

  const dialog = overlay.querySelector('.modal');

  function close() {
    document.removeEventListener('keydown', onKeydown, true);
    overlay.remove();
    if (previouslyFocused && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
  }

  function onKeydown(event) {
    if (event.key === 'Escape') {
      // An open nested popup (date picker, range panel) consumes Escape first.
      if (dialog.querySelector('.dp__panel:not([hidden]), .range__panel:not([hidden])')) return;
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;

    const focusable = [...dialog.querySelectorAll(FOCUSABLE)].filter((element) => element.offsetParent !== null);
    if (!focusable.length) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  overlay.addEventListener('mousedown', (event) => {
    if (event.target === overlay) close();
  });
  overlay.querySelector('[data-modal-close]').addEventListener('click', close);
  document.addEventListener('keydown', onKeydown, true);

  document.getElementById('modal-root').appendChild(overlay);

  const firstField = dialog.querySelector('input, select, textarea');
  (firstField || dialog.querySelector(FOCUSABLE))?.focus();

  if (typeof onMount === 'function') onMount(dialog, close);

  return { element: dialog, close };
}

function confirmDialog({ title, message, confirmLabel = 'Delete', danger = true }) {
  return new Promise((resolve) => {
    let settled = false;
    let escapeListener = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (escapeListener) document.removeEventListener('keydown', escapeListener, true);
      resolve(value);
    };
    const modal = openModal({
      title,
      body: `<p class="confirm-text">${escapeHtml(message)}</p>`,
      footer: `<button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button" data-confirm>${escapeHtml(confirmLabel)}</button>`,
      onMount(dialog, close) {
        dialog.querySelector('[data-cancel]').addEventListener('click', () => { finish(false); close(); });
        dialog.querySelector('[data-confirm]').addEventListener('click', () => { finish(true); close(); });
        dialog.querySelector('[data-modal-close]').addEventListener('click', () => finish(false));
        dialog.querySelector('[data-confirm]').focus();
      },
    });
    escapeListener = (event) => { if (event.key === 'Escape') finish(false); };
    document.addEventListener('keydown', escapeListener, true);
    modal.element.closest('.modal-overlay').addEventListener('mousedown', (event) => {
      if (event.target.classList.contains('modal-overlay')) finish(false);
    });
  });
}

function createSegmented(options, value, onChange) {
  const wrap = document.createElement('div');
  wrap.className = 'segmented';
  let current = value;

  options.forEach((option) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.value = option.value;
    button.textContent = option.label;
    if (option.value === current) button.classList.add('is-active');
    button.addEventListener('click', () => {
      current = option.value;
      wrap.querySelectorAll('button').forEach((other) => other.classList.toggle('is-active', other === button));
      onChange(option.value);
    });
    wrap.appendChild(button);
  });

  wrap.setValue = (next) => {
    current = next;
    wrap.querySelectorAll('button').forEach((button) => button.classList.toggle('is-active', button.dataset.value === next));
  };

  return wrap;
}

/* Resolves a named preset to a concrete date range. */
function presetRange(name) {
  const today = todayISO();
  const now = new Date();

  if (name === 'today') return { from: today, to: today };
  if (name === 'week') {
    const offset = (now.getDay() + 6) % 7; // Monday = 0
    return { from: toISODate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset)), to: today };
  }
  if (name === 'month') return { from: toISODate(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
  if (name === 'quarter') return { from: toISODate(new Date(now.getFullYear(), now.getMonth() - 2, 1)), to: today };
  if (name === 'year') return { from: toISODate(new Date(now.getFullYear(), 0, 1)), to: today };
  return { from: '', to: '' };
}

const WEEKDAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/*
 * Themed replacement for <input type="date">, whose calendar popup is rendered by the
 * browser and cannot be styled. Weeks start on Monday to match the "This week" preset.
 */
function createDatePicker({ value = '', onChange, placeholder = 'Select date' }) {
  const wrap = document.createElement('div');
  wrap.className = 'dp';
  wrap.innerHTML = `
    <button class="input dp__trigger" type="button" data-dp-trigger aria-haspopup="dialog" aria-expanded="false">
      <span data-dp-label></span>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>
    </button>
    <div class="dp__panel" role="dialog" aria-label="Choose date" hidden>
      <div class="dp__head">
        <button class="icon-btn" type="button" data-dp-prev aria-label="Previous month">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>
        </button>
        <span class="dp__title" data-dp-title></span>
        <button class="icon-btn" type="button" data-dp-next aria-label="Next month">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>
        </button>
      </div>
      <div class="dp__weekdays">${WEEKDAY_LABELS.map((day) => `<span>${day}</span>`).join('')}</div>
      <div class="dp__grid" data-dp-grid></div>
      <div class="dp__foot">
        <button class="chip" type="button" data-dp-today>Today</button>
        <button class="chip" type="button" data-dp-clear>Clear</button>
      </div>
    </div>`;

  const trigger = wrap.querySelector('[data-dp-trigger]');
  const panel = wrap.querySelector('.dp__panel');
  const label = wrap.querySelector('[data-dp-label]');
  const title = wrap.querySelector('[data-dp-title]');
  const grid = wrap.querySelector('[data-dp-grid]');

  let selected = value || '';
  const initial = fromISODate(selected) || new Date();
  let viewYear = initial.getFullYear();
  let viewMonth = initial.getMonth();

  function syncLabel() {
    label.textContent = selected ? formatDate(selected) : placeholder;
    label.classList.toggle('dp__label--empty', !selected);
  }

  function renderGrid() {
    const offset = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const today = todayISO();

    title.textContent = `${MONTHS[viewMonth]} ${viewYear}`;

    const cells = [];
    for (let i = 0; i < offset; i += 1) cells.push('<span class="dp__day dp__day--blank"></span>');

    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = toISODate(new Date(viewYear, viewMonth, day));
      const classes = ['dp__day'];
      if (iso === today) classes.push('dp__day--today');
      if (iso === selected) classes.push('dp__day--selected');
      cells.push(`<button class="${classes.join(' ')}" type="button" data-date="${iso}">${day}</button>`);
    }

    grid.innerHTML = cells.join('');
  }

  function onOutside(event) {
    if (!wrap.contains(event.target)) close();
  }

  function onKeydown(event) {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    close();
    trigger.focus();
  }

  function open() {
    const base = fromISODate(selected) || new Date();
    viewYear = base.getFullYear();
    viewMonth = base.getMonth();
    renderGrid();

    panel.hidden = false;
    trigger.classList.add('is-open');
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('keydown', onKeydown, true);
  }

  function close() {
    panel.hidden = true;
    trigger.classList.remove('is-open');
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('keydown', onKeydown, true);
  }

  function commit(iso) {
    selected = iso;
    syncLabel();
    if (typeof onChange === 'function') onChange(selected);
  }

  trigger.addEventListener('click', () => (panel.hidden ? open() : close()));

  wrap.querySelector('[data-dp-prev]').addEventListener('click', () => {
    viewMonth -= 1;
    if (viewMonth < 0) {
      viewMonth = 11;
      viewYear -= 1;
    }
    renderGrid();
  });

  wrap.querySelector('[data-dp-next]').addEventListener('click', () => {
    viewMonth += 1;
    if (viewMonth > 11) {
      viewMonth = 0;
      viewYear += 1;
    }
    renderGrid();
  });

  grid.addEventListener('click', (event) => {
    const day = event.target.closest('[data-date]');
    if (!day) return;
    commit(day.dataset.date);
    close();
  });

  wrap.querySelector('[data-dp-today]').addEventListener('click', () => {
    commit(todayISO());
    close();
  });

  wrap.querySelector('[data-dp-clear]').addEventListener('click', () => {
    commit('');
    close();
  });

  syncLabel();

  wrap.getValue = () => selected;
  wrap.setValue = (iso) => {
    selected = iso || '';
    syncLabel();
  };

  return wrap;
}

/* Date range control: a trigger that opens preset chips plus explicit from/to inputs. */
function createDateRangePicker({ from = '', to = '', onChange }) {
  const wrap = document.createElement('div');
  wrap.className = 'range';
  wrap.innerHTML = `
    <button class="input range__trigger" type="button" data-range-trigger aria-haspopup="true" aria-expanded="false">
      <span data-range-label></span>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
    </button>
    <div class="range__panel" hidden>
      <div class="range__fields">
        <div class="field">
          <span class="field__label">From</span>
          <div data-from></div>
        </div>
        <div class="field">
          <span class="field__label">To</span>
          <div data-to></div>
        </div>
      </div>
      <div class="range__divider"></div>
      <div class="range__presets">
        <button class="chip" type="button" data-preset="today">Today</button>
        <button class="chip" type="button" data-preset="week">This week</button>
        <button class="chip" type="button" data-preset="month">This month</button>
        <button class="chip" type="button" data-preset="quarter">Past 3 months</button>
        <button class="chip" type="button" data-preset="year">This year</button>
      </div>
    </div>`;

  const trigger = wrap.querySelector('[data-range-trigger]');
  const panel = wrap.querySelector('.range__panel');
  const label = wrap.querySelector('[data-range-label]');

  let value = { from, to };
  let preset = '';

  const fromPicker = createDatePicker({
    value: from,
    placeholder: 'From',
    onChange: (iso) => commit({ from: iso, to: value.to }),
  });
  const toPicker = createDatePicker({
    value: to,
    placeholder: 'To',
    onChange: (iso) => commit({ from: value.from, to: iso }),
  });

  wrap.querySelector('[data-from]').appendChild(fromPicker);
  wrap.querySelector('[data-to]').appendChild(toPicker);

  function labelText() {
    if (!value.from && !value.to) return 'All dates';
    if (value.from && value.to) {
      return value.from === value.to
        ? formatDate(value.from)
        : `${formatDayMonth(value.from)} \u2013 ${formatDate(value.to)}`;
    }
    return value.from ? `From ${formatDate(value.from)}` : `Until ${formatDate(value.to)}`;
  }

  function sync() {
    fromPicker.setValue(value.from);
    toPicker.setValue(value.to);
    label.textContent = labelText();
    wrap.querySelectorAll('.range__presets .chip').forEach((chip) => chip.classList.toggle('is-active', chip.dataset.preset === preset));
  }

  function onOutside(event) {
    if (!wrap.contains(event.target)) close();
  }

  function onKeydown(event) {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    close();
    trigger.focus();
  }

  function open() {
    panel.hidden = false;
    trigger.classList.add('is-open');
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('keydown', onKeydown, true);
  }

  function close() {
    panel.hidden = true;
    trigger.classList.remove('is-open');
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('keydown', onKeydown, true);
  }

  function commit(next, nextPreset = '') {
    value = next;
    preset = nextPreset;
    sync();
    onChange({ ...value });
  }

  trigger.addEventListener('click', () => (panel.hidden ? open() : close()));

  wrap.querySelectorAll('.range__presets .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      commit(presetRange(chip.dataset.preset), chip.dataset.preset);
      close();
    });
  });

  sync();

  wrap.setValue = (next) => {
    value = { from: next.from || '', to: next.to || '' };
    preset = '';
    sync();
  };

  return wrap;
}

/* Suggestion dropdown for a text input. `getItems` returns the full candidate list. */
function attachAutocomplete(input, getItems, { limit = 8 } = {}) {
  const wrap = input.closest('.ac') || input.parentElement;
  const list = document.createElement('div');
  list.className = 'ac-list';
  list.hidden = true;
  wrap.appendChild(list);

  let matches = [];
  let activeIndex = -1;

  function close() {
    list.hidden = true;
    list.innerHTML = '';
    matches = [];
    activeIndex = -1;
  }

  function highlight() {
    [...list.children].forEach((child, index) => child.classList.toggle('is-active', index === activeIndex));
    list.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }

  function choose(index) {
    const value = matches[index];
    if (value === undefined) return;
    input.value = value;
    close();
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function render() {
    const query = normalizeName(input.value);
    const items = getItems().filter(Boolean);
    matches = (query ? items.filter((item) => normalizeName(item).includes(query)) : items).slice(0, limit);

    if (!matches.length) {
      close();
      return;
    }

    list.innerHTML = matches
      .map((item, index) => `<div class="ac-item${index === activeIndex ? ' is-active' : ''}" data-index="${index}">${escapeHtml(item)}</div>`)
      .join('');
    list.hidden = false;
  }

  input.addEventListener('input', () => {
    activeIndex = -1;
    render();
  });

  input.addEventListener('focus', () => {
    activeIndex = -1;
    render();
  });

  input.addEventListener('blur', () => setTimeout(close, 120));

  input.addEventListener('keydown', (event) => {
    if (list.hidden) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      activeIndex = (activeIndex + step + matches.length) % matches.length;
      highlight();
    } else if (event.key === 'Enter') {
      if (activeIndex >= 0) {
        event.preventDefault();
        choose(activeIndex);
      } else {
        close();
      }
    } else if (event.key === 'Escape') {
      close();
    } else if (event.key === 'Tab') {
      close();
    }
  });

  list.addEventListener('mousedown', (event) => {
    const item = event.target.closest('.ac-item');
    if (!item) return;
    event.preventDefault();
    choose(Number(item.dataset.index));
  });
}

function emptyState(message, inline = false) {
  return `<div class="empty${inline ? ' empty--inline' : ''}">${escapeHtml(message)}</div>`;
}

let dismissContextMenu = null;

function showContextMenu(event, items) {
  event.preventDefault();
  dismissContextMenu?.();
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Row actions');
  menu.innerHTML = items.map((item, index) => `<button class="context-menu__item${item.danger ? ' context-menu__item--danger' : ''}" type="button" role="menuitem" data-context-item="${index}">${escapeHtml(item.label)}</button>`).join('');
  document.body.appendChild(menu);

  const target = event.target instanceof Element ? event.target : null;
  const bounds = target?.getBoundingClientRect();
  const keyboard = event.clientX === 0 && event.clientY === 0;
  const x = keyboard && bounds ? bounds.left : event.clientX;
  const y = keyboard && bounds ? bounds.bottom : event.clientY;
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;

  const close = () => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeydown, true);
    menu.remove();
    if (dismissContextMenu === close) dismissContextMenu = null;
  };
  const onPointerDown = (pointerEvent) => { if (!menu.contains(pointerEvent.target)) close(); };
  const onKeydown = (keyEvent) => { if (keyEvent.key === 'Escape') { keyEvent.preventDefault(); close(); } };
  dismissContextMenu = close;
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeydown, true);
  menu.querySelectorAll('[data-context-item]').forEach((button) => button.addEventListener('click', () => {
    const action = items[Number(button.dataset.contextItem)].action;
    close();
    action();
  }));
  menu.querySelector('.context-menu__item')?.focus();
}
