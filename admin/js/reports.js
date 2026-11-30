// =====================================================================
// COMPREHENSIVE FINANCIAL, SALES & EXPENSES REPORTS MODULE (MONTHLY BREAKDOWN)
// =====================================================================

let reportPeriodPreset = 'thisyear';
let reportStartDateVal = '';
let reportEndDateVal = '';
let activeReportSubtab = 'overview'; // 'overview' | 'sales' | 'expenses'
let selectedSalesMonth = 'ALL';
let selectedExpenseMonth = 'ALL';
let currentReportData = null;

let reportTrendChartInstance = null;
let reportExpenseChartInstance = null;
let reportMonthlySalesChartInstance = null;
let reportMonthlyExpensesChartInstance = null;

// Helper: Format Date to YYYY-MM-DD
function formatReportDateYMD(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Helper: Format YYYY-MM to Indonesian Month Label (e.g. "Juli 2026")
function formatMonthLabelID(ymStr, short = false) {
  if (!ymStr) return '-';
  const parts = String(ymStr).split('-');
  if (parts.length < 2) return ymStr;
  const fullMonths = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];
  const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const idx = parseInt(parts[1], 10) - 1;
  const name = (short ? shortMonths[idx] : fullMonths[idx]) || parts[1];
  return `${name} ${parts[0]}`;
}

// Compute report preset date ranges
function computeReportPresetDates(preset) {
  const now = new Date();
  let start = '';
  let end = formatReportDateYMD(now);
  let label = '';

  if (preset === 'today') {
    start = end;
    label = `Hari Ini (${formatHumanDate(start)})`;
  } else if (preset === '7days') {
    const d7 = new Date();
    d7.setDate(now.getDate() - 6);
    start = formatReportDateYMD(d7);
    label = `7 Hari Terakhir (${formatHumanDate(start)} - ${formatHumanDate(end)})`;
  } else if (preset === 'lastmonth') {
    const firstDayPrev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastDayPrev = new Date(now.getFullYear(), now.getMonth(), 0);
    start = formatReportDateYMD(firstDayPrev);
    end = formatReportDateYMD(lastDayPrev);
    label = `Bulan Lalu (${formatHumanDate(start)} - ${formatHumanDate(end)})`;
  } else if (preset === 'thismonth') {
    start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    label = `Bulan Ini (${formatHumanDate(start)} - ${formatHumanDate(end)})`;
  } else if (preset === 'all') {
    start = '2020-01-01';
    label = `Semua Waktu (s/d ${formatHumanDate(end)})`;
  } else {
    // Default: 'thisyear'
    start = `${now.getFullYear()}-01-01`;
    label = `Tahun Ini (${formatHumanDate(start)} - ${formatHumanDate(end)})`;
  }

  return { start, end, label };
}

// Entry point when switching to reports tab
function renderReportsModule() {
  if (!reportStartDateVal || !reportEndDateVal) {
    const range = computeReportPresetDates(reportPeriodPreset || 'thisyear');
    reportStartDateVal = range.start;
    reportEndDateVal = range.end;
  }
  loadFinancialReports();
}

// Switch between Overview (P&L), Laporan Penjualan, and Laporan Pengeluaran
function switchReportSubtab(subtab) {
  const valid = ['overview', 'sales', 'expenses'];
  activeReportSubtab = valid.includes(subtab) ? subtab : 'overview';

  valid.forEach(t => {
    const btn = document.getElementById(`btnSubtab-${t}`);
    const panel = document.getElementById(`reportSubtab-${t}`);
    if (btn) btn.classList.toggle('active', t === activeReportSubtab);
    if (panel) panel.classList.toggle('active', t === activeReportSubtab);
  });

  // Update print title to match active subtab
  const printTitle = document.getElementById('repPrintTitleLabel');
  if (printTitle) {
    if (activeReportSubtab === 'sales') {
      printTitle.innerText = 'Laporan Penjualan Bulanan & Per Produk';
    } else if (activeReportSubtab === 'expenses') {
      printTitle.innerText = 'Laporan Pengeluaran Operasional Per Bulan';
    } else {
      printTitle.innerText = 'Laporan Keuangan & Laba Rugi Lengkap (P&L)';
    }
  }

  // Re-render charts in newly visible subtab so Chart.js sizes cleanly
  if (currentReportData) {
    if (activeReportSubtab === 'sales') {
      renderReportMonthlySalesChart(currentReportData.monthlySales || []);
    } else if (activeReportSubtab === 'expenses') {
      renderReportMonthlyExpensesChart(currentReportData.monthlyExpenses || []);
    } else {
      renderReportTrendChart(currentReportData.dailyTrend || []);
      renderReportExpenseChart(currentReportData.expensesByCategory || []);
    }
  }
}

// Jump from P&L Monthly Table directly to a specific month in Sales or Expenses subtab
function jumpToMonthlyDetail(subtab, ym) {
  switchReportSubtab(subtab);
  if (subtab === 'sales') {
    selectSalesMonthFilter(ym, true);
  } else if (subtab === 'expenses') {
    selectExpenseMonthFilter(ym, true);
  }
}

// Switch period preset on reports
async function setReportPeriod(preset) {
  reportPeriodPreset = preset;

  // Update button active state
  const btnGroup = document.getElementById('reportPeriodBtnGroup');
  if (btnGroup) {
    const btns = btnGroup.querySelectorAll('.period-btn');
    btns.forEach(b => {
      b.classList.remove('active');
      if (
        (preset === 'today' && b.innerText.includes('Hari Ini')) ||
        (preset === '7days' && b.innerText.includes('7 Hari')) ||
        (preset === 'thismonth' && b.innerText.includes('Bulan Ini')) ||
        (preset === 'lastmonth' && b.innerText.includes('Bulan Lalu')) ||
        (preset === 'thisyear' && b.innerText.includes('Tahun Ini')) ||
        (preset === 'all' && b.innerText.trim() === 'Semua') ||
        (preset === 'custom' && b.innerText.includes('Kustom'))
      ) {
        b.classList.add('active');
      }
    });
  }

  const customBox = document.getElementById('reportCustomDateBox');

  if (preset === 'custom') {
    if (customBox) customBox.style.display = 'flex';
    const startInput = document.getElementById('reportStartDate');
    const endInput = document.getElementById('reportEndDate');
    if (startInput && !startInput.value) {
      startInput.value = reportStartDateVal || formatReportDateYMD(new Date());
    }
    if (endInput && !endInput.value) {
      endInput.value = reportEndDateVal || formatReportDateYMD(new Date());
    }
    return;
  }

  if (customBox) customBox.style.display = 'none';

  const range = computeReportPresetDates(preset);
  reportStartDateVal = range.start;
  reportEndDateVal = range.end;
  selectedSalesMonth = 'ALL';
  selectedExpenseMonth = 'ALL';

  await loadFinancialReports();
}

// Apply custom dates on reports
async function applyCustomReportDates() {
  const startInput = document.getElementById('reportStartDate');
  const endInput = document.getElementById('reportEndDate');
  if (!startInput || !endInput) return;

  const start = startInput.value;
  const end = endInput.value;

  if (!start || !end) {
    alert('Harap pilih tanggal mulai dan tanggal selesai.');
    return;
  }

  if (start > end) {
    alert('Tanggal mulai tidak boleh lebih besar dari tanggal selesai.');
    return;
  }

  reportStartDateVal = start;
  reportEndDateVal = end;
  selectedSalesMonth = 'ALL';
  selectedExpenseMonth = 'ALL';
  await loadFinancialReports();
}

// Load and render financial reports
async function loadFinancialReports() {
  const spinner = document.getElementById('reportLoadingSpinner');
  const activeText = document.getElementById('reportActivePeriodText');
  const printLabel = document.getElementById('repPrintPeriodLabel');

  if (spinner) spinner.style.display = 'inline-block';

  try {
    const data = await apiFetch('getreports', {
      startDate: reportStartDateVal,
      endDate: reportEndDateVal
    });

    currentReportData = data;

    const periodStr = reportPeriodPreset === 'all'
      ? `Semua Waktu (s/d ${formatHumanDate(reportEndDateVal)})`
      : `${formatHumanDate(reportStartDateVal)} s/d ${formatHumanDate(reportEndDateVal)}`;

    if (activeText) activeText.innerText = `Periode Laporan: ${periodStr}`;
    if (printLabel) printLabel.innerText = `Periode: ${periodStr} | Dicetak: ${new Date().toLocaleString('id-ID')}`;

    // Update Sub-tab badges
    const mSales = data.monthlySales || [];
    const mExpenses = data.monthlyExpenses || [];
    const bSales = document.getElementById('badgeSubtabSales');
    const bExp = document.getElementById('badgeSubtabExpenses');
    if (bSales) bSales.innerText = `${mSales.length} bln`;
    if (bExp) bExp.innerText = `${mExpenses.length} bln`;

    // ---- SUB-TAB 1: OVERVIEW (P&L) ----
    renderExecutiveSummaryCards(data);
    renderMonthlyPLTable(data.monthlyPL || []);
    renderReportTrendChart(data.dailyTrend || []);
    renderReportExpenseChart(data.expensesByCategory || []);
    renderReportPaymentMethods(data.paymentMethods || {});
    renderReportDebtSection(data.debtReport || {}, data.financialSummary || {});
    renderReportCashSection(data.cashReport || {});

    // ---- SUB-TAB 2: LAPORAN PENJUALAN (BREAKDOWN PER BULAN) ----
    renderSalesReportTab(data);

    // ---- SUB-TAB 3: LAPORAN PENGELUARAN (BREAKDOWN PER BULAN) ----
    renderExpensesReportTab(data);

  } catch (err) {
    console.error('Failed to load financial reports:', err);
    if (activeText) activeText.innerText = 'Gagal memuat laporan: ' + (err.message || 'Error API');
  } finally {
    if (spinner) spinner.style.display = 'none';
  }
}

