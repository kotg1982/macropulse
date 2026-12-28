import {
    inflationMonthly,
    inflationHistorical,
    inflationDetailedItems,
    getTimeSlicedSeries
} from '../data-fallback.js';

let infView = 'core';
let infTimeframe = '6y';
let infDetailMode = 'mom';
let infMainChartInstance = null;
let infBreakdownChartInstance = null;

export const inflationHeader = {
    titleHtml: '미국 물가 현황 <span class="text-sm font-medium text-slate-400 hidden sm:inline">(CPI · PCE · Supercore)</span>',
    badgesHtml: `
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-navy-800/90 border border-blue-400/15 text-slate-300">
            <span class="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
            2026년 11월 BLS CPI · BEA PCE 공식 기준
        </span>
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-400/25 text-sky-300 font-medium tabular-nums">
            역사 데이터: 1970~2026
        </span>`,
    footerNote: '헤드라인·코어·슈퍼코어 CPI, 연준 기준 PCE, 세부 품목 변동폭 및 1970년~2026년 장기 물가 시계열을 제공합니다.'
};

export function renderInflationMainChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('infMainChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (infMainChartInstance) infMainChartInstance.destroy();

    const { isHistorical, data } = getTimeSlicedSeries(inflationMonthly, inflationHistorical, infTimeframe);
    const labels = data.labels;
    const titleEl = document.getElementById('infChartTitle');
    const subEl = document.getElementById('infChartSubtitle');
    const ptRadius = labels.length > 40 ? 0 : 3;

    let datasets = [];
    const scales = {
        x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
        y: {
            type: 'linear', position: 'left',
            title: { display: true, text: '상승률 (%)', color: '#60a5fa', font: { size: 11 } },
            grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
            ticks: { color: '#94a3b8', callback: v => `${v > 0 ? '+' : ''}${v.toFixed(1)}%` }
        }
    };

    if (infView === 'core') {
        titleEl.textContent = isHistorical ? '헤드라인 · 코어 · 슈퍼코어 CPI 장기 역사 (1970~2026)' : '미국 헤드라인 · 코어 · 슈퍼코어 CPI 추이';
        subEl.textContent = '전년동월비(YoY, %) 기준 · 연준 물가 목표선(2.0%) 비교';
        datasets = [
            {
                type: 'line', label: '헤드라인 CPI (%)', data: data.cpi,
                borderColor: '#38bdf8', backgroundColor: 'rgba(56, 189, 248, 0.1)',
                borderWidth: 2.4, fill: true, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '코어 CPI (%)', data: data.coreCpi,
                borderColor: '#818cf8', borderWidth: 2.2, fill: false, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '슈퍼코어 CPI (%)', data: data.supercore,
                borderColor: '#34d399', borderWidth: 2.2, fill: false, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '연준 목표 (2.0%)', data: labels.map(() => 2.0),
                borderColor: '#f59e0b', borderWidth: 1.6, borderDash: [6, 6], pointRadius: 0, fill: false
            }
        ];
    } else if (infView === 'pce') {
        titleEl.textContent = isHistorical ? 'CPI vs 연준 기준 PCE 장기 역사 비교 (1970~2026)' : 'CPI vs 연준 공식 PCE 물가 비교';
        subEl.textContent = 'BLS 소비자물가(CPI)와 BEA 개인소비지출물가(PCE) 전년비(%) 비교';
        datasets = [
            {
                type: 'line', label: '코어 PCE (연준 기준, %)', data: data.corePce,
                borderColor: '#f43f5e', backgroundColor: 'rgba(244, 63, 94, 0.1)',
                borderWidth: 2.5, fill: true, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '헤드라인 PCE (%)', data: data.pce,
                borderColor: '#fbbf24', borderWidth: 2, fill: false, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '코어 CPI (%)', data: data.coreCpi,
                borderColor: '#818cf8', borderWidth: 2, borderDash: [5, 4], fill: false, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '연준 목표 (2.0%)', data: labels.map(() => 2.0),
                borderColor: '#34d399', borderWidth: 1.6, borderDash: [6, 6], pointRadius: 0, fill: false
            }
        ];
    } else if (infView === 'components') {
        titleEl.textContent = isHistorical ? '주거비 · 식료품 · 에너지 세부 항목 장기 추이 (1970~2026)' : 'CPI 주요 세부 항목별 추이 (주거비 · 식료품 · 에너지)';
        subEl.textContent = '좌축: 주거비·식료품 YoY(%) · 우축: 변동성이 큰 에너지 YoY(%)';
        datasets = [
            {
                type: 'line', label: '주거비 Shelter (%)', data: data.shelter,
                borderColor: '#818cf8', borderWidth: 2.4, fill: false, tension: 0.25, pointRadius: ptRadius, yAxisID: 'y'
            },
            {
                type: 'line', label: '식료품 Food (%)', data: data.food,
                borderColor: '#34d399', borderWidth: 2.2, fill: false, tension: 0.25, pointRadius: ptRadius, yAxisID: 'y'
            },
            {
                type: 'bar', label: '에너지 Energy (우축, %)', data: data.energy,
                backgroundColor: data.energy.map(v => v >= 0 ? 'rgba(244, 63, 94, 0.35)' : 'rgba(56, 189, 248, 0.35)'),
                borderRadius: 3, barPercentage: 0.65, yAxisID: 'y1'
            }
        ];
        scales.y1 = {
            type: 'linear', position: 'right',
            title: { display: true, text: '에너지 YoY (%)', color: '#fb7185', font: { size: 11 } },
            grid: { drawOnChartArea: false }, border: { display: false },
            ticks: { color: '#fb7185', callback: v => `${v > 0 ? '+' : ''}${v}%` }
        };
    } else {
        titleEl.textContent = isHistorical ? '물가 전월비(MoM) 월평균 모멘텀 장기 추이' : '단기 물가 변동성: 전월비(MoM) 모멘텀 추이';
        subEl.textContent = '전월 대비 상승률(%) · 0.17% 이하 유지 시 연율 2.0% 목표 달성';
        datasets = [
            {
                type: 'bar', label: '헤드라인 CPI MoM (%)', data: data.cpiMoM,
                backgroundColor: data.cpiMoM.map(v => v < 0 ? 'rgba(52, 211, 153, 0.78)' : 'rgba(56, 189, 248, 0.55)'),
                borderRadius: 4, barPercentage: 0.65, order: 3
            },
            {
                type: 'line', label: '코어 CPI MoM (%)', data: data.coreCpiMoM,
                borderColor: '#818cf8', borderWidth: 2.2, fill: false, tension: 0.25, pointRadius: ptRadius, order: 2
            },
            {
                type: 'line', label: '슈퍼코어 MoM (%)', data: data.supercoreMoM,
                borderColor: '#f59e0b', borderWidth: 2, fill: false, tension: 0.25, pointRadius: ptRadius, order: 1
            }
        ];
    }

    infMainChartInstance = new Chart(ctx, {
        data: { labels, datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: {
                    position: 'top', align: 'end',
                    labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8, padding: 14, color: '#cbd5e1', font: { size: 12 } }
                },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.96)', titleColor: '#f8fafc', bodyColor: '#e2e8f0',
                    borderColor: 'rgba(96, 165, 250, 0.35)', borderWidth: 1, padding: 12, cornerRadius: 10,
                    callbacks: {
                        title: items => isHistorical ? `${items[0].label}년 (연평균)` : `20${items[0].label.replace('.', '년 ')}월`,
                        label: c => ` ${c.dataset.label}: ${c.parsed.y > 0 ? '+' : ''}${c.parsed.y.toFixed(1)}%`
                    }
                }
            },
            scales
        }
    });
}

