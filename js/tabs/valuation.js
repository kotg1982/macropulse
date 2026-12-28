// ==========================================
// TAB 6: US Equity Valuation (Shiller · Cboe · FRED)
// ==========================================

let valView = 'cape';
let valTimeframe = '6y';
let valMainChartInstance = null;
let valPercentileChartInstance = null;

const valStore = {
    hasData: false,
    cape: [],
    tr_cape: [],
    ecy: [],
    erp_tips: [],
    sp500_trailing_pe: [],
    sp500_div_yield: [],
    sp500_shiller_price: [],
    cboe_spx: [],
    nasdaq100: [],
    nasdaqcom: [],
    buffett_indicator: [],
    profit_gdp_ratio: [],
    ndx_spx_ratio: [],
    ixic_spx_ratio: []
};

export const valuationHeader = {
    titleHtml: '주식 밸류에이션 <span class="text-sm font-medium text-slate-400 hidden sm:inline">(US Equity Valuation)</span>',
    badgesHtml: `
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-navy-800/90 border border-blue-400/15 text-slate-300">
            <span class="w-1.5 h-1.5 rounded-full bg-sky-400"></span>
            Shiller · Cboe · FRED 공식 시계열
        </span>
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-400/25 text-sky-300 font-medium tabular-nums">
            장기 역사: 1871~현재
        </span>`,
    footerNote: 'Robert Shiller(CAPE·ECY·P/E·배당), Cboe SPX, 연준 Z.1 버핏 지수, 나스닥/S&P 비율 및 기업이익/GDP 비중을 제공합니다.'
};

// ==========================================
// Helpers (No hardcoded fake history)
// ==========================================
function normalizeSeries(obsList) {
    if (!Array.isArray(obsList)) return [];
    const out = [];
    for (const item of obsList) {
        if (!item || !item.date || item.value === null || item.value === undefined) continue;
        const num = Number(item.value);
        if (!Number.isFinite(num)) continue;
        const date = String(item.date).slice(0, 10);
        const ym = date.slice(0, 7);
        out.push({ date, ym, value: num });
    }
    out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return out;
}

function seriesToYmMap(series) {
    const map = new Map();
    for (const pt of series) {
        map.set(pt.ym, pt.value);
    }
    return map;
}

function seriesToAnnualMap(series) {
    const map = new Map();
    for (const pt of series) {
        const yr = pt.ym.slice(0, 4);
        map.set(yr, pt.value);
    }
    return map;
}

function computeSeriesStats(series) {
    if (!Array.isArray(series) || series.length === 0) return null;
    const vals = series.map(p => p.value);
    const latestPt = series[series.length - 1];
    const sorted = [...vals].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 0
        ? (sorted[mid - 1] + sorted[mid]) / 2
        : sorted[mid];
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const leCount = vals.filter(v => v <= latestPt.value).length;
    const percentile = (leCount / vals.length) * 100;
    const topPct = Math.max(0.1, 100 - percentile);
    return {
        latest: latestPt.value,
        latestYm: latestPt.ym,
        latestDate: latestPt.date,
        startYear: series[0].ym.slice(0, 4),
        mean,
        median,
        min: sorted[0],
        max: sorted[sorted.length - 1],
        percentile,
        topPct,
        count: vals.length
    };
}

function findDotComPeak(series) {
    if (!Array.isArray(series) || series.length === 0) return null;
    const exactMar2000 = series.find(p => p.ym === '2000-03');
    const inDotCom = series.filter(p => p.ym >= '1999-01' && p.ym <= '2000-12');
    if (inDotCom.length === 0) return null;
    let peak = exactMar2000 || inDotCom[0];
    for (const pt of inDotCom) {
        if (pt.value > peak.value) peak = pt;
    }
    return peak;
}

function sliceYmAxis(allKeys, timeframe) {
    if (allKeys.length === 0) return [];
    if (timeframe === 'all') return allKeys;
    if (timeframe === '6y') {
        const filtered = allKeys.filter(k => k >= '2020-01');
        return filtered.length > 0 ? filtered : allKeys;
    }
    const latestYm = allKeys[allKeys.length - 1];
    const [ly, lm] = latestYm.split('-').map(Number);
    const monthsBack = timeframe === '1y' ? 11 : 35;
    let totalM = ly * 12 + (lm - 1) - monthsBack;
    const sy = Math.floor(totalM / 12);
    const sm = (totalM % 12) + 1;
    const startYm = `${String(sy).padStart(4, '0')}-${String(sm).padStart(2, '0')}`;
    const filtered = allKeys.filter(k => k >= startYm);
    return filtered.length > 0 ? filtered : allKeys;
}

function buildUnionKeys(seriesList, annualize = false) {
    const set = new Set();
    for (const s of seriesList) {
        for (const pt of s) {
            set.add(annualize ? pt.ym.slice(0, 4) : pt.ym);
        }
    }
    return Array.from(set).sort();
}

