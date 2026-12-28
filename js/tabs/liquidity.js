import {
    liquidityMonthly,
    liquidityHistorical,
    liqDriversData,
    getTimeSlicedSeries
} from '../data-fallback.js';

let liqView = 'net';
let liqTimeframe = '6y';
let liqMainChartInstance = null;
let liqDriversChartInstance = null;

export const liquidityHeader = {
    titleHtml: '유동성 현황 <span class="text-sm font-medium text-slate-400 hidden sm:inline">(US &amp; Fed Liquidity)</span>',
    badgesHtml: `
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-navy-800/90 border border-blue-400/15 text-slate-300">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
            2026년 12월 Fed H.4.1 · FRED 기준
        </span>
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-400/25 text-sky-300 font-medium tabular-nums">
            역사 데이터: 2003~2026
        </span>`,
    footerNote: '연준 H.4.1 대차대조표, TGA, ON RRP, M2, 단기자금 스프레드 및 2003년~2026년 장기 시계열을 제공합니다.'
};

export function renderLiquidityMainChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('liqMainChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (liqMainChartInstance) liqMainChartInstance.destroy();

    const { isHistorical, data } = getTimeSlicedSeries(liquidityMonthly, liquidityHistorical, liqTimeframe);
    const labels = data.labels;
    const titleEl = document.getElementById('liqChartTitle');
    const subEl = document.getElementById('liqChartSubtitle');
    const ptRadius = labels.length > 40 ? 0 : 3;

    let datasets = [];
    let scales = {};

    if (liqView === 'net') {
        titleEl.textContent = isHistorical ? '연준 총자산 · 순유동성 장기 역사 추이 (2003~2026)' : '연준 순유동성 분해 추이 (Net Liquidity)';
        subEl.textContent = '좌축: 연준 총자산·순유동성($T) · 우축: TGA 잔액($B) 비교';
        datasets = [
            {
                type: 'line', label: '연준 순유동성 ($T)', data: data.netLiq,
                borderColor: '#38bdf8', backgroundColor: 'rgba(56, 189, 248, 0.14)',
                borderWidth: 2.3, fill: true, tension: 0.25, pointBackgroundColor: '#0b1120',
                pointBorderColor: '#38bdf8', pointBorderWidth: 1.5, pointRadius: ptRadius, yAxisID: 'y', order: 1
            },
            {
                type: 'line', label: '연준 총자산 WALCL ($T)', data: data.walcl,
                borderColor: '#818cf8', borderWidth: 2, borderDash: [5, 5], fill: false,
                tension: 0.25, pointRadius: ptRadius, yAxisID: 'y', order: 2
            },
            {
                type: 'bar', label: 'TGA 잔액 ($B)', data: data.tga,
                backgroundColor: 'rgba(244, 63, 94, 0.35)', hoverBackgroundColor: 'rgba(244, 63, 94, 0.55)',
                borderRadius: 4, barPercentage: 0.6, yAxisID: 'y1', order: 3
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: '순유동성 · 총자산 ($T)', color: '#38bdf8', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `$${v.toFixed(1)}T` }
            },
            y1: {
                type: 'linear', position: 'right',
                title: { display: true, text: 'TGA ($B)', color: '#fb7185', font: { size: 11 } },
                grid: { drawOnChartArea: false }, border: { display: false },
                ticks: { color: '#fb7185', callback: v => `$${v}B` }
            }
        };
    } else if (liqView === 'm2') {
        titleEl.textContent = isHistorical ? '미국 광의 통화량 (M2) 장기 추이 (2003~2026)' : '미국 광의 통화량 (M2) 및 전년비 증가율';
        subEl.textContent = '좌축: M2 잔액($T) · 우축: 전년동월비 증가율(YoY, %)';
        datasets = [
            {
                type: 'line', label: '미국 M2 ($T)', data: data.m2,
                borderColor: '#818cf8', backgroundColor: 'rgba(129, 140, 248, 0.16)',
                borderWidth: 2.3, fill: true, tension: 0.25, pointBackgroundColor: '#0b1120',
                pointBorderColor: '#818cf8', pointBorderWidth: 1.5, pointRadius: ptRadius, yAxisID: 'y', order: 2
            },
            {
                type: 'line', label: 'M2 증가율 (YoY %)', data: data.m2YoY,
                borderColor: '#34d399', borderWidth: 2.2, fill: false, tension: 0.25,
                pointBackgroundColor: '#0b1120', pointBorderColor: '#34d399',
                pointBorderWidth: 1.5, pointRadius: ptRadius, yAxisID: 'y1', order: 1
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: 'M2 잔액 ($T)', color: '#818cf8', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `$${v.toFixed(1)}T` }
            },
            y1: {
                type: 'linear', position: 'right',
                title: { display: true, text: 'YoY (%)', color: '#34d399', font: { size: 11 } },
                grid: { drawOnChartArea: false }, border: { display: false },
                ticks: { color: '#34d399', callback: v => `${v > 0 ? '+' : ''}${v.toFixed(0)}%` }
            }
        };
    } else if (liqView === 'reserves') {
        titleEl.textContent = isHistorical ? '은행 지급준비금 & ON RRP 장기 추이 (2003~2026)' : '은행 지급준비금 ($3.0T 경계선) 및 ON RRP 버퍼';
        subEl.textContent = '좌축: 은행 지급준비금($T) · 우축: 역레포 ON RRP 잔액($B)';
        datasets = [
            {
                type: 'line', label: '은행 지급준비금 ($T)', data: data.reserves,
                borderColor: '#38bdf8', backgroundColor: 'rgba(56, 189, 248, 0.12)',
                borderWidth: 2.3, fill: true, tension: 0.25, pointBackgroundColor: '#0b1120',
                pointBorderColor: '#38bdf8', pointBorderWidth: 1.5, pointRadius: ptRadius, yAxisID: 'y', order: 1
            },
            {
                type: 'line', label: '충분 지준 경계선 ($3.0T)', data: labels.map(() => 3.0),
                borderColor: '#f59e0b', borderWidth: 1.8, borderDash: [6, 6],
                pointRadius: 0, fill: false, yAxisID: 'y', order: 2
            },
            {
                type: 'bar', label: 'ON RRP 잔액 ($B)', data: data.rrp,
                backgroundColor: 'rgba(251, 191, 36, 0.4)', hoverBackgroundColor: 'rgba(251, 191, 36, 0.65)',
                borderRadius: 4, barPercentage: 0.65, yAxisID: 'y1', order: 3
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: '지급준비금 ($T)', color: '#38bdf8', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `$${v.toFixed(1)}T` }
            },
            y1: {
                type: 'linear', position: 'right',
                title: { display: true, text: 'ON RRP ($B)', color: '#fbbf24', font: { size: 11 } },
                grid: { drawOnChartArea: false }, border: { display: false },
                ticks: { color: '#fbbf24', callback: v => `$${v}B` }
            }
        };
    } else {
        titleEl.textContent = isHistorical ? '단기자금 스프레드 & 채권 변동성 장기 추이 (2003~2026)' : '단기자금 스프레드 (SOFR-IORB) & 채권 변동성 (MOVE)';
        subEl.textContent = '좌축: SOFR-IORB 스프레드(bp) · 우축: 국채 변동성 MOVE 지수';
        datasets = [
            {
                type: 'bar', label: 'SOFR - IORB (bp)', data: data.sofrSpread,
                backgroundColor: data.sofrSpread.map(v => v >= 3 ? 'rgba(251, 191, 36, 0.78)' : 'rgba(56, 189, 248, 0.6)'),
                borderRadius: 4, barPercentage: 0.65, yAxisID: 'y', order: 2
            },
            {
                type: 'line', label: 'MOVE Index', data: data.move,
                borderColor: '#f43f5e', borderWidth: 2.2, fill: false, tension: 0.25,
                pointBackgroundColor: '#0b1120', pointBorderColor: '#f43f5e',
                pointBorderWidth: 1.5, pointRadius: ptRadius, yAxisID: 'y1', order: 1
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: '스프레드 (bp)', color: '#38bdf8', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `${v > 0 ? '+' : ''}${v}bp` }
            },
            y1: {
                type: 'linear', position: 'right',
                title: { display: true, text: 'MOVE Index', color: '#fb7185', font: { size: 11 } },
                grid: { drawOnChartArea: false }, border: { display: false },
                ticks: { color: '#fb7185' }
            }
        };
    }

    liqMainChartInstance = new Chart(ctx, {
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
                        title: items => isHistorical ? `${items[0].label}년 말 기준` : `20${items[0].label.replace('.', '년 ')}월`
                    }
                }
            },
            scales
        }
    });
}