// =====================================================================
// SUB-TAB 1: EXECUTIVE SUMMARY & MONTHLY P&L
// =====================================================================
function renderExecutiveSummaryCards(data) {
  const fin = data.financialSummary || {};
  const netSales = Number(fin.netSales || 0);
  const totalCogs = Number(fin.totalCogs || 0);
  const grossProfit = Number(fin.grossProfit || 0);
  const grossMarginPct = Number(fin.grossMarginPct || 0);
  const totalExpenses = Number(fin.totalExpenses || 0);
  const netProfit = Number(fin.netProfit || 0);
  const netMarginPct = Number(fin.netMarginPct || 0);
  const completedOrders = Number(fin.completedOrders || 0);

  const cogsPct = netSales > 0 ? ((totalCogs / netSales) * 100).toFixed(1) : 0;

  document.getElementById('rep-net-sales').innerText = rupiah(netSales);
  document.getElementById('rep-sales-sub').innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--success);"></i> ${completedOrders} transaksi sukses`;

  document.getElementById('rep-cogs').innerText = rupiah(totalCogs);
  document.getElementById('rep-cogs-sub').innerHTML = `<i class="fa-solid fa-percent"></i> ${cogsPct}% dari omset`;

  document.getElementById('rep-gross-profit').innerText = rupiah(grossProfit);
  document.getElementById('rep-gross-sub').innerHTML = `<i class="fa-solid fa-chart-line"></i> Margin kotor: ${grossMarginPct}%`;

  document.getElementById('rep-expenses').innerText = rupiah(totalExpenses);
  const expCount = (data.expensesByCategory || []).reduce((acc, c) => acc + (c.count || 0), 0);
  document.getElementById('rep-expenses-sub').innerHTML = `<i class="fa-solid fa-list-check"></i> ${expCount} pos pengeluaran`;

  const netCard = document.getElementById('rep-net-profit-card');
  const netEl = document.getElementById('rep-net-profit');
  const netSubEl = document.getElementById('rep-net-sub');

  if (netEl) netEl.innerText = rupiah(netProfit);

  if (netProfit >= 0) {
    if (netCard) netCard.className = 'report-kpi-card highlight-profit';
    if (netEl) netEl.style.color = 'var(--success)';
    if (netSubEl) netSubEl.innerHTML = `<i class="fa-solid fa-trophy" style="color:var(--success);"></i> Net Margin: +${netMarginPct}% (Untung)`;
  } else {
    if (netCard) netCard.className = 'report-kpi-card highlight-loss';
    if (netEl) netEl.style.color = 'var(--danger)';
    if (netSubEl) netSubEl.innerHTML = `<i class="fa-solid fa-triangle-exclamation" style="color:var(--danger);"></i> Net Margin: ${netMarginPct}% (Defisit)`;
  }
}

function renderMonthlyPLTable(monthlyPL) {
  const tbody = document.getElementById('reportMonthlyPLBody');
  const tfoot = document.getElementById('reportMonthlyPLFoot');
  if (!tbody || !tfoot) return;

  if (!monthlyPL || monthlyPL.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:#927568; padding:22px;">Belum ada data transaksi penjualan maupun pengeluaran pada periode ini.</td></tr>`;
    tfoot.innerHTML = '';
    return;
  }

  let sumOrders = 0, sumSales = 0, sumCogs = 0, sumGross = 0, sumExp = 0, sumNet = 0;

  tbody.innerHTML = monthlyPL.map(m => {
    sumOrders += Number(m.orderCount || 0);
    sumSales += Number(m.sales || 0);
    sumCogs += Number(m.cogs || 0);
    sumGross += Number(m.grossProfit || 0);
    sumExp += Number(m.expenses || 0);
    sumNet += Number(m.netProfit || 0);

    const netColor = m.netProfit >= 0 ? 'var(--success)' : 'var(--danger)';
    return `
      <tr>
        <td><b style="color:var(--coffee);">${esc(formatMonthLabelID(m.month))}</b></td>
        <td style="text-align:center;">${m.orderCount}</td>
        <td style="text-align:right; font-weight:700; color:var(--coffee);">${rupiah(m.sales)}</td>
        <td style="text-align:right; color:#b45309;">${rupiah(m.cogs)}</td>
        <td style="text-align:right; font-weight:700; color:var(--coffee);">${rupiah(m.grossProfit)}</td>
        <td style="text-align:right; font-weight:700; color:var(--danger);">${rupiah(m.expenses)}</td>
        <td style="text-align:right; font-weight:800; color:${netColor};">${rupiah(m.netProfit)}</td>
        <td style="text-align:right; white-space:nowrap;" class="no-print">
          <button type="button" class="btn btn-outline btn-sm" style="padding:3px 7px; font-size:11px;" onclick="jumpToMonthlyDetail('sales', '${esc(m.month)}')" title="Lihat rincian penjualan bulan ini">
            <i class="fa-solid fa-bag-shopping"></i>
          </button>
          <button type="button" class="btn btn-outline btn-sm" style="padding:3px 7px; font-size:11px; color:var(--danger); border-color:#f5c2c7;" onclick="jumpToMonthlyDetail('expenses', '${esc(m.month)}')" title="Lihat rincian pengeluaran bulan ini">
            <i class="fa-solid fa-receipt"></i>
          </button>
        </td>
      </tr>
    `;
  }).join('');

  tfoot.innerHTML = `
    <tr>
      <td style="padding:12px 14px;">TOTAL (${monthlyPL.length} Bulan)</td>
      <td style="text-align:center; padding:12px 14px;">${sumOrders}</td>
      <td style="text-align:right; color:var(--coffee); padding:12px 14px;">${rupiah(sumSales)}</td>
      <td style="text-align:right; color:#b45309; padding:12px 14px;">${rupiah(sumCogs)}</td>
      <td style="text-align:right; color:var(--coffee); padding:12px 14px;">${rupiah(sumGross)}</td>
      <td style="text-align:right; color:var(--danger); padding:12px 14px;">${rupiah(sumExp)}</td>
      <td style="text-align:right; color:${sumNet >= 0 ? 'var(--success)' : 'var(--danger)'}; padding:12px 14px;">${rupiah(sumNet)}</td>
      <td class="no-print"></td>
    </tr>
  `;
}

// =====================================================================
// SUB-TAB 2: LAPORAN PENJUALAN (BREAKDOWN PER BULAN)
// =====================================================================
function renderSalesReportTab(data) {
  const mSales = data.monthlySales || [];
  const fin = data.financialSummary || {};
  const pay = data.paymentMethods || {};

  const totalSales = Number(fin.netSales || 0);
  const totalOrders = Number(fin.completedOrders || 0);
  const totalGross = Number(fin.grossProfit || 0);
  const totalQty = mSales.reduce((acc, m) => acc + Number(m.qtySold || 0), 0);
  const avgOrder = totalOrders > 0 ? Math.round(totalSales / totalOrders) : 0;

  const qrisSales = Number(pay.qrisSales || 0);
  const cashSales = Number(pay.cashSales || 0);
  const qrisPct = totalSales > 0 ? Math.round((qrisSales / totalSales) * 100) : 0;
  const cashPct = totalSales > 0 ? (100 - qrisPct) : 0;

  const setEl = (id, val, html = false) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (html) el.innerHTML = val;
    else el.innerText = val;
  };

  setEl('rep-sales-tab-total', rupiah(totalSales));
  setEl('rep-sales-tab-months', `<i class="fa-solid fa-calendar"></i> ${mSales.length} bulan ada penjualan`, true);
  setEl('rep-sales-tab-orders', `${totalOrders} order`);
  setEl('rep-sales-tab-avg', `<i class="fa-solid fa-calculator"></i> Rata-rata ${rupiah(avgOrder)} / order`, true);
  setEl('rep-sales-tab-gross', rupiah(totalGross));
  setEl('rep-sales-tab-qty', `<i class="fa-solid fa-mug-hot"></i> ${totalQty} item terjual (Margin ${fin.grossMarginPct || 0}%)`, true);
  setEl('rep-sales-tab-qris-ratio', `QRIS ${qrisPct}% / Tunai ${cashPct}%`);
  setEl('rep-sales-tab-methods', `<i class="fa-solid fa-qrcode"></i> QRIS ${rupiah(qrisSales)} · Tunai ${rupiah(cashSales)}`, true);

  // Populate Sales Month Filter dropdown
  const monthSel = document.getElementById('reportSalesMonthFilter');
  if (monthSel) {
    const validMonths = mSales.map(m => m.month);
    if (selectedSalesMonth !== 'ALL' && !validMonths.includes(selectedSalesMonth)) {
      selectedSalesMonth = 'ALL';
    }
    monthSel.innerHTML = `<option value="ALL">Semua Bulan (${mSales.length})</option>` +
      [...mSales].reverse().map(m =>
        `<option value="${esc(m.month)}" ${selectedSalesMonth === m.month ? 'selected' : ''}>${esc(formatMonthLabelID(m.month))}</option>`
      ).join('');
  }

  renderReportMonthlySalesChart(mSales);
  renderReportMonthlySalesTable(mSales);

  populateReportCategoryFilter(getActiveSalesProductItems());
  filterReportProducts();
  renderReportSalesOrdersTable();
}

