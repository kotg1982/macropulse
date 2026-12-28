import {
    ratesMonthly,
    ratesHistorical,
    yieldCurveSnapshot,
    refinancingData,
    getTimeSlicedSeries
} from '../data-fallback.js';

let ratesView = 'policy';
let ratesTimeframe = '6y';
let ratesMainChartInstance = null;
let yieldCurveChartInstance = null;
let refiChartInstance = null;

export const ratesHeader = {
    titleHtml: '금리 · 채권 현황 <span class="text-sm font-medium text-slate-400 hidden sm:inline">(US Rates, Yield Curve &amp; Debt)</span>',
    badgesHtml: `
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-navy-800/90 border border-blue-400/15 text-slate-300">
            <span class="w-1.5 h-1.5 rounded-full bg-rose-400"></span>
            2026년 12월 US Treasury · FOMC · FRED 기준
        </span>
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-400/25 text-sky-300 font-medium tabular-nums">
            역사 데이터: 1970~2026
        </span>`,
    footerNote: '미국 국채 수익률 곡선(1M~30Y), FOMC 예상 경로, TIPS 실질금리, 고금리 차환 진행도 및 1970~2026년 부채 위험도를 제공합니다.'
};

export function renderRatesMainChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('ratesMainChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ratesMainChartInstance) ratesMainChartInstance.destroy();

    const { isHistorical, data } = getTimeSlicedSeries(ratesMonthly, ratesHistorical, ratesTimeframe);
    let labels = [...data.labels];
    const titleEl = document.getElementById('ratesChartTitle');
    const subEl = document.getElementById('ratesChartSubtitle');
    const ptRadius = labels.length > 40 ? 0 : 3;

    let datasets = [];
    let scales = {};

    if (ratesView === 'policy') {
        titleEl.textContent = isHistorical
            ? '미국 기준금리 · 10년물 국채 장기 추이 및 향후 예상 경로 (1970~2029E)'
            : '미국 기준금리 추이 및 향후 예상 경로 (점선)';
        subEl.textContent = '실선: 실제 기준금리·10년물 국채금리(%) · 점선: 2027~2029년 FOMC 점도표 및 시장 예상 경로';

        const forecastLabels = ['2027E', '2028E', '2029E'];
        const baseLen = labels.length;
        labels = [...labels, ...forecastLabels];

        const ffrActual = [...data.ffr, null, null, null];
        const ffrForecast = new Array(baseLen - 1).fill(null);
        ffrForecast.push(data.ffr[baseLen - 1], 4.63, 4.13, 3.63);

        const y10Actual = [...data.y10, null, null, null];
        const y10Forecast = new Array(baseLen - 1).fill(null);
        y10Forecast.push(data.y10[baseLen - 1], 5.15, 4.85, 4.50);

        datasets = [
            {
                type: 'line', label: '기준금리 FFR (실제, %)', data: ffrActual,
                borderColor: '#38bdf8', backgroundColor: 'rgba(56, 189, 248, 0.12)',
                borderWidth: 2.4, fill: true, tension: 0.2, pointRadius: ptRadius
            },
            {
                type: 'line', label: '기준금리 예상 경로 (FOMC 점도표)', data: ffrForecast,
                borderColor: '#f59e0b', borderWidth: 2.4, borderDash: [6, 5],
                fill: false, tension: 0.2, pointBackgroundColor: '#0b1120',
                pointBorderColor: '#f59e0b', pointBorderWidth: 2, pointRadius: 4
            },
            {
                type: 'line', label: '10년물 국채금리 (실제, %)', data: y10Actual,
                borderColor: '#fb7185', borderWidth: 2.2, fill: false,
                tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '10년물 예상 경로 (컨센서스)', data: y10Forecast,
                borderColor: 'rgba(251, 113, 133, 0.8)', borderWidth: 2, borderDash: [4, 4],
                fill: false, tension: 0.2, pointBackgroundColor: '#0b1120',
                pointBorderColor: '#fb7185', pointBorderWidth: 1.8, pointRadius: 3.5
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 13 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: '금리 (%)', color: '#60a5fa', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `${v.toFixed(1)}%` }
            }
        };
    } else if (ratesView === 'spreads') {
        titleEl.textContent = isHistorical
            ? '장단기 금리차 장기 역사 추이 (10Y-1Y · 10Y-3M · 10Y-2Y)'
            : '미국 장단기 금리차 추이 (10Y-1Y · 10Y-3M · 10Y-2Y)';
        subEl.textContent = '0.0%p 하회 시 수익률 곡선 역전(침체 선행 신호) · 현재 역전 해소 후 베어 스티프닝';

        datasets = [
            {
                type: 'line', label: '10Y - 1Y 금리차 (%p)', data: data.sp10_1,
                borderColor: '#38bdf8', backgroundColor: 'rgba(56, 189, 248, 0.12)',
                borderWidth: 2.4, fill: true, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '10Y - 3M 금리차 (%p)', data: data.sp10_3m,
                borderColor: '#34d399', borderWidth: 2.2, fill: false,
                tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '10Y - 2Y 금리차 (%p)', data: data.sp10_2,
                borderColor: '#818cf8', borderWidth: 1.9, borderDash: [5, 4],
                fill: false, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '역전 기준선 (0.0%p)', data: labels.map(() => 0),
                borderColor: '#f43f5e', borderWidth: 1.5, borderDash: [6, 6],
                pointRadius: 0, fill: false
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: '스프레드 (%p)', color: '#60a5fa', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `${v > 0 ? '+' : ''}${v.toFixed(1)}%p` }
            }
        };
    } else if (ratesView === 'real') {
        titleEl.textContent = isHistorical
            ? '미국 10년물 실질금리(TIPS) · 명목금리 장기 추이 (1970~2026)'
            : '10년물 실질금리 (10Y TIPS) · 기대인플레이션 (BEI)';
        subEl.textContent = '명목 10Y 금리 = 실질금리(TIPS) + 기대인플레이션(BEI) · 실질금리 +2.86% 긴축권';

        const beiSeries = data.y10.map((v, i) => Number((v - data.real10[i]).toFixed(2)));
        datasets = [
            {
                type: 'line', label: '10Y 실질금리 TIPS (%)', data: data.real10,
                borderColor: '#818cf8', backgroundColor: 'rgba(129, 140, 248, 0.16)',
                borderWidth: 2.5, fill: true, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '10Y 명목금리 (%)', data: data.y10,
                borderColor: '#38bdf8', borderWidth: 2, fill: false,
                tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '10Y 기대인플레 BEI (%)', data: beiSeries,
                borderColor: '#f59e0b', borderWidth: 1.9, borderDash: [5, 4],
                fill: false, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '0% 기준선', data: labels.map(() => 0),
                borderColor: 'rgba(148,163,184,0.4)', borderWidth: 1.2, borderDash: [4, 4],
                pointRadius: 0, fill: false
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: '금리 / 기대인플레 (%)', color: '#818cf8', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `${v > 0 ? '+' : ''}${v.toFixed(1)}%` }
            }
        };
    } else {
        titleEl.textContent = isHistorical
            ? '미국 연방부채 규모 & 역사적 부채 위험도 (1970~2026)'
            : '미국 연방 총부채 ($T) & 부채 위험도 지수 추이';
        subEl.textContent = '좌축: 미국 연방 총부채(막대, $T) · 우축: 금리·이자부담 종합 부채 위험도 지수(선, 0~100점)';

        datasets = [
            {
                type: 'bar', label: '연방 총부채 ($T)', data: data.debtT,
                backgroundColor: 'rgba(59, 130, 246, 0.45)', hoverBackgroundColor: 'rgba(56, 189, 248, 0.72)',
                borderRadius: 4, barPercentage: 0.7, yAxisID: 'y', order: 2
            },
            {
                type: 'line', label: '부채 위험도 지수 (점)', data: data.stressScore,
                borderColor: '#f43f5e', backgroundColor: 'rgba(244, 63, 94, 0.14)',
                borderWidth: 2.5, fill: false, tension: 0.25,
                pointBackgroundColor: '#0b1120', pointBorderColor: '#f43f5e',
                pointBorderWidth: 1.5, pointRadius: ptRadius, yAxisID: 'y1', order: 1
            },
            {
                type: 'line', label: '위험 경계선 (70점)', data: labels.map(() => 70),
                borderColor: '#f59e0b', borderWidth: 1.5, borderDash: [6, 6],
                pointRadius: 0, fill: false, yAxisID: 'y1', order: 0
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: '연방 총부채 ($T)', color: '#60a5fa', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `$${v}T` }
            },
            y1: {
                type: 'linear', position: 'right', min: 0, max: 100,
                title: { display: true, text: '위험도 지수 (점)', color: '#fb7185', font: { size: 11 } },
                grid: { drawOnChartArea: false }, border: { display: false },
                ticks: { color: '#fb7185', callback: v => `${v}점` }
            }
        };
    }

    ratesMainChartInstance = new Chart(ctx, {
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
                        title: items => {
                            const raw = items[0].label;
                            if (raw.endsWith('E')) return `${raw} (전망치)`;
                            return isHistorical ? `${raw}년` : `20${raw.replace('.', '년 ')}월`;
                        },
                        label: c => {
                            const lbl = c.dataset.label || '';
                            const val = c.parsed.y;
                            if (val === null || val === undefined) return '';
                            if (lbl.includes('$T')) return ` ${lbl}: $${val.toFixed(1)}T`;
                            if (lbl.includes('점')) return ` ${lbl}: ${val.toFixed(0)}점`;
                            if (lbl.includes('%p')) return ` ${lbl}: ${val > 0 ? '+' : ''}${val.toFixed(2)}%p`;
                            return ` ${lbl}: ${val.toFixed(2)}%`;
                        }
                    }
                }
            },
            scales
        }
    });
}

