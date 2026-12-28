import { applyAiBriefing } from './ai-briefing.js';
import {
    laborHeader,
    renderLaborCharts,
    populateLaborTable,
    updateLaborKpis,
    applyLaborLiveData,
    switchLaborView,
    switchLaborTimeframe
} from './tabs/labor.js';
import {
    liquidityHeader,
    renderLiquidityCharts,
    populateLiquidityTable,
    updateLiquidityKpis,
    applyLiquidityLiveData,
    switchLiquidityView,
    switchLiquidityTimeframe
} from './tabs/liquidity.js';
import {
    inflationHeader,
    renderInflationCharts,
    populateInflationDetailTable,
    populateInflationHistoryTable,
    updateInflationKpis,
    applyInflationLiveData,
    switchInflationView,
    switchInflationTimeframe,
    switchInflationDetailMode
} from './tabs/inflation.js';
import {
    ratesHeader,
    renderRatesCharts,
    populateRatesTable,
    updateRatesKpis,
    applyRatesLiveData,
    switchRatesView,
    switchRatesTimeframe
} from './tabs/rates.js';
import {
    creditHeader,
    renderCreditCharts,
    populateCreditTable,
    updateCreditKpis,
    applyCreditLiveData,
    switchCreditView,
    switchCreditTimeframe
} from './tabs/credit.js';
import {
    valuationHeader,
    renderValuationCharts,
    populateValuationTable,
    updateValuationKpis,
    applyValuationLiveData,
    switchValuationView,
    switchValuationTimeframe
} from './tabs/valuation.js';
import {
    commoditiesHeader,
    renderCommoditiesCharts,
    populateCommoditiesTable,
    updateCommoditiesKpis,
    applyCommoditiesLiveData,
    switchCommoditiesView,
    switchCommoditiesTimeframe,
    toggleComRealYieldInvert
} from './tabs/commodities.js';
import {
    cryptoHeader,
    renderCryptoCharts,
    populateCryptoTable,
    updateCryptoKpis,
    applyCryptoLiveData,
    switchCryptoView,
    switchCryptoTimeframe,
    setCryptoDomMode,
    setCryptoTvlMode,
    toggleCryptoFarsideFlows,
    setCryptoIndexSub,
    setCryptoMacroOverlay,
    toggleCryptoLogScale,
    toggleCryptoMacroInvert,
    setCryptoAssetCompMode
} from './tabs/crypto.js';

// ==========================================
// 1. App State & Safe Chart.js Loader
// ==========================================
let activeSection = 'credit';
let toastTimeout = null;
let appInitialized = false;

let chartJsConfigured = false;
let chartJsLoading = false;
const chartJsQueue = [];
const CHART_JS_CDNS = [
    'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js',
    'https://unpkg.com/chart.js@4.4.1/dist/chart.umd.min.js'
];

const TAB_REGISTRY = {
    labor: { header: laborHeader, renderCharts: renderLaborCharts },
    liquidity: { header: liquidityHeader, renderCharts: renderLiquidityCharts },
    inflation: { header: inflationHeader, renderCharts: renderInflationCharts },
    rates: { header: ratesHeader, renderCharts: renderRatesCharts },
    credit: { header: creditHeader, renderCharts: renderCreditCharts },
    valuation: { header: valuationHeader, renderCharts: renderValuationCharts },
    commodities: { header: commoditiesHeader, renderCharts: renderCommoditiesCharts },
    crypto: { header: cryptoHeader, renderCharts: renderCryptoCharts }
};

function configureChartDefaults() {
    if (typeof Chart === 'undefined' || chartJsConfigured) return;
    Chart.defaults.color = '#94a3b8';
    Chart.defaults.font.family = '"Pretendard Variable", Pretendard, Inter, sans-serif';
    chartJsConfigured = true;
}

