// ==========================================
// TAB 7: Commodities & Real Assets (World Bank · Yahoo · FRED · Cboe)
// ==========================================

let comView = 'gsr';
let comTimeframe = '6y';
let comRealYieldInverted = true;
let comMainChartInstance = null;
let comSectorChartInstance = null;
let comPercentileChartInstance = null;

const comStore = {
    hasData: false,
    gold_usd_oz: [],
    silver_usd_oz: [],
    platinum_usd_oz: [],
    copper_usd_lb: [],
    wti_usd_bbl: [],
    brent_usd_bbl: [],
    natgas_usd_mmbtu: [],
    gold_silver_ratio: [],
    copper_gold_ratio: [],
    gold_oil_ratio: [],
    spx_gold_ratio: [],
    brent_wti_spread: [],
    all_index: [],
    energy_index: [],
    metal_index: [],
    food_index: [],
    broad_usd: [],
    rates_y10: [],
    rates_real10: []
};

export const commoditiesHeader = {
    titleHtml: '원자재 · 실물자산 <span class="text-sm font-medium text-slate-400 hidden sm:inline">(Commodities &amp; Real Assets)</span>',
    badgesHtml: `
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-navy-800/90 border border-blue-400/15 text-slate-300">
            <span class="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
            World Bank · Yahoo · FRED · Cboe
        </span>
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-400/25 text-sky-300 font-medium tabular-nums">
            장기 역사: 1960~현재
        </span>`,
    footerNote: 'World Bank Pink Sheet(금·은·백금·구리·원유), Yahoo 선물 공백 보완, FRED IMF 원자재·달러지수 및 10Y 금리·실질금리 교차 비율을 제공합니다.'
};

// ==========================================
// Helpers (No hardcoded fake history)
// ==========================================
function normalizeMonthlyLast(obsList) {
    if (!Array.isArray(obsList)) return [];
    const sorted = [];
    for (const item of obsList) {
        if (!item || !item.date || item.value === null || item.value === undefined) continue;
        const num = Number(item.value);
        if (!Number.isFinite(num)) continue;
        sorted.push({ date: String(item.date).slice(0, 10), value: num });
    }
    sorted.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    const map = new Map();
    for (const pt of sorted) {
        map.set(pt.date.slice(0, 7), pt.value);
    }
    return Array.from(map.keys())
        .sort()
        .map(ym => ({ date: `${ym}-01`, ym, value: map.get(ym) }));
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
        map.set(pt.ym.slice(0, 4), pt.value);
    }
    return map;
}

function computeStats(series) {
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

    // 1Y YoY %
    const map = seriesToYmMap(series);
    const [ly, lm] = latestPt.ym.split('-').map(Number);
    const prevKey = `${String(ly - 1).padStart(4, '0')}-${String(lm).padStart(2, '0')}`;
    const prevVal = map.get(prevKey);
    const yoyPct = (prevVal !== undefined && prevVal !== 0)
        ? ((latestPt.value / prevVal) - 1) * 100
        : null;

    return {
        latest: latestPt.value,
        latestYm: latestPt.ym,
        startYear: series[0].ym.slice(0, 4),
        mean,
        median,
        percentile,
        topPct,
        yoyPct,
        count: vals.length
    };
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
    const totalM = ly * 12 + (lm - 1) - monthsBack;
    const sy = Math.floor(totalM / 12);
    const sm = (totalM % 12) + 1;
    const startYm = `${String(sy).padStart(4, '0')}-${String(sm).padStart(2, '0')}`;
    const filtered = allKeys.filter(k => k >= startYm);
    return filtered.length > 0 ? filtered : allKeys;
}

