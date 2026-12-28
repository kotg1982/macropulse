import {
    creditMonthly,
    creditHistorical,
    creditSnapshotCompare,
    getTimeSlicedSeries
} from '../data-fallback.js';

let creditView = 'spreads';
let creditTimeframe = '6y';
let creditMainChartInstance = null;
let creditBreakdownChartInstance = null;

export const creditHeader = {
    titleHtml: '신용 · 리스크 현황 <span class="text-sm font-medium text-slate-400 hidden sm:inline">(US Credit &amp; Risk)</span>',
    badgesHtml: `
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-navy-800/90 border border-blue-400/15 text-slate-300">
            <span class="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
            2026년 12월 FRED · ICE BofA · NY Fed 기준
        </span>
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-400/25 text-sky-300 font-medium tabular-nums">
            역사 데이터: 1990~2026
        </span>`,
    footerNote: 'ICE BofA 회사채 스프레드, 연준(FRED) 연체율·SLOOS, NY Fed 가계신용 및 1990년~2026년 장기 신용 리스크 시계열을 제공합니다.'
};

export function renderCreditMainChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('creditMainChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (creditMainChartInstance) creditMainChartInstance.destroy();

    const { isHistorical, data } = getTimeSlicedSeries(creditMonthly, creditHistorical, creditTimeframe);
    const labels = data.labels;
    const titleEl = document.getElementById('creditChartTitle');
    const subEl = document.getElementById('creditChartSubtitle');
    const ptRadius = labels.length > 40 ? 0 : 3;

    let datasets = [];
    let scales = {};

    if (creditView === 'spreads') {
        titleEl.textContent = isHistorical
            ? '미국 회사채 신용 스프레드 장기 역사 (1990~2026)'
            : '미국 회사채 신용 스프레드 추이 (HY · CCC · IG)';
        subEl.textContent = '미 국채 대비 기업채 가산금리(OAS, %) · 하이일드 5.0% 돌파 시 신용 경색 경계';

        datasets = [
            {
                type: 'line', label: 'CCC 초저신용 OAS (%)', data: data.ccc,
                borderColor: '#f59e0b', borderWidth: 2.2, fill: false,
                tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '하이일드 HY OAS (%)', data: data.hy,
                borderColor: '#38bdf8', backgroundColor: 'rgba(56, 189, 248, 0.14)',
                borderWidth: 2.4, fill: true, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '투자등급 IG OAS (%)', data: data.ig,
                borderColor: '#34d399', borderWidth: 2, fill: false,
                tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: 'HY 경계선 (5.0%)', data: labels.map(() => 5.0),
                borderColor: '#f43f5e', borderWidth: 1.5, borderDash: [6, 6],
                pointRadius: 0, fill: false
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: '스프레드 OAS (%)', color: '#60a5fa', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `${v.toFixed(1)}%` }
            }
        };
    } else if (creditView === 'consumer') {
        titleEl.textContent = isHistorical
            ? '미국 가계 대출 연체율 · 대손상각률 장기 역사 (1990~2026)'
            : '미국 가계 신용 연체율 및 대손상각률 추이';
        subEl.textContent = '신용카드 대손상각률(4.82%) · 신용카드 연체율(3.28%) · 오토론(3.05%) · 모기지(1.82%)';

        datasets = [
            {
                type: 'line', label: '신용카드 대손상각률 (%)', data: data.ccChargeOff,
                borderColor: '#f43f5e', backgroundColor: 'rgba(244, 63, 94, 0.12)',
                borderWidth: 2.4, fill: true, tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '신용카드 연체율 (%)', data: data.ccDelinq,
                borderColor: '#f59e0b', borderWidth: 2.2, fill: false,
                tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '오토론 90일+ 연체율 (%)', data: data.autoDelinq,
                borderColor: '#818cf8', borderWidth: 2, fill: false,
                tension: 0.25, pointRadius: ptRadius
            },
            {
                type: 'line', label: '주택 모기지 연체율 (%)', data: data.mtgDelinq,
                borderColor: '#34d399', borderWidth: 2, borderDash: [4, 4],
                fill: false, tension: 0.25, pointRadius: ptRadius
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: '연체 / 상각률 (%)', color: '#fb7185', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `${v.toFixed(1)}%` }
            }
        };
    } else if (creditView === 'bankcre') {
        titleEl.textContent = isHistorical
            ? '상업용 부동산(CRE) 연체율 & 은행 대출태도(SLOOS) 장기 추이 (1990~2026)'
            : '상업용 부동산(CRE) 연체율 vs 은행 대출태도 (SLOOS)';
        subEl.textContent = '좌축: CRE 대출 연체율(선, %) · 우축: 은행 기업대출 기준 강화 순비율 SLOOS(막대, %)';

        datasets = [
            {
                type: 'line', label: '상업용 부동산 CRE 연체율 (%)', data: data.creDelinq,
                borderColor: '#f59e0b', backgroundColor: 'rgba(245, 158, 11, 0.14)',
                borderWidth: 2.5, fill: true, tension: 0.25, pointRadius: ptRadius, yAxisID: 'y', order: 1
            },
            {
                type: 'bar', label: '은행 대출태도 SLOOS (%)', data: data.sloos,
                backgroundColor: data.sloos.map(v => v >= 20 ? 'rgba(244, 63, 94, 0.45)' : (v > 0 ? 'rgba(56, 189, 248, 0.42)' : 'rgba(52, 211, 153, 0.38)')),
                borderRadius: 4, barPercentage: 0.7, yAxisID: 'y1', order: 2
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: 'CRE 연체율 (%)', color: '#f59e0b', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#f59e0b', callback: v => `${v.toFixed(1)}%` }
            },
            y1: {
                type: 'linear', position: 'right',
                title: { display: true, text: 'SLOOS 순비율 (%)', color: '#38bdf8', font: { size: 11 } },
                grid: { drawOnChartArea: false }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `${v > 0 ? '+' : ''}${v}%` }
            }
        };
    } else {
        titleEl.textContent = isHistorical
            ? '금융 시스템 스트레스 & 북미 CDS 장기 추이 (1990~2026)'
            : '금융 스트레스 지수 (STLFSI4 · NFCI) & 북미 하이일드 CDS';
        subEl.textContent = '좌축: STLFSI4 · NFCI (0.0 상회 시 스트레스) · 우축: CDX NA HY 부도보험료(bp)';

        datasets = [
            {
                type: 'line', label: '세인트루이스 STLFSI4', data: data.stlfsi,
                borderColor: '#34d399', borderWidth: 2.3, fill: false,
                tension: 0.25, pointRadius: ptRadius, yAxisID: 'y', order: 1
            },
            {
                type: 'line', label: '시카고 연은 NFCI', data: data.nfci,
                borderColor: '#38bdf8', borderWidth: 2, borderDash: [4, 4],
                fill: false, tension: 0.25, pointRadius: ptRadius, yAxisID: 'y', order: 2
            },
            {
                type: 'line', label: '0.0 정상 기준선', data: labels.map(() => 0),
                borderColor: 'rgba(244, 63, 94, 0.65)', borderWidth: 1.4, borderDash: [6, 6],
                pointRadius: 0, fill: false, yAxisID: 'y', order: 0
            },
            {
                type: 'bar', label: 'CDX NA HY (우축, bp)', data: data.cdxHy,
                backgroundColor: 'rgba(129, 140, 248, 0.32)', hoverBackgroundColor: 'rgba(129, 140, 248, 0.55)',
                borderRadius: 4, barPercentage: 0.65, yAxisID: 'y1', order: 3
            }
        ];
        scales = {
            x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
            y: {
                type: 'linear', position: 'left',
                title: { display: true, text: '스트레스 지수 (0=평균)', color: '#34d399', font: { size: 11 } },
                grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                ticks: { color: '#94a3b8', callback: v => `${v > 0 ? '+' : ''}${v.toFixed(1)}` }
            },
            y1: {
                type: 'linear', position: 'right',
                title: { display: true, text: 'CDX HY (bp)', color: '#818cf8', font: { size: 11 } },
                grid: { drawOnChartArea: false }, border: { display: false },
                ticks: { color: '#818cf8', callback: v => `${v}bp` }
            }
        };
    }

    creditMainChartInstance = new Chart(ctx, {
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
                        title: items => isHistorical ? `${items[0].label}년` : `20${items[0].label.replace('.', '년 ')}월`,
                        label: c => {
                            const lbl = c.dataset.label || '';
                            const val = c.parsed.y;
                            if (lbl.includes('bp')) return ` ${lbl}: ${Math.round(val)}bp`;
                            if (lbl.includes('%')) return ` ${lbl}: ${val.toFixed(2)}%`;
                            return ` ${lbl}: ${val > 0 ? '+' : ''}${val.toFixed(2)}`;
                        }
                    }
                }
            },
            scales
        }
    });
}