function mapSeriesOntoAxis(axis, series, { annualize = false, carryForwardMaxSteps = 0 } = {}) {
    const map = annualize ? seriesToAnnualMap(series) : seriesToYmMap(series);
    let lastVal = null;
    let gap = 0;

    if (carryForwardMaxSteps > 0 && axis.length > 0) {
        const firstKey = axis[0];
        for (const pt of series) {
            const k = annualize ? pt.ym.slice(0, 4) : pt.ym;
            if (k <= firstKey) {
                lastVal = pt.value;
            } else {
                break;
            }
        }
    }

    return axis.map(k => {
        if (map.has(k)) {
            lastVal = map.get(k);
            gap = 0;
            return lastVal;
        }
        if (carryForwardMaxSteps > 0 && lastVal !== null && gap < carryForwardMaxSteps) {
            gap += 1;
            return lastVal;
        }
        return null;
    });
}

function formatAxisLabel(key, isAnnual) {
    if (isAnnual) return `${key}`;
    return `${key.slice(2, 4)}.${key.slice(5, 7)}`;
}

function formatTooltipTitle(key, isAnnual) {
    if (isAnnual) return `${key}년`;
    return `${key.slice(0, 4)}년 ${Number(key.slice(5, 7))}월`;
}

function setBadgeStyle(el, tone, text) {
    if (!el) return;
    const styles = {
        rose: 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-400/25 shrink-0',
        amber: 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-400/25 shrink-0',
        emerald: 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-400/25 shrink-0',
        sky: 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-500/15 text-sky-300 border border-blue-400/25 shrink-0',
        slate: 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-500/20 text-slate-300 border border-slate-400/25 shrink-0'
    };
    el.className = styles[tone] || styles.slate;
    el.textContent = text;
}

function toggleEmptyOverlays(hasMain, hasPct) {
    const banner = document.getElementById('valEmptyBanner');
    if (banner) {
        banner.classList.toggle('hidden', valStore.hasData);
    }
    const mainEmpty = document.getElementById('valMainEmptyState');
    if (mainEmpty) {
        mainEmpty.classList.toggle('hidden', hasMain);
    }
    const pctEmpty = document.getElementById('valPercentileEmptyState');
    if (pctEmpty) {
        pctEmpty.classList.toggle('hidden', hasPct);
    }
}

// ==========================================
// 1. Live Data Loader
// ==========================================
export function applyValuationLiveData(rawValuation) {
    const keys = [
        'cape',
        'tr_cape',
        'ecy',
        'erp_tips',
        'sp500_trailing_pe',
        'sp500_div_yield',
        'sp500_shiller_price',
        'cboe_spx',
        'nasdaq100',
        'nasdaqcom',
        'buffett_indicator',
        'profit_gdp_ratio',
        'ndx_spx_ratio',
        'ixic_spx_ratio'
    ];

    if (!rawValuation || typeof rawValuation !== 'object') {
        valStore.hasData = false;
        keys.forEach(k => { valStore[k] = []; });
        return;
    }

    let anyCount = 0;
    keys.forEach(k => {
        valStore[k] = normalizeSeries(rawValuation[k]);
        if (valStore[k].length > 0) anyCount += 1;
    });
    valStore.hasData = anyCount > 0;
}