export function renderYieldCurveChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('yieldCurveChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (yieldCurveChartInstance) yieldCurveChartInstance.destroy();

    yieldCurveChartInstance = new Chart(ctx, {
        type: 'line',
        data: {
            labels: yieldCurveSnapshot.tenors,
            datasets: [
                {
                    label: '현재 (2026.12 · 베어 스티프닝)',
                    data: yieldCurveSnapshot.current2026,
                    borderColor: '#38bdf8',
                    backgroundColor: 'rgba(56, 189, 248, 0.14)',
                    borderWidth: 2.6,
                    fill: true,
                    tension: 0.25,
                    pointBackgroundColor: '#0b1120',
                    pointBorderColor: '#38bdf8',
                    pointBorderWidth: 2,
                    pointRadius: 4
                },
                {
                    label: '1년 전 (2025.12)',
                    data: yieldCurveSnapshot.prevYear2025,
                    borderColor: '#818cf8',
                    borderWidth: 2,
                    borderDash: [5, 4],
                    fill: false,
                    tension: 0.25,
                    pointRadius: 3
                },
                {
                    label: '역전 정점 (2023.06)',
                    data: yieldCurveSnapshot.inverted2023,
                    borderColor: '#f43f5e',
                    borderWidth: 1.8,
                    borderDash: [3, 3],
                    fill: false,
                    tension: 0.25,
                    pointRadius: 2.5
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: {
                    position: 'top', align: 'end',
                    labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8, padding: 12, color: '#cbd5e1', font: { size: 11 } }
                },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.96)', titleColor: '#f8fafc', bodyColor: '#e2e8f0',
                    borderColor: 'rgba(96, 165, 250, 0.35)', borderWidth: 1, padding: 10, cornerRadius: 8,
                    callbacks: { label: c => ` ${c.dataset.label}: ${c.parsed.y.toFixed(2)}%` }
                }
            },
            scales: {
                x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#cbd5e1', font: { size: 11, weight: '500' } } },
                y: {
                    min: 3.5, max: 5.8,
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${v.toFixed(1)}%` }
                }
            }
        }
    });
}

export function renderRefiChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('refiChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (refiChartInstance) refiChartInstance.destroy();

    refiChartInstance = new Chart(ctx, {
        data: {
            labels: refinancingData.years,
            datasets: [
                {
                    type: 'bar',
                    label: '고금리(4%+) 차환 누적 비중 (%)',
                    data: refinancingData.refiPct,
                    backgroundColor: refinancingData.years.map(y =>
                        y === '2026' ? 'rgba(251, 191, 36, 0.82)' :
                        (y.endsWith('E') ? 'rgba(56, 189, 248, 0.32)' : 'rgba(59, 130, 246, 0.58)')
                    ),
                    borderRadius: 5,
                    barPercentage: 0.65,
                    yAxisID: 'y',
                    order: 3
                },
                {
                    type: 'line',
                    label: '미 국채 평균 이자율 (%)',
                    data: refinancingData.avgRate,
                    borderColor: '#f59e0b',
                    borderWidth: 2.4,
                    tension: 0.25,
                    pointBackgroundColor: '#0b1120',
                    pointBorderColor: '#f59e0b',
                    pointBorderWidth: 1.8,
                    pointRadius: 3.5,
                    yAxisID: 'y1',
                    order: 1
                },
                {
                    type: 'line',
                    label: '신규 발행 금리 (%)',
                    data: refinancingData.newIssueRate,
                    borderColor: '#fb7185',
                    borderWidth: 2,
                    borderDash: [5, 4],
                    tension: 0.25,
                    pointRadius: 3,
                    yAxisID: 'y1',
                    order: 2
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: {
                    position: 'top', align: 'end',
                    labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8, padding: 12, color: '#cbd5e1', font: { size: 11 } }
                },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.96)', titleColor: '#f8fafc', bodyColor: '#e2e8f0',
                    borderColor: 'rgba(96, 165, 250, 0.35)', borderWidth: 1, padding: 10, cornerRadius: 8,
                    callbacks: {
                        label: c => c.dataset.yAxisID === 'y'
                            ? ` ${c.dataset.label}: ${c.parsed.y}%`
                            : ` ${c.dataset.label}: ${c.parsed.y.toFixed(2)}%`
                    }
                }
            },
            scales: {
                x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', font: { size: 11 } } },
                y: {
                    type: 'linear', position: 'left', min: 0, max: 100,
                    title: { display: true, text: '차환 비중 (%)', color: '#60a5fa', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${v}%` }
                },
                y1: {
                    type: 'linear', position: 'right', min: 0, max: 6,
                    title: { display: true, text: '금리 (%)', color: '#f59e0b', font: { size: 11 } },
                    grid: { drawOnChartArea: false }, border: { display: false },
                    ticks: { color: '#f59e0b', callback: v => `${v.toFixed(1)}%` }
                }
            }
        }
    });
}