export function renderCreditBreakdownChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('creditBreakdownChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (creditBreakdownChartInstance) creditBreakdownChartInstance.destroy();

    creditBreakdownChartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: creditSnapshotCompare.labels,
            datasets: [
                {
                    label: '현재 (2026.12)',
                    data: creditSnapshotCompare.current,
                    backgroundColor: creditSnapshotCompare.current.map((v, i) =>
                        v > creditSnapshotCompare.preCovidAvg[i] * 1.25
                            ? 'rgba(244, 63, 94, 0.82)'
                            : (v > creditSnapshotCompare.preCovidAvg[i] ? 'rgba(245, 158, 11, 0.82)' : 'rgba(52, 211, 153, 0.82)')
                    ),
                    borderRadius: 5,
                    barThickness: 14
                },
                {
                    label: '팬데믹 이전 평균 (2015~19)',
                    data: creditSnapshotCompare.preCovidAvg,
                    backgroundColor: 'rgba(148, 163, 184, 0.38)',
                    borderRadius: 5,
                    barThickness: 14
                }
            ]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'top', align: 'end',
                    labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8, padding: 12, color: '#cbd5e1', font: { size: 11 } }
                },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.96)', titleColor: '#f8fafc', bodyColor: '#e2e8f0',
                    borderColor: 'rgba(96, 165, 250, 0.35)', borderWidth: 1, padding: 10, cornerRadius: 8,
                    callbacks: { label: c => ` ${c.dataset.label}: ${c.parsed.x.toFixed(2)}%` }
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', font: { size: 11 }, callback: v => `${v.toFixed(1)}%` }
                },
                y: {
                    grid: { display: false }, border: { color: 'rgba(148,163,184,0.15)' },
                    ticks: { color: '#e2e8f0', font: { size: 11, weight: '500' } }
                }
            }
        }
    });
}