// ==========================================
// 2. KPI Cards Updater
// ==========================================
export function updateValuationKpis() {
    const setHtml = (id, html) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = html;
    };
    const setText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };

    const banner = document.getElementById('valEmptyBanner');
    if (banner) banner.classList.toggle('hidden', valStore.hasData);

    // KPI 1: Shiller CAPE
    const capeStats = computeSeriesStats(valStore.cape);
    const trCapeStats = computeSeriesStats(valStore.tr_cape);
    if (capeStats) {
        setHtml('kpi-val-cape', `${capeStats.latest.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">배</span>`);
        const tone = capeStats.percentile >= 85 ? 'rose' : (capeStats.percentile >= 65 ? 'amber' : 'emerald');
        setBadgeStyle(
            document.getElementById('kpi-val-cape-badge'),
            tone,
            `상위 ${capeStats.topPct < 1 ? capeStats.topPct.toFixed(1) : Math.round(capeStats.topPct)}% (${capeStats.startYear}~)`
        );
        const trNote = trCapeStats ? ` · TR CAPE <span class="text-sky-300 font-medium">${trCapeStats.latest.toFixed(1)}배</span>` : '';
        setHtml(
            'kpi-val-cape-sub',
            `${capeStats.startYear}년~ 장기 평균 <span class="text-slate-200 font-medium">${capeStats.mean.toFixed(1)}배</span> · 중앙값 ${capeStats.median.toFixed(1)}배${trNote}`
        );
    } else {
        setHtml('kpi-val-cape', `—<span class="text-xl font-semibold text-slate-500 ml-1">배</span>`);
        setBadgeStyle(document.getElementById('kpi-val-cape-badge'), 'slate', '데이터 대기');
        setText('kpi-val-cape-sub', 'GitHub Actions 실행 후 Shiller CAPE 데이터가 반영됩니다.');
    }

    // KPI 2: ECY / TIPS ERP
    const ecyStats = computeSeriesStats(valStore.ecy);
    const erpStats = computeSeriesStats(valStore.erp_tips);
    if (ecyStats || erpStats) {
        const leftStr = ecyStats
            ? `${ecyStats.latest.toFixed(2)}<span class="text-lg font-semibold text-slate-400">%</span>`
            : `<span class="text-slate-500">—</span>`;
        const rightStr = erpStats
            ? `<span class="text-2xl text-sky-300">${erpStats.latest.toFixed(2)}<span class="text-base font-semibold text-slate-400">%p</span></span>`
            : `<span class="text-2xl text-slate-500">—</span>`;
        setHtml('kpi-val-ecy', `${leftStr}<span class="text-slate-600 mx-1.5 text-xl">/</span>${rightStr}`);

        const primaryVal = ecyStats ? ecyStats.latest : erpStats.latest;
        const tone = primaryVal < 1.5 ? 'rose' : (primaryVal < 3.0 ? 'amber' : 'emerald');
        const label = primaryVal < 1.5 ? '채권 대비 부담' : (primaryVal < 3.0 ? '매력도 제한' : '주식 우위');
        setBadgeStyle(document.getElementById('kpi-val-ecy-badge'), tone, label);

        const parts = [];
        if (ecyStats) parts.push(`ECY 장기평균 <span class="text-slate-200 font-medium">${ecyStats.mean.toFixed(2)}%</span>`);
        if (erpStats) parts.push(`TIPS ERP 중앙값 <span class="text-sky-300 font-medium">${erpStats.median.toFixed(2)}%p</span>`);
        setHtml('kpi-val-ecy-sub', parts.join(' · ') || '채권 대비 주식 기대 초과수익률');
    } else {
        setHtml('kpi-val-ecy', `—<span class="text-slate-600 mx-1.5 text-xl">/</span>—`);
        setBadgeStyle(document.getElementById('kpi-val-ecy-badge'), 'slate', '데이터 대기');
        setText('kpi-val-ecy-sub', 'Shiller ECY 및 10Y TIPS 기준 ERP가 자동 산출됩니다.');
    }

    // KPI 3: Buffett Indicator
    const bufStats = computeSeriesStats(valStore.buffett_indicator);
    if (bufStats) {
        setHtml('kpi-val-buffett', `${bufStats.latest.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
        const tone = bufStats.percentile >= 85 ? 'rose' : (bufStats.percentile >= 65 ? 'amber' : 'emerald');
        setBadgeStyle(
            document.getElementById('kpi-val-buffett-badge'),
            tone,
            `상위 ${bufStats.topPct < 1 ? bufStats.topPct.toFixed(1) : Math.round(bufStats.topPct)}% (${bufStats.startYear}~)`
        );
        const dotCom = findDotComPeak(valStore.buffett_indicator);
        const dotStr = dotCom ? ` · 2000년 정점 <span class="text-amber-300 font-medium">${dotCom.value.toFixed(1)}%</span>` : '';
        setHtml(
            'kpi-val-buffett-sub',
            `장기 중앙값 <span class="text-slate-200 font-medium">${bufStats.median.toFixed(1)}%</span>${dotStr} (${bufStats.latestYm})`
        );
    } else {
        setHtml('kpi-val-buffett', `—<span class="text-xl font-semibold text-slate-500 ml-1">%</span>`);
        setBadgeStyle(document.getElementById('kpi-val-buffett-badge'), 'slate', '데이터 대기');
        setText('kpi-val-buffett-sub', 'FRED Z.1 시총 및 GDP 데이터 수집 후 자동 계산됩니다.');
    }

    // KPI 4: Nasdaq-100 / S&P 500 Ratio
    const ndxStats = computeSeriesStats(valStore.ndx_spx_ratio);
    const ixicStats = computeSeriesStats(valStore.ixic_spx_ratio);
    if (ndxStats) {
        setHtml('kpi-val-ndxratio', `${ndxStats.latest.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-0.5">x</span>`);
        const dotCom = findDotComPeak(valStore.ndx_spx_ratio);
        let badgeTxt = `백분위 ${Math.round(ndxStats.percentile)}%`;
        let tone = ndxStats.percentile >= 85 ? 'rose' : (ndxStats.percentile >= 65 ? 'amber' : 'sky');
        let subParts = [`${ndxStats.startYear}~ 중앙값 <span class="text-slate-200 font-medium">${ndxStats.median.toFixed(2)}x</span>`];
        if (dotCom && dotCom.value > 0) {
            const diffPct = ((ndxStats.latest / dotCom.value) - 1) * 100;
            badgeTxt = diffPct >= 0 ? `닷컴 정점 +${diffPct.toFixed(0)}%` : `닷컴 정점 ${diffPct.toFixed(0)}%`;
            subParts.unshift(`닷컴 정점(${dotCom.ym.replace('-', '.')}) <span class="text-amber-300 font-medium">${dotCom.value.toFixed(2)}x</span>`);
        }
        if (ixicStats) {
            subParts.push(`IXIC/SPX <span class="text-sky-300 font-medium">${ixicStats.latest.toFixed(2)}x</span>`);
        }
        setBadgeStyle(document.getElementById('kpi-val-ndxratio-badge'), tone, badgeTxt);
        setHtml('kpi-val-ndxratio-sub', subParts.join(' · '));
    } else {
        setHtml('kpi-val-ndxratio', `—<span class="text-xl font-semibold text-slate-500 ml-1">x</span>`);
        setBadgeStyle(document.getElementById('kpi-val-ndxratio-badge'), 'slate', '데이터 대기');
        setText('kpi-val-ndxratio-sub', 'Cboe SPX · FRED NASDAQ100 데이터 연동 대기 중');
    }

    // KPI 5: S&P 500 Trailing P/E & Dividend Yield
    const peStats = computeSeriesStats(valStore.sp500_trailing_pe);
    const divStats = computeSeriesStats(valStore.sp500_div_yield);
    if (peStats || divStats) {
        const peStr = peStats
            ? `${peStats.latest.toFixed(1)}<span class="text-lg font-semibold text-slate-400">배</span>`
            : `<span class="text-slate-500">—</span>`;
        const divStr = divStats
            ? `<span class="text-2xl text-emerald-400">${divStats.latest.toFixed(2)}<span class="text-base font-semibold text-slate-400">%</span></span>`
            : `<span class="text-2xl text-slate-500">—</span>`;
        setHtml('kpi-val-pe', `${peStr}<span class="text-slate-600 mx-1.5 text-xl">/</span>${divStr}`);
        if (peStats) {
            const tone = peStats.percentile >= 85 ? 'rose' : (peStats.percentile >= 65 ? 'amber' : 'emerald');
            setBadgeStyle(
                document.getElementById('kpi-val-pe-badge'),
                tone,
                `P/E 상위 ${peStats.topPct < 1 ? peStats.topPct.toFixed(1) : Math.round(peStats.topPct)}%`
            );
        }
        const subParts = [];
        if (peStats) subParts.push(`P/E 장기 중앙값 <span class="text-slate-200 font-medium">${peStats.median.toFixed(1)}배</span>`);
        if (divStats) subParts.push(`배당 중앙값 <span class="text-emerald-400 font-medium">${divStats.median.toFixed(2)}%</span>`);
        setHtml('kpi-val-pe-sub', subParts.join(' · '));
    } else {
        setHtml('kpi-val-pe', `—<span class="text-slate-600 mx-1.5 text-xl">/</span>—`);
        setBadgeStyle(document.getElementById('kpi-val-pe-badge'), 'slate', '데이터 대기');
        setText('kpi-val-pe-sub', 'Shiller 공식 이익(E)·배당(D) 기반 산출');
    }

    // KPI 6: Corporate Profit / GDP
    const profStats = computeSeriesStats(valStore.profit_gdp_ratio);
    if (profStats) {
        setHtml('kpi-val-profit', `${profStats.latest.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-0.5">%</span>`);
        const tone = profStats.percentile >= 80 ? 'emerald' : (profStats.percentile >= 50 ? 'sky' : 'amber');
        setBadgeStyle(
            document.getElementById('kpi-val-profit-badge'),
            tone,
            `역사 상위 ${profStats.topPct < 1 ? profStats.topPct.toFixed(1) : Math.round(profStats.topPct)}%`
        );
        setHtml(
            'kpi-val-profit-sub',
            `${profStats.startYear}~ 평균 <span class="text-slate-200 font-medium">${profStats.mean.toFixed(1)}%</span> · 고PER의 이익률 정당성 검증 (${profStats.latestYm})`
        );
    } else {
        setHtml('kpi-val-profit', `—<span class="text-xl font-semibold text-slate-500 ml-1">%</span>`);
        setBadgeStyle(document.getElementById('kpi-val-profit-badge'), 'slate', '데이터 대기');
        setText('kpi-val-profit-sub', 'CPATAX ÷ GDP · 고PER이 거품인가 이익률인가 검증');
    }
}

// ==========================================
// 3. Main Interactive Chart (4 Views × 4 Timeframes)
// ==========================================
export function renderValuationMainChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('valMainChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (valMainChartInstance) {
        valMainChartInstance.destroy();
        valMainChartInstance = null;
    }

    const titleEl = document.getElementById('valChartTitle');
    const subEl = document.getElementById('valChartSubtitle');

    let datasets = [];
    let scales = {};
    let rawKeys = [];
    let isAnnual = false;

    if (valView === 'cape') {
        isAnnual = valTimeframe === 'all';
        const cape = valStore.cape;
        const ecy = valStore.ecy;
        const erp = valStore.erp_tips;
        const union = buildUnionKeys([cape, ecy, erp], isAnnual);
        rawKeys = isAnnual ? union : sliceYmAxis(union, valTimeframe);

        if (titleEl) {
            titleEl.textContent = isAnnual
                ? 'S&P 500 Shiller CAPE & 초과수익률(ECY · TIPS ERP) 장기 역사'
                : 'S&P 500 Shiller CAPE vs ECY · TIPS ERP 추이';
        }
        if (subEl) {
            subEl.textContent = '좌축: Shiller CAPE(배) 및 장기 평균선 · 우축: 초과 CAPE 수익률(ECY, %) & 실시간 TIPS ERP(%p)';
        }

        if (rawKeys.length > 0) {
            const ptRadius = rawKeys.length > 48 ? 0 : 2.5;
            const capeVals = mapSeriesOntoAxis(rawKeys, cape, { annualize: isAnnual });
            const ecyVals = mapSeriesOntoAxis(rawKeys, ecy, { annualize: isAnnual });
            const erpVals = mapSeriesOntoAxis(rawKeys, erp, { annualize: isAnnual });
            const capeStats = computeSeriesStats(cape);

            datasets.push({
                type: 'line',
                label: 'Shiller CAPE (배)',
                data: capeVals,
                borderColor: '#38bdf8',
                backgroundColor: 'rgba(56, 189, 248, 0.14)',
                borderWidth: 2.3,
                fill: true,
                tension: 0.2,
                pointRadius: ptRadius,
                spanGaps: true,
                yAxisID: 'y'
            });
            if (capeStats) {
                datasets.push({
                    type: 'line',
                    label: `CAPE 장기 평균 (${capeStats.mean.toFixed(1)}배)`,
                    data: rawKeys.map(() => Number(capeStats.mean.toFixed(2))),
                    borderColor: 'rgba(148, 163, 184, 0.65)',
                    borderWidth: 1.4,
                    borderDash: [6, 6],
                    pointRadius: 0,
                    fill: false,
                    yAxisID: 'y'
                });
            }
            if (ecyVals.some(v => v !== null)) {
                datasets.push({
                    type: 'line',
                    label: '초과 CAPE 수익률 ECY (%)',
                    data: ecyVals,
                    borderColor: '#34d399',
                    borderWidth: 2,
                    fill: false,
                    tension: 0.2,
                    pointRadius: ptRadius,
                    spanGaps: true,
                    yAxisID: 'y1'
                });
            }
            if (erpVals.some(v => v !== null)) {
                datasets.push({
                    type: 'line',
                    label: '실시간 TIPS ERP (%p)',
                    data: erpVals,
                    borderColor: '#f59e0b',
                    borderWidth: 2,
                    borderDash: [4, 3],
                    fill: false,
                    tension: 0.2,
                    pointRadius: ptRadius,
                    spanGaps: true,
                    yAxisID: 'y1'
                });
            }

            scales = {
                x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                y: {
                    type: 'linear', position: 'left',
                    title: { display: true, text: 'Shiller CAPE (배)', color: '#38bdf8', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${v}배` }
                },
                y1: {
                    type: 'linear', position: 'right',
                    title: { display: true, text: 'ECY · TIPS ERP (%)', color: '#34d399', font: { size: 11 } },
                    grid: { drawOnChartArea: false }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${v.toFixed(1)}%` }
                }
            };
        }
    } else if (valView === 'buffett') {
        isAnnual = false;
        const buf = valStore.buffett_indicator;
        const union = buildUnionKeys([buf], false);
        rawKeys = sliceYmAxis(union, valTimeframe);

        if (titleEl) {
            titleEl.textContent = valTimeframe === 'all'
                ? '버핏 지수 (Fed Z.1 상장시총 ÷ GDP) 장기 역사 (1952~현재)'
                : '버핏 지수 (Fed Z.1 상장시총 ÷ GDP) 추이';
        }
        if (subEl) {
            subEl.textContent = '연준 Z.1 상장기업 시가총액(BOGZ1LM883164115Q) ÷ 명목 GDP(%) · 닷컴 정점(2000) 및 장기 중앙값 비교';
        }

        if (rawKeys.length > 0) {
            const ptRadius = rawKeys.length > 48 ? 0 : 3;
            const bufVals = mapSeriesOntoAxis(rawKeys, buf);
            const bufStats = computeSeriesStats(buf);
            const dotCom = findDotComPeak(buf);

            datasets.push({
                type: 'line',
                label: '버핏 지수 (%)',
                data: bufVals,
                borderColor: '#f59e0b',
                backgroundColor: 'rgba(245, 158, 11, 0.14)',
                borderWidth: 2.4,
                fill: true,
                tension: 0.2,
                pointRadius: ptRadius,
                spanGaps: true
            });
            if (dotCom) {
                datasets.push({
                    type: 'line',
                    label: `닷컴 정점 (${dotCom.ym.slice(0, 4)}년: ${dotCom.value.toFixed(1)}%)`,
                    data: rawKeys.map(() => Number(dotCom.value.toFixed(2))),
                    borderColor: '#f43f5e',
                    borderWidth: 1.5,
                    borderDash: [6, 6],
                    pointRadius: 0,
                    fill: false
                });
            }
            if (bufStats) {
                datasets.push({
                    type: 'line',
                    label: `장기 중앙값 (${bufStats.median.toFixed(1)}%)`,
                    data: rawKeys.map(() => Number(bufStats.median.toFixed(2))),
                    borderColor: 'rgba(148, 163, 184, 0.65)',
                    borderWidth: 1.4,
                    borderDash: [4, 4],
                    pointRadius: 0,
                    fill: false
                });
            }

            scales = {
                x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                y: {
                    type: 'linear', position: 'left',
                    title: { display: true, text: '시가총액 / GDP (%)', color: '#f59e0b', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${v}%` }
                }
            };
        }
    } else if (valView === 'ndxratio') {
        isAnnual = false;
        const ndx = valStore.ndx_spx_ratio;
        const ixic = valStore.ixic_spx_ratio;
        const union = buildUnionKeys([ndx, ixic], false);
        rawKeys = sliceYmAxis(union, valTimeframe);

        if (titleEl) {
            titleEl.textContent = valTimeframe === 'all'
                ? '나스닥-100 / S&P 500 & 나스닥종합 / S&P 500 상대비율 장기 역사'
                : '나스닥-100 / S&P 500 상대 밸류에이션 비율 추이';
        }
        if (subEl) {
            subEl.textContent = 'NDX/SPX(1986~) & IXIC/SPX(1975~) 월말 종가 비율 · 2000년 닷컴버블 정점 대비 기술주 쏠림도 점검';
        }

        if (rawKeys.length > 0) {
            const ptRadius = rawKeys.length > 48 ? 0 : 2.5;
            const ndxVals = mapSeriesOntoAxis(rawKeys, ndx);
            const ixicVals = mapSeriesOntoAxis(rawKeys, ixic);
            const dotCom = findDotComPeak(ndx);

            if (ndxVals.some(v => v !== null)) {
                datasets.push({
                    type: 'line',
                    label: '나스닥-100 / S&P 500 (NDX/SPX)',
                    data: ndxVals,
                    borderColor: '#818cf8',
                    backgroundColor: 'rgba(129, 140, 248, 0.14)',
                    borderWidth: 2.4,
                    fill: true,
                    tension: 0.2,
                    pointRadius: ptRadius,
                    spanGaps: true
                });
            }
            if (ixicVals.some(v => v !== null)) {
                datasets.push({
                    type: 'line',
                    label: '나스닥종합 / S&P 500 (IXIC/SPX)',
                    data: ixicVals,
                    borderColor: '#38bdf8',
                    borderWidth: 2,
                    fill: false,
                    tension: 0.2,
                    pointRadius: ptRadius,
                    spanGaps: true
                });
            }
            if (dotCom) {
                datasets.push({
                    type: 'line',
                    label: `NDX/SPX 닷컴 정점 (${dotCom.ym.replace('-', '.')}: ${dotCom.value.toFixed(2)}x)`,
                    data: rawKeys.map(() => Number(dotCom.value.toFixed(3))),
                    borderColor: '#f43f5e',
                    borderWidth: 1.5,
                    borderDash: [6, 6],
                    pointRadius: 0,
                    fill: false
                });
            }

            scales = {
                x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                y: {
                    type: 'linear', position: 'left',
                    title: { display: true, text: '상대 지수 비율 (x)', color: '#818cf8', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${v.toFixed(1)}x` }
                }
            };
        }
    } else {
        // peprofit
        isAnnual = valTimeframe === 'all';
        const pe = valStore.sp500_trailing_pe;
        const prof = valStore.profit_gdp_ratio;
        const union = buildUnionKeys([pe, prof], isAnnual);
        rawKeys = isAnnual ? union : sliceYmAxis(union, valTimeframe);

        if (titleEl) {
            titleEl.textContent = isAnnual
                ? 'S&P 500 Trailing P/E vs 미국 기업이익/GDP 비중 장기 역사'
                : 'S&P 500 Trailing P/E vs 세후 기업이익 / GDP 비중 추이';
        }
        if (subEl) {
            subEl.textContent = '좌축: Shiller S&P 500 Trailing P/E(배) · 우축: 세후 기업이익/GDP(CPATAX ÷ GDP, %) — 고밸류에이션의 이익률 뒷받침 검증';
        }

        if (rawKeys.length > 0) {
            const ptRadius = rawKeys.length > 48 ? 0 : 2.5;
            const peVals = mapSeriesOntoAxis(rawKeys, pe, { annualize: isAnnual });
            const profVals = mapSeriesOntoAxis(rawKeys, prof, {
                annualize: isAnnual,
                carryForwardMaxSteps: isAnnual ? 0 : 3
            });

            if (peVals.some(v => v !== null)) {
                datasets.push({
                    type: 'line',
                    label: 'S&P 500 Trailing P/E (배)',
                    data: peVals,
                    borderColor: '#38bdf8',
                    backgroundColor: 'rgba(56, 189, 248, 0.12)',
                    borderWidth: 2.2,
                    fill: true,
                    tension: 0.2,
                    pointRadius: ptRadius,
                    spanGaps: true,
                    yAxisID: 'y'
                });
            }
            if (profVals.some(v => v !== null)) {
                datasets.push({
                    type: 'line',
                    label: '세후 기업이익 / GDP (%)',
                    data: profVals,
                    borderColor: '#34d399',
                    borderWidth: 2.3,
                    fill: false,
                    tension: 0.2,
                    pointRadius: ptRadius,
                    spanGaps: true,
                    yAxisID: 'y1'
                });
            }

            scales = {
                x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                y: {
                    type: 'linear', position: 'left',
                    title: { display: true, text: 'Trailing P/E (배)', color: '#38bdf8', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${v}배` }
                },
                y1: {
                    type: 'linear', position: 'right',
                    title: { display: true, text: '기업이익 / GDP (%)', color: '#34d399', font: { size: 11 } },
                    grid: { drawOnChartArea: false }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${v.toFixed(1)}%` }
                }
            };
        }
    }

    const hasMain = datasets.length > 0 && rawKeys.length > 0;
    const hasPct = valStore.hasData;
    toggleEmptyOverlays(hasMain, hasPct);
    if (!hasMain) return;

    const displayLabels = rawKeys.map(k => formatAxisLabel(k, isAnnual));

    valMainChartInstance = new Chart(ctx, {
        data: { labels: displayLabels, datasets },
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
                            const idx = items[0]?.dataIndex ?? 0;
                            return formatTooltipTitle(rawKeys[idx] || '', isAnnual);
                        },
                        label: c => {
                            if (c.parsed.y === null || c.parsed.y === undefined) return null;
                            const lbl = c.dataset.label || '';
                            const v = c.parsed.y;
                            if (lbl.includes('배')) return ` ${lbl}: ${v.toFixed(2)}배`;
                            if (lbl.includes('%p')) return ` ${lbl}: ${v.toFixed(2)}%p`;
                            if (lbl.includes('%')) return ` ${lbl}: ${v.toFixed(2)}%`;
                            if (lbl.includes('SPX') || lbl.includes('x')) return ` ${lbl}: ${v.toFixed(3)}x`;
                            return ` ${lbl}: ${v.toFixed(2)}`;
                        }
                    }
                }
            },
            scales
        }
    });
}