function ensureChartJsLoaded(callback) {
    if (typeof Chart !== 'undefined') {
        configureChartDefaults();
        if (typeof callback === 'function') callback();
        return;
    }
    if (typeof callback === 'function') chartJsQueue.push(callback);
    if (chartJsLoading) return;
    chartJsLoading = true;

    let cdnIdx = 0;
    function tryNextCdn() {
        if (typeof Chart !== 'undefined') {
            chartJsLoading = false;
            configureChartDefaults();
            while (chartJsQueue.length > 0) {
                const fn = chartJsQueue.shift();
                if (typeof fn === 'function') fn();
            }
            return;
        }
        if (cdnIdx >= CHART_JS_CDNS.length) {
            chartJsLoading = false;
            showComingSoon('차트 라이브러리를 불러오지 못했습니다. 새로고침해 주세요.');
            return;
        }
        const script = document.createElement('script');
        script.src = CHART_JS_CDNS[cdnIdx++];
        script.async = true;
        script.onload = () => {
            if (typeof Chart !== 'undefined') {
                chartJsLoading = false;
                configureChartDefaults();
                while (chartJsQueue.length > 0) {
                    const fn = chartJsQueue.shift();
                    if (typeof fn === 'function') fn();
                }
            } else {
                tryNextCdn();
            }
        };
        script.onerror = tryNextCdn;
        document.head.appendChild(script);
    }
    tryNextCdn();
}

// ==========================================
// 2. UI Controls & Tab Switching
// ==========================================
function toggleSidebar(open) {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');
    if (!sidebar || !overlay) return;
    if (open) {
        sidebar.classList.remove('-translate-x-full');
        overlay.classList.remove('hidden');
    } else {
        sidebar.classList.add('-translate-x-full');
        overlay.classList.add('hidden');
    }
}

function showComingSoon(sectionName) {
    const toast = document.getElementById('toastContainer');
    const msg = document.getElementById('toastMessage');
    if (!toast || !msg) return;
    msg.textContent = sectionName;
    toast.classList.remove('hidden');
    if (toastTimeout) clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.add('hidden'), 3200);
}

function switchTab(section) {
    const targetSection = TAB_REGISTRY[section] ? section : 'labor';
    activeSection = targetSection;
    toggleSidebar(false);

    const tabs = ['labor', 'liquidity', 'inflation', 'rates', 'credit', 'valuation', 'commodities', 'crypto'];
    const activeNavClass = 'w-full nav-active flex items-center justify-between px-3.5 py-3 rounded-xl text-sm font-medium transition-all';
    const inactiveNavClass = 'w-full flex items-center justify-between px-3.5 py-3 rounded-xl text-sm font-medium text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 border border-transparent transition-all';
    const activeMobClass = 'px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white shrink-0';
    const inactiveMobClass = 'px-3.5 py-1.5 rounded-lg text-xs font-medium bg-navy-800 text-slate-400 border border-blue-400/15 shrink-0';

    tabs.forEach(t => {
        const sec = document.getElementById(`section-${t}`);
        const nav = document.getElementById(`nav-${t}`);
        const dot = document.getElementById(`dot-${t}`);
        const mob = document.getElementById(`mobile-tab-${t}`);
        const isAct = (t === targetSection);
        if (sec) sec.classList.toggle('hidden', !isAct);
        if (nav) nav.className = isAct ? activeNavClass : inactiveNavClass;
        if (dot) dot.className = isAct ? 'w-2 h-2 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)] transition-all' : 'w-2 h-2 rounded-full bg-slate-500 transition-all';
        if (mob) mob.className = isAct ? activeMobClass : inactiveMobClass;
    });

    const tabEntry = TAB_REGISTRY[targetSection];
    const headerTitle = document.getElementById('headerTitle');
    const headerBadges = document.getElementById('headerBadges');
    const footerNote = document.getElementById('sidebarFooterNote');

    if (headerTitle) headerTitle.innerHTML = tabEntry.header.titleHtml;
    if (headerBadges) headerBadges.innerHTML = tabEntry.header.badgesHtml;
    if (footerNote) footerNote.textContent = tabEntry.header.footerNote;

    ensureChartJsLoaded(() => {
        requestAnimationFrame(() => {
            tabEntry.renderCharts();
        });
    });
}

// ==========================================
// 3. Live Auto-Update Engine (./data.json)
// ==========================================
function toMonthlyMap(obsList, transformFn) {
    const map = new Map();
    if (!Array.isArray(obsList)) return map;
    obsList.forEach(item => {
        if (!item || !item.date || item.value === null || item.value === undefined || isNaN(item.value)) return;
        const ym = String(item.date).slice(0, 7);
        const val = typeof transformFn === 'function' ? transformFn(Number(item.value)) : Number(item.value);
        map.set(ym, val);
    });
    return map;
}