export function renderCreditCharts() {
    renderCreditMainChart();
    renderCreditBreakdownChart();
    if (creditMainChartInstance) creditMainChartInstance.resize();
    if (creditBreakdownChartInstance) creditBreakdownChartInstance.resize();
}

export function populateCreditTable() {
    const tbody = document.getElementById('creditTableBody');
    const titleEl = document.getElementById('creditTableTitle');
    if (!tbody) return;
    tbody.innerHTML = '';

    const { isHistorical, data } = getTimeSlicedSeries(creditMonthly, creditHistorical, creditTimeframe);
    if (titleEl) {
        titleEl.textContent = isHistorical
            ? '미국 신용 · 부도 리스크 장기 역사 데이터 테이블 (1990년 ~ 2026년)'
            : `미국 신용 · 부도 리스크 월별 상세 데이터 테이블 (${data.labels.length}개월)`;
    }

    for (let i = data.labels.length - 1; i >= 0; i--) {
        const isLatest = i === data.labels.length - 1;
        const hy = data.hy[i];
        const ccc = data.ccc[i];
        const cc = data.ccDelinq[i];
        const cre = data.creDelinq[i];
        const sl = data.sloos[i];
        const fsi = data.stlfsi[i];
        const tr = document.createElement('tr');
        tr.className = isLatest ? 'bg-blue-500/10 hover:bg-blue-500/15 transition-colors' : 'hover:bg-slate-800/40 transition-colors';
        tr.innerHTML = `
            <td class="py-2.5 px-4 font-medium text-slate-200">
                ${isHistorical ? data.labels[i] + '년' : '20' + data.labels[i]}
                ${isLatest ? '<span class="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-sky-300 font-semibold">최신</span>' : ''}
            </td>
            <td class="py-2.5 px-4 text-right font-semibold ${hy >= 5.0 ? 'text-rose-400' : 'text-sky-300'}">${hy.toFixed(2)}%</td>
            <td class="py-2.5 px-4 text-right font-medium ${ccc >= 10.0 ? 'text-rose-400' : 'text-amber-300'}">${ccc.toFixed(2)}%</td>
            <td class="py-2.5 px-4 text-right text-emerald-400">${data.ig[i].toFixed(2)}%</td>
            <td class="py-2.5 px-4 text-right text-indigo-300">${Math.round(data.cdxHy[i])}bp</td>
            <td class="py-2.5 px-4 text-right ${cc >= 3.2 ? 'text-rose-300 font-semibold' : 'text-slate-300'}">${cc.toFixed(2)}%</td>
            <td class="py-2.5 px-4 text-right text-rose-300 font-medium">${data.ccChargeOff[i].toFixed(2)}%</td>
            <td class="py-2.5 px-4 text-right ${cre >= 1.5 ? 'text-amber-300 font-semibold' : 'text-slate-300'}">${cre.toFixed(2)}%</td>
            <td class="py-2.5 px-4 text-right ${sl >= 20 ? 'text-rose-300' : (sl > 0 ? 'text-amber-300' : 'text-emerald-400')}">${sl > 0 ? '+' : ''}${sl.toFixed(1)}%</td>
            <td class="py-2.5 px-4 text-right font-medium ${fsi >= 0 ? 'text-rose-400' : 'text-emerald-400'}">${fsi > 0 ? '+' : ''}${fsi.toFixed(2)}</td>
        `;
        tbody.appendChild(tr);
    }
}