export function renderLiquidityDriversChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('liqDriversChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (liqDriversChartInstance) liqDriversChartInstance.destroy();

    liqDriversChartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: liqDriversData.labels,
            datasets: [{
                label: '유동성 기여도 ($B)',
                data: liqDriversData.values,
                backgroundColor: liqDriversData.values.map(v => v >= 0 ? 'rgba(52, 211, 153, 0.8)' : 'rgba(244, 63, 94, 0.8)'),
                hoverBackgroundColor: liqDriversData.values.map(v => v >= 0 ? '#34d399' : '#f43f5e'),
                borderRadius: 6,
                barThickness: 24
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
                    callbacks: { label: c => ` 기여도: ${c.parsed.x > 0 ? '+' : ''}$${c.parsed.x}B` }
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', font: { size: 11 }, callback: v => (v > 0 ? `+$${v}B` : `$${v}B`) }
                },
                y: {
                    grid: { display: false }, border: { color: 'rgba(148,163,184,0.15)' },
                    ticks: { color: '#e2e8f0', font: { size: 12, weight: '500' } }
                }
            }
        }
    });
}

export function renderLiquidityCharts() {
    renderLiquidityMainChart();
    renderLiquidityDriversChart();
    if (liqMainChartInstance) liqMainChartInstance.resize();
    if (liqDriversChartInstance) liqDriversChartInstance.resize();
}