function computeYoYMap(monthlyMap) {
    const out = new Map();
    monthlyMap.forEach((val, ym) => {
        const [y, m] = ym.split('-').map(Number);
        const prevKey = `${y - 1}-${String(m).padStart(2, '0')}`;
        const prevVal = monthlyMap.get(prevKey);
        if (prevVal && prevVal !== 0) {
            out.set(ym, Number((((val / prevVal) - 1) * 100).toFixed(2)));
        }
    });
    return out;
}

function computeMoMMap(monthlyMap) {
    const out = new Map();
    monthlyMap.forEach((val, ym) => {
        const [y, m] = ym.split('-').map(Number);
        const prevKey = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
        const prevVal = monthlyMap.get(prevKey);
        if (prevVal && prevVal !== 0) {
            out.set(ym, Number((((val / prevVal) - 1) * 100).toFixed(2)));
        }
    });
    return out;
}

function computeDiffMap(monthlyMap) {
    const out = new Map();
    monthlyMap.forEach((val, ym) => {
        const [y, m] = ym.split('-').map(Number);
        const prevKey = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
        const prevVal = monthlyMap.get(prevKey);
        if (prevVal !== undefined) {
            out.set(ym, Math.round(val - prevVal));
        }
    });
    return out;
}

function buildSortedYmAxis(maps, minYm) {
    const set = new Set();
    maps.forEach(m => {
        if (!m) return;
        m.forEach((_, k) => {
            if (k >= minYm) set.add(k);
        });
    });
    return Array.from(set).sort();
}

function alignSeries(axis, map, fallbackVal = 0) {
    let last = fallbackVal;
    if (axis.length > 0 && map && map.size > 0) {
        const firstKey = axis[0];
        map.forEach((v, k) => {
            if (k <= firstKey) last = v;
        });
    }
    return axis.map(k => {
        if (map && map.has(k)) last = map.get(k);
        return Number(Number(last).toFixed(2));
    });
}

function toAnnualMap(monthlyMap, mode = 'avg') {
    const grouped = new Map();
    monthlyMap.forEach((val, ym) => {
        const yr = ym.slice(0, 4);
        if (!grouped.has(yr)) grouped.set(yr, []);
        grouped.get(yr).push(val);
    });
    const out = new Map();
    grouped.forEach((vals, yr) => {
        const v = mode === 'last'
            ? vals[vals.length - 1]
            : vals.reduce((a, b) => a + b, 0) / vals.length;
        out.set(yr, Number(v.toFixed(2)));
    });
    return out;
}

const LIVE_DATA_HELPERS = {
    toMonthlyMap,
    computeYoYMap,
    computeMoMMap,
    computeDiffMap,
    buildSortedYmAxis,
    alignSeries,
    toAnnualMap
};

function setLiveBadge(isLive, timestampText) {
    const dot = document.getElementById('liveSyncDot');
    const status = document.getElementById('liveSyncStatus');
    const timeEl = document.getElementById('liveSyncTime');
    if (!dot || !status || !timeEl) return;
    if (isLive) {
        dot.className = 'w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]';
        status.textContent = 'LIVE 자동 연동';
        status.className = 'text-emerald-300';
        timeEl.textContent = `최근 동기화: ${timestampText}`;
    } else {
        dot.className = 'w-2 h-2 rounded-full bg-slate-500';
        status.textContent = '내장 데이터 모드';
        status.className = 'text-blue-300';
        timeEl.textContent = 'data.json 미감지 (기본 내장 데이터 표시 중)';
    }
}

function updateAllKpis() {
    updateLaborKpis();
    updateLiquidityKpis();
    updateInflationKpis();
    updateRatesKpis();
    updateCreditKpis();
    updateValuationKpis();
    updateCommoditiesKpis();
    updateCryptoKpis();
}

function populateAllTables() {
    populateLaborTable();
    populateLiquidityTable();
    populateInflationDetailTable();
    populateInflationHistoryTable();
    populateRatesTable();
    populateCreditTable();
    populateValuationTable();
    populateCommoditiesTable();
    populateCryptoTable();
}

function applyLiveDataPayload(raw) {
    if (!raw || typeof raw !== 'object') return false;

    applyLaborLiveData(raw.labor, LIVE_DATA_HELPERS);
    applyLiquidityLiveData(raw.liquidity, LIVE_DATA_HELPERS);
    applyInflationLiveData(raw.inflation, LIVE_DATA_HELPERS);
    applyRatesLiveData(raw.rates, LIVE_DATA_HELPERS);
    applyCreditLiveData(raw.credit, LIVE_DATA_HELPERS);
    applyValuationLiveData(raw.valuation, LIVE_DATA_HELPERS);
    applyCommoditiesLiveData(raw.commodities, raw.rates, LIVE_DATA_HELPERS);
    applyCryptoLiveData(raw.crypto, raw.liquidity, raw.rates, raw.valuation, LIVE_DATA_HELPERS);

    return true;
}