// ==========================================
// 4. Historical Percentile Horizontal Bar Chart
// ==========================================
export function renderValuationPercentileChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('valPercentileChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (valPercentileChartInstance) {
        valPercentileChartInstance.destroy();
        valPercentileChartInstance = null;
    }

    const specs = [
        { key: 'cape', label: 'Shiller CAPE', unit: '배', inverseHeat: false },
        { key: 'buffett_indicator', label: '버핏 지수 (Z.1/GDP)', unit: '%', inverseHeat: false },
        { key: 'ndx_spx_ratio', label: 'NDX / SPX 비율', unit: 'x', inverseHeat: false },
        { key: 'sp500_trailing_pe', label: 'S&P 500 Trailing P/E', unit: '배', inverseHeat: false },
        { key: 'profit_gdp_ratio', label: '기업이익 / GDP', unit: '%', inverseHeat: false, neutralProfit: true },
        { key: 'ecy', label: '초과 CAPE 수익률 (ECY)', unit: '%', inverseHeat: true },
        { key: 'sp500_div_yield', label: 'S&P 500 배당수익률', unit: '%', inverseHeat: true }
    ];

    const items = [];
    for (const sp of specs) {
        const st = computeSeriesStats(valStore[sp.key]);
        if (!st) continue;
        items.push({ ...sp, stats: st });
    }

    const pctEmpty = document.getElementById('valPercentileEmptyState');
    if (pctEmpty) pctEmpty.classList.toggle('hidden', items.length > 0);
    if (items.length === 0) return;

    const labels = items.map(it => `${it.label} (${it.stats.startYear}~)`);
    const dataVals = items.map(it => Number(it.stats.percentile.toFixed(1)));
    const colors = items.map(it => {
        if (it.neutralProfit) return 'rgba(52, 211, 153, 0.82)';
        const heat = it.inverseHeat ? (100 - it.stats.percentile) : it.stats.percentile;
        if (heat >= 85) return 'rgba(244, 63, 94, 0.82)';
        if (heat >= 65) return 'rgba(245, 158, 11, 0.82)';
        return 'rgba(56, 189, 248, 0.82)';
    });

    valPercentileChartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels,
            datasets: [
                {
                    label: '역사적 백분위 (%)',
                    data: dataVals,
                    backgroundColor: colors,
                    borderRadius: 6,
                    barThickness: 18
                }
            ]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.96)', titleColor: '#f8fafc', bodyColor: '#e2e8f0',
                    borderColor: 'rgba(96, 165, 250, 0.35)', borderWidth: 1, padding: 11, cornerRadius: 8,
                    callbacks: {
                        label: c => {
                            const it = items[c.dataIndex];
                            const st = it.stats;
                            const digits = it.unit === 'x' ? 3 : 2;
                            return [
                                ` 역사적 백분위: ${st.percentile.toFixed(1)}% (상위 ${st.topPct.toFixed(1)}%)`,
                                ` 현재값(${st.latestYm}): ${st.latest.toFixed(digits)}${it.unit}`,
                                ` 역사 중앙값: ${st.median.toFixed(digits)}${it.unit}`
                            ];
                        }
                    }
                }
            },
            scales: {
                x: {
                    min: 0, max: 100,
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', font: { size: 11 }, callback: v => `${v}%` }
                },
                y: {
                    grid: { display: false }, border: { color: 'rgba(148,163,184,0.15)' },
                    ticks: { color: '#e2e8f0', font: { size: 11, weight: '500' } }
                }
            }
        }
    });
}