function mapSeriesOntoAxis(axis, series, annualize = false) {
    const map = annualize ? seriesToAnnualMap(series) : seriesToYmMap(series);
    return axis.map(k => (map.has(k) ? map.get(k) : null));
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

function syncInvertButtonUI() {
    const wrap = document.getElementById('comInvertRealWrap');
    const btn = document.getElementById('comInvertRealBtn');
    if (wrap) {
        wrap.classList.toggle('hidden', comView !== 'goldreal');
    }
    if (btn) {
        if (comRealYieldInverted) {
            btn.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-400/35 hover:bg-amber-500/30 transition-all';
            btn.textContent = '실질금리 역축 보기: ON';
        } else {
            btn.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-navy-950 text-slate-400 border border-blue-400/20 hover:text-slate-200 transition-all';
            btn.textContent = '실질금리 역축 보기: OFF';
        }
    }
}

// ==========================================
// 1. Live Data Loader
// ==========================================
export function applyCommoditiesLiveData(rawCommodities, rawRates) {
    const comKeys = [
        'gold_usd_oz',
        'silver_usd_oz',
        'platinum_usd_oz',
        'copper_usd_lb',
        'wti_usd_bbl',
        'brent_usd_bbl',
        'natgas_usd_mmbtu',
        'gold_silver_ratio',
        'copper_gold_ratio',
        'gold_oil_ratio',
        'spx_gold_ratio',
        'brent_wti_spread',
        'all_index',
        'energy_index',
        'metal_index',
        'food_index',
        'broad_usd'
    ];

    if (rawRates && typeof rawRates === 'object') {
        comStore.rates_y10 = normalizeMonthlyLast(rawRates.y10);
        comStore.rates_real10 = normalizeMonthlyLast(rawRates.real10);
    } else {
        comStore.rates_y10 = [];
        comStore.rates_real10 = [];
    }

    if (!rawCommodities || typeof rawCommodities !== 'object') {
        comStore.hasData = false;
        comKeys.forEach(k => { comStore[k] = []; });
        return;
    }

    let populated = 0;
    comKeys.forEach(k => {
        comStore[k] = normalizeMonthlyLast(rawCommodities[k]);
        if (comStore[k].length > 0) populated += 1;
    });
    comStore.hasData = populated > 0;
}

// ==========================================
// 2. KPI Cards Updater
// ==========================================
export function updateCommoditiesKpis() {
    const setHtml = (id, html) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = html;
    };
    const setText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };

    const banner = document.getElementById('comEmptyBanner');
    if (banner) banner.classList.toggle('hidden', comStore.hasData);

    // KPI 1: Gold & Silver Price (USD/oz + 1Y YoY)
    const goldSt = computeStats(comStore.gold_usd_oz);
    const silverSt = computeStats(comStore.silver_usd_oz);
    const platSt = computeStats(comStore.platinum_usd_oz);
    if (goldSt || silverSt) {
        const gStr = goldSt
            ? `$${Math.round(goldSt.latest).toLocaleString('en-US')}`
            : `<span class="text-slate-500">—</span>`;
        const sStr = silverSt
            ? `<span class="text-2xl text-slate-300">$${silverSt.latest.toFixed(1)}</span>`
            : `<span class="text-2xl text-slate-500">—</span>`;
        setHtml('kpi-com-goldsilver', `${gStr}<span class="text-slate-600 mx-1.5 text-xl">/</span>${sStr}`);

        if (goldSt && goldSt.yoyPct !== null) {
            const sign = goldSt.yoyPct >= 0 ? '+' : '';
            const tone = goldSt.yoyPct >= 20 ? 'amber' : (goldSt.yoyPct >= 0 ? 'emerald' : 'sky');
            setBadgeStyle(document.getElementById('kpi-com-goldsilver-badge'), tone, `금 1Y ${sign}${goldSt.yoyPct.toFixed(1)}%`);
        } else if (goldSt) {
            setBadgeStyle(document.getElementById('kpi-com-goldsilver-badge'), 'sky', `상위 ${Math.round(goldSt.topPct)}%`);
        }

        const parts = [];
        if (silverSt && silverSt.yoyPct !== null) {
            parts.push(`은 1Y <span class="text-sky-300 font-medium">${silverSt.yoyPct >= 0 ? '+' : ''}${silverSt.yoyPct.toFixed(1)}%</span>`);
        }
        if (platSt) {
            parts.push(`백금 <span class="text-slate-200 font-medium">$${Math.round(platSt.latest).toLocaleString('en-US')}</span>`);
        }
        if (goldSt) parts.push(`기준 ${goldSt.latestYm}`);
        setHtml('kpi-com-goldsilver-sub', parts.join(' · ') || 'USD/oz (World Bank · Yahoo)');
    } else {
        setHtml('kpi-com-goldsilver', `—<span class="text-slate-600 mx-1.5 text-xl">/</span>—`);
        setBadgeStyle(document.getElementById('kpi-com-goldsilver-badge'), 'slate', '데이터 대기');
        setText('kpi-com-goldsilver-sub', 'GitHub Actions 실행 후 금·은 가격 및 1년 변동률이 표시됩니다.');
    }

    // KPI 2: Gold / Silver Ratio
    const gsrSt = computeStats(comStore.gold_silver_ratio);
    if (gsrSt) {
        setHtml('kpi-com-gsr', `${gsrSt.latest.toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-1">배</span>`);
        let tone = 'emerald';
        let lbl = '50~70 중립';
        if (gsrSt.latest < 50) {
            tone = 'amber';
            lbl = '50 하회 · 과열';
        } else if (gsrSt.latest >= 80) {
            tone = 'rose';
            lbl = '80+ 경기경계·은 저평가';
        } else if (gsrSt.latest > 70) {
            tone = 'amber';
            lbl = '70 상회 · 안전선호';
        }
        setBadgeStyle(document.getElementById('kpi-com-gsr-badge'), tone, lbl);
        setHtml(
            'kpi-com-gsr-sub',
            `장기 중앙값 <span class="text-slate-200 font-medium">${gsrSt.median.toFixed(1)}</span> · 기준 구간 50~70 (백분위 ${Math.round(gsrSt.percentile)}%)`
        );
    } else {
        setHtml('kpi-com-gsr', `—<span class="text-xl font-semibold text-slate-500 ml-1">배</span>`);
        setBadgeStyle(document.getElementById('kpi-com-gsr-badge'), 'slate', '데이터 대기');
        setText('kpi-com-gsr-sub', '장기 평균 50~70 구간 대비 위치 표시');
    }

    // KPI 3: Copper / Gold Ratio (5 decimals + footnote preserved in HTML)
    const cgrSt = computeStats(comStore.copper_gold_ratio);
    const copSt = computeStats(comStore.copper_usd_lb);
    if (cgrSt) {
        setHtml('kpi-com-cgr', `${cgrSt.latest.toFixed(5)}`);
        const tone = cgrSt.percentile <= 20 ? 'rose' : (cgrSt.percentile >= 80 ? 'emerald' : 'sky');
        setBadgeStyle(document.getElementById('kpi-com-cgr-badge'), tone, `백분위 ${Math.round(cgrSt.percentile)}% (${cgrSt.startYear}~)`);
        const copTxt = copSt ? `구리 <span class="text-amber-300 font-medium">$${copSt.latest.toFixed(2)}/lb</span> · ` : '';
        setHtml('kpi-com-cgr-sub', `${copTxt}장기 중앙값 <span class="text-slate-200 font-medium">${cgrSt.median.toFixed(5)}</span>`);
    } else {
        setHtml('kpi-com-cgr', `—`);
        setBadgeStyle(document.getElementById('kpi-com-cgr-badge'), 'slate', '데이터 대기');
        setText('kpi-com-cgr-sub', 'USD/lb ÷ USD/oz 비율 자동 산출 대기 중');
    }

    // KPI 4: Gold / Oil Ratio (barrels)
    const gorSt = computeStats(comStore.gold_oil_ratio);
    if (gorSt) {
        setHtml('kpi-com-gor', `${gorSt.latest.toFixed(1)}<span class="text-lg font-semibold text-slate-400 ml-1">배럴</span>`);
        let tone = 'sky';
        let lbl = '40~60 중립';
        if (gorSt.latest < 40) {
            tone = 'amber';
            lbl = '40 하회 · 에너지 인플레';
        } else if (gorSt.latest >= 60) {
            tone = 'rose';
            lbl = '급등 · 침체 경계';
        }
        setBadgeStyle(document.getElementById('kpi-com-gor-badge'), tone, lbl);
        setHtml(
            'kpi-com-gor-sub',
            `장기 중앙값 <span class="text-slate-200 font-medium">${gorSt.median.toFixed(1)}배럴</span> · 40선 하회 시 에너지 인플레 경계`
        );
    } else {
        setHtml('kpi-com-gor', `—<span class="text-lg font-semibold text-slate-500 ml-1">배럴</span>`);
        setBadgeStyle(document.getElementById('kpi-com-gor-badge'), 'slate', '데이터 대기');
        setText('kpi-com-gor-sub', '40선 하회 에너지 인플레 / 급등 시 침체 경계');
    }

    // KPI 5: WTI / Brent & Spread
    const wtiSt = computeStats(comStore.wti_usd_bbl);
    const brentSt = computeStats(comStore.brent_usd_bbl);
    const spreadSt = computeStats(comStore.brent_wti_spread);
    const ngSt = computeStats(comStore.natgas_usd_mmbtu);
    if (wtiSt || brentSt) {
        const wStr = wtiSt ? `$${wtiSt.latest.toFixed(1)}` : `<span class="text-slate-500">—</span>`;
        const bStr = brentSt ? `<span class="text-2xl text-amber-300">$${brentSt.latest.toFixed(1)}</span>` : `<span class="text-2xl text-slate-500">—</span>`;
        setHtml('kpi-com-oil', `${wStr}<span class="text-slate-600 mx-1.5 text-xl">/</span>${bStr}`);
        if (spreadSt) {
            const sign = spreadSt.latest >= 0 ? '+' : '';
            setBadgeStyle(document.getElementById('kpi-com-oil-badge'), Math.abs(spreadSt.latest) >= 6 ? 'amber' : 'sky', `격차 ${sign}$${spreadSt.latest.toFixed(2)}`);
        } else if (wtiSt && wtiSt.yoyPct !== null) {
            setBadgeStyle(document.getElementById('kpi-com-oil-badge'), wtiSt.yoyPct >= 15 ? 'rose' : 'emerald', `1Y ${wtiSt.yoyPct >= 0 ? '+' : ''}${wtiSt.yoyPct.toFixed(1)}%`);
        }
        const parts = [];
        if (wtiSt && wtiSt.yoyPct !== null) {
            parts.push(`WTI 1Y <span class="text-slate-200 font-medium">${wtiSt.yoyPct >= 0 ? '+' : ''}${wtiSt.yoyPct.toFixed(1)}%</span>`);
        }
        if (ngSt) {
            parts.push(`천연가스 <span class="text-sky-300 font-medium">$${ngSt.latest.toFixed(2)}</span>`);
        }
        setHtml('kpi-com-oil-sub', parts.join(' · ') || 'USD/bbl (Brent − WTI 스프레드)');
    } else {
        setHtml('kpi-com-oil', `—<span class="text-slate-600 mx-1.5 text-xl">/</span>—`);
        setBadgeStyle(document.getElementById('kpi-com-oil-badge'), 'slate', '데이터 대기');
        setText('kpi-com-oil-sub', 'WTI · 브렌트유 및 Brent-WTI 격차 표시');
    }

    // KPI 6: S&P 500 / Gold Ratio (oz)
    const sgSt = computeStats(comStore.spx_gold_ratio);
    if (sgSt) {
        setHtml('kpi-com-spxgold', `${sgSt.latest.toFixed(2)}<span class="text-xl font-semibold text-slate-400 ml-1">oz</span>`);
        const tone = sgSt.percentile >= 80 ? 'amber' : (sgSt.percentile <= 25 ? 'emerald' : 'sky');
        setBadgeStyle(document.getElementById('kpi-com-spxgold-badge'), tone, `백분위 ${Math.round(sgSt.percentile)}% (${sgSt.startYear}~)`);
        setHtml(
            'kpi-com-spxgold-sub',
            `장기 중앙값 <span class="text-slate-200 font-medium">${sgSt.median.toFixed(2)}oz</span> · 달러 착시 제거 실질 주가 위치`
        );
    } else {
        setHtml('kpi-com-spxgold', `—<span class="text-xl font-semibold text-slate-500 ml-1">oz</span>`);
        setBadgeStyle(document.getElementById('kpi-com-spxgold-badge'), 'slate', '데이터 대기');
        setText('kpi-com-spxgold-sub', '달러 착시를 걷어낸 S&P 500의 금 환산 실질 가치');
    }
}