export function updateCreditKpis() {
    const setHtml = (id, html) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = html;
    };
    const last = arr => (Array.isArray(arr) && arr.length > 0 ? arr[arr.length - 1] : null);

    const hy = last(creditMonthly.hy);
    const ccc = last(creditMonthly.ccc);
    const ccD = last(creditMonthly.ccDelinq);
    const ccC = last(creditMonthly.ccChargeOff);
    const cre = last(creditMonthly.creDelinq);
    const sloos = last(creditMonthly.sloos);
    const fsi = last(creditMonthly.stlfsi);
    const nfci = last(creditMonthly.nfci);

    if (hy !== null && ccc !== null) {
        setHtml('kpi-credit-hy', `${hy.toFixed(2)}<span class="text-lg font-semibold text-slate-400">%</span><span class="text-slate-600 mx-1 text-xl">/</span><span class="text-2xl text-amber-300">${ccc.toFixed(2)}<span class="text-base font-semibold text-slate-400">%</span></span>`);
    }
    if (ccD !== null && ccC !== null) {
        setHtml('kpi-credit-cc', `${ccD.toFixed(2)}<span class="text-lg font-semibold text-slate-400">%</span><span class="text-slate-600 mx-1 text-xl">/</span><span class="text-2xl text-rose-300">${ccC.toFixed(2)}<span class="text-base font-semibold text-slate-400">%</span></span>`);
    }
    if (cre !== null) setHtml('kpi-credit-cre', `${cre.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (sloos !== null) setHtml('kpi-credit-sloos', `${sloos > 0 ? '+' : ''}${sloos.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
    if (fsi !== null && nfci !== null) {
        setHtml('kpi-credit-fsi', `${fsi > 0 ? '+' : ''}${fsi.toFixed(2)}<span class="text-slate-600 mx-1.5 text-xl">/</span><span class="text-2xl text-emerald-400">${nfci > 0 ? '+' : ''}${nfci.toFixed(2)}</span>`);
    }
}

export function applyCreditLiveData(rawCredit, helpers) {
    if (!rawCredit || !rawCredit.hy) return;
    const { toMonthlyMap, buildSortedYmAxis, alignSeries } = helpers;

    const hyM = toMonthlyMap(rawCredit.hy);
    const cccM = toMonthlyMap(rawCredit.ccc);
    const igM = toMonthlyMap(rawCredit.ig);
    const ccDM = toMonthlyMap(rawCredit.cc_delinq);
    const ccCM = toMonthlyMap(rawCredit.cc_chargeoff);
    const mtgM = toMonthlyMap(rawCredit.mtg_delinq);
    const creM = toMonthlyMap(rawCredit.cre_delinq);
    const sloosM = toMonthlyMap(rawCredit.sloos);
    const fsiM = toMonthlyMap(rawCredit.stlfsi);
    const nfciM = toMonthlyMap(rawCredit.nfci);

    const axis = buildSortedYmAxis([hyM, fsiM], '2020-01');
    if (axis.length >= 12) {
        creditMonthly.labels = axis.map(ym => `${ym.slice(2, 4)}.${ym.slice(5, 7)}`);
        creditMonthly.hy = alignSeries(axis, hyM, 3.4);
        creditMonthly.ccc = alignSeries(axis, cccM, 8.5);
        creditMonthly.ig = alignSeries(axis, igM, 0.95);
        creditMonthly.ccDelinq = alignSeries(axis, ccDM, 3.2);
        creditMonthly.ccChargeOff = alignSeries(axis, ccCM, 4.7);
        creditMonthly.mtgDelinq = alignSeries(axis, mtgM, 1.8);
        creditMonthly.creDelinq = alignSeries(axis, creM, 1.8);
        creditMonthly.sloos = alignSeries(axis, sloosM, 14.0);
        creditMonthly.stlfsi = alignSeries(axis, fsiM, -0.2);
        creditMonthly.nfci = alignSeries(axis, nfciM, -0.3);
        creditMonthly.cdxHy = creditMonthly.hy.map(v => Math.round(v * 102));
        creditMonthly.autoDelinq = axis.map((_, idx) => creditMonthly.autoDelinq[Math.min(idx, creditMonthly.autoDelinq.length - 1)] || 3.0);
    }
}

export function switchCreditView(view, ensureChartJs) {
    creditView = view;
    document.querySelectorAll('.credit-tab').forEach(btn => {
        btn.className = 'credit-tab px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`credit-tab-${view}`);
    if (activeBtn) {
        activeBtn.className = 'credit-tab px-3 py-1.5 rounded-lg text-xs font-semibold transition-all bg-blue-600 text-white shadow-sm';
    }
    ensureChartJs(renderCreditMainChart);
}

export function switchCreditTimeframe(range, ensureChartJs) {
    creditTimeframe = range;
    document.querySelectorAll('.credit-range').forEach(btn => {
        btn.className = 'credit-range px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`credit-range-${range}`);
    if (activeBtn) {
        activeBtn.className = 'credit-range px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-sky-300 transition-all';
    }
    populateCreditTable();
    ensureChartJs(renderCreditMainChart);
}