export function renderRatesCharts() {
    renderRatesMainChart();
    renderYieldCurveChart();
    renderRefiChart();
    if (ratesMainChartInstance) ratesMainChartInstance.resize();
    if (yieldCurveChartInstance) yieldCurveChartInstance.resize();
    if (refiChartInstance) refiChartInstance.resize();
}

export function populateRatesTable() {
    const tbody = document.getElementById('ratesTableBody');
    const titleEl = document.getElementById('ratesTableTitle');
    if (!tbody) return;
    tbody.innerHTML = '';

    const { isHistorical, data } = getTimeSlicedSeries(ratesMonthly, ratesHistorical, ratesTimeframe);
    if (titleEl) {
        titleEl.textContent = isHistorical
            ? '미국 금리 · 채권 · 부채 장기 역사 데이터 테이블 (1970년 ~ 2026년)'
            : `미국 금리 · 채권 · 부채 월별 상세 데이터 테이블 (${data.labels.length}개월)`;
    }

    for (let i = data.labels.length - 1; i >= 0; i--) {
        const isLatest = i === data.labels.length - 1;
        const sp1 = data.sp10_1[i];
        const sp3 = data.sp10_3m[i];
        const st = data.stressScore[i];
        const tr = document.createElement('tr');
        tr.className = isLatest ? 'bg-blue-500/10 hover:bg-blue-500/15 transition-colors' : 'hover:bg-slate-800/40 transition-colors';
        tr.innerHTML = `
            <td class="py-2.5 px-4 font-medium text-slate-200">
                ${isHistorical ? data.labels[i] + '년' : '20' + data.labels[i]}
                ${isLatest ? '<span class="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-sky-300 font-semibold">최신</span>' : ''}
            </td>
            <td class="py-2.5 px-4 text-right text-sky-300 font-medium">${data.ffr[i].toFixed(2)}%</td>
            <td class="py-2.5 px-4 text-right text-slate-100 font-semibold">${data.y10[i].toFixed(2)}%</td>
            <td class="py-2.5 px-4 text-right ${sp1 < 0 ? 'text-rose-400' : 'text-emerald-400'} font-medium">${sp1 > 0 ? '+' : ''}${sp1.toFixed(2)}%p</td>
            <td class="py-2.5 px-4 text-right ${sp3 < 0 ? 'text-rose-400' : 'text-emerald-400'} font-medium">${sp3 > 0 ? '+' : ''}${sp3.toFixed(2)}%p</td>
            <td class="py-2.5 px-4 text-right text-indigo-300 font-medium">${data.real10[i] > 0 ? '+' : ''}${data.real10[i].toFixed(2)}%</td>
            <td class="py-2.5 px-4 text-right text-amber-300">${data.avgDebtRate[i].toFixed(2)}%</td>
            <td class="py-2.5 px-4 text-right text-slate-300">$${data.debtT[i].toFixed(1)}T</td>
            <td class="py-2.5 px-4 text-right font-semibold ${st >= 70 ? 'text-rose-400' : (st >= 50 ? 'text-amber-300' : 'text-emerald-400')}">${st}점</td>
        `;
        tbody.appendChild(tr);
    }
}

