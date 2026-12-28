import {
    laborMonthly,
    laborHistorical,
    sectorData,
    getTimeSlicedSeries
} from '../data-fallback.js';

let currentView = 'combined';
let currentTimeframe = '6y';
let mainChartInstance = null;
let sectorChartInstance = null;

export const laborHeader = {
    titleHtml: '미국 고용 현황 <span class="text-sm font-medium text-slate-400 hidden sm:inline">(US Labor Market)</span>',
    badgesHtml: `
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-navy-800/90 border border-blue-400/15 text-slate-300">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
            2026년 11월 BLS 공식 보고서 기준
        </span>
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-400/25 text-sky-300 font-medium tabular-nums">
            역사 데이터: 1970~2026
        </span>`,
    footerNote: '미국 노동통계국(BLS) 공식 고용보고서 및 1970년~2026년 장기 실업률·고용 시계열을 제공합니다.'
};

export function renderLaborMainChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('mainTrendChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (mainChartInstance) mainChartInstance.destroy();

    const { isHistorical, data } = getTimeSlicedSeries(laborMonthly, laborHistorical, currentTimeframe);
    const labels = data.labels;
    const nfpSlice = data.nfp;
    const unrateSlice = data.unrate;
    const lfprSlice = data.lfpr;

    const titleEl = document.getElementById('mainChartTitle');
    const subEl = document.getElementById('mainChartSubtitle');
    const barColors = nfpSlice.map((v, i) => {
        if (v < 0) return 'rgba(244, 63, 94, 0.78)';
        return i === nfpSlice.length - 1 ? 'rgba(56, 189, 248, 0.92)' : 'rgba(59, 130, 246, 0.68)';
    });

    const yMinNfp = currentTimeframe === '6y' ? -1500 : undefined;
    const yMaxNfp = currentTimeframe === '6y' ? 1500 : undefined;
    const ptRadius = labels.length > 40 ? 0 : 3;

    let datasets = [];
    let scales = {};

    if (currentView === 'combined') {
        titleEl.textContent = isHistorical ? '미국 고용 및 실업률 장기 역사 추이 (1970~2026)' : '미국 고용 및 실업률 통합 추이';
        subEl.textContent = isHistorical
            ? '연간 월평균 신규 고용(막대, 천 명) · 연간 평균 실업률(선, %)'
            : '좌축: 비농업 신규 고용(막대, 천 명) · 우축: 실업률(선, %) · 2020년 코로나 충격 포함';
        datasets = [
            {
                type: 'bar', label: isHistorical ? '월평균 신규 고용 (천 명)' : '비농업 신규 고용 (천 명)', data: nfpSlice,
                backgroundColor: barColors, hoverBackgroundColor: '#38bdf8',
                borderRadius: 4, barPercentage: 0.75, yAxisID: 'y', order: 2
            },
            {
                type: 'line', label: '실업률 (%)', data: unrateSlice,
                borderColor: '#34d399', backgroundColor: 'rgba(52, 211, 153, 0.12)',
                borderWidth: 2.2, tension: 0.25, pointBackgroundColor: '#0b1120',
                pointBorderColor: '#34d399', pointBorderWidth: 1.5, pointRadius: ptRadius, yAxisID: 'y1', order: 1
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left', min: yMinNfp, max: yMaxNfp,
                title: { display: true, text: '신규 고용 (천 명)', color: '#60a5fa', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `${v > 0 ? '+' : ''}${v}K` }
            },
            y1: {
                type: 'linear', position: 'right',
                title: { display: true, text: '실업률 (%)', color: '#34d399', font: { size: 11 } },
                grid: { drawOnChartArea: false }, border: { display: false },
                ticks: { color: '#34d399', callback: v => `${v.toFixed(1)}%` }
            }
        };
    } else if (currentView === 'nfp') {
        titleEl.textContent = isHistorical ? '비농업 신규 고용 장기 추이 (1970~2026)' : '비농업 신규 고용 (NFP) 추이';
        subEl.textContent = '신규 일자리 증감(천 명) · 0선 기준 확장/위축 구분';
        datasets = [
            {
                type: 'bar', label: isHistorical ? '월평균 신규 고용 (천 명)' : '비농업 신규 고용 (천 명)', data: nfpSlice,
                backgroundColor: barColors, hoverBackgroundColor: '#38bdf8',
                borderRadius: 4, barPercentage: 0.75, order: 2
            },
            {
                type: 'line', label: '최근 12개월 평균 (+67K)',
                data: labels.map(() => 67),
                borderColor: '#f59e0b', borderWidth: 1.8, borderDash: [6, 6],
                pointRadius: 0, fill: false, order: 1
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left', min: yMinNfp, max: yMaxNfp,
                title: { display: true, text: '신규 고용 (천 명)', color: '#60a5fa', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `${v > 0 ? '+' : ''}${v}K` }
            }
        };
    } else {
        titleEl.textContent = isHistorical ? '실업률 및 경제활동참가율 장기 추이 (1970~2026)' : '실업률 (UNRATE) 및 경제활동참가율 (LFPR)';
        subEl.textContent = '좌축: 실업률(%) · 우축: 경제활동참가율(%) 비교';
        datasets = [
            {
                type: 'line', label: '실업률 (%)', data: unrateSlice,
                borderColor: '#34d399', backgroundColor: 'rgba(52, 211, 153, 0.14)',
                borderWidth: 2.2, fill: true, tension: 0.25, pointBackgroundColor: '#0b1120',
                pointBorderColor: '#34d399', pointBorderWidth: 1.5, pointRadius: ptRadius, yAxisID: 'y', order: 1
            },
            {
                type: 'line', label: '경제활동참가율 (%)', data: lfprSlice,
                borderColor: '#818cf8', borderWidth: 2.2, fill: false, tension: 0.25,
                pointBackgroundColor: '#0b1120', pointBorderColor: '#818cf8',
                pointBorderWidth: 1.5, pointRadius: ptRadius, yAxisID: 'y1', order: 2
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: '실업률 (%)', color: '#34d399', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#34d399', callback: v => `${v.toFixed(1)}%` }
            },
            y1: {
                type: 'linear', position: 'right',
                title: { display: true, text: '경제활동참가율 (%)', color: '#818cf8', font: { size: 11 } },
                grid: { drawOnChartArea: false }, border: { display: false },
                ticks: { color: '#818cf8', callback: v => `${v.toFixed(1)}%` }
            }
        };
    }

    mainChartInstance = new Chart(ctx, {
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
                        label: c => {
                            const lbl = c.dataset.label || '';
                            const val = c.parsed.y;
                            return lbl.includes('%') ? ` ${lbl}: ${val.toFixed(1)}%` : ` ${lbl}: ${val > 0 ? '+' : ''}${val.toLocaleString()}K`;
                        }
                    }
                }
            },
            scales
        }
    });
}