async function loadLiveData(showNotice = false) {
    try {
        const res = await fetch(`./data.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const raw = await res.json();
        if (applyLiveDataPayload(raw)) {
            const dt = raw.updated_at ? new Date(raw.updated_at) : new Date();
            const formatted = `${dt.getFullYear()}.${String(dt.getMonth() + 1).padStart(2, '0')}.${String(dt.getDate()).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
            setLiveBadge(true, formatted);
            updateAllKpis();
            populateLaborTable();
            populateLiquidityTable();
            populateInflationHistoryTable();
            populateRatesTable();
            populateCreditTable();
            populateValuationTable();
            populateCommoditiesTable();
            populateCryptoTable();
            applyAiBriefing(raw.ai_briefing);
            switchTab(activeSection);
            if (showNotice) showComingSoon('최신 공식 데이터(data.json)를 성공적으로 반영했습니다.');
        }
    } catch (err) {
        setLiveBadge(false);
        if (showNotice) showComingSoon('data.json 파일이 아직 없습니다. 기본 내장 데이터를 유지합니다.');
    }
}

// ==========================================
// 4. Global Bindings & Module Bootstrap
// ==========================================
Object.assign(window, {
    toggleSidebar,
    switchTab,
    loadLiveData,
    showComingSoon,
    applyAiBriefing,
    switchChartView: view => switchLaborView(view, ensureChartJsLoaded),
    switchTimeframe: range => switchLaborTimeframe(range, ensureChartJsLoaded),
    switchLiqView: view => switchLiquidityView(view, ensureChartJsLoaded),
    switchLiqTimeframe: range => switchLiquidityTimeframe(range, ensureChartJsLoaded),
    switchInfView: view => switchInflationView(view, ensureChartJsLoaded),
    switchInfTimeframe: range => switchInflationTimeframe(range, ensureChartJsLoaded),
    switchInfDetailMode: mode => switchInflationDetailMode(mode, ensureChartJsLoaded),
    switchRatesView: view => switchRatesView(view, ensureChartJsLoaded),
    switchRatesTimeframe: range => switchRatesTimeframe(range, ensureChartJsLoaded),
    switchCreditView: view => switchCreditView(view, ensureChartJsLoaded),
    switchCreditTimeframe: range => switchCreditTimeframe(range, ensureChartJsLoaded),
    switchValView: view => switchValuationView(view, ensureChartJsLoaded),
    switchValTimeframe: range => switchValuationTimeframe(range, ensureChartJsLoaded),
    switchComView: view => switchCommoditiesView(view, ensureChartJsLoaded),
    switchComTimeframe: range => switchCommoditiesTimeframe(range, ensureChartJsLoaded),
    toggleComRealYieldInvert: () => toggleComRealYieldInvert(ensureChartJsLoaded),
    switchCryptoView: view => switchCryptoView(view, ensureChartJsLoaded),
    switchCryptoTimeframe: range => switchCryptoTimeframe(range, ensureChartJsLoaded),
    setCryptoDomMode: mode => setCryptoDomMode(mode, ensureChartJsLoaded),
    setCryptoTvlMode: mode => setCryptoTvlMode(mode, ensureChartJsLoaded),
    toggleCryptoFarsideFlows: () => toggleCryptoFarsideFlows(ensureChartJsLoaded),
    setCryptoIndexSub: sub => setCryptoIndexSub(sub, ensureChartJsLoaded),
    setCryptoMacroOverlay: ov => setCryptoMacroOverlay(ov, ensureChartJsLoaded),
    toggleCryptoLogScale: () => toggleCryptoLogScale(ensureChartJsLoaded),
    toggleCryptoMacroInvert: () => toggleCryptoMacroInvert(ensureChartJsLoaded),
    setCryptoAssetCompMode: mode => setCryptoAssetCompMode(mode, ensureChartJsLoaded)
});

function initApp() {
    if (appInitialized) return;
    appInitialized = true;
    populateAllTables();
    switchTab('credit');
    loadLiveData(false);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}