function renderReportMonthlySalesChart(monthlySales) {
  const canvas = document.getElementById('reportMonthlySalesChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  if (reportMonthlySalesChartInstance) {
    reportMonthlySalesChartInstance.destroy();
  }

  const rows = monthlySales.length > 0 ? monthlySales : [{ month: formatReportDateYMD(new Date()).slice(0, 7), cashSales: 0, qrisSales: 0 }];
  const labels = rows.map(m => formatMonthLabelID(m.month, true));

  reportMonthlySalesChartInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Penjualan QRIS (Rp)',
          data: rows.map(m => Number(m.qrisSales || 0)),
          backgroundColor: 'rgba(59, 31, 18, 0.85)',
          borderRadius: 6
        },
        {
          label: 'Penjualan Tunai (Rp)',
          data: rows.map(m => Number(m.cashSales || 0)),
          backgroundColor: 'rgba(197, 155, 98, 0.85)',
          borderRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'top', labels: { font: { family: 'Plus Jakarta Sans', weight: '600' } } },
        tooltip: {
          callbacks: {
            label: (c) => ` ${c.dataset.label}: ${rupiah(c.parsed.y)}`
          }
        }
      },
      scales: {
        x: { stacked: true },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: {
            callback: (val) => 'Rp' + (val >= 1000000 ? (val / 1000000).toFixed(1) + 'M' : (val / 1000).toFixed(0) + 'k')
          }
        }
      }
    }
  });
}

function renderReportMonthlySalesTable(monthlySales) {
  const tbody = document.getElementById('reportMonthlySalesBody');
  const tfoot = document.getElementById('reportMonthlySalesFoot');
  const resetBtn = document.getElementById('btnSalesShowAllMonths');
  if (!tbody || !tfoot) return;

  if (resetBtn) {
    resetBtn.style.display = selectedSalesMonth !== 'ALL' ? 'inline-flex' : 'none';
  }

  if (!monthlySales || monthlySales.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; color:#927568; padding:24px;">Tidak ada data penjualan pada periode ini.</td></tr>`;
    tfoot.innerHTML = '';
    return;
  }

  let sumOrd = 0, sumQty = 0, sumCash = 0, sumQris = 0, sumSales = 0, sumCogs = 0, sumGross = 0;

  tbody.innerHTML = monthlySales.map(m => {
    sumOrd += Number(m.orderCount || 0);
    sumQty += Number(m.qtySold || 0);
    sumCash += Number(m.cashSales || 0);
    sumQris += Number(m.qrisSales || 0);
    sumSales += Number(m.totalSales || 0);
    sumCogs += Number(m.totalCogs || 0);
    sumGross += Number(m.grossProfit || 0);

    const isSelected = selectedSalesMonth === m.month;
    const marginColor = m.marginPct >= 50 ? 'var(--success)' : (m.marginPct >= 20 ? 'var(--warning)' : 'var(--danger)');

    return `
      <tr class="month-row-clickable ${isSelected ? 'selected-month-row' : ''}" onclick="selectSalesMonthFilter('${esc(m.month)}', true)">
        <td>
          <b style="color:var(--coffee);">${esc(formatMonthLabelID(m.month))}</b>
          ${isSelected ? '<span class="badge" style="background:var(--coffee); color:var(--cream); font-size:9px; margin-left:6px;">Dipilih</span>' : ''}
        </td>
        <td style="text-align:center; font-weight:700;">${m.orderCount}</td>
        <td style="text-align:center;">${m.qtySold} pcs</td>
        <td style="text-align:right; color:#1d4ed8;">${rupiah(m.cashSales)}</td>
        <td style="text-align:right; color:#047857;">${rupiah(m.qrisSales)}</td>
        <td style="text-align:right; font-weight:800; color:var(--coffee);">${rupiah(m.totalSales)}</td>
        <td style="text-align:right; color:#b45309;">${rupiah(m.totalCogs)}</td>
        <td style="text-align:right; font-weight:700; color:${m.grossProfit >= 0 ? 'var(--success)' : 'var(--danger)'};">${rupiah(m.grossProfit)}</td>
        <td style="text-align:right; font-weight:800; color:${marginColor};">${m.marginPct}%</td>
        <td style="text-align:right;" class="no-print">
          <button type="button" class="btn btn-outline btn-sm" style="padding:3px 9px; font-size:11px;" onclick="event.stopPropagation(); selectSalesMonthFilter('${esc(m.month)}', true)">
            Detail
          </button>
        </td>
      </tr>
    `;
  }).join('');

  const totalMargin = sumSales > 0 ? ((sumGross / sumSales) * 100).toFixed(1) : 0;
  tfoot.innerHTML = `
    <tr>
      <td style="padding:12px 14px;">TOTAL (${monthlySales.length} Bulan)</td>
      <td style="text-align:center; padding:12px 14px;">${sumOrd}</td>
      <td style="text-align:center; padding:12px 14px;">${sumQty} pcs</td>
      <td style="text-align:right; color:#1d4ed8; padding:12px 14px;">${rupiah(sumCash)}</td>
      <td style="text-align:right; color:#047857; padding:12px 14px;">${rupiah(sumQris)}</td>
      <td style="text-align:right; color:var(--coffee); padding:12px 14px;">${rupiah(sumSales)}</td>
      <td style="text-align:right; color:#b45309; padding:12px 14px;">${rupiah(sumCogs)}</td>
      <td style="text-align:right; color:${sumGross >= 0 ? 'var(--success)' : 'var(--danger)'}; padding:12px 14px;">${rupiah(sumGross)}</td>
      <td style="text-align:right; color:var(--coffee); padding:12px 14px;">${totalMargin}%</td>
      <td class="no-print"></td>
    </tr>
  `;
}

function selectSalesMonthFilter(ym, scrollToDetail = false) {
  selectedSalesMonth = ym || 'ALL';
  const sel = document.getElementById('reportSalesMonthFilter');
  if (sel) sel.value = selectedSalesMonth;
  onSalesMonthFilterChange(scrollToDetail);
}