export function renderSectorChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('sectorChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (sectorChartInstance) sectorChartInstance.destroy();

    sectorChartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: sectorData.labels,
            datasets: [{
                label: '신규 고용 증감 (천 명)',
                data: sectorData.values,
                backgroundColor: sectorData.values.map(v => v >= 0 ? 'rgba(56, 189, 248, 0.82)' : 'rgba(244, 63, 94, 0.82)'),
                hoverBackgroundColor: sectorData.values.map(v => v >= 0 ? '#38bdf8' : '#f43f5e'),
                borderRadius: 6,
                barThickness: 22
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
                    callbacks: { label: c => ` 11월 증감: ${c.parsed.x > 0 ? '+' : ''}${c.parsed.x}K명` }
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', font: { size: 11 }, callback: v => (v > 0 ? `+${v}K` : `${v}K`) }
                },
                y: {
                    grid: { display: false }, border: { color: 'rgba(148,163,184,0.15)' },
                    ticks: { color: '#e2e8f0', font: { size: 12, weight: '500' } }
                }
            }
        }
    });
}

export function renderLaborCharts() {
    renderLaborMainChart();
    renderSectorChart();
    if (mainChartInstance) mainChartInstance.resize();
    if (sectorChartInstance) sectorChartInstance.resize();
}

export function populateLaborTable() {
    const tbody = document.getElementById('monthlyTableBody');
    const titleEl = document.getElementById('laborTableTitle');
    if (!tbody) return;
    tbody.innerHTML = '';

    const { isHistorical, data } = getTimeSlicedSeries(laborMonthly, laborHistorical, currentTimeframe);
    if (titleEl) {
        titleEl.textContent = isHistorical
            ? '미국 고용 장기 역사 데이터 테이블 (1970년 ~ 2026년 연평균)'
            : `미국 고용 월별 상세 데이터 테이블 (${data.labels.length}개월)`;
    }

    for (let i = data.labels.length - 1; i >= 0; i--) {
        const isLatest = i === data.labels.length - 1;
        const nfpVal = data.nfp[i];
        const tr = document.createElement('tr');
        tr.className = isLatest ? 'bg-blue-500/10 hover:bg-blue-500/15 transition-colors' : 'hover:bg-slate-800/40 transition-colors';
        tr.innerHTML = `
            <td class="py-2.5 px-5 font-medium text-slate-200">
                ${isHistorical ? data.labels[i] + '년' : '20' + data.labels[i]}
                ${isLatest ? '<span class="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-sky-300 font-semibold">최신</span>' : ''}
            </td>
            <td class="py-2.5 px-5 text-right font-semibold ${nfpVal < 0 ? 'text-rose-400' : 'text-sky-300'}">${nfpVal > 0 ? '+' : ''}${nfpVal.toLocaleString()}K</td>
            <td class="py-2.5 px-5 text-right text-emerald-400 font-medium">${data.unrate[i].toFixed(1)}%</td>
            <td class="py-2.5 px-5 text-right text-indigo-300">+${data.aheYoY[i].toFixed(1)}%</td>
            <td class="py-2.5 px-5 text-right text-slate-300">${data.lfpr[i].toFixed(1)}%</td>
        `;
        tbody.appendChild(tr);
    }
}