// ==========================================
// 3. Main Interactive Chart (4 Views × 4 Timeframes)
// ==========================================
export function renderCommoditiesMainChart() {
    syncInvertButtonUI();
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('comMainChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (comMainChartInstance) {
        comMainChartInstance.destroy();
        comMainChartInstance = null;
    }

    const titleEl = document.getElementById('comChartTitle');
    const subEl = document.getElementById('comChartSubtitle');
    const mainEmpty = document.getElementById('comMainEmptyState');

    let datasets = [];
    let scales = {};
    let rawKeys = [];

    if (comView === 'gsr') {
        const gsr = comStore.gold_silver_ratio;
        rawKeys = sliceYmAxis(buildUnionKeys([gsr]), comTimeframe);

        if (titleEl) {
            titleEl.textContent = comTimeframe === 'all'
                ? '금 · 은 비율 (Gold / Silver Ratio) 장기 역사'
                : '금 · 은 비율 (Gold / Silver Ratio) 추이';
        }
        if (subEl) {
            subEl.textContent = '금 1온스당 은 온스 비율 · 기준선 50 (산업/유동성 과열) & 80 (경기 경계/은 저평가)';
        }

        if (rawKeys.length > 0) {
            const ptRadius = rawKeys.length > 48 ? 0 : 2.5;
            const vals = mapSeriesOntoAxis(rawKeys, gsr);
            datasets = [
                {
                    type: 'line',
                    label: '금·은 비율 (GSR)',
                    data: vals,
                    borderColor: '#f59e0b',
                    backgroundColor: 'rgba(245, 158, 11, 0.14)',
                    borderWidth: 2.3,
                    fill: true,
                    tension: 0.2,
                    pointRadius: ptRadius,
                    spanGaps: true
                },
                {
                    type: 'line',
                    label: '80선 (경기 경계 · 은 저평가)',
                    data: rawKeys.map(() => 80),
                    borderColor: '#f43f5e',
                    borderWidth: 1.4,
                    borderDash: [6, 6],
                    pointRadius: 0,
                    fill: false
                },
                {
                    type: 'line',
                    label: '50선 (산업 · 유동성 과열)',
                    data: rawKeys.map(() => 50),
                    borderColor: '#34d399',
                    borderWidth: 1.4,
                    borderDash: [6, 6],
                    pointRadius: 0,
                    fill: false
                }
            ];
            scales = {
                x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                y: {
                    type: 'linear', position: 'left',
                    title: { display: true, text: '금 / 은 비율 (배)', color: '#f59e0b', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${v}` }
                }
            };
        }
    } else if (comView === 'cgr') {
        const cgr = comStore.copper_gold_ratio;
        const y10 = comStore.rates_y10;
        const baseKeys = cgr.length > 0 ? buildUnionKeys([cgr]) : buildUnionKeys([cgr, y10]);
        rawKeys = sliceYmAxis(baseKeys, comTimeframe);

        if (titleEl) {
            titleEl.textContent = comTimeframe === 'all'
                ? '구리/금 비율 vs 미국 10년물 국채금리 (DGS10) 장기 비교'
                : '구리/금 비율 vs 미국 10년물 국채금리 (DGS10) 동행·괴리';
        }
        if (subEl) {
            subEl.textContent = '좌축: 구리/금 비율(USD/lb ÷ USD/oz) · 우축: 미 10년물 국채금리(%, FRED DGS10 재사용)';
        }

        if (rawKeys.length > 0 && cgr.length > 0) {
            const ptRadius = rawKeys.length > 48 ? 0 : 2.5;
            const cgrVals = mapSeriesOntoAxis(rawKeys, cgr);
            const y10Vals = mapSeriesOntoAxis(rawKeys, y10);

            datasets.push({
                type: 'line',
                label: '구리 / 금 비율 (lb/oz)',
                data: cgrVals,
                borderColor: '#f59e0b',
                backgroundColor: 'rgba(245, 158, 11, 0.12)',
                borderWidth: 2.3,
                fill: true,
                tension: 0.2,
                pointRadius: ptRadius,
                spanGaps: true,
                yAxisID: 'y'
            });
            if (y10Vals.some(v => v !== null)) {
                datasets.push({
                    type: 'line',
                    label: '미 10Y 국채금리 (%)',
                    data: y10Vals,
                    borderColor: '#38bdf8',
                    borderWidth: 2.1,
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
                    title: { display: true, text: '구리 / 금 비율', color: '#f59e0b', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => Number(v).toFixed(4) }
                },
                y1: {
                    type: 'linear', position: 'right',
                    title: { display: true, text: '10Y 국채금리 (%)', color: '#38bdf8', font: { size: 11 } },
                    grid: { drawOnChartArea: false }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${Number(v).toFixed(1)}%` }
                }
            };
        }
    } else if (comView === 'goldreal') {
        const gold = comStore.gold_usd_oz;
        const real10 = comStore.rates_real10;
        const baseKeys = (comTimeframe === 'all' && real10.length > 0 && gold.length > 0)
            ? buildUnionKeys([gold]).filter(ym => ym >= real10[0].ym)
            : buildUnionKeys([gold]);
        rawKeys = sliceYmAxis(baseKeys, comTimeframe);

        if (titleEl) {
            titleEl.textContent = comRealYieldInverted
                ? '금 가격 vs 10Y TIPS 실질금리 (실질금리 역축 비교)'
                : '금 가격 vs 10Y TIPS 실질금리 (정축 비교)';
        }
        if (subEl) {
            subEl.textContent = comRealYieldInverted
                ? '좌축: 금 가격(USD/oz) · 우축: 10Y TIPS 실질금리(DFII10, 역축) — 최근 중앙은행 매집 등 디커플링 포착'
                : '좌축: 금 가격(USD/oz) · 우축: 10Y TIPS 실질금리(DFII10, 정축)';
        }

        if (rawKeys.length > 0 && gold.length > 0) {
            const ptRadius = rawKeys.length > 48 ? 0 : 2.5;
            const goldVals = mapSeriesOntoAxis(rawKeys, gold);
            const realVals = mapSeriesOntoAxis(rawKeys, real10);

            datasets.push({
                type: 'line',
                label: '금 가격 (USD/oz)',
                data: goldVals,
                borderColor: '#f59e0b',
                backgroundColor: 'rgba(245, 158, 11, 0.14)',
                borderWidth: 2.4,
                fill: true,
                tension: 0.2,
                pointRadius: ptRadius,
                spanGaps: true,
                yAxisID: 'y'
            });
            if (realVals.some(v => v !== null)) {
                datasets.push({
                    type: 'line',
                    label: comRealYieldInverted ? '10Y TIPS 실질금리 (%, 역축)' : '10Y TIPS 실질금리 (%)',
                    data: realVals,
                    borderColor: '#34d399',
                    borderWidth: 2.1,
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
                    title: { display: true, text: '금 가격 (USD/oz)', color: '#f59e0b', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `$${Number(v).toLocaleString('en-US')}` }
                },
                y1: {
                    type: 'linear', position: 'right',
                    reverse: comRealYieldInverted,
                    title: {
                        display: true,
                        text: comRealYieldInverted ? '10Y TIPS 실질금리 (%, 역축)' : '10Y TIPS 실질금리 (%)',
                        color: '#34d399',
                        font: { size: 11 }
                    },
                    grid: { drawOnChartArea: false }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${Number(v).toFixed(1)}%` }
                }
            };
        }
    } else {
        // oilstock: Gold/Oil (left) vs SPX/Gold (right)
        const gor = comStore.gold_oil_ratio;
        const spxGold = comStore.spx_gold_ratio;
        rawKeys = sliceYmAxis(buildUnionKeys([gor, spxGold]), comTimeframe);

        if (titleEl) {
            titleEl.textContent = comTimeframe === 'all'
                ? '금/원유 비율 & S&P 500/금 비율 장기 역사'
                : '금/원유 비율 (배럴) vs S&P 500 / 금 비율 (oz)';
        }
        if (subEl) {
            subEl.textContent = '좌축: 금/원유 비율(배럴, WTI>$5 필터) · 우축: S&P 500 / 금 비율(oz, 달러 착시 제거 실질 주가)';
        }

        if (rawKeys.length > 0 && (gor.length > 0 || spxGold.length > 0)) {
            const ptRadius = rawKeys.length > 48 ? 0 : 2.5;
            const gorVals = mapSeriesOntoAxis(rawKeys, gor);
            const sgVals = mapSeriesOntoAxis(rawKeys, spxGold);

            if (gorVals.some(v => v !== null)) {
                datasets.push({
                    type: 'line',
                    label: '금 / 원유 비율 (배럴)',
                    data: gorVals,
                    borderColor: '#f59e0b',
                    backgroundColor: 'rgba(245, 158, 11, 0.12)',
                    borderWidth: 2.3,
                    fill: true,
                    tension: 0.2,
                    pointRadius: ptRadius,
                    spanGaps: true,
                    yAxisID: 'y'
                });
            }
            if (sgVals.some(v => v !== null)) {
                datasets.push({
                    type: 'line',
                    label: 'S&P 500 / 금 비율 (oz)',
                    data: sgVals,
                    borderColor: '#818cf8',
                    borderWidth: 2.2,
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
                    title: { display: true, text: '금 / 원유 (배럴)', color: '#f59e0b', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${v}배럴` }
                },
                y1: {
                    type: 'linear', position: 'right',
                    title: { display: true, text: 'SPX / 금 (oz)', color: '#818cf8', font: { size: 11 } },
                    grid: { drawOnChartArea: false }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `${Number(v).toFixed(1)}oz` }
                }
            };
        }
    }

    const hasMain = datasets.length > 0 && rawKeys.length > 0;
    if (mainEmpty) mainEmpty.classList.toggle('hidden', hasMain);
    if (!hasMain) return;

    const displayLabels = rawKeys.map(k => formatAxisLabel(k, false));

    comMainChartInstance = new Chart(ctx, {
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
                        title: items => formatTooltipTitle(rawKeys[items[0]?.dataIndex ?? 0] || '', false),
                        label: c => {
                            if (c.parsed.y === null || c.parsed.y === undefined) return null;
                            const lbl = c.dataset.label || '';
                            const v = c.parsed.y;
                            if (lbl.includes('구리 / 금')) return ` ${lbl}: ${v.toFixed(5)}`;
                            if (lbl.includes('USD/oz')) return ` ${lbl}: $${Math.round(v).toLocaleString('en-US')}`;
                            if (lbl.includes('%')) return ` ${lbl}: ${v.toFixed(2)}%`;
                            if (lbl.includes('배럴')) return ` ${lbl}: ${v.toFixed(1)}배럴`;
                            if (lbl.includes('oz')) return ` ${lbl}: ${v.toFixed(3)}oz`;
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
// 4. Bottom Left: IMF Sector Indices vs Broad USD
// ==========================================
export function renderCommoditiesSectorChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('comSectorChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (comSectorChartInstance) {
        comSectorChartInstance.destroy();
        comSectorChartInstance = null;
    }

    const emptyEl = document.getElementById('comSectorEmptyState');
    const allIdx = comStore.all_index;
    const enIdx = comStore.energy_index;
    const mtIdx = comStore.metal_index;
    const fdIdx = comStore.food_index;
    const usd = comStore.broad_usd;

    const union = buildUnionKeys([allIdx, enIdx, mtIdx, fdIdx, usd]);
    const rawKeys = sliceYmAxis(union, comTimeframe);

    const hasData = rawKeys.length > 0 && (allIdx.length > 0 || enIdx.length > 0 || mtIdx.length > 0 || fdIdx.length > 0);
    if (emptyEl) emptyEl.classList.toggle('hidden', hasData);
    if (!hasData) return;

    const ptRadius = rawKeys.length > 48 ? 0 : 2;
    const datasets = [];
    if (allIdx.length > 0) {
        datasets.push({
            type: 'line', label: 'IMF 전체 지수', data: mapSeriesOntoAxis(rawKeys, allIdx),
            borderColor: '#f8fafc', borderWidth: 2.2, fill: false, tension: 0.2, pointRadius: ptRadius, spanGaps: true, yAxisID: 'y'
        });
    }
    if (enIdx.length > 0) {
        datasets.push({
            type: 'line', label: '에너지 지수', data: mapSeriesOntoAxis(rawKeys, enIdx),
            borderColor: '#f43f5e', borderWidth: 1.9, fill: false, tension: 0.2, pointRadius: ptRadius, spanGaps: true, yAxisID: 'y'
        });
    }
    if (mtIdx.length > 0) {
        datasets.push({
            type: 'line', label: '금속 지수', data: mapSeriesOntoAxis(rawKeys, mtIdx),
            borderColor: '#f59e0b', borderWidth: 1.9, fill: false, tension: 0.2, pointRadius: ptRadius, spanGaps: true, yAxisID: 'y'
        });
    }
    if (fdIdx.length > 0) {
        datasets.push({
            type: 'line', label: '식량 지수', data: mapSeriesOntoAxis(rawKeys, fdIdx),
            borderColor: '#34d399', borderWidth: 1.9, fill: false, tension: 0.2, pointRadius: ptRadius, spanGaps: true, yAxisID: 'y'
        });
    }
    if (usd.length > 0) {
        datasets.push({
            type: 'line', label: '광의 달러지수 (우축)', data: mapSeriesOntoAxis(rawKeys, usd),
            borderColor: '#38bdf8', borderWidth: 2, borderDash: [5, 4], fill: false, tension: 0.2, pointRadius: ptRadius, spanGaps: true, yAxisID: 'y1'
        });
    }

    comSectorChartInstance = new Chart(ctx, {
        data: { labels: rawKeys.map(k => formatAxisLabel(k, false)), datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: {
                    position: 'top', align: 'end',
                    labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 7, boxHeight: 7, padding: 10, color: '#cbd5e1', font: { size: 11 } }
                },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.96)', titleColor: '#f8fafc', bodyColor: '#e2e8f0',
                    borderColor: 'rgba(96, 165, 250, 0.35)', borderWidth: 1, padding: 10, cornerRadius: 8,
                    callbacks: {
                        title: items => formatTooltipTitle(rawKeys[items[0]?.dataIndex ?? 0] || '', false),
                        label: c => (c.parsed.y !== null ? ` ${c.dataset.label}: ${c.parsed.y.toFixed(1)}` : null)
                    }
                }
            },
            scales: {
                x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 10 } },
                y: {
                    type: 'linear', position: 'left',
                    title: { display: true, text: 'IMF 지수 (2016=100)', color: '#cbd5e1', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8' }
                },
                y1: {
                    type: 'linear', position: 'right',
                    title: { display: true, text: '광의 달러지수 (DTWEXBGS)', color: '#38bdf8', font: { size: 11 } },
                    grid: { drawOnChartArea: false }, border: { display: false },
                    ticks: { color: '#38bdf8' }
                }
            }
        }
    });
}