function onSalesMonthFilterChange(scrollToDetail = false) {
  const sel = document.getElementById('reportSalesMonthFilter');
  if (sel) selectedSalesMonth = sel.value || 'ALL';

  if (currentReportData) {
    renderReportMonthlySalesTable(currentReportData.monthlySales || []);
    populateReportCategoryFilter(getActiveSalesProductItems());
    filterReportProducts();
    renderReportSalesOrdersTable();
  }

  const prodSub = document.getElementById('reportSalesProductsSubtitle');
  const ordSub = document.getElementById('reportSalesOrdersSubtitle');
  const monthText = selectedSalesMonth === 'ALL'
    ? 'seluruh periode terpilih'
    : `bulan ${formatMonthLabelID(selectedSalesMonth)}`;

  if (prodSub) prodSub.innerText = `Rincian omset, modal HPP bahan, dan margin laba kotor produk pada ${monthText}`;
  if (ordSub) ordSub.innerText = `Daftar transaksi penjualan pada ${monthText}`;

  if (scrollToDetail) {
    const target = document.getElementById('reportSalesProductsPanel');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function getActiveSalesProductItems() {
  if (!currentReportData) return [];
  if (selectedSalesMonth === 'ALL') {
    return currentReportData.itemSales || [];
  }
  return (currentReportData.itemSalesByMonth || []).filter(i => i.month === selectedSalesMonth);
}

function renderReportSalesOrdersTable() {
  if (!currentReportData) return;
  const tbody = document.getElementById('reportSalesOrdersBody');
  const tfoot = document.getElementById('reportSalesOrdersFoot');
  if (!tbody || !tfoot) return;

  const q = (document.getElementById('reportSalesOrderSearch')?.value || '').trim().toLowerCase();
  const payFilter = document.getElementById('reportSalesPaymentFilter')?.value || 'ALL';

  const list = (currentReportData.salesOrders || []).filter(o => {
    if (selectedSalesMonth !== 'ALL' && o.month !== selectedSalesMonth) return false;
    if (payFilter !== 'ALL' && o.paymentMethod !== payFilter) return false;
    if (q) {
      const match =
        (o.invoiceNo || '').toLowerCase().includes(q) ||
        (o.customerName || '').toLowerCase().includes(q) ||
        (o.itemsSummary || '').toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:#927568; padding:22px;">Tidak ada transaksi penjualan yang sesuai filter.</td></tr>`;
    tfoot.innerHTML = '';
    return;
  }

  let validTotal = 0;
  let validCount = 0;

  tbody.innerHTML = list.map((o, idx) => {
    const isCancelled = String(o.status || '').toLowerCase() === 'cancelled';
    if (!isCancelled) {
      validTotal += Number(o.total || 0);
      validCount++;
    }
    const statusBadge = isCancelled
      ? `<span class="badge" style="background:#ef4444; color:#fff; font-size:10px;">Batal</span>`
      : (String(o.status || '').toLowerCase() === 'completed'
        ? `<span class="badge" style="background:#16a34a; color:#fff; font-size:10px;">Selesai</span>`
        : `<span class="badge" style="background:#d97706; color:#fff; font-size:10px;">${esc(o.status)}</span>`);

    const dtStr = o.orderDate
      ? new Date(o.orderDate).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '-';

    return `
      <tr style="${isCancelled ? 'opacity:0.55;' : ''}">
        <td style="text-align:center; color:#8c7365;">${idx + 1}</td>
        <td style="white-space:nowrap; font-size:12px;">${esc(dtStr)}</td>
        <td>
          <button type="button" class="btn btn-outline btn-sm" style="padding:2px 7px; font-size:11px; font-family:monospace;" onclick="showOrderInvoice('${esc(o.invoiceNo)}')" title="Lihat struk transaksi">
            ${esc(o.invoiceNo)}
          </button>
        </td>
        <td>
          <div style="font-weight:700; color:var(--coffee); font-size:12px;">${esc(o.customerName)}</div>
          <div style="font-size:11px; color:#8c7365;">${esc(o.itemsSummary || `${o.itemCount} item`)}</div>
        </td>
        <td style="text-align:center;">
          <span class="badge" style="background:${o.paymentMethod === 'QRIS' ? '#ecfdf5' : '#eff6ff'}; color:${o.paymentMethod === 'QRIS' ? '#047857' : '#1d4ed8'}; font-size:10px;">
            ${esc(o.paymentMethod)}
          </span>
        </td>
        <td style="text-align:center;">${statusBadge}</td>
        <td style="text-align:right; font-weight:700; color:${isCancelled ? '#8c7365' : 'var(--coffee)'}; ${isCancelled ? 'text-decoration:line-through;' : ''}">
          ${rupiah(o.total)}
        </td>
      </tr>
    `;
  }).join('');

  tfoot.innerHTML = `
    <tr>
      <td colspan="6" style="text-align:right; padding:12px 14px;">TOTAL TRANSAKSI AKTIF (${validCount} dari ${list.length} order):</td>
      <td style="text-align:right; color:var(--coffee); padding:12px 14px;">${rupiah(validTotal)}</td>
    </tr>
  `;
}

// =====================================================================
// SUB-TAB 3: LAPORAN PENGELUARAN (BREAKDOWN PER BULAN)
// =====================================================================
function renderExpensesReportTab(data) {
  const mExp = data.monthlyExpenses || [];
  const totalExp = Number(data.financialSummary?.totalExpenses || 0);
  const totalCount = mExp.reduce((acc, m) => acc + Number(m.expenseCount || 0), 0);
  const totalCash = mExp.reduce((acc, m) => acc + Number(m.cashSourceAmount || 0), 0);
  const totalBank = mExp.reduce((acc, m) => acc + Number(m.bankSourceAmount || 0), 0);
  const avgPerMonth = mExp.length > 0 ? Math.round(totalExp / mExp.length) : 0;
  const cashPct = totalExp > 0 ? Math.round((totalCash / totalExp) * 100) : 0;
  const bankPct = totalExp > 0 ? Math.round((totalBank / totalExp) * 100) : 0;

  const setEl = (id, val, html = false) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (html) el.innerHTML = val;
    else el.innerText = val;
  };

  setEl('rep-exp-tab-total', rupiah(totalExp));
  setEl('rep-exp-tab-months', `<i class="fa-solid fa-calendar"></i> ${mExp.length} bulan tercatat`, true);
  setEl('rep-exp-tab-avg', rupiah(avgPerMonth));
  setEl('rep-exp-tab-count', `<i class="fa-solid fa-list-check"></i> ${totalCount} catatan pengeluaran`, true);
  setEl('rep-exp-tab-cash', rupiah(totalCash));
  setEl('rep-exp-tab-cash-pct', `<i class="fa-solid fa-cash-register"></i> ${cashPct}% dari total pengeluaran`, true);
  setEl('rep-exp-tab-bank', rupiah(totalBank));
  setEl('rep-exp-tab-bank-pct', `<i class="fa-solid fa-building-columns"></i> ${bankPct}% dari total pengeluaran`, true);

  // Populate Expense Month Filter dropdown
  const monthSel = document.getElementById('reportExpenseMonthFilter');
  if (monthSel) {
    const validMonths = mExp.map(m => m.month);
    if (selectedExpenseMonth !== 'ALL' && !validMonths.includes(selectedExpenseMonth)) {
      selectedExpenseMonth = 'ALL';
    }
    monthSel.innerHTML = `<option value="ALL">Semua Bulan (${mExp.length})</option>` +
      [...mExp].reverse().map(m =>
        `<option value="${esc(m.month)}" ${selectedExpenseMonth === m.month ? 'selected' : ''}>${esc(formatMonthLabelID(m.month))}</option>`
      ).join('');
  }

  // Populate Expense Category Filter dropdown
  const catSel = document.getElementById('reportExpenseCatFilter');
  if (catSel) {
    const curCat = catSel.value || 'Semua';
    const cats = Array.from(new Set((data.expenseRecords || []).map(r => r.category).filter(Boolean))).sort();
    catSel.innerHTML = `<option value="Semua">Semua Kategori</option>` +
      cats.map(c => `<option value="${esc(c)}" ${c === curCat ? 'selected' : ''}>${esc(c)}</option>`).join('');
  }

  renderReportMonthlyExpensesChart(mExp);
  renderReportMonthlyExpensesTable(mExp);
  renderActiveExpenseCategoryBreakdown();
  renderReportExpenseItemsTable();
}

function renderReportMonthlyExpensesChart(monthlyExpenses) {
  const canvas = document.getElementById('reportMonthlyExpensesChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  if (reportMonthlyExpensesChartInstance) {
    reportMonthlyExpensesChartInstance.destroy();
  }

  const rows = monthlyExpenses.length > 0 ? monthlyExpenses : [{ month: formatReportDateYMD(new Date()).slice(0, 7), cashSourceAmount: 0, bankSourceAmount: 0 }];
  const labels = rows.map(m => formatMonthLabelID(m.month, true));

  reportMonthlyExpensesChartInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Kas Tunai / Laci (Rp)',
          data: rows.map(m => Number(m.cashSourceAmount || 0)),
          backgroundColor: 'rgba(173, 61, 43, 0.85)',
          borderRadius: 6
        },
        {
          label: 'Transfer Bank (Rp)',
          data: rows.map(m => Number(m.bankSourceAmount || 0)),
          backgroundColor: 'rgba(217, 119, 6, 0.82)',
          borderRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'top', labels: { font: { family: 'Plus Jakarta Sans', weight: '600' } } },
        tooltip: {
          callbacks: {
            label: (c) => ` ${c.dataset.label}: ${rupiah(c.parsed.y)}`
          }
        }
      },
      scales: {
        x: { stacked: true },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: {
            callback: (val) => 'Rp' + (val >= 1000000 ? (val / 1000000).toFixed(1) + 'M' : (val / 1000).toFixed(0) + 'k')
          }
        }
      }
    }
  });
}

function renderReportMonthlyExpensesTable(monthlyExpenses) {
  const tbody = document.getElementById('reportMonthlyExpensesBody');
  const tfoot = document.getElementById('reportMonthlyExpensesFoot');
  const resetBtn = document.getElementById('btnExpensesShowAllMonths');
  if (!tbody || !tfoot) return;

  if (resetBtn) {
    resetBtn.style.display = selectedExpenseMonth !== 'ALL' ? 'inline-flex' : 'none';
  }

  if (!monthlyExpenses || monthlyExpenses.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:#927568; padding:24px;">Tidak ada catatan pengeluaran pada periode ini.</td></tr>`;
    tfoot.innerHTML = '';
    return;
  }

  let sumCnt = 0, sumCash = 0, sumBank = 0, sumTotal = 0;

  tbody.innerHTML = monthlyExpenses.map(m => {
    sumCnt += Number(m.expenseCount || 0);
    sumCash += Number(m.cashSourceAmount || 0);
    sumBank += Number(m.bankSourceAmount || 0);
    sumTotal += Number(m.totalAmount || 0);

    const isSelected = selectedExpenseMonth === m.month;
    const topCatsHtml = (m.categories || []).slice(0, 3).map(c =>
      `<span class="cat-mini-pill">${esc(c.category)} (${rupiah(c.amount)})</span>`
    ).join('');

    return `
      <tr class="month-row-clickable ${isSelected ? 'selected-month-row' : ''}" onclick="selectExpenseMonthFilter('${esc(m.month)}', true)">
        <td>
          <b style="color:var(--coffee);">${esc(formatMonthLabelID(m.month))}</b>
          ${isSelected ? '<span class="badge" style="background:var(--coffee); color:var(--cream); font-size:9px; margin-left:6px;">Dipilih</span>' : ''}
        </td>
        <td style="text-align:center; font-weight:700;">${m.expenseCount}</td>
        <td style="text-align:right; color:#1d4ed8;">${rupiah(m.cashSourceAmount)}</td>
        <td style="text-align:right; color:#047857;">${rupiah(m.bankSourceAmount)}</td>
        <td>${topCatsHtml || '<span style="color:#8c7365;">-</span>'}</td>
        <td style="text-align:right; font-weight:800; color:var(--danger);">${rupiah(m.totalAmount)}</td>
        <td style="text-align:right; font-weight:700; color:var(--coffee);">${m.sharePct}%</td>
        <td style="text-align:right;" class="no-print">
          <button type="button" class="btn btn-outline btn-sm" style="padding:3px 9px; font-size:11px;" onclick="event.stopPropagation(); selectExpenseMonthFilter('${esc(m.month)}', true)">
            Detail
          </button>
        </td>
      </tr>
    `;
  }).join('');

  tfoot.innerHTML = `
    <tr>
      <td style="padding:12px 14px;">TOTAL (${monthlyExpenses.length} Bulan)</td>
      <td style="text-align:center; padding:12px 14px;">${sumCnt}</td>
      <td style="text-align:right; color:#1d4ed8; padding:12px 14px;">${rupiah(sumCash)}</td>
      <td style="text-align:right; color:#047857; padding:12px 14px;">${rupiah(sumBank)}</td>
      <td style="padding:12px 14px;">-</td>
      <td style="text-align:right; color:var(--danger); padding:12px 14px;">${rupiah(sumTotal)}</td>
      <td style="text-align:right; color:var(--coffee); padding:12px 14px;">100%</td>
      <td class="no-print"></td>
    </tr>
  `;
}