export function populateLiquidityTable() {
    const tbody = document.getElementById('liquidityTableBody');
    const titleEl = document.getElementById('liqTableTitle');
    if (!tbody) return;
    tbody.innerHTML = '';

    const { isHistorical, data } = getTimeSlicedSeries(liquidityMonthly, liquidityHistorical, liqTimeframe);
    if (titleEl) {
        titleEl.textContent = isHistorical
            ? '유동성 장기 역사 데이터 테이블 (2003년 ~ 2026년 연말 기준)'
            : `유동성 월별 상세 지표 테이블 (${data.labels.length}개월)`;
    }

    for (let i = data.labels.length - 1; i >= 0; i--) {
        const isLatest = i === data.labels.length - 1;
        const sp = data.sofrSpread[i];
        const tr = document.createElement('tr');
        tr.className = isLatest ? 'bg-blue-500/10 hover:bg-blue-500/15 transition-colors' : 'hover:bg-slate-800/40 transition-colors';
        tr.innerHTML = `
            <td class="py-2.5 px-4 font-medium text-slate-200">
                ${isHistorical ? data.labels[i] + '년' : '20' + data.labels[i]}
                ${isLatest ? '<span class="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-sky-300 font-semibold">최신</span>' : ''}
            </td>
            <td class="py-2.5 px-4 text-right text-slate-300">$${data.walcl[i].toFixed(2)}T</td>
            <td class="py-2.5 px-4 text-right font-semibold text-sky-300">$${data.netLiq[i].toFixed(2)}T</td>
            <td class="py-2.5 px-4 text-right text-indigo-300">$${data.m2[i].toFixed(2)}T</td>
            <td class="py-2.5 px-4 text-right ${data.reserves[i] <= 3.05 ? 'text-amber-300 font-semibold' : 'text-slate-200'}">$${data.reserves[i].toFixed(2)}T</td>
            <td class="py-2.5 px-4 text-right text-rose-300">$${data.tga[i].toFixed(1)}B</td>
            <td class="py-2.5 px-4 text-right text-amber-300">$${data.rrp[i].toFixed(2)}B</td>
            <td class="py-2.5 px-4 text-right ${sp >= 3 ? 'text-amber-300 font-medium' : 'text-emerald-400'}">${sp > 0 ? '+' : ''}${sp}bp</td>
            <td class="py-2.5 px-4 text-right text-slate-300">${data.move[i].toFixed(1)}</td>
        `;
        tbody.appendChild(tr);
    }
}