// ==========================================
// 5. Bottom Right Top: Historical Percentile Bar Chart
// ==========================================
export function renderCommoditiesPercentileChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('comPercentileChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (comPercentileChartInstance) {
        comPercentileChartInstance.destroy();
        comPercentileChartInstance = null;
    }

    const specs = [
        { key: 'gold_usd_oz', label: '금 ($/oz)', unit: '$', prefix: true, digits: 0 },
        { key: 'silver_usd_oz', label: '은 ($/oz)', unit: '$', prefix: true, digits: 2 },
        { key: 'gold_silver_ratio', label: '금·은 비율', unit: '배', prefix: false, digits: 1 },
        { key: 'copper_gold_ratio', label: '구리/금 비율', unit: '', prefix: false, digits: 5 },
        { key: 'gold_oil_ratio', label: '금/원유 비율', unit: '배럴', prefix: false, digits: 1 },
        { key: 'spx_gold_ratio', label: 'SPX/금 비율', unit: 'oz', prefix: false, digits: 2 },
        { key: 'wti_usd_bbl', label: 'WTI ($/bbl)', unit: '$', prefix: true, digits: 1 }
    ];

    const items = [];
    for (const sp of specs) {
        const st = computeStats(comStore[sp.key]);
        if (!st) continue;
        items.push({ ...sp, stats: st });
    }

    const emptyEl = document.getElementById('comPercentileEmptyState');
    if (emptyEl) emptyEl.classList.toggle('hidden', items.length > 0);
    if (items.length === 0) return;

    comPercentileChartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: items.map(it => `${it.label} (${it.stats.startYear}~)`),
            datasets: [{
                label: '역사적 백분위 (%)',
                data: items.map(it => Number(it.stats.percentile.toFixed(1))),
                backgroundColor: items.map(it => {
                    const p = it.stats.percentile;
                    if (p >= 85) return 'rgba(244, 63, 94, 0.82)';
                    if (p >= 65) return 'rgba(245, 158, 11, 0.82)';
                    if (p <= 20) return 'rgba(52, 211, 153, 0.82)';
                    return 'rgba(56, 189, 248, 0.82)';
                }),
                borderRadius: 5,
                barThickness: 14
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
                    callbacks: {
                        label: c => {
                            const it = items[c.dataIndex];
                            const st = it.stats;
                            const fmtVal = v => (it.prefix ? `${it.unit}${v.toFixed(it.digits)}` : `${v.toFixed(it.digits)}${it.unit}`);
                            return [
                                ` 역사 백분위: ${st.percentile.toFixed(1)}% (상위 ${st.topPct.toFixed(1)}%)`,
                                ` 현재(${st.latestYm}): ${fmtVal(st.latest)} · 중앙값: ${fmtVal(st.median)}`
                            ];
                        }
                    }
                }
            },
            scales: {
                x: {
                    min: 0, max: 100,
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', font: { size: 10 }, callback: v => `${v}%` }
                },
                y: {
                    grid: { display: false }, border: { color: 'rgba(148,163,184,0.15)' },
                    ticks: { color: '#e2e8f0', font: { size: 11, weight: '500' } }
                }
            }
        }
    });
}