export function updateLaborKpis() {
    const setHtml = (id, html) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = html;
    };
    const last = arr => (Array.isArray(arr) && arr.length > 0 ? arr[arr.length - 1] : null);

    const nfp = last(laborMonthly.nfp);
    const unrate = last(laborMonthly.unrate);
    const ahe = last(laborMonthly.aheYoY);
    const lfpr = last(laborMonthly.lfpr);

    if (nfp !== null) setHtml('kpi-labor-nfp', `${nfp > 0 ? '+' : ''}${Math.round(nfp)}<span class="text-xl font-semibold text-slate-400 ml-0.5">K</span>`);
    if (unrate !== null) setHtml('kpi-labor-unrate', `${unrate.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (ahe !== null) setHtml('kpi-labor-ahe', `${ahe > 0 ? '+' : ''}${ahe.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (lfpr !== null) setHtml('kpi-labor-lfpr', `${lfpr.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
}

export function applyLaborLiveData(rawLabor, helpers) {
    if (!rawLabor || !rawLabor.unrate) return;
    const { toMonthlyMap, computeDiffMap, computeYoYMap, buildSortedYmAxis, alignSeries, toAnnualMap } = helpers;

    const payemsM = toMonthlyMap(rawLabor.payems);
    const nfpM = computeDiffMap(payemsM);
    const unrateM = toMonthlyMap(rawLabor.unrate);
    const aheM = computeYoYMap(toMonthlyMap(rawLabor.ahe));
    const lfprM = toMonthlyMap(rawLabor.lfpr);

    const axis = buildSortedYmAxis([nfpM, unrateM], '2020-01');
    if (axis.length >= 12) {
        laborMonthly.labels = axis.map(ym => `${ym.slice(2, 4)}.${ym.slice(5, 7)}`);
        laborMonthly.nfp = alignSeries(axis, nfpM, 0);
        laborMonthly.unrate = alignSeries(axis, unrateM, 4.0);
        laborMonthly.aheYoY = alignSeries(axis, aheM, 3.5);
        laborMonthly.lfpr = alignSeries(axis, lfprM, 62.0);
    }

    const nfpYr = toAnnualMap(nfpM, 'avg');
    const unYr = toAnnualMap(unrateM, 'avg');
    const aheYr = toAnnualMap(aheM, 'avg');
    const lfprYr = toAnnualMap(lfprM, 'avg');
    const yrs = Array.from(unYr.keys()).filter(y => y >= '1970').sort();
    if (yrs.length >= 20) {
        laborHistorical.labels = yrs;
        laborHistorical.nfp = alignSeries(yrs, nfpYr, 0);
        laborHistorical.unrate = alignSeries(yrs, unYr, 5.0);
        laborHistorical.aheYoY = alignSeries(yrs, aheYr, 3.0);
        laborHistorical.lfpr = alignSeries(yrs, lfprYr, 62.0);
    }
}

export function switchLaborView(view, ensureChartJs) {
    currentView = view;
    document.querySelectorAll('.labor-tab').forEach(btn => {
        btn.className = 'labor-tab px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`tab-${view}`);
    if (activeBtn) {
        activeBtn.className = 'labor-tab px-3 py-1.5 rounded-lg text-xs font-semibold transition-all bg-blue-600 text-white shadow-sm';
    }
    ensureChartJs(renderLaborMainChart);
}

export function switchLaborTimeframe(range, ensureChartJs) {
    currentTimeframe = range;
    document.querySelectorAll('.labor-range').forEach(btn => {
        btn.className = 'labor-range px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`range-${range}`);
    if (activeBtn) {
        activeBtn.className = 'labor-range px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-sky-300 transition-all';
    }
    populateLaborTable();
    ensureChartJs(renderLaborMainChart);
}
