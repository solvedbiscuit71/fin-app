'use strict';

function chartTitle(title, description) {
  return `<title>${escapeHtml(title)}</title><desc>${escapeHtml(description)}</desc>`;
}

function lastSixMonths(anchorMonthKey = currentMonthKey()) {
  const anchor = parseMonthKey(anchorMonthKey) || parseMonthKey(currentMonthKey());
  const today = fromISODate(todayISO());
  const currentKey = currentMonthKey();
  return Array.from({ length: 6 }, (_, index) => {
    const date = new Date(anchor.year, anchor.month - 5 + index, 1);
    const monthKey = monthKeyOf(date.getFullYear(), date.getMonth());
    const end = monthKey === currentKey ? today : new Date(date.getFullYear(), date.getMonth() + 1, 0);
    return { monthKey, label: MONTHS[date.getMonth()], endDate: toISODate(end) };
  });
}
function renderCashFlowChart(months, incomeLabel = 'Income', spendingLabel = 'Spending') {
  if (!months.some((month) => month.incomeCents || month.spendingCents)) return emptyState('No activity in the last six months');
  const width = 640;
  const height = 240;
  const plotTop = 12;
  const plotBottom = 194;
  const plotHeight = plotBottom - plotTop;
  const max = Math.max(1, ...months.flatMap((month) => [month.incomeCents, month.spendingCents]));
  const slot = width / months.length;
  const barWidth = Math.min(24, slot * 0.28);
  const bars = months.map((month, index) => {
    const center = slot * index + slot / 2;
    const incomeHeight = month.incomeCents / max * plotHeight;
    const spendingHeight = month.spendingCents / max * plotHeight;
    return `<rect class="chart-bar chart-bar--income" x="${center - barWidth - 2}" y="${plotBottom - incomeHeight}" width="${barWidth}" height="${incomeHeight}" rx="2"><title>${escapeHtml(month.label)} ${escapeHtml(incomeLabel.toLowerCase())}: ${formatMoney(month.incomeCents / 100)}</title></rect><rect class="chart-bar chart-bar--spending" x="${center + 2}" y="${plotBottom - spendingHeight}" width="${barWidth}" height="${spendingHeight}" rx="2"><title>${escapeHtml(month.label)} ${escapeHtml(spendingLabel.toLowerCase())}: ${formatMoney(month.spendingCents / 100)}</title></rect><text class="chart-axis-label" x="${center}" y="220" text-anchor="middle">${escapeHtml(month.label)}</text>`;
  }).join('');
  const grid = [0, 1, 2, 3].map((step) => {
    const y = plotTop + plotHeight * step / 3;
    return `<line class="chart-grid" x1="0" y1="${y}" x2="${width}" y2="${y}" />`;
  }).join('');
  const chartLabel = `${incomeLabel} and ${spendingLabel} by month for the last six months`;
  return `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(chartLabel)}">${chartTitle(chartLabel, `Grouped bars compare ${incomeLabel.toLowerCase()} and ${spendingLabel.toLowerCase()} by month.`)}${grid}${bars}</svg>`;
}


function renderRankedChart(items, title, description, emptyMessage = 'No categorized spending this month') {
  const ranked = items.filter((item) => item.amountCents > 0).sort((a, b) => b.amountCents - a.amountCents).slice(0, 5);
  if (!ranked.length) return emptyState(emptyMessage);
  const width = 640;
  const rowHeight = 38;
  const labelWidth = 170;
  const valueWidth = 112;
  const chartWidth = width - labelWidth - valueWidth - 12;
  const max = ranked[0].amountCents;
  const rows = ranked.map((item, index) => {
    const y = index * rowHeight + 7;
    const barWidth = Math.max(2, item.amountCents / max * chartWidth);
    return `<text class="chart-row-label" x="0" y="${y + 14}">${escapeHtml(item.label)}</text><rect class="chart-bar chart-bar--spending" x="${labelWidth}" y="${y}" width="${barWidth}" height="18" rx="2"><title>${escapeHtml(item.label)}: ${formatMoney(item.amountCents / 100)}</title></rect><text class="chart-value-label" x="${width}" y="${y + 14}" text-anchor="end">${escapeHtml(formatMoney(item.amountCents / 100))}</text>`;
  }).join('');
  return `<svg class="chart-svg chart-svg--ranked" viewBox="0 0 ${width} ${ranked.length * rowHeight}" role="img" aria-label="${escapeHtml(title)}">${chartTitle(title, description)}${rows}</svg>`;
}

function renderBalanceChart(points) {
  if (!points.length) return emptyState('No balance history available');
  const width = 640;
  const height = 240;
  const plotTop = 18;
  const plotBottom = 194;
  const plotHeight = plotBottom - plotTop;
  const values = points.map((point) => point.balanceCents);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const spread = max - min || Math.max(100, Math.abs(max) * 0.1);
  const low = min - spread * 0.12;
  const high = max + spread * 0.12;
  const xStep = points.length > 1 ? width / (points.length - 1) : 0;
  const coordinates = points.map((point, index) => ({
    ...point,
    x: points.length > 1 ? index * xStep : width / 2,
    y: plotBottom - (point.balanceCents - low) / (high - low) * plotHeight,
  }));
  const line = coordinates.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ');
  const dots = coordinates.map((point) => `<circle class="chart-point" cx="${point.x}" cy="${point.y}" r="4"><title>${escapeHtml(point.label)}: ${formatMoney(point.balanceCents / 100)}</title></circle><text class="chart-axis-label" x="${point.x}" y="220" text-anchor="middle">${escapeHtml(point.label)}</text>`).join('');
  const zeroY = low < 0 && high > 0 ? plotBottom - (0 - low) / (high - low) * plotHeight : null;
  const zero = zeroY === null ? '' : `<line class="chart-grid" x1="0" y1="${zeroY}" x2="${width}" y2="${zeroY}" />`;
  return `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Monthly closing balance over the last six months">${chartTitle('Running balance', 'Starting balance followed by each month end; current month is measured through today.')}${zero}<path class="chart-line" d="${line}" />${dots}</svg>`;
}