export function renderInflationBreakdownChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('infBreakdownChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (infBreakdownChartInstance) infBreakdownChartInstance.destroy();

    const isMoM = infDetailMode === 'mom';
    const titleEl = document.getElementById('infDetailChartTitle');
    const subEl = document.getElementById('infDetailChartSub');
    titleEl.textContent = isMoM ? '11월 세부 항목별 변동폭 (전월비 MoM)' : '11월 세부 항목별 물가 수준 (전년비 YoY)';
    subEl.textContent = isMoM
        ? '전월 대비 어떤 항목이 급등(+)·급락(-)했는지 비교 (%)'
        : '전년 동월 대비 품목별 연간 상승률 비교 (%)';

    const sorted = [...inflationDetailedItems].sort((a, b) => isMoM ? b.mom - a.mom : b.yoy - a.yoy);
    const labels = sorted.map(d => d.name);
    const values = sorted.map(d => isMoM ? d.mom : d.yoy);

    infBreakdownChartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels,
            datasets: [{
                label: isMoM ? '전월비 (MoM %)' : '전년비 (YoY %)',
                data: values,
                backgroundColor: values.map(v => v <= 0 ? 'rgba(52, 211, 153, 0.82)' : (v >= (isMoM ? 0.5 : 4.0) ? 'rgba(244, 63, 94, 0.82)' : 'rgba(56, 189, 248, 0.78)')),
                borderRadius: 5,
                barThickness: 16
            }]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.96)', titleColor: '#f8fafc', bodyColor: '#e2e8f0',
                    borderColor: 'rgba(96, 165, 250, 0.35)', borderWidth: 1, padding: 10, cornerRadius: 8,
                    callbacks: { label: c => ` ${isMoM ? '11월 MoM' : '11월 YoY'}: ${c.parsed.x > 0 ? '+' : ''}${c.parsed.x.toFixed(1)}%` }
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', font: { size: 11 }, callback: v => `${v > 0 ? '+' : ''}${v}%` }
                },
                y: {
                    grid: { display: false }, border: { color: 'rgba(148,163,184,0.15)' },
                    ticks: { color: '#e2e8f0', font: { size: 11, weight: '500' } }
                }
            }
        }
    });
}