function selectExpenseMonthFilter(ym, scrollToDetail = false) {
  selectedExpenseMonth = ym || 'ALL';
  const sel = document.getElementById('reportExpenseMonthFilter');
  if (sel) sel.value = selectedExpenseMonth;
  onExpenseMonthFilterChange(scrollToDetail);
}

function onExpenseMonthFilterChange(scrollToDetail = false) {
  const sel = document.getElementById('reportExpenseMonthFilter');
  if (sel) selectedExpenseMonth = sel.value || 'ALL';

  if (currentReportData) {
    renderReportMonthlyExpensesTable(currentReportData.monthlyExpenses || []);
    renderActiveExpenseCategoryBreakdown();
    renderReportExpenseItemsTable();
  }

  const catSub = document.getElementById('reportExpensesCatSubtitle');
  const itemSub = document.getElementById('reportExpenseItemsSubtitle');
  const monthText = selectedExpenseMonth === 'ALL'
    ? 'seluruh periode terpilih'
    : `bulan ${formatMonthLabelID(selectedExpenseMonth)}`;

  if (catSub) catSub.innerText = `Distribusi pengeluaran biaya toko per kategori pada ${monthText}`;
  if (itemSub) itemSub.innerText = `Seluruh catatan pengeluaran operasional pada ${monthText}`;

  if (scrollToDetail) {
    const target = document.getElementById('reportExpensesCatPanel');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function renderActiveExpenseCategoryBreakdown() {
  if (!currentReportData) return;
  let cats = [];
  let total = 0;

  if (selectedExpenseMonth === 'ALL') {
    cats = currentReportData.expensesByCategory || [];
    total = Number(currentReportData.financialSummary?.totalExpenses || 0);
  } else {
    const mObj = (currentReportData.monthlyExpenses || []).find(m => m.month === selectedExpenseMonth);
    cats = mObj ? (mObj.categories || []) : [];
    total = mObj ? Number(mObj.totalAmount || 0) : 0;
  }

  renderReportExpensesBreakdown(cats, total);
}

function renderReportExpenseItemsTable() {
  if (!currentReportData) return;
  const tbody = document.getElementById('reportExpenseItemsBody');
  const tfoot = document.getElementById('reportExpenseItemsFoot');
  if (!tbody || !tfoot) return;

  const q = (document.getElementById('reportExpenseSearch')?.value || '').trim().toLowerCase();
  const catFilter = document.getElementById('reportExpenseCatFilter')?.value || 'Semua';

  const list = (currentReportData.expenseRecords || []).filter(r => {
    if (selectedExpenseMonth !== 'ALL' && r.month !== selectedExpenseMonth) return false;
    if (catFilter !== 'Semua' && r.category !== catFilter) return false;
    if (q) {
      const match =
        (r.title || '').toLowerCase().includes(q) ||
        (r.category || '').toLowerCase().includes(q) ||
        (r.notes || '').toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:#927568; padding:22px;">Tidak ada catatan pengeluaran yang sesuai filter.</td></tr>`;
    tfoot.innerHTML = '';
    return;
  }

  let sumAmt = 0;
  tbody.innerHTML = list.map((r, idx) => {
    sumAmt += Number(r.amount || 0);
    const isBank = String(r.paymentSource || '').includes('Bank');
    return `
      <tr>
        <td style="text-align:center; color:#8c7365;">${idx + 1}</td>
        <td style="white-space:nowrap; font-size:12px;">${esc(formatHumanDate(r.expenseDate))}</td>
        <td><span class="status-badge" style="background:var(--cream); color:var(--coffee);">${esc(r.category)}</span></td>
        <td>
          <div style="font-weight:700; color:var(--coffee);">${esc(r.title)}</div>
          ${r.notes ? `<div style="font-size:11px; color:#8c7365;">${esc(r.notes)}</div>` : ''}
        </td>
        <td style="text-align:center;">
          <span class="badge" style="background:${isBank ? '#ecfdf5' : '#eff6ff'}; color:${isBank ? '#047857' : '#1d4ed8'}; font-size:10px;">
            ${esc(r.paymentSource)}
          </span>
        </td>
        <td style="text-align:right; font-weight:700; color:var(--danger);">${rupiah(r.amount)}</td>
      </tr>
    `;
  }).join('');

  tfoot.innerHTML = `
    <tr>
      <td colspan="5" style="text-align:right; padding:12px 14px;">TOTAL PENGELUARAN (${list.length} catatan):</td>
      <td style="text-align:right; color:var(--danger); padding:12px 14px;">${rupiah(sumAmt)}</td>
    </tr>
  `;
}

// =====================================================================
// SHARED CHARTS & EXISTING TABLES
// =====================================================================
function renderReportTrendChart(dailyTrend) {
  const canvas = document.getElementById('reportTrendChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  if (dailyTrend.length === 0) {
    const todayStr = formatReportDateYMD(new Date());
    dailyTrend = [{ date: todayStr, sales: 0, orders: 0 }];
  }

  const labels = dailyTrend.map(d => {
    const parts = d.date.split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}` : d.date;
  });
  const salesData = dailyTrend.map(d => d.sales);

  if (reportTrendChartInstance) {
    reportTrendChartInstance.destroy();
  }

  reportTrendChartInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: labels,
      datasets: [
        {
          label: 'Omset Penjualan (Rp)',
          data: salesData,
          backgroundColor: 'rgba(197, 155, 98, 0.75)',
          borderColor: '#c59b62',
          borderWidth: 1,
          borderRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'top',
          labels: { font: { family: 'Plus Jakarta Sans', weight: '600' } }
        },
        tooltip: {
          callbacks: {
            label: function (ctx) {
              return ' Omset: ' + rupiah(ctx.parsed.y);
            }
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            callback: function (val) {
              return 'Rp' + (val >= 1000000 ? (val / 1000000).toFixed(1) + 'M' : (val / 1000).toFixed(0) + 'k');
            }
          }
        }
      }
    }
  });
}

function renderReportExpenseChart(expensesByCategory) {
  const canvas = document.getElementById('reportExpenseChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  if (reportExpenseChartInstance) {
    reportExpenseChartInstance.destroy();
  }

  if (expensesByCategory.length === 0) {
    reportExpenseChartInstance = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['Tidak ada beban'],
        datasets: [{ data: [1], backgroundColor: ['#e5e7eb'] }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } }
      }
    });
    return;
  }

  const labels = expensesByCategory.map(e => e.category);
  const data = expensesByCategory.map(e => e.amount);
  const colors = [
    '#3b1f12', '#c59b62', '#ad3d2b', '#49633c', '#2563eb',
    '#d97706', '#9333ea', '#0d9488', '#64748b'
  ];

  reportExpenseChartInstance = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: labels,
      datasets: [{ data: data, backgroundColor: colors.slice(0, labels.length) }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'right',
          labels: { boxWidth: 12, font: { family: 'Plus Jakarta Sans', size: 11 } }
        },
        tooltip: {
          callbacks: {
            label: function (ctx) {
              return ` ${ctx.label}: ${rupiah(ctx.parsed)}`;
            }
          }
        }
      }
    }
  });
}

function renderReportPaymentMethods(payment) {
  const qrisSales = Number(payment.qrisSales || 0);
  const cashSales = Number(payment.cashSales || 0);
  const qrisCount = Number(payment.qrisCount || 0);
  const cashCount = Number(payment.cashCount || 0);
  const totalSales = qrisSales + cashSales;

  const qrisPct = totalSales > 0 ? Math.round((qrisSales / totalSales) * 100) : 0;
  const cashPct = totalSales > 0 ? Math.round((cashSales / totalSales) * 100) : 0;

  document.getElementById('rep-qris-sales').innerText = rupiah(qrisSales);
  document.getElementById('rep-qris-count').innerText = `${qrisCount} transaksi`;
  document.getElementById('rep-qris-pct').innerText = `${qrisPct}% dari total omset`;

  document.getElementById('rep-cash-sales').innerText = rupiah(cashSales);
  document.getElementById('rep-cash-count').innerText = `${cashCount} transaksi`;
  document.getElementById('rep-cash-pct').innerText = `${cashPct}% dari total omset`;
}

function populateReportCategoryFilter(itemSales) {
  const sel = document.getElementById('reportCategoryFilter');
  if (!sel) return;

  const currentVal = sel.value || 'Semua';
  const categories = Array.from(new Set(itemSales.map(i => i.category).filter(Boolean))).sort();

  let optionsHtml = '<option value="Semua">Semua Kategori</option>';
  categories.forEach(cat => {
    optionsHtml += `<option value="${esc(cat)}" ${cat === currentVal ? 'selected' : ''}>${esc(cat)}</option>`;
  });
  sel.innerHTML = optionsHtml;
}

function filterReportProducts() {
  if (!currentReportData) return;

  const searchInput = document.getElementById('reportProductSearch');
  const catFilter = document.getElementById('reportCategoryFilter');
  const tbody = document.getElementById('reportProductsTableBody');
  const tfoot = document.getElementById('reportProductsTableFoot');

  if (!tbody || !tfoot) return;

  const query = (searchInput?.value || '').trim().toLowerCase();
  const selectedCat = catFilter?.value || 'Semua';

    const sourceItems = getActiveSalesProductItems();
    const items = sourceItems.filter(item => {
      const matchesSearch = !query ||
        (item.productName || '').toLowerCase().includes(query) ||
        (item.productId || '').toLowerCase().includes(query);
      const matchesCat = (selectedCat === 'Semua') || (item.category === selectedCat);
      return matchesSearch && matchesCat;
    });

    if (items.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: #927568; padding: 24px;">Tidak ada produk yang sesuai dengan filter pencarian.</td></tr>`;
      tfoot.innerHTML = '';
      return;
    }

    let totalQty = 0;
    let totalSales = 0;
    let totalCogs = 0;
    let totalGross = 0;

    tbody.innerHTML = items.map((item, idx) => {
      totalQty += item.qtySold;
      totalSales += item.totalSales;
      totalCogs += item.totalCogs;
      totalGross += item.grossProfit;

      const marginColor = item.marginPct >= 50 ? 'var(--success)' : (item.marginPct >= 20 ? 'var(--warning)' : 'var(--danger)');

      return `
      <tr>
        <td style="text-align:center; color:#8c7365;">${idx + 1}</td>
        <td>
          <div style="font-weight: 700; color: var(--coffee);">${esc(item.productName)}</div>
          <div style="font-size: 11px; color: #8c7365;">ID: ${esc(item.productId)}</div>
        </td>
        <td><span class="status-badge" style="background:var(--cream); color:var(--coffee);">${esc(item.category || '-')}</span></td>
        <td style="text-align:center; font-weight:700;">${item.qtySold}</td>
        <td style="text-align:right; color:#8c7365;">${rupiah(item.cogsPerUnit)}</td>
        <td style="text-align:right; font-weight:700; color:var(--coffee);">${rupiah(item.totalSales)}</td>
        <td style="text-align:right; color:#b45309;">${rupiah(item.totalCogs)}</td>
        <td style="text-align:right; font-weight:700; color:${item.grossProfit >= 0 ? 'var(--success)' : 'var(--danger)'};">${rupiah(item.grossProfit)}</td>
        <td style="text-align:right; font-weight:800; color:${marginColor};">${item.marginPct}%</td>
      </tr>
    `;
    }).join('');

    const overallMargin = totalSales > 0 ? ((totalGross / totalSales) * 100).toFixed(1) : 0;

    tfoot.innerHTML = `
    <tr>
      <td colspan="3" style="text-align:right; padding: 12px 14px;">TOTAL KESELURUHAN:</td>
      <td style="text-align:center; padding: 12px 14px;">${totalQty} pcs</td>
      <td style="text-align:right; padding: 12px 14px;">-</td>
      <td style="text-align:right; color:var(--coffee); padding: 12px 14px;">${rupiah(totalSales)}</td>
      <td style="text-align:right; color:#b45309; padding: 12px 14px;">${rupiah(totalCogs)}</td>
      <td style="text-align:right; color:${totalGross >= 0 ? 'var(--success)' : 'var(--danger)'}; padding: 12px 14px;">${rupiah(totalGross)}</td>
      <td style="text-align:right; color:var(--coffee); padding: 12px 14px;">${overallMargin}%</td>
    </tr>
  `;
  }

function renderReportExpensesBreakdown(expensesByCategory, totalExpenses) {
      const tbody = document.getElementById('reportExpensesBreakdownBody');
      const tfoot = document.getElementById('reportExpensesBreakdownFoot');
      if (!tbody) return;

      if (expensesByCategory.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: #927568; padding: 20px;">Tidak ada catatan beban operasional pada bulan/periode ini.</td></tr>`;
        if (tfoot) tfoot.innerHTML = '';
        return;
      }

      let sumCnt = 0;
      let sumAmt = 0;

      tbody.innerHTML = expensesByCategory.map((exp, idx) => {
        sumCnt += Number(exp.count || 0);
        sumAmt += Number(exp.amount || 0);
        const pct = totalExpenses > 0 ? ((exp.amount / totalExpenses) * 100).toFixed(1) : 0;
        return `
      <tr>
        <td style="text-align:center; color:#8c7365;">${idx + 1}</td>
        <td><b style="color:var(--coffee);">${esc(exp.category)}</b></td>
        <td style="text-align:center; font-weight:700;">${exp.count} kali</td>
        <td style="text-align:right; font-weight:700; color:var(--danger);">${rupiah(exp.amount)}</td>
        <td style="text-align:right; font-weight:700; color:var(--coffee);">${pct}%</td>
      </tr>
    `;
      }).join('');

      if (tfoot) {
        tfoot.innerHTML = `
      <tr>
        <td colspan="2" style="text-align:right; padding:12px 14px;">TOTAL PENGELUARAN:</td>
        <td style="text-align:center; padding:12px 14px;">${sumCnt} kali</td>
        <td style="text-align:right; color:var(--danger); padding:12px 14px;">${rupiah(sumAmt)}</td>
        <td style="text-align:right; color:var(--coffee); padding:12px 14px;">100%</td>
      </tr>
    `;
      }
    }

function renderReportDebtSection(debtReport = {}, finSummary = {}) {
      const totalLoan = Number(debtReport.totalLoan || 0);
      const totalPaid = Number(debtReport.totalPaid || 0);
      const remaining = Number(debtReport.remainingBalance || 0);
      const periodPaid = Number(debtReport.periodPaymentsTotal || 0);
      const netProfit = Number(finSummary.netProfit || 0);
      const freeCashflow = netProfit - periodPaid;

      const elLoan = document.getElementById('rep-total-debt');
      const elPaid = document.getElementById('rep-total-debt-paid');
      const elRem = document.getElementById('rep-total-debt-remaining');
      const elPeriodPaid = document.getElementById('rep-period-debt-paid');

      if (elLoan) elLoan.innerText = rupiah(totalLoan);
      if (elPaid) elPaid.innerText = rupiah(totalPaid);
      if (elRem) elRem.innerText = rupiah(remaining);
      if (elPeriodPaid) elPeriodPaid.innerText = rupiah(periodPaid);

      const elCfNetProfit = document.getElementById('rep-cf-net-profit');
      const elCfDebtPaid = document.getElementById('rep-cf-debt-paid');
      const elCfFree = document.getElementById('rep-cf-free-cashflow');
      const elCfStatus = document.getElementById('rep-cf-status-badge');

      if (elCfNetProfit) elCfNetProfit.innerText = rupiah(netProfit);
      if (elCfDebtPaid) elCfDebtPaid.innerText = rupiah(periodPaid);
      if (elCfFree) {
        elCfFree.innerText = rupiah(freeCashflow);
        elCfFree.style.color = freeCashflow >= 0 ? 'var(--success)' : 'var(--danger)';
      }
      if (elCfStatus) {
        if (periodPaid === 0 && totalLoan === 0) {
          elCfStatus.innerHTML = `<span class="badge" style="background:#efe0c8; color:#6b4329;"><i class="fa-solid fa-circle-info"></i> Tidak Ada Cicilan</span>`;
        } else if (freeCashflow >= 0) {
          elCfStatus.innerHTML = `<span class="badge" style="background:#16a34a; color:#fff;"><i class="fa-solid fa-circle-check"></i> Cash Flow Sehat (Laba menutup cicilan)</span>`;
        } else {
          elCfStatus.innerHTML = `<span class="badge" style="background:#ef4444; color:#fff;"><i class="fa-solid fa-triangle-exclamation"></i> Defisit Kas (Cicilan melebihi laba toko)</span>`;
        }
      }

      const debtTbody = document.getElementById('reportDebtsTableBody');
      const debtsList = debtReport.debtsList || [];
      if (debtTbody) {
        if (debtsList.length === 0) {
          debtTbody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #927568; padding: 20px;">Tidak ada data pinjaman modal usaha.</td></tr>`;
        } else {
          debtTbody.innerHTML = debtsList.map(d => {
            const isPaid = (d.status || '').toLowerCase() === 'paid off' || (Number(d.loanAmount) > 0 && Number(d.remainingBalance) <= 0);
            const statusBadge = isPaid
              ? `<span class="badge" style="background:#16a34a; color:#fff; font-size:10px;"><i class="fa-solid fa-circle-check"></i> Lunas</span>`
              : `<span class="badge" style="background:#d97706; color:#fff; font-size:10px;"><i class="fa-solid fa-clock"></i> Aktif</span>`;
            return `
          <tr>
            <td><b style="color:var(--coffee);">${esc(d.creditorName)}</b><br><small style="color:#8c7365;">${esc(d.debtNo)}</small></td>
            <td style="white-space:nowrap;">${esc(d.loanDate)}</td>
            <td style="text-align:right; font-weight:700;">${rupiah(d.loanAmount)}</td>
            <td style="text-align:right; font-weight:700; color:var(--success);">${rupiah(d.totalPaid)}</td>
            <td style="text-align:right; font-weight:700; color:${d.remainingBalance > 0 ? 'var(--danger)' : '#16a34a'};">${rupiah(d.remainingBalance)}</td>
            <td style="text-align:center;">${d.progressPct || 0}%</td>
            <td style="text-align:center;">${statusBadge}</td>
          </tr>
        `;
          }).join('');
        }
      }

      const payTbody = document.getElementById('reportPeriodPaymentsBody');
      const periodPayments = debtReport.periodPayments || [];
      if (payTbody) {
        if (periodPayments.length === 0) {
          payTbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #927568; padding: 20px;">Tidak ada pembayaran cicilan hutang pada periode ini.</td></tr>`;
        } else {
          payTbody.innerHTML = periodPayments.map((p, idx) => `
        <tr>
          <td style="text-align:center; color:#8c7365;">${idx + 1}</td>
          <td style="white-space:nowrap;">${esc(p.paymentDate)}</td>
          <td><code>${esc(p.paymentNo)}</code></td>
          <td><b>${esc(p.creditorName)}</b></td>
          <td style="text-align:right; font-weight:700; color:var(--success);">${rupiah(p.amount)}</td>
          <td><span class="badge" style="background:#efe0c8; color:#6b4329; font-size:10px;">${esc(p.paymentMethod)}</span> ${esc(p.notes || '')}</td>
        </tr>
      `).join('');
        }
      }
    }

function renderReportCashSection(cashReport = {}) {
      const drawerBal = Number(cashReport.drawerCashBalance || 0);
      const bankBal = Number(cashReport.bankBalance || 0);
      const totalBal = Number(cashReport.totalLiquidCash != null ? cashReport.totalLiquidCash : (drawerBal + bankBal));

      const flow = cashReport.periodFlow || {};
      const cashIn = Number(flow.cashIn || 0);
      const qrisIn = Number(flow.qrisIn || 0);
      const cashLoan = Number(flow.cashLoan || 0);
      const bankLoan = Number(flow.bankLoan || 0);
      const totalIn = Number(flow.totalIn != null ? flow.totalIn : (cashIn + qrisIn + cashLoan + bankLoan));

      const cashExp = Number(flow.cashExpense || 0);
      const bankExp = Number(flow.bankExpense || 0);
      const cashDebt = Number(flow.cashDebtPaid || 0);
      const bankDebt = Number(flow.bankDebtPaid || 0);
      const cashToBank = Number(flow.cashToBank || 0);
      const totalOut = Number(flow.totalOut != null ? flow.totalOut : (cashExp + bankExp + cashDebt + bankDebt));

      const drawerNet = Number(flow.drawerNet != null ? flow.drawerNet : (cashIn + cashLoan - (cashExp + cashDebt + cashToBank)));
      const bankNet = Number(flow.bankNet != null ? flow.bankNet : (qrisIn + bankLoan + cashToBank - (bankExp + bankDebt)));
      const periodNet = Number(flow.periodNet != null ? flow.periodNet : (totalIn - totalOut));

      const elDrawerBal = document.getElementById('rep-cash-drawer-balance');
      const elBankBal = document.getElementById('rep-cash-bank-balance');
      const elTotalBal = document.getElementById('rep-cash-total-balance');

      if (elDrawerBal) elDrawerBal.innerText = rupiah(drawerBal);
      if (elBankBal) elBankBal.innerText = rupiah(bankBal);
      if (elTotalBal) elTotalBal.innerText = rupiah(totalBal);

      const elTotalIn = document.getElementById('rep-cashflow-total-in');
      const elTotalOut = document.getElementById('rep-cashflow-total-out');
      const elPeriodNet = document.getElementById('rep-cashflow-period-net');
      const elNetBadge = document.getElementById('rep-cashflow-net-badge');

      if (elTotalIn) elTotalIn.innerText = rupiah(totalIn);
      if (elTotalOut) elTotalOut.innerText = rupiah(totalOut);
      if (elPeriodNet) {
        elPeriodNet.innerText = (periodNet >= 0 ? '+' : '') + rupiah(periodNet);
        elPeriodNet.style.color = periodNet >= 0 ? 'var(--success)' : 'var(--danger)';
      }

      if (elNetBadge) {
        if (periodNet > 0) {
          elNetBadge.innerHTML = `<span class="badge" style="background:#16a34a; color:#fff; font-size:11px;"><i class="fa-solid fa-arrow-trend-up"></i> Surplus Kas (+${rupiah(periodNet)})</span>`;
        } else if (periodNet < 0) {
          elNetBadge.innerHTML = `<span class="badge" style="background:#ef4444; color:#fff; font-size:11px;"><i class="fa-solid fa-arrow-trend-down"></i> Defisit Kas (${rupiah(periodNet)})</span>`;
        } else {
          elNetBadge.innerHTML = `<span class="badge" style="background:#6b7280; color:#fff; font-size:11px;"><i class="fa-solid fa-equals"></i> Kas Berimbang</span>`;
        }
      }

      const elFlowCashIn = document.getElementById('rep-flow-cash-in');
      const elFlowQrisIn = document.getElementById('rep-flow-qris-in');
      const elFlowCashLoan = document.getElementById('rep-flow-cash-loan');
      const elFlowBankLoan = document.getElementById('rep-flow-bank-loan');
      const elFlowCashExp = document.getElementById('rep-flow-cash-exp');
      const elFlowBankExp = document.getElementById('rep-flow-bank-exp');
      const elFlowCashDebt = document.getElementById('rep-flow-cash-debt');
      const elFlowBankDebt = document.getElementById('rep-flow-bank-debt');
      const elFlowCashToBank = document.getElementById('rep-flow-cash-tobank');
      const elFlowDrawerAdj = document.getElementById('rep-flow-drawer-adj');
      const elFlowBankAdj = document.getElementById('rep-flow-bank-adj');
      const elFlowDrawerNet = document.getElementById('rep-flow-drawer-net');
      const elFlowBankNet = document.getElementById('rep-flow-bank-net');

      const drawerAdj = Number(flow.drawerAdj || 0);
      const bankAdj = Number(flow.bankAdj || 0);

      if (elFlowCashIn) elFlowCashIn.innerText = rupiah(cashIn);
      if (elFlowQrisIn) elFlowQrisIn.innerText = rupiah(qrisIn);
      if (elFlowCashLoan) elFlowCashLoan.innerText = rupiah(cashLoan);
      if (elFlowBankLoan) elFlowBankLoan.innerText = rupiah(bankLoan);
      if (elFlowCashExp) elFlowCashExp.innerText = rupiah(cashExp);
      if (elFlowBankExp) elFlowBankExp.innerText = rupiah(bankExp);
      if (elFlowCashDebt) elFlowCashDebt.innerText = rupiah(cashDebt);
      if (elFlowBankDebt) elFlowBankDebt.innerText = rupiah(bankDebt);
      if (elFlowCashToBank) elFlowCashToBank.innerText = rupiah(cashToBank);
      if (elFlowDrawerAdj) elFlowDrawerAdj.innerText = (drawerAdj >= 0 ? '+' : '') + rupiah(drawerAdj);
      if (elFlowBankAdj) elFlowBankAdj.innerText = (bankAdj >= 0 ? '+' : '') + rupiah(bankAdj);

      if (elFlowDrawerNet) {
        elFlowDrawerNet.innerText = (drawerNet >= 0 ? '+' : '') + rupiah(drawerNet);
        elFlowDrawerNet.style.color = drawerNet >= 0 ? 'var(--success)' : 'var(--danger)';
      }
      if (elFlowBankNet) {
        elFlowBankNet.innerText = (bankNet >= 0 ? '+' : '') + rupiah(bankNet);
        elFlowBankNet.style.color = bankNet >= 0 ? 'var(--success)' : 'var(--danger)';
      }
    }

// =====================================================================
// CSV EXPORTS (FULL, SALES MONTHLY, EXPENSES MONTHLY)
// =====================================================================
function triggerCsvDownload(csvText, filename) {
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }

function downloadSalesReportCSV() {
      if (!currentReportData) {
        alert('Belum ada data laporan penjualan untuk di-export.');
        return;
      }
      const mSales = currentReportData.monthlySales || [];
      const items = getActiveSalesProductItems();
      const ordersList = (currentReportData.salesOrders || []).filter(o => selectedSalesMonth === 'ALL' || o.month === selectedSalesMonth);

      let csv = 'DJACO COFFEE - LAPORAN PENJUALAN PER BULAN\n';
      csv += `Periode;${reportStartDateVal} s/d ${reportEndDateVal}\n`;
      csv += `Filter Bulan Detail;${selectedSalesMonth === 'ALL' ? 'Semua Bulan' : formatMonthLabelID(selectedSalesMonth)}\n`;
      csv += `Tanggal Export;${new Date().toLocaleString('id-ID')}\n\n`;

      csv += '=== BREAKDOWN PENJUALAN PER BULAN ===\n';
      csv += 'Bulan;Jumlah Order;Qty Item;Penjualan Tunai (Rp);Penjualan QRIS (Rp);Total Omset (Rp);Total HPP (Rp);Laba Kotor (Rp);Margin (%)\n';
      mSales.forEach(m => {
        csv += `"${formatMonthLabelID(m.month)}";${m.orderCount};${m.qtySold};${m.cashSales};${m.qrisSales};${m.totalSales};${m.totalCogs};${m.grossProfit};${m.marginPct}%\n`;
      });
      csv += '\n';

      csv += '=== RINCIAN PENJUALAN PER PRODUK ===\n';
      csv += 'Product ID;Nama Produk;Kategori;Qty Terjual;HPP/Unit (Rp);Total Omset (Rp);Total HPP (Rp);Laba Kotor (Rp);Margin (%)\n';
      items.forEach(item => {
        csv += `"${item.productId}";"${(item.productName || '').replace(/;/g, ',')}";"${(item.category || '').replace(/;/g, ',')}";${item.qtySold};${item.cogsPerUnit};${item.totalSales};${item.totalCogs};${item.grossProfit};${item.marginPct}%\n`;
      });
      csv += '\n';

      csv += '=== DAFTAR TRANSAKSI PENJUALAN ===\n';
      csv += 'Tanggal;Invoice;Pembeli;Item;Metode;Status;Total (Rp)\n';
      ordersList.forEach(o => {
        csv += `"${o.orderDate}";"${o.invoiceNo}";"${(o.customerName || '').replace(/;/g, ',')}";"${(o.itemsSummary || '').replace(/;/g, ',')}";"${o.paymentMethod}";"${o.status}";${o.total}\n`;
      });

      triggerCsvDownload(csv, `Laporan_Penjualan_DjaCo_${reportStartDateVal}_sd_${reportEndDateVal}.csv`);
      showToast('Laporan Penjualan CSV berhasil di-download!');
    }

function downloadExpensesReportCSV() {
      if (!currentReportData) {
        alert('Belum ada data laporan pengeluaran untuk di-export.');
        return;
      }
      const mExp = currentReportData.monthlyExpenses || [];
      const records = (currentReportData.expenseRecords || []).filter(r => selectedExpenseMonth === 'ALL' || r.month === selectedExpenseMonth);

      let csv = 'DJACO COFFEE - LAPORAN PENGELUARAN PER BULAN\n';
      csv += `Periode;${reportStartDateVal} s/d ${reportEndDateVal}\n`;
      csv += `Filter Bulan Detail;${selectedExpenseMonth === 'ALL' ? 'Semua Bulan' : formatMonthLabelID(selectedExpenseMonth)}\n`;
      csv += `Tanggal Export;${new Date().toLocaleString('id-ID')}\n\n`;

      csv += '=== BREAKDOWN PENGELUARAN PER BULAN ===\n';
      csv += 'Bulan;Jumlah Catatan;Kas Laci (Rp);Transfer Bank (Rp);Total Pengeluaran (Rp);Porsi (%)\n';
      mExp.forEach(m => {
        csv += `"${formatMonthLabelID(m.month)}";${m.expenseCount};${m.cashSourceAmount};${m.bankSourceAmount};${m.totalAmount};${m.sharePct}%\n`;
      });
      csv += '\n';

      csv += '=== DAFTAR RINCIAN ITEM PENGELUARAN ===\n';
      csv += 'Tanggal;Bulan;Kategori;Keterangan;Sumber Dana;Nominal (Rp);Catatan\n';
      records.forEach(r => {
        csv += `"${r.expenseDate}";"${formatMonthLabelID(r.month)}";"${(r.category || '').replace(/;/g, ',')}";"${(r.title || '').replace(/;/g, ',')}";"${r.paymentSource}";${r.amount};"${(r.notes || '').replace(/;/g, ',')}"\n`;
      });

      triggerCsvDownload(csv, `Laporan_Pengeluaran_DjaCo_${reportStartDateVal}_sd_${reportEndDateVal}.csv`);
      showToast('Laporan Pengeluaran CSV berhasil di-download!');
    }

function downloadReportsCSV() {
      if (!currentReportData) {
        alert('Belum ada data laporan untuk di-export.');
        return;
      }

      const fin = currentReportData.financialSummary || {};
      const pay = currentReportData.paymentMethods || {};
      const items = currentReportData.itemSales || [];
      const expenses = currentReportData.expensesByCategory || [];
      const mPL = currentReportData.monthlyPL || [];
      const mSales = currentReportData.monthlySales || [];
      const mExp = currentReportData.monthlyExpenses || [];

      let csv = '';
      csv += 'DJACO COFFEE - LAPORAN KEUANGAN, PENJUALAN & PENGELUARAN LENGKAP\n';
      csv += `Periode;${reportStartDateVal} s/d ${reportEndDateVal}\n`;
      csv += `Tanggal Export;${new Date().toLocaleString('id-ID')}\n\n`;

      csv += '=== RINGKASAN EKSEKUTIF LABA RUGI (INCOME STATEMENT) ===\n';
      csv += `Komponen;Nominal (Rp);Keterangan / Rasio\n`;
      csv += `Total Penjualan Bersih (Net Sales);${fin.netSales || 0};${fin.completedOrders || 0} Transaksi Sukses\n`;
      csv += `HPP Bahan Baku (COGS);${fin.totalCogs || 0};Biaya Bahan Baku Terpakai\n`;
      csv += `Laba Kotor (Gross Profit);${fin.grossProfit || 0};Gross Margin: ${fin.grossMarginPct || 0}%\n`;
      csv += `Beban Operasional Toko (Opex);${fin.totalExpenses || 0};Biaya Operasional\n`;
      csv += `Laba Bersih Toko (Net Profit);${fin.netProfit || 0};Net Margin: ${fin.netMarginPct || 0}%\n\n`;

      csv += '=== REKAP LABA RUGI (P&L) PER BULAN ===\n';
      csv += 'Bulan;Order;Omset (Rp);HPP (Rp);Laba Kotor (Rp);Pengeluaran (Rp);Laba Bersih (Rp)\n';
      mPL.forEach(m => {
        csv += `"${formatMonthLabelID(m.month)}";${m.orderCount};${m.sales};${m.cogs};${m.grossProfit};${m.expenses};${m.netProfit}\n`;
      });
      csv += '\n';

      csv += '=== LAPORAN PENJUALAN PER BULAN ===\n';
      csv += 'Bulan;Order;Qty Item;Tunai (Rp);QRIS (Rp);Total Omset (Rp);HPP (Rp);Laba Kotor (Rp);Margin (%)\n';
      mSales.forEach(m => {
        csv += `"${formatMonthLabelID(m.month)}";${m.orderCount};${m.qtySold};${m.cashSales};${m.qrisSales};${m.totalSales};${m.totalCogs};${m.grossProfit};${m.marginPct}%\n`;
      });
      csv += '\n';

      csv += '=== LAPORAN PENGELUARAN PER BULAN ===\n';
      csv += 'Bulan;Catatan;Kas Laci (Rp);Transfer Bank (Rp);Total Pengeluaran (Rp);Porsi (%)\n';
      mExp.forEach(m => {
        csv += `"${formatMonthLabelID(m.month)}";${m.expenseCount};${m.cashSourceAmount};${m.bankSourceAmount};${m.totalAmount};${m.sharePct}%\n`;
      });
      csv += '\n';

      csv += '=== DISTRIBUSI METODE PEMBAYARAN ===\n';
      csv += `Metode Pembayaran;Total Nominal (Rp);Jumlah Transaksi\n`;
      csv += `QRIS Dinamis;${pay.qrisSales || 0};${pay.qrisCount || 0}\n`;
      csv += `Pembayaran Tunai (Cash);${pay.cashSales || 0};${pay.cashCount || 0}\n\n`;

      csv += '=== RINCIAN KINERJA PENJUALAN PER PRODUK ===\n';
      csv += 'Product ID;Nama Produk;Kategori;Qty Terjual;HPP Per Unit (Rp);Total Omset (Rp);Total HPP (Rp);Laba Kotor (Rp);Margin (%)\n';
      items.forEach(item => {
        const cleanName = (item.productName || '').replace(/;/g, ',');
        const cleanCat = (item.category || '').replace(/;/g, ',');
        csv += `"${item.productId}";"${cleanName}";"${cleanCat}";${item.qtySold};${item.cogsPerUnit};${item.totalSales};${item.totalCogs};${item.grossProfit};${item.marginPct}%\n`;
      });
      csv += '\n';

      csv += '=== RINCIAN BEBAN OPERASIONAL PER KATEGORI ===\n';
      csv += 'Kategori Beban;Jumlah Transaksi;Total Pengeluaran (Rp)\n';
      expenses.forEach(e => {
        csv += `"${e.category}";${e.count};${e.amount}\n`;
      });
      csv += '\n';

      const cash = currentReportData.cashReport || {};
      const cFlow = cash.periodFlow || {};
      csv += '=== LAPORAN ARUS KAS & SALDO KAS USAHA ===\n';
      csv += 'Komponen Kas;Nominal (Rp);Keterangan\n';
      csv += `Saldo Kas Tunai Fisik (Laci Kasir);${cash.drawerCashBalance || 0};Uang Fisik di Toko Saat Ini\n`;
      csv += `Saldo Rekening Bank & QRIS;${cash.bankBalance || 0};Saldo Rekening Usaha Saat Ini\n`;
      csv += `Total Kas Likuid Usaha;${cash.totalLiquidCash || 0};Total Uang Kas Tersedia Saat Ini\n`;
      csv += `Total Uang Kas Masuk Periode Ini;${cFlow.totalIn || 0};Penjualan Tunai + QRIS + Modal Pinjaman Masuk\n`;
      csv += `Total Uang Kas Keluar Periode Ini;${cFlow.totalOut || 0};Beban Operasional + Cicilan Hutang\n`;
      csv += `Arus Kas Bersih Periode Ini;${cFlow.periodNet || 0};Net Cash Flow Periode Ini\n\n`;

      triggerCsvDownload(csv, `Laporan_Keuangan_DjaCo_${reportStartDateVal}_sd_${reportEndDateVal}.csv`);
      showToast('Laporan CSV lengkap berhasil di-download!');
    }

function printFinancialReport() {
      document.body.classList.add('printing-report');
      window.print();
      window.onafterprint = () => {
        document.body.classList.remove('printing-report');
      };
    }

// Expose functions globally
window.switchReportSubtab = switchReportSubtab;
  window.jumpToMonthlyDetail = jumpToMonthlyDetail;
  window.setReportPeriod = setReportPeriod;
  window.applyCustomReportDates = applyCustomReportDates;
  window.selectSalesMonthFilter = selectSalesMonthFilter;
  window.onSalesMonthFilterChange = onSalesMonthFilterChange;
  window.selectExpenseMonthFilter = selectExpenseMonthFilter;
  window.onExpenseMonthFilterChange = onExpenseMonthFilterChange;
  window.filterReportProducts = filterReportProducts;
  window.renderReportSalesOrdersTable = renderReportSalesOrdersTable;
  window.renderReportExpenseItemsTable = renderReportExpenseItemsTable;
  window.downloadSalesReportCSV = downloadSalesReportCSV;
  window.downloadExpensesReportCSV = downloadExpensesReportCSV;
  window.downloadReportsCSV = downloadReportsCSV;
  window.printFinancialReport = printFinancialReport;