export function updateRatesKpis() {
    const setHtml = (id, html) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = html;
    };
    const last = arr => (Array.isArray(arr) && arr.length > 0 ? arr[arr.length - 1] : null);

    const ffr = last(ratesMonthly.ffr);
    const y10 = last(ratesMonthly.y10);
    const sp1 = last(ratesMonthly.sp10_1);
    const sp3 = last(ratesMonthly.sp10_3m);
    const real10 = last(ratesMonthly.real10);
    const avgRate = last(ratesMonthly.avgDebtRate);
    const debtT = last(ratesMonthly.debtT);

    if (ffr !== null) setHtml('kpi-rates-ffr', `${ffr.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (y10 !== null) setHtml('kpi-rates-10y', `${y10.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (sp1 !== null && sp3 !== null) {
        const bp1 = Math.round(sp1 * 100);
        const bp3 = Math.round(sp3 * 100);
        setHtml('kpi-rates-spreads', `${bp1 > 0 ? '+' : ''}${bp1}<span class="text-base font-semibold text-slate-400">bp</span><span class="text-slate-600 mx-1 text-xl">/</span><span class="text-2xl text-sky-300">${bp3 > 0 ? '+' : ''}${bp3}<span class="text-base font-semibold text-slate-400">bp</span></span>`);
    }
    if (real10 !== null) setHtml('kpi-rates-real', `${real10 > 0 ? '+' : ''}${real10.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (avgRate !== null) setHtml('kpi-rates-avgrate', `${avgRate.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (debtT !== null) setHtml('kpi-rates-debt', `$${debtT.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">T</span>`);
}

export function applyRatesLiveData(rawRates, helpers) {
    if (!rawRates || !rawRates.y10) return;
    const { toMonthlyMap, buildSortedYmAxis, alignSeries } = helpers;

    const ffrM = toMonthlyMap(rawRates.ffr);
    const m3M = toMonthlyMap(rawRates.m3);
    const y1M = toMonthlyMap(rawRates.y1);
    const y2M = toMonthlyMap(rawRates.y2);
    const y10M = toMonthlyMap(rawRates.y10);
    const real10M = toMonthlyMap(rawRates.real10);
    const debtM = toMonthlyMap(rawRates.debt, v => v > 1000 ? v / 1e6 : v);
    const avgRateM = toMonthlyMap(rawRates.avg_debt_rate);

    const axis = buildSortedYmAxis([ffrM, y10M], '2020-01');
    if (axis.length >= 12) {
        ratesMonthly.labels = axis.map(ym => `${ym.slice(2, 4)}.${ym.slice(5, 7)}`);
        ratesMonthly.ffr = alignSeries(axis, ffrM, 4.0);
        ratesMonthly.m3 = alignSeries(axis, m3M, 4.0);
        ratesMonthly.y1 = alignSeries(axis, y1M, 4.2);
        ratesMonthly.y2 = alignSeries(axis, y2M, 4.3);
        ratesMonthly.y10 = alignSeries(axis, y10M, 4.5);
        ratesMonthly.real10 = alignSeries(axis, real10M, 2.0);
        ratesMonthly.debtT = alignSeries(axis, debtM, 36.0);
        ratesMonthly.avgDebtRate = alignSeries(axis, avgRateM, 3.3);
        ratesMonthly.sp10_1 = ratesMonthly.y10.map((v, i) => Number((v - ratesMonthly.y1[i]).toFixed(2)));
        ratesMonthly.sp10_3m = ratesMonthly.y10.map((v, i) => Number((v - ratesMonthly.m3[i]).toFixed(2)));
        ratesMonthly.sp10_2 = ratesMonthly.y10.map((v, i) => Number((v - ratesMonthly.y2[i]).toFixed(2)));
        ratesMonthly.stressScore = ratesMonthly.debtT.map((d, i) => {
            return Math.round(Math.min(98, Math.max(20, (d * 1.1) + (ratesMonthly.avgDebtRate[i] * 9.5))));
        });
    }

    const latestVal = obs => (Array.isArray(obs) && obs.length > 0 ? Number(obs[obs.length - 1].value) : null);
    const curveKeys = ['m1', 'm3', 'm6', 'y1', 'y2', 'y5', 'y10', 'y20', 'y30'];
    yieldCurveSnapshot.current2026 = curveKeys.map((k, idx) => latestVal(rawRates[k]) ?? yieldCurveSnapshot.current2026[idx]);
}

export function switchRatesView(view, ensureChartJs) {
    ratesView = view;
    document.querySelectorAll('.rates-tab').forEach(btn => {
        btn.className = 'rates-tab px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`rates-tab-${view}`);
    if (activeBtn) {
        activeBtn.className = 'rates-tab px-3 py-1.5 rounded-lg text-xs font-semibold transition-all bg-blue-600 text-white shadow-sm';
    }
    ensureChartJs(renderRatesMainChart);
}

export function switchRatesTimeframe(range, ensureChartJs) {
    ratesTimeframe = range;
    document.querySelectorAll('.rates-range').forEach(btn => {
        btn.className = 'rates-range px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`rates-range-${range}`);
    if (activeBtn) {
        activeBtn.className = 'rates-range px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-sky-300 transition-all';
    }
    populateRatesTable();
    ensureChartJs(renderRatesMainChart);
}