export function renderInflationCharts() {
    renderInflationMainChart();
    renderInflationBreakdownChart();
    if (infMainChartInstance) infMainChartInstance.resize();
    if (infBreakdownChartInstance) infBreakdownChartInstance.resize();
}

export function populateInflationDetailTable() {
    const tbody = document.getElementById('infDetailTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    inflationDetailedItems.forEach(item => {
        const delta = Number((item.mom - item.prevMoM).toFixed(1));
        let badgeClass = 'bg-slate-500/15 text-slate-300 border-slate-400/25';
        if (item.tone === 'good') badgeClass = 'bg-emerald-500/15 text-emerald-400 border-emerald-400/25';
        else if (item.tone === 'warn') badgeClass = 'bg-amber-500/15 text-amber-300 border-amber-400/25';
        else if (item.tone === 'bad') badgeClass = 'bg-rose-500/15 text-rose-300 border-rose-400/25';

        const tr = document.createElement('tr');
        tr.className = 'hover:bg-slate-800/40 transition-colors';
        tr.innerHTML = `
            <td class="py-2.5 px-4 font-medium text-slate-200">${item.name}</td>
            <td class="py-2.5 px-4 text-right text-slate-400">${item.weight.toFixed(2)}%</td>
            <td class="py-2.5 px-4 text-right text-slate-300">${item.prevMoM > 0 ? '+' : ''}${item.prevMoM.toFixed(1)}%</td>
            <td class="py-2.5 px-4 text-right font-semibold ${item.mom <= 0 ? 'text-emerald-400' : (item.mom >= 0.5 ? 'text-rose-300' : 'text-sky-300')}">${item.mom > 0 ? '+' : ''}${item.mom.toFixed(1)}%</td>
            <td class="py-2.5 px-4 text-right font-medium ${delta < 0 ? 'text-emerald-400' : (delta > 0 ? 'text-rose-300' : 'text-slate-400')}">${delta > 0 ? '+' : ''}${delta.toFixed(1)}%p</td>
            <td class="py-2.5 px-4 text-right text-slate-200">${item.yoy > 0 ? '+' : ''}${item.yoy.toFixed(1)}%</td>
            <td class="py-2.5 px-4 text-center">
                <span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold border ${badgeClass}">${item.status}</span>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

export function populateInflationHistoryTable() {
    const tbody = document.getElementById('infHistoryTableBody');
    const titleEl = document.getElementById('infHistoryTableTitle');
    if (!tbody) return;
    tbody.innerHTML = '';

    const { isHistorical, data } = getTimeSlicedSeries(inflationMonthly, inflationHistorical, infTimeframe);
    if (titleEl) {
        titleEl.textContent = isHistorical
            ? '미국 물가 장기 역사 데이터 테이블 (1970년 ~ 2026년 연평균)'
            : `미국 물가 월별 상세 데이터 테이블 (${data.labels.length}개월)`;
    }

    for (let i = data.labels.length - 1; i >= 0; i--) {
        const isLatest = i === data.labels.length - 1;
        const tr = document.createElement('tr');
        tr.className = isLatest ? 'bg-blue-500/10 hover:bg-blue-500/15 transition-colors' : 'hover:bg-slate-800/40 transition-colors';
        tr.innerHTML = `
            <td class="py-2.5 px-4 font-medium text-slate-200">
                ${isHistorical ? data.labels[i] + '년' : '20' + data.labels[i]}
                ${isLatest ? '<span class="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-sky-300 font-semibold">최신</span>' : ''}
            </td>
            <td class="py-2.5 px-4 text-right font-semibold text-sky-300">${data.cpi[i] > 0 ? '+' : ''}${data.cpi[i].toFixed(1)}%</td>
            <td class="py-2.5 px-4 text-right text-indigo-300 font-medium">+${data.coreCpi[i].toFixed(1)}%</td>
            <td class="py-2.5 px-4 text-right text-emerald-400 font-medium">+${data.supercore[i].toFixed(1)}%</td>
            <td class="py-2.5 px-4 text-right text-amber-300">${data.pce[i] > 0 ? '+' : ''}${data.pce[i].toFixed(1)}%</td>
            <td class="py-2.5 px-4 text-right text-rose-300 font-medium">+${data.corePce[i].toFixed(1)}%</td>
            <td class="py-2.5 px-4 text-right text-slate-300">${data.shelter[i] > 0 ? '+' : ''}${data.shelter[i].toFixed(1)}%</td>
        `;
        tbody.appendChild(tr);
    }
}

export function updateInflationKpis() {
    const setHtml = (id, html) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = html;
    };
    const last = arr => (Array.isArray(arr) && arr.length > 0 ? arr[arr.length - 1] : null);

    const cpi = last(inflationMonthly.cpi);
    const coreCpi = last(inflationMonthly.coreCpi);
    const supercore = last(inflationMonthly.supercore);
    const pce = last(inflationMonthly.pce);
    const corePce = last(inflationMonthly.corePce);
    const shelter = last(inflationMonthly.shelter);

    if (cpi !== null) setHtml('kpi-inf-cpi', `${cpi > 0 ? '+' : ''}${cpi.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (coreCpi !== null) setHtml('kpi-inf-core', `${coreCpi > 0 ? '+' : ''}${coreCpi.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (supercore !== null) setHtml('kpi-inf-supercore', `${supercore > 0 ? '+' : ''}${supercore.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (pce !== null) setHtml('kpi-inf-pce', `${pce > 0 ? '+' : ''}${pce.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (corePce !== null) setHtml('kpi-inf-corepce', `${corePce > 0 ? '+' : ''}${corePce.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (shelter !== null) setHtml('kpi-inf-shelter', `${shelter > 0 ? '+' : ''}${shelter.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
}

export function applyInflationLiveData(rawInflation, helpers) {
    if (!rawInflation || !rawInflation.cpi) return;
    const { toMonthlyMap, computeYoYMap, computeMoMMap, buildSortedYmAxis, alignSeries } = helpers;

    const cpiRaw = toMonthlyMap(rawInflation.cpi);
    const coreRaw = toMonthlyMap(rawInflation.core_cpi);
    const superRaw = toMonthlyMap(rawInflation.supercore);
    const pceRaw = toMonthlyMap(rawInflation.pce);
    const corePceRaw = toMonthlyMap(rawInflation.core_pce);
    const shelterRaw = toMonthlyMap(rawInflation.shelter);
    const foodRaw = toMonthlyMap(rawInflation.food);
    const energyRaw = toMonthlyMap(rawInflation.energy);

    const cpiY = computeYoYMap(cpiRaw);
    const coreY = computeYoYMap(coreRaw);
    const superY = computeYoYMap(superRaw);
    const pceY = computeYoYMap(pceRaw);
    const corePceY = computeYoYMap(corePceRaw);
    const shelterY = computeYoYMap(shelterRaw);
    const foodY = computeYoYMap(foodRaw);
    const energyY = computeYoYMap(energyRaw);

    const cpiMoM = computeMoMMap(cpiRaw);
    const coreMoM = computeMoMMap(coreRaw);
    const superMoM = computeMoMMap(superRaw);

    const axis = buildSortedYmAxis([cpiY, coreY], '2020-01');
    if (axis.length >= 12) {
        inflationMonthly.labels = axis.map(ym => `${ym.slice(2, 4)}.${ym.slice(5, 7)}`);
        inflationMonthly.cpi = alignSeries(axis, cpiY, 3.0);
        inflationMonthly.coreCpi = alignSeries(axis, coreY, 3.0);
        inflationMonthly.supercore = alignSeries(axis, superY, 3.0);
        inflationMonthly.pce = alignSeries(axis, pceY, 2.8);
        inflationMonthly.corePce = alignSeries(axis, corePceY, 2.8);
        inflationMonthly.shelter = alignSeries(axis, shelterY, 3.5);
        inflationMonthly.food = alignSeries(axis, foodY, 3.0);
        inflationMonthly.energy = alignSeries(axis, energyY, 0);
        inflationMonthly.cpiMoM = alignSeries(axis, cpiMoM, 0.2);
        inflationMonthly.coreCpiMoM = alignSeries(axis, coreMoM, 0.2);
        inflationMonthly.supercoreMoM = alignSeries(axis, superMoM, 0.2);
    }
}

export function switchInflationView(view, ensureChartJs) {
    infView = view;
    document.querySelectorAll('.inf-tab').forEach(btn => {
        btn.className = 'inf-tab px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`inf-tab-${view}`);
    if (activeBtn) {
        activeBtn.className = 'inf-tab px-3 py-1.5 rounded-lg text-xs font-semibold transition-all bg-blue-600 text-white shadow-sm';
    }
    ensureChartJs(renderInflationMainChart);
}

export function switchInflationTimeframe(range, ensureChartJs) {
    infTimeframe = range;
    document.querySelectorAll('.inf-range').forEach(btn => {
        btn.className = 'inf-range px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`inf-range-${range}`);
    if (activeBtn) {
        activeBtn.className = 'inf-range px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-sky-300 transition-all';
    }
    populateInflationHistoryTable();
    ensureChartJs(renderInflationMainChart);
}

export function switchInflationDetailMode(mode, ensureChartJs) {
    infDetailMode = mode;
    document.querySelectorAll('.inf-det-btn').forEach(btn => {
        btn.className = 'inf-det-btn px-2.5 py-1 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`inf-det-${mode}`);
    if (activeBtn) {
        activeBtn.className = 'inf-det-btn px-2.5 py-1 rounded-lg text-xs font-semibold bg-blue-600 text-white transition-all';
    }
    ensureChartJs(renderInflationBreakdownChart);
}