export function renderValuationCharts() {
    renderValuationMainChart();
    renderValuationPercentileChart();
    if (valMainChartInstance) valMainChartInstance.resize();
    if (valPercentileChartInstance) valPercentileChartInstance.resize();
}

// ==========================================
// 5. Time-Series Data Table
// ==========================================
export function populateValuationTable() {
    const tbody = document.getElementById('valTableBody');
    const titleEl = document.getElementById('valTableTitle');
    if (!tbody) return;
    tbody.innerHTML = '';

    const isAnnual = valTimeframe === 'all';
    const union = buildUnionKeys([
        valStore.cape,
        valStore.ecy,
        valStore.erp_tips,
        valStore.buffett_indicator,
        valStore.ndx_spx_ratio,
        valStore.sp500_trailing_pe,
        valStore.profit_gdp_ratio
    ], isAnnual);

    const keys = isAnnual ? union : sliceYmAxis(union, valTimeframe);

    if (titleEl) {
        if (keys.length === 0) {
            titleEl.textContent = '주식 밸류에이션 시계열 상세 데이터 테이블';
        } else if (isAnnual) {
            titleEl.textContent = `주식 밸류에이션 장기 역사 연도별 테이블 (${keys[0]}년 ~ ${keys[keys.length - 1]}년)`;
        } else {
            titleEl.textContent = `주식 밸류에이션 월별 상세 데이터 테이블 (${keys.length}개월)`;
        }
    }

    if (keys.length === 0) {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td colspan="8" class="py-8 px-4 text-center text-xs sm:text-sm text-slate-400">
                밸류에이션 시계열 데이터가 아직 없습니다. GitHub Actions 실행 후 자동으로 채워집니다.
            </td>
        `;
        tbody.appendChild(tr);
        return;
    }

    const mCape = isAnnual ? seriesToAnnualMap(valStore.cape) : seriesToYmMap(valStore.cape);
    const mEcy = isAnnual ? seriesToAnnualMap(valStore.ecy) : seriesToYmMap(valStore.ecy);
    const mErp = isAnnual ? seriesToAnnualMap(valStore.erp_tips) : seriesToYmMap(valStore.erp_tips);
    const mBuf = isAnnual ? seriesToAnnualMap(valStore.buffett_indicator) : seriesToYmMap(valStore.buffett_indicator);
    const mNdx = isAnnual ? seriesToAnnualMap(valStore.ndx_spx_ratio) : seriesToYmMap(valStore.ndx_spx_ratio);
    const mPe = isAnnual ? seriesToAnnualMap(valStore.sp500_trailing_pe) : seriesToYmMap(valStore.sp500_trailing_pe);
    const mProf = isAnnual ? seriesToAnnualMap(valStore.profit_gdp_ratio) : seriesToYmMap(valStore.profit_gdp_ratio);

    const fmt = (val, suffix, digits = 2) => (val !== undefined && val !== null ? `${val.toFixed(digits)}${suffix}` : '—');

    for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i];
        const isLatest = i === keys.length - 1;
        const cape = mCape.get(k);
        const ecy = mEcy.get(k);
        const erp = mErp.get(k);
        const buf = mBuf.get(k);
        const ndx = mNdx.get(k);
        const pe = mPe.get(k);
        const prof = mProf.get(k);

        const tr = document.createElement('tr');
        tr.className = isLatest
            ? 'bg-blue-500/10 hover:bg-blue-500/15 transition-colors'
            : 'hover:bg-slate-800/40 transition-colors';
        tr.innerHTML = `
            <td class="py-2.5 px-4 font-medium text-slate-200">
                ${isAnnual ? `${k}년` : k.replace('-', '.')}
                ${isLatest ? '<span class="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-sky-300 font-semibold">최신</span>' : ''}
            </td>
            <td class="py-2.5 px-4 text-right font-semibold ${cape !== undefined && cape >= 30 ? 'text-rose-400' : 'text-sky-300'}">${fmt(cape, '배', 1)}</td>
            <td class="py-2.5 px-4 text-right ${ecy !== undefined && ecy < 2 ? 'text-amber-300 font-medium' : 'text-emerald-400'}">${fmt(ecy, '%', 2)}</td>
            <td class="py-2.5 px-4 text-right ${erp !== undefined && erp < 1.5 ? 'text-amber-300 font-medium' : 'text-sky-300'}">${fmt(erp, '%p', 2)}</td>
            <td class="py-2.5 px-4 text-right font-medium ${buf !== undefined && buf >= 200 ? 'text-rose-300' : 'text-amber-300'}">${fmt(buf, '%', 1)}</td>
            <td class="py-2.5 px-4 text-right text-indigo-300">${fmt(ndx, 'x', 3)}</td>
            <td class="py-2.5 px-4 text-right text-slate-200">${fmt(pe, '배', 1)}</td>
            <td class="py-2.5 px-4 text-right text-emerald-400 font-medium">${fmt(prof, '%', 2)}</td>
        `;
        tbody.appendChild(tr);
    }
}

// ==========================================
// 6. View & Timeframe Controls
// ==========================================
export function switchValuationView(view, ensureChartJs) {
    valView = view;
    document.querySelectorAll('.val-tab').forEach(btn => {
        btn.className = 'val-tab px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`val-tab-${view}`);
    if (activeBtn) {
        activeBtn.className = 'val-tab px-3 py-1.5 rounded-lg text-xs font-semibold transition-all bg-blue-600 text-white shadow-sm';
    }
    ensureChartJs(renderValuationMainChart);
}

export function switchValuationTimeframe(range, ensureChartJs) {
    valTimeframe = range;
    document.querySelectorAll('.val-range').forEach(btn => {
        btn.className = 'val-range px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`val-range-${range}`);
    if (activeBtn) {
        activeBtn.className = 'val-range px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-sky-300 transition-all';
    }
    populateValuationTable();
    ensureChartJs(renderValuationMainChart);
}