export function renderCommoditiesCharts() {
    renderCommoditiesMainChart();
    renderCommoditiesSectorChart();
    renderCommoditiesPercentileChart();
    if (comMainChartInstance) comMainChartInstance.resize();
    if (comSectorChartInstance) comSectorChartInstance.resize();
    if (comPercentileChartInstance) comPercentileChartInstance.resize();
}

// ==========================================
// 6. Time-Series Data Table (10 Columns)
// ==========================================
export function populateCommoditiesTable() {
    const tbody = document.getElementById('comTableBody');
    const titleEl = document.getElementById('comTableTitle');
    if (!tbody) return;
    tbody.innerHTML = '';

    const isAnnual = comTimeframe === 'all';
    const union = buildUnionKeys([
        comStore.gold_usd_oz,
        comStore.silver_usd_oz,
        comStore.gold_silver_ratio,
        comStore.copper_usd_lb,
        comStore.copper_gold_ratio,
        comStore.wti_usd_bbl,
        comStore.gold_oil_ratio,
        comStore.spx_gold_ratio,
        comStore.broad_usd
    ], isAnnual);

    const keys = isAnnual ? union : sliceYmAxis(union, comTimeframe);

    if (titleEl) {
        if (keys.length === 0) {
            titleEl.textContent = '원자재 · 실물자산 시계열 상세 데이터 테이블';
        } else if (isAnnual) {
            titleEl.textContent = `원자재 · 실물자산 장기 역사 연도별 테이블 (${keys[0]}년 ~ ${keys[keys.length - 1]}년)`;
        } else {
            titleEl.textContent = `원자재 · 실물자산 월별 상세 데이터 테이블 (${keys.length}개월)`;
        }
    }

    if (keys.length === 0) {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td colspan="10" class="py-8 px-4 text-center text-xs sm:text-sm text-slate-400">
                원자재 시계열 데이터가 아직 없습니다. GitHub Actions 실행 후 자동으로 채워집니다.
            </td>
        `;
        tbody.appendChild(tr);
        return;
    }

    const toMap = s => (isAnnual ? seriesToAnnualMap(s) : seriesToYmMap(s));
    const mGold = toMap(comStore.gold_usd_oz);
    const mSilver = toMap(comStore.silver_usd_oz);
    const mGsr = toMap(comStore.gold_silver_ratio);
    const mCop = toMap(comStore.copper_usd_lb);
    const mCgr = toMap(comStore.copper_gold_ratio);
    const mWti = toMap(comStore.wti_usd_bbl);
    const mGor = toMap(comStore.gold_oil_ratio);
    const mSg = toMap(comStore.spx_gold_ratio);
    const mUsd = toMap(comStore.broad_usd);

    const fmt = (v, digits = 2, prefix = '', suffix = '') =>
        (v !== undefined && v !== null ? `${prefix}${v.toFixed(digits)}${suffix}` : '—');
    const fmtInt = (v, prefix = '') =>
        (v !== undefined && v !== null ? `${prefix}${Math.round(v).toLocaleString('en-US')}` : '—');

    for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i];
        const isLatest = i === keys.length - 1;
        const gold = mGold.get(k);
        const silver = mSilver.get(k);
        const gsr = mGsr.get(k);
        const cop = mCop.get(k);
        const cgr = mCgr.get(k);
        const wti = mWti.get(k);
        const gor = mGor.get(k);
        const sg = mSg.get(k);
        const usd = mUsd.get(k);

        const tr = document.createElement('tr');
        tr.className = isLatest
            ? 'bg-blue-500/10 hover:bg-blue-500/15 transition-colors'
            : 'hover:bg-slate-800/40 transition-colors';
        tr.innerHTML = `
            <td class="py-2.5 px-4 font-medium text-slate-200">
                ${isAnnual ? `${k}년` : k.replace('-', '.')}
                ${isLatest ? '<span class="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-sky-300 font-semibold">최신</span>' : ''}
            </td>
            <td class="py-2.5 px-4 text-right font-semibold text-amber-300">${fmtInt(gold, '$')}</td>
            <td class="py-2.5 px-4 text-right text-slate-200">${fmt(silver, 2, '$')}</td>
            <td class="py-2.5 px-4 text-right font-medium ${gsr !== undefined && gsr >= 80 ? 'text-rose-400' : (gsr !== undefined && gsr < 50 ? 'text-emerald-400' : 'text-sky-300')}">${fmt(gsr, 1)}</td>
            <td class="py-2.5 px-4 text-right text-amber-200">${fmt(cop, 2, '$')}</td>
            <td class="py-2.5 px-4 text-right text-sky-300 font-mono">${fmt(cgr, 5)}</td>
            <td class="py-2.5 px-4 text-right text-slate-200">${fmt(wti, 1, '$')}</td>
            <td class="py-2.5 px-4 text-right ${gor !== undefined && gor < 40 ? 'text-amber-300 font-medium' : 'text-slate-300'}">${fmt(gor, 1)}</td>
            <td class="py-2.5 px-4 text-right text-indigo-300">${fmt(sg, 2)}</td>
            <td class="py-2.5 px-4 text-right text-sky-300">${fmt(usd, 1)}</td>
        `;
        tbody.appendChild(tr);
    }
}

// ==========================================
// 7. Interactive Controls
// ==========================================
export function switchCommoditiesView(view, ensureChartJs) {
    comView = view;
    document.querySelectorAll('.com-tab').forEach(btn => {
        btn.className = 'com-tab px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`com-tab-${view}`);
    if (activeBtn) {
        activeBtn.className = 'com-tab px-3 py-1.5 rounded-lg text-xs font-semibold transition-all bg-blue-600 text-white shadow-sm';
    }
    syncInvertButtonUI();
    ensureChartJs(renderCommoditiesMainChart);
}

export function switchCommoditiesTimeframe(range, ensureChartJs) {
    comTimeframe = range;
    document.querySelectorAll('.com-range').forEach(btn => {
        btn.className = 'com-range px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`com-range-${range}`);
    if (activeBtn) {
        activeBtn.className = 'com-range px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-sky-300 transition-all';
    }
    populateCommoditiesTable();
    ensureChartJs(() => {
        renderCommoditiesMainChart();
        renderCommoditiesSectorChart();
    });
}

export function toggleComRealYieldInvert(ensureChartJs) {
    comRealYieldInverted = !comRealYieldInverted;
    syncInvertButtonUI();
    ensureChartJs(renderCommoditiesMainChart);
}