export function updateLiquidityKpis() {
    const setHtml = (id, html) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = html;
    };
    const last = arr => (Array.isArray(arr) && arr.length > 0 ? arr[arr.length - 1] : null);

    const netLiq = last(liquidityMonthly.netLiq);
    const m2 = last(liquidityMonthly.m2);
    const res = last(liquidityMonthly.reserves);
    const tga = last(liquidityMonthly.tga);
    const rrp = last(liquidityMonthly.rrp);
    const sofrSp = last(liquidityMonthly.sofrSpread);
    const move = last(liquidityMonthly.move);

    if (netLiq !== null) setHtml('kpi-liq-net', `$${netLiq.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-0.5">T</span>`);
    if (m2 !== null) setHtml('kpi-liq-m2', `$${m2.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-0.5">T</span>`);
    if (res !== null) setHtml('kpi-liq-reserves', `$${res.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-0.5">T</span>`);
    if (tga !== null) setHtml('kpi-liq-tga', `$${tga.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">B</span>`);
    if (rrp !== null) setHtml('kpi-liq-rrp', `$${rrp.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-0.5">B</span>`);
    if (sofrSp !== null && move !== null) {
        setHtml('kpi-liq-stress', `${sofrSp > 0 ? '+' : ''}${Math.round(sofrSp)}<span class="text-lg font-semibold text-slate-400 ml-0.5">bp</span><span class="text-slate-600 mx-1.5 text-xl">/</span><span class="text-2xl text-sky-300">${move.toFixed(1)}</span>`);
    }
}

export function applyLiquidityLiveData(rawLiquidity, helpers) {
    if (!rawLiquidity || !rawLiquidity.walcl) return;
    const { toMonthlyMap, computeYoYMap, buildSortedYmAxis, alignSeries } = helpers;

    const walclM = toMonthlyMap(rawLiquidity.walcl, v => v > 1000 ? v / 1e6 : v);
    const tgaM = toMonthlyMap(rawLiquidity.tga, v => v > 10000 ? v / 1e3 : v);
    const rrpM = toMonthlyMap(rawLiquidity.rrp);
    const m2M = toMonthlyMap(rawLiquidity.m2, v => v > 100 ? v / 1e3 : v);
    const m2YoYM = computeYoYMap(m2M);
    const resM = toMonthlyMap(rawLiquidity.reserves, v => v > 1000 ? v / 1e6 : v);
    const sofrM = toMonthlyMap(rawLiquidity.sofr);
    const iorbM = toMonthlyMap(rawLiquidity.iorb);
    const sofrSpM = new Map();
    sofrM.forEach((v, k) => {
        if (iorbM.has(k)) sofrSpM.set(k, Math.round((v - iorbM.get(k)) * 100));
    });

    const axis = buildSortedYmAxis([walclM, m2M], '2020-01');
    if (axis.length >= 12) {
        liquidityMonthly.labels = axis.map(ym => `${ym.slice(2, 4)}.${ym.slice(5, 7)}`);
        liquidityMonthly.walcl = alignSeries(axis, walclM, 6.7);
        liquidityMonthly.tga = alignSeries(axis, tgaM, 800);
        liquidityMonthly.rrp = alignSeries(axis, rrpM, 1);
        liquidityMonthly.m2 = alignSeries(axis, m2M, 21.0);
        liquidityMonthly.m2YoY = alignSeries(axis, m2YoYM, 4.0);
        liquidityMonthly.reserves = alignSeries(axis, resM, 3.0);
        liquidityMonthly.sofrSpread = alignSeries(axis, sofrSpM, 0);
        liquidityMonthly.move = axis.map((_, idx) => liquidityMonthly.move[Math.min(idx, liquidityMonthly.move.length - 1)] || 85);
        liquidityMonthly.netLiq = liquidityMonthly.walcl.map((w, i) =>
            Number((w - (liquidityMonthly.tga[i] + liquidityMonthly.rrp[i]) / 1000).toFixed(2))
        );
    }
}

export function switchLiquidityView(view, ensureChartJs) {
    liqView = view;
    document.querySelectorAll('.liq-tab').forEach(btn => {
        btn.className = 'liq-tab px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`liq-tab-${view}`);
    if (activeBtn) {
        activeBtn.className = 'liq-tab px-3 py-1.5 rounded-lg text-xs font-semibold transition-all bg-blue-600 text-white shadow-sm';
    }
    ensureChartJs(renderLiquidityMainChart);
}

export function switchLiquidityTimeframe(range, ensureChartJs) {
    liqTimeframe = range;
    document.querySelectorAll('.liq-range').forEach(btn => {
        btn.className = 'liq-range px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`liq-range-${range}`);
    if (activeBtn) {
        activeBtn.className = 'liq-range px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-sky-300 transition-all';
    }
    populateLiquidityTable();
    ensureChartJs(renderLiquidityMainChart);
}
