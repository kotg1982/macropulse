// ==========================================
// TAB 8: Crypto & Digital Assets (100% Free, Keyless)
// ==========================================

let cryptoView = 'dominance';
let cryptoTimeframe = '6y';
let cryptoDomMode = 'share';         // 'share' (2015~) | 'cumulative' (daily total dom)
let cryptoTvlMode = 'share';         // 'share' (%) | 'amount' ($B)
let cryptoFlowsShowFarside = false;  // false = ETF dollar vol + stable | true = Farside daily net flows
let cryptoIndexSub = 'fng';          // 'fng' | 'alt' | 'cmc' | 'onchain'
let cryptoMacroOverlay = 'm2';       // 'm2' | 'netliq' | 'real10' | 'ndx'
let cryptoLogScale = true;
let cryptoMacroInvert = true;
let cryptoAssetCompMode = 'scale';   // 'scale' | 'history'

let cryptoMainChartInstance = null;
let cryptoAssetsChartInstance = null;
let cryptoChainDonutInstance = null;

const CHAIN_LIST = ['Ethereum', 'Solana', 'Tron', 'BSC', 'Base', 'Arbitrum', 'Bitcoin', 'Others'];
const CHAIN_COLORS = {
    Ethereum: '#6366f1',
    Solana: '#14b8a6',
    Tron: '#f43f5e',
    BSC: '#f59e0b',
    Base: '#38bdf8',
    Arbitrum: '#3b82f6',
    Bitcoin: '#f97316',
    Others: '#64748b'
};

const cryptoStore = {
    hasData: false,
    global_snapshot: null,
    dominance_history: [],
    btc_eth_share_history: [],
    btc_price: [],
    eth_price: [],
    btc_mcap_usd: [],
    eth_mcap_usd: [],
    btc_mvrv: [],
    eth_mvrv: [],
    eth_btc_ratio: [],
    btc_200d_ma: [],
    btc_mayer_multiple: [],
    btc_200w_ma: [],
    btc_drawdown_pct: [],
    btc_ath: null,
    btc_latest_drawdown_pct: null,
    indices: {},
    chain_tvl_snapshot: [],
    defi_tvl_total_b: null,
    tvl_total_history: [],
    chain_tvl_share_history: [],
    chain_tvl_amount_history: [],
    dex_volume_24h_b: null,
    protocol_fees_24h_m: null,
    stable_mcap_history: [],
    stable_mcap_b: null,
    stable_30d_chg_b: null,
    stable_30d_chg_pct: null,
    stable_breakdown: [],
    usdt_usdc_share_pct: null,
    btc_etf_monthly_dollar_vol: [],
    eth_etf_monthly_dollar_vol: [],
    etf_flow_history: { btc: [], eth: [] },
    asset_comparison_snapshot: null,
    crypto_vs_assets_history: [],
    // Macro overlays reused from existing MacroPulse tabs
    macro_m2: [],
    macro_netliq: [],
    macro_real10: [],
    macro_ndx: []
};

export const cryptoHeader = {
    titleHtml: '암호화폐 · 디지털자산 <span class="text-sm font-medium text-slate-400 hidden sm:inline">(Crypto &amp; Digital Assets)</span>',
    badgesHtml: `
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-navy-800/90 border border-blue-400/15 text-slate-300">
            <span class="w-1.5 h-1.5 rounded-full bg-indigo-400"></span>
            Coin Metrics · DefiLlama · CMC · Alternative.me
        </span>
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-400/25 text-sky-300 font-medium tabular-nums">
            온체인 · ETF · 매크로
        </span>`,
    footerNote: 'CMC/CoinGecko 글로벌 시총·도미넌스, Coin Metrics BTC/ETH·MVRV, DefiLlama TVL·스테이블코인, 미국 현물 ETF 거래대금 및 타 자산 시총 비교를 제공합니다.'
};

// ==========================================
// Helpers (No hardcoded fake history)
// ==========================================
function normalizeMonthlyLast(obsList, scale = 1.0) {
    if (!Array.isArray(obsList)) return [];
    const sorted = [];
    for (const item of obsList) {
        if (!item || !item.date || item.value === null || item.value === undefined) continue;
        const num = Number(item.value);
        if (!Number.isFinite(num)) continue;
        sorted.push({ date: String(item.date).slice(0, 10), value: num / scale });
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

function toYmMap(series) {
    const map = new Map();
    for (const pt of series || []) {
        if (pt && pt.ym && pt.value !== null && pt.value !== undefined) {
            map.set(pt.ym, pt.value);
        }
    }
    return map;
}

function toAnnualMap(series) {
    const map = new Map();
    for (const pt of series || []) {
        if (pt && pt.ym && pt.value !== null && pt.value !== undefined) {
            map.set(pt.ym.slice(0, 4), pt.value);
        }
    }
    return map;
}

function buildUnionKeys(seriesList, annualize = false) {
    const set = new Set();
    for (const s of seriesList) {
        for (const pt of s || []) {
            const ym = pt.ym || (pt.date ? String(pt.date).slice(0, 7) : null);
            if (ym) set.add(annualize ? ym.slice(0, 4) : ym);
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

function mapSeriesOntoAxis(axis, series) {
    const map = toYmMap(series);
    return axis.map(k => (map.has(k) ? map.get(k) : null));
}

function formatAxisLabel(key, isAnnual = false) {
    if (isAnnual) return `${key}`;
    if (key.length === 10) return `${key.slice(5, 7)}.${key.slice(8, 10)}`;
    return `${key.slice(2, 4)}.${key.slice(5, 7)}`;
}

function formatTooltipTitle(key, isAnnual = false) {
    if (isAnnual) return `${key}년`;
    if (key.length === 10) return key;
    return `${key.slice(0, 4)}년 ${Number(key.slice(5, 7))}월`;
}

function setBadgeStyle(el, tone, text) {
    if (!el) return;
    const styles = {
        rose: 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-400/25 shrink-0',
        amber: 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-400/25 shrink-0',
        emerald: 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-400/25 shrink-0',
        sky: 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-500/15 text-sky-300 border border-blue-400/25 shrink-0',
        indigo: 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-400/25 shrink-0',
        slate: 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-500/20 text-slate-300 border border-slate-400/25 shrink-0'
    };
    el.className = styles[tone] || styles.slate;
    el.textContent = text;
}

function lastVal(series) {
    return Array.isArray(series) && series.length > 0 ? series[series.length - 1] : null;
}

function syncSubbarsUI() {
    const show = (id, visible) => {
        const el = document.getElementById(id);
        if (el) el.classList.toggle('hidden', !visible);
    };
    show('cryptoDomSubbar', cryptoView === 'dominance');
    show('cryptoTvlSubbar', cryptoView === 'tvl');
    show('cryptoFlowsSubbar', cryptoView === 'flows');
    show('cryptoIndicesSubbar', cryptoView === 'indices');
    show('cryptoMacroSubbar', cryptoView === 'macro');

    const activeSubCls = 'px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-800 text-sky-300 border border-blue-400/25 transition-all';
    const inactiveSubCls = 'px-2.5 py-1 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 border border-transparent transition-all';

    // Dom mode buttons
    const dShare = document.getElementById('crypto-dom-share');
    const dCum = document.getElementById('crypto-dom-cumulative');
    if (dShare) dShare.className = cryptoDomMode === 'share' ? activeSubCls : inactiveSubCls;
    if (dCum) dCum.className = cryptoDomMode === 'cumulative' ? activeSubCls : inactiveSubCls;

    const accumBadge = document.getElementById('cryptoDomAccumBadge');
    if (accumBadge) {
        const dh = cryptoStore.dominance_history || [];
        if (dh.length > 0 && dh.length < 30) {
            accumBadge.textContent = `전체 시총 도미넌스 일별 자동 누적 중 (시작일: ${dh[0].date})`;
            accumBadge.classList.remove('hidden');
        } else {
            accumBadge.classList.add('hidden');
        }
    }

    // TVL mode buttons
    const tShare = document.getElementById('crypto-tvl-share');
    const tAmt = document.getElementById('crypto-tvl-amount');
    if (tShare) tShare.className = cryptoTvlMode === 'share' ? activeSubCls : inactiveSubCls;
    if (tAmt) tAmt.className = cryptoTvlMode === 'amount' ? activeSubCls : inactiveSubCls;

    // Flows Farside toggle
    const farsideBtn = document.getElementById('cryptoFarsideToggleBtn');
    if (farsideBtn) {
        const hasFarside = ((cryptoStore.etf_flow_history?.btc?.length || 0) + (cryptoStore.etf_flow_history?.eth?.length || 0)) > 0;
        farsideBtn.classList.toggle('hidden', !hasFarside);
        farsideBtn.className = cryptoFlowsShowFarside
            ? 'px-3 py-1 rounded-lg text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-400/35 transition-all'
            : 'px-3 py-1 rounded-lg text-xs font-medium bg-navy-950 text-slate-400 border border-blue-400/20 hover:text-slate-200 transition-all';
        if (!hasFarside) farsideBtn.classList.add('hidden');
        farsideBtn.textContent = cryptoFlowsShowFarside ? 'Farside 일별 순유입 보기: ON' : 'Farside 일별 순유입 보기: OFF';
    }

    // Indices sub-toggles
    ['fng', 'alt', 'cmc', 'onchain'].forEach(k => {
        const btn = document.getElementById(`crypto-idx-${k}`);
        if (btn) btn.className = cryptoIndexSub === k ? activeSubCls : inactiveSubCls;
    });

    // Macro sub-toggles
    ['m2', 'netliq', 'real10', 'ndx'].forEach(k => {
        const btn = document.getElementById(`crypto-macro-${k}`);
        if (btn) btn.className = cryptoMacroOverlay === k ? activeSubCls : inactiveSubCls;
    });

    const logBtn = document.getElementById('cryptoLogBtn');
    if (logBtn) {
        logBtn.className = cryptoLogScale
            ? 'px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-400/35 transition-all'
            : 'px-2.5 py-1 rounded-lg text-xs font-medium bg-navy-950 text-slate-400 border border-blue-400/20 hover:text-slate-200 transition-all';
        logBtn.textContent = cryptoLogScale ? '로그 스케일: ON' : '로그 스케일: OFF';
    }

    const invBtn = document.getElementById('cryptoMacroInvertBtn');
    if (invBtn) {
        invBtn.classList.toggle('hidden', cryptoMacroOverlay !== 'real10');
        invBtn.className = cryptoMacroInvert
            ? 'px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-400/35 transition-all'
            : 'px-2.5 py-1 rounded-lg text-xs font-medium bg-navy-950 text-slate-400 border border-blue-400/20 hover:text-slate-200 transition-all';
        if (cryptoMacroOverlay !== 'real10') invBtn.classList.add('hidden');
        invBtn.textContent = cryptoMacroInvert ? '실질금리 역축: ON' : '실질금리 역축: OFF';
    }

    // Bottom left asset comparison mode
    const aScale = document.getElementById('crypto-asset-scale');
    const aHist = document.getElementById('crypto-asset-history');
    if (aScale) aScale.className = cryptoAssetCompMode === 'scale' ? activeSubCls : inactiveSubCls;
    if (aHist) aHist.className = cryptoAssetCompMode === 'history' ? activeSubCls : inactiveSubCls;
}

// ==========================================
// 1. Live Data Loader (Reuses MacroPulse liquidity/rates/valuation)
// ==========================================
export function applyCryptoLiveData(rawCrypto, rawLiquidity, rawRates, rawValuation) {
    // Macro overlays
    cryptoStore.macro_m2 = normalizeMonthlyLast(rawLiquidity?.m2, 1e3); // Billions -> Trillions
    cryptoStore.macro_real10 = normalizeMonthlyLast(rawRates?.real10, 1.0);
    cryptoStore.macro_ndx = normalizeMonthlyLast(rawValuation?.nasdaq100, 1.0);

    // Compute monthly Fed Net Liquidity ($T) = WALCL/1e6 - (TGA/1e3 + RRP)/1e3
    const wMap = toYmMap(normalizeMonthlyLast(rawLiquidity?.walcl, 1e6));
    const tMap = toYmMap(normalizeMonthlyLast(rawLiquidity?.tga, 1e3));
    const rMap = toYmMap(normalizeMonthlyLast(rawLiquidity?.rrp, 1.0));
    const netLiq = [];
    for (const ym of Array.from(wMap.keys()).sort()) {
        const w = wMap.get(ym);
        const t = tMap.get(ym) ?? 0;
        const r = rMap.get(ym) ?? 0;
        netLiq.push({ date: `${ym}-01`, ym, value: Number((w - (t + r) / 1000).toFixed(2)) });
    }
    cryptoStore.macro_netliq = netLiq;

    if (!rawCrypto || typeof rawCrypto !== 'object' || Object.keys(rawCrypto).length === 0) {
        cryptoStore.hasData = false;
        return;
    }

    cryptoStore.global_snapshot = rawCrypto.global_snapshot || null;
    cryptoStore.dominance_history = Array.isArray(rawCrypto.dominance_history) ? rawCrypto.dominance_history : [];
    cryptoStore.btc_eth_share_history = Array.isArray(rawCrypto.btc_eth_share_history) ? rawCrypto.btc_eth_share_history : [];
    cryptoStore.btc_price = normalizeMonthlyLast(rawCrypto.btc_price);
    cryptoStore.eth_price = normalizeMonthlyLast(rawCrypto.eth_price);
    cryptoStore.btc_mcap_usd = normalizeMonthlyLast(rawCrypto.btc_mcap_usd);
    cryptoStore.eth_mcap_usd = normalizeMonthlyLast(rawCrypto.eth_mcap_usd);
    cryptoStore.btc_mvrv = normalizeMonthlyLast(rawCrypto.btc_mvrv);
    cryptoStore.eth_mvrv = normalizeMonthlyLast(rawCrypto.eth_mvrv);
    cryptoStore.eth_btc_ratio = normalizeMonthlyLast(rawCrypto.eth_btc_ratio);
    cryptoStore.btc_200d_ma = normalizeMonthlyLast(rawCrypto.btc_200d_ma);
    cryptoStore.btc_mayer_multiple = normalizeMonthlyLast(rawCrypto.btc_mayer_multiple);
    cryptoStore.btc_200w_ma = normalizeMonthlyLast(rawCrypto.btc_200w_ma);
    cryptoStore.btc_drawdown_pct = normalizeMonthlyLast(rawCrypto.btc_drawdown_pct);
    cryptoStore.btc_ath = rawCrypto.btc_ath ?? null;
    cryptoStore.btc_latest_drawdown_pct = rawCrypto.btc_latest_drawdown_pct ?? null;
    cryptoStore.indices = rawCrypto.indices && typeof rawCrypto.indices === 'object' ? rawCrypto.indices : {};
    cryptoStore.chain_tvl_snapshot = Array.isArray(rawCrypto.chain_tvl_snapshot) ? rawCrypto.chain_tvl_snapshot : [];
    cryptoStore.defi_tvl_total_b = rawCrypto.defi_tvl_total_b ?? null;
    cryptoStore.tvl_total_history = normalizeMonthlyLast(rawCrypto.tvl_total_history);
    cryptoStore.chain_tvl_share_history = Array.isArray(rawCrypto.chain_tvl_share_history) ? rawCrypto.chain_tvl_share_history : [];
    cryptoStore.chain_tvl_amount_history = Array.isArray(rawCrypto.chain_tvl_amount_history) ? rawCrypto.chain_tvl_amount_history : [];
    cryptoStore.dex_volume_24h_b = rawCrypto.dex_volume_24h_b ?? null;
    cryptoStore.protocol_fees_24h_m = rawCrypto.protocol_fees_24h_m ?? null;
    cryptoStore.stable_mcap_history = normalizeMonthlyLast(rawCrypto.stable_mcap_history);
    cryptoStore.stable_mcap_b = rawCrypto.stable_mcap_b ?? null;
    cryptoStore.stable_30d_chg_b = rawCrypto.stable_30d_chg_b ?? null;
    cryptoStore.stable_30d_chg_pct = rawCrypto.stable_30d_chg_pct ?? null;
    cryptoStore.stable_breakdown = Array.isArray(rawCrypto.stable_breakdown) ? rawCrypto.stable_breakdown : [];
    cryptoStore.usdt_usdc_share_pct = rawCrypto.usdt_usdc_share_pct ?? null;
    cryptoStore.btc_etf_monthly_dollar_vol = normalizeMonthlyLast(rawCrypto.btc_etf_monthly_dollar_vol);
    cryptoStore.eth_etf_monthly_dollar_vol = normalizeMonthlyLast(rawCrypto.eth_etf_monthly_dollar_vol);
    cryptoStore.etf_flow_history = rawCrypto.etf_flow_history && typeof rawCrypto.etf_flow_history === 'object'
        ? rawCrypto.etf_flow_history
        : { btc: [], eth: [] };
    cryptoStore.asset_comparison_snapshot = rawCrypto.asset_comparison_snapshot || null;
    cryptoStore.crypto_vs_assets_history = Array.isArray(rawCrypto.crypto_vs_assets_history) ? rawCrypto.crypto_vs_assets_history : [];

    // Default to cumulative dominance once >= 7 days accumulate, otherwise 2015~ relative share
    if (cryptoStore.dominance_history.length >= 7) {
        cryptoDomMode = 'cumulative';
    } else {
        cryptoDomMode = 'share';
    }

    cryptoStore.hasData = Boolean(
        cryptoStore.global_snapshot ||
        cryptoStore.btc_price.length > 0 ||
        cryptoStore.tvl_total_history.length > 0 ||
        cryptoStore.stable_mcap_history.length > 0
    );
}

// ==========================================
// 2. KPI Cards Updater (6 Core KPIs)
// ==========================================
export function updateCryptoKpis() {
    const setHtml = (id, html) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = html;
    };
    const setText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };

    const banner = document.getElementById('cryptoEmptyBanner');
    if (banner) banner.classList.toggle('hidden', cryptoStore.hasData);

    // KPI 1: Total Market Cap + BTC / ETH Price + ATH Drawdown
    const gs = cryptoStore.global_snapshot;
    const btcLast = lastVal(cryptoStore.btc_price);
    const ethLast = lastVal(cryptoStore.eth_price);
    if (gs || btcLast) {
        const totT = gs?.total_market_cap_usd ? `$${(gs.total_market_cap_usd / 1e12).toFixed(2)}<span class="text-lg font-semibold text-slate-400">T</span>` : '—';
        const btcStr = btcLast ? `<span class="text-xl text-amber-300">$${Math.round(btcLast.value).toLocaleString('en-US')}</span>` : '';
        setHtml('kpi-crypto-mcap', btcStr ? `${totT}<span class="text-slate-600 mx-1.5 text-xl">/</span>${btcStr}` : totT);

        const dd = cryptoStore.btc_latest_drawdown_pct;
        if (dd !== null && dd !== undefined) {
            const tone = dd <= -35 ? 'rose' : (dd <= -15 ? 'amber' : 'emerald');
            setBadgeStyle(document.getElementById('kpi-crypto-mcap-badge'), tone, `ATH 대비 ${dd.toFixed(1)}%`);
        } else {
            setBadgeStyle(document.getElementById('kpi-crypto-mcap-badge'), 'sky', gs?.source || 'LIVE');
        }

        const parts = [];
        if (ethLast) parts.push(`ETH <span class="text-indigo-300 font-medium">$${Math.round(ethLast.value).toLocaleString('en-US')}</span>`);
        if (cryptoStore.btc_ath) parts.push(`BTC ATH <span class="text-slate-200 font-medium">$${Math.round(cryptoStore.btc_ath).toLocaleString('en-US')}</span>`);
        setHtml('kpi-crypto-mcap-sub', parts.join(' · ') || '글로벌 전체 암호화폐 시총 및 BTC/ETH 가격');
    } else {
        setHtml('kpi-crypto-mcap', `—<span class="text-slate-600 mx-1.5 text-xl">/</span>—`);
        setBadgeStyle(document.getElementById('kpi-crypto-mcap-badge'), 'slate', '데이터 대기');
        setText('kpi-crypto-mcap-sub', 'GitHub Actions 실행 후 전체 시총 및 BTC·ETH 가격이 표시됩니다.');
    }

    // KPI 2: Dominance (BTC.D / ETH.D / BTC+ETH)
    if (gs && gs.btc_dominance !== undefined) {
        setHtml(
            'kpi-crypto-dom',
            `${Number(gs.btc_dominance).toFixed(1)}<span class="text-lg font-semibold text-slate-400">%</span><span class="text-slate-600 mx-1.5 text-xl">/</span><span class="text-2xl text-indigo-300">${Number(gs.eth_dominance).toFixed(1)}<span class="text-base font-semibold text-slate-400">%</span></span>`
        );
        const sumDom = gs.btc_eth_dominance ?? (Number(gs.btc_dominance) + Number(gs.eth_dominance));
        setBadgeStyle(document.getElementById('kpi-crypto-dom-badge'), sumDom >= 70 ? 'amber' : 'sky', `BTC+ETH ${Number(sumDom).toFixed(1)}%`);
        const stabPart = gs.stable_dominance !== null && gs.stable_dominance !== undefined
            ? ` · 스테이블 <span class="text-emerald-400 font-medium">${Number(gs.stable_dominance).toFixed(1)}%</span>`
            : '';
        setHtml('kpi-crypto-dom-sub', `출처 ${gs.source || 'CMC/CG'} · BTC+ETH 합산 <span class="text-slate-200 font-medium">${Number(sumDom).toFixed(1)}%</span>${stabPart}`);
    } else {
        setHtml('kpi-crypto-dom', `—<span class="text-slate-600 mx-1.5 text-xl">/</span>—`);
        setBadgeStyle(document.getElementById('kpi-crypto-dom-badge'), 'slate', '데이터 대기');
        setText('kpi-crypto-dom-sub', 'BTC.D · ETH.D · BTC+ETH 합산 비중 표시');
    }

    // KPI 3: Fear & Greed + Altcoin Season (90D) + CMC ref
    const fng = cryptoStore.indices?.fng_latest;
    const alt = cryptoStore.indices?.altcoin_season_latest;
    const cmcFng = cryptoStore.indices?.cmc_fng_latest;
    const cmcAlt = cryptoStore.indices?.cmc_altcoin_season_latest;
    if (fng || alt) {
        const fStr = fng ? `${fng.value}` : '—';
        const aStr = alt && alt.s90 !== null ? `<span class="text-2xl text-sky-300">${alt.s90}</span>` : `<span class="text-2xl text-slate-500">—</span>`;
        setHtml('kpi-crypto-sentiment', `${fStr}<span class="text-slate-600 mx-1.5 text-xl">/</span>${aStr}`);
        if (fng) {
            const tone = fng.value <= 25 ? 'rose' : (fng.value >= 75 ? 'amber' : (fng.value >= 55 ? 'emerald' : 'sky'));
            setBadgeStyle(document.getElementById('kpi-crypto-sentiment-badge'), tone, fng.classification || `F&G ${fng.value}`);
        }
        const notes = [];
        if (cmcFng) notes.push(`CMC 공포탐욕 <span class="text-slate-200 font-medium">${cmcFng.value}</span>`);
        if (cmcAlt) notes.push(`CMC 알트시즌 <span class="text-sky-300 font-medium">${cmcAlt.value}</span>`);
        if (notes.length === 0) notes.push('Alternative.me F&G · BlockchainCenter 90D');
        setHtml('kpi-crypto-sentiment-sub', notes.join(' · '));
    } else {
        setHtml('kpi-crypto-sentiment', `—<span class="text-slate-600 mx-1.5 text-xl">/</span>—`);
        setBadgeStyle(document.getElementById('kpi-crypto-sentiment-badge'), 'slate', '데이터 대기');
        setText('kpi-crypto-sentiment-sub', '공포·탐욕(Alternative.me) & 알트시즌 90일 (CMC 참고)');
    }

    // KPI 4: DeFi Total TVL & #1 Chain Share + DEX 24h
    if (cryptoStore.defi_tvl_total_b !== null) {
        setHtml('kpi-crypto-tvl', `$${Number(cryptoStore.defi_tvl_total_b).toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">B</span>`);
        const top1 = cryptoStore.chain_tvl_snapshot[0];
        if (top1) {
            setBadgeStyle(document.getElementById('kpi-crypto-tvl-badge'), 'indigo', `1위 ${top1.name} ${top1.share_pct.toFixed(1)}%`);
        }
        const parts = [];
        if (cryptoStore.dex_volume_24h_b !== null) {
            parts.push(`DEX 24h <span class="text-sky-300 font-medium">$${Number(cryptoStore.dex_volume_24h_b).toFixed(2)}B</span>`);
        }
        if (cryptoStore.protocol_fees_24h_m !== null) {
            parts.push(`수수료 24h <span class="text-emerald-400 font-medium">$${Number(cryptoStore.protocol_fees_24h_m).toFixed(1)}M</span>`);
        }
        setHtml('kpi-crypto-tvl-sub', parts.join(' · ') || 'DefiLlama 전체 체인 TVL 집계');
    } else {
        setHtml('kpi-crypto-tvl', `—<span class="text-xl font-semibold text-slate-500 ml-1">B</span>`);
        setBadgeStyle(document.getElementById('kpi-crypto-tvl-badge'), 'slate', '데이터 대기');
        setText('kpi-crypto-tvl-sub', 'DefiLlama DeFi 총 TVL · DEX 24h 거래대금');
    }

    // KPI 5: Stablecoin Market Cap (On-chain M2) + 30D Change + USDT/USDC Share
    if (cryptoStore.stable_mcap_b !== null) {
        setHtml('kpi-crypto-stable', `$${Number(cryptoStore.stable_mcap_b).toFixed(1)}<span class="text-xl font-semibold text-slate-400 ml-0.5">B</span>`);
        if (cryptoStore.stable_30d_chg_b !== null && cryptoStore.stable_30d_chg_pct !== null) {
            const sign = cryptoStore.stable_30d_chg_b >= 0 ? '+' : '';
            const tone = cryptoStore.stable_30d_chg_b >= 0 ? 'emerald' : 'rose';
            setBadgeStyle(
                document.getElementById('kpi-crypto-stable-badge'),
                tone,
                `30D ${sign}$${cryptoStore.stable_30d_chg_b.toFixed(1)}B (${sign}${cryptoStore.stable_30d_chg_pct.toFixed(1)}%)`
            );
        } else {
            setBadgeStyle(document.getElementById('kpi-crypto-stable-badge'), 'emerald', '온체인 M2');
        }
        const uu = cryptoStore.usdt_usdc_share_pct;
        setHtml(
            'kpi-crypto-stable-sub',
            uu !== null
                ? `USDT+USDC 합산 비중 <span class="text-emerald-400 font-medium">${Number(uu).toFixed(1)}%</span> · USD 페깅 기준`
                : 'USD 페깅 스테이블코인 유통 총량 (DefiLlama)'
        );
    } else {
        setHtml('kpi-crypto-stable', `—<span class="text-xl font-semibold text-slate-500 ml-1">B</span>`);
        setBadgeStyle(document.getElementById('kpi-crypto-stable-badge'), 'slate', '데이터 대기');
        setText('kpi-crypto-stable-sub', '온체인 M2 · 30일 순증감 및 USDT/USDC 비중');
    }

    // KPI 6: BTC MVRV · Mayer Multiple & ETH/BTC
    const mvrvLast = lastVal(cryptoStore.btc_mvrv);
    const mayerLast = lastVal(cryptoStore.btc_mayer_multiple);
    const ebLast = lastVal(cryptoStore.eth_btc_ratio);
    if (mvrvLast || mayerLast || ebLast) {
        const mStr = mvrvLast ? `${mvrvLast.value.toFixed(2)}` : '—';
        const myStr = mayerLast ? `<span class="text-2xl text-sky-300">${mayerLast.value.toFixed(2)}x</span>` : `<span class="text-2xl text-slate-500">—</span>`;
        setHtml('kpi-crypto-onchain', `${mStr}<span class="text-slate-600 mx-1.5 text-xl">/</span>${myStr}`);

        if (mvrvLast) {
            const v = mvrvLast.value;
            const tone = v >= 3.2 ? 'rose' : (v >= 2.2 ? 'amber' : (v <= 1.1 ? 'emerald' : 'sky'));
            const lbl = v >= 3.2 ? '역사적 과열' : (v >= 2.2 ? '강세 구간' : (v <= 1.1 ? '저평가 구간' : '중립 확장'));
            setBadgeStyle(document.getElementById('kpi-crypto-onchain-badge'), tone, lbl);
        }
        const parts = [];
        if (ebLast) parts.push(`ETH/BTC <span class="text-indigo-300 font-medium">${ebLast.value.toFixed(4)}</span>`);
        if (cryptoStore.indices?.days_since_halving !== undefined) {
            parts.push(`반감기 <span class="text-amber-300 font-medium">+${cryptoStore.indices.days_since_halving}일</span>`);
        }
        setHtml('kpi-crypto-onchain-sub', parts.join(' · ') || 'Coin Metrics MVRV · 200D Mayer Multiple');
    } else {
        setHtml('kpi-crypto-onchain', `—<span class="text-slate-600 mx-1.5 text-xl">/</span>—`);
        setBadgeStyle(document.getElementById('kpi-crypto-onchain-badge'), 'slate', '데이터 대기');
        setText('kpi-crypto-onchain-sub', 'BTC MVRV · Mayer Multiple · ETH/BTC 및 반감기 경과일');
    }
}

// ==========================================
// 3. Main Interactive Chart (5 Views + Sub-Toggles)
// ==========================================
export function renderCryptoMainChart() {
    syncSubbarsUI();
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('cryptoMainChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (cryptoMainChartInstance) {
        cryptoMainChartInstance.destroy();
        cryptoMainChartInstance = null;
    }

    const titleEl = document.getElementById('cryptoChartTitle');
    const subEl = document.getElementById('cryptoChartSubtitle');
    const emptyEl = document.getElementById('cryptoMainEmptyState');

    let labels = [];
    let rawKeys = [];
    let datasets = [];
    let scales = {};

    if (cryptoView === 'dominance') {
        if (cryptoDomMode === 'cumulative') {
            if (titleEl) titleEl.textContent = '글로벌 전체 시총 도미넌스 누적 추이 (BTC.D · ETH.D · 스테이블)';
            if (subEl) subEl.textContent = 'CMC/CoinGecko 전체 시총 기준 일별 자동 누적 도미넌스(%) · BTC+ETH 합산 및 스테이블코인 비중';

            const dh = cryptoStore.dominance_history || [];
            if (dh.length > 0) {
                rawKeys = dh.map(d => d.date);
                labels = rawKeys.map(k => formatAxisLabel(k));
                const ptR = dh.length > 45 ? 0 : 3;
                datasets = [
                    {
                        type: 'line', label: 'BTC+ETH 합산 (%)', data: dh.map(d => d.btc_eth_d),
                        borderColor: '#38bdf8', borderWidth: 2.2, borderDash: [4, 3], fill: false, tension: 0.2, pointRadius: ptR
                    },
                    {
                        type: 'line', label: 'BTC.D (%)', data: dh.map(d => d.btc_d),
                        borderColor: '#f59e0b', backgroundColor: 'rgba(245, 158, 11, 0.14)', borderWidth: 2.3, fill: true, tension: 0.2, pointRadius: ptR
                    },
                    {
                        type: 'line', label: 'ETH.D (%)', data: dh.map(d => d.eth_d),
                        borderColor: '#818cf8', borderWidth: 2, fill: false, tension: 0.2, pointRadius: ptR
                    },
                    {
                        type: 'line', label: '스테이블코인 비중 (%)', data: dh.map(d => d.stable_d),
                        borderColor: '#34d399', borderWidth: 1.9, fill: false, tension: 0.2, pointRadius: ptR, spanGaps: true
                    }
                ];
                scales = {
                    x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                    y: {
                        min: 0, max: 100,
                        title: { display: true, text: '도미넌스 (%)', color: '#f59e0b', font: { size: 11 } },
                        grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                        ticks: { color: '#94a3b8', callback: v => `${v}%` }
                    }
                };
            }
        } else {
            if (titleEl) titleEl.textContent = 'BTC · ETH · 스테이블코인 장기 상대 시총 비중 (2015~현재, 100% 누적)';
            if (subEl) subEl.textContent = 'Coin Metrics(BTC/ETH 시총) + DefiLlama(USD 스테이블) 결합 — 무료 API 한계를 보완한 10년+ 장기 구조 변화';

            const sh = cryptoStore.btc_eth_share_history || [];
            const allYms = sh.map(r => r.date.slice(0, 7));
            rawKeys = sliceYmAxis(allYms, cryptoTimeframe);
            if (rawKeys.length > 0) {
                const byYm = new Map(sh.map(r => [r.date.slice(0, 7), r]));
                labels = rawKeys.map(k => formatAxisLabel(k));
                datasets = [
                    {
                        type: 'line', label: 'BTC 비중 (%)', data: rawKeys.map(k => byYm.get(k)?.btc_pct ?? null),
                        borderColor: '#f59e0b', backgroundColor: 'rgba(245, 158, 11, 0.55)', borderWidth: 1.5, fill: true, pointRadius: 0, stack: 'dom'
                    },
                    {
                        type: 'line', label: 'ETH 비중 (%)', data: rawKeys.map(k => byYm.get(k)?.eth_pct ?? null),
                        borderColor: '#6366f1', backgroundColor: 'rgba(99, 102, 241, 0.55)', borderWidth: 1.5, fill: true, pointRadius: 0, stack: 'dom'
                    },
                    {
                        type: 'line', label: '스테이블코인 비중 (%)', data: rawKeys.map(k => byYm.get(k)?.stable_pct ?? null),
                        borderColor: '#10b981', backgroundColor: 'rgba(16, 185, 129, 0.55)', borderWidth: 1.5, fill: true, pointRadius: 0, stack: 'dom'
                    }
                ];
                scales = {
                    x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                    y: {
                        stacked: true, min: 0, max: 100,
                        title: { display: true, text: '상대 시총 비중 (%)', color: '#cbd5e1', font: { size: 11 } },
                        grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                        ticks: { color: '#94a3b8', callback: v => `${v}%` }
                    }
                };
            }
        }
    } else if (cryptoView === 'tvl') {
        const isShare = cryptoTvlMode === 'share';
        if (titleEl) {
            titleEl.textContent = isShare
                ? '주요 블록체인별 DeFi TVL 점유율 (100% 누적 비중)'
                : '주요 블록체인별 DeFi TVL 규모 ($B 누적)';
        }
        if (subEl) {
            subEl.textContent = 'DefiLlama 무료 API · Ethereum · Solana · Tron · BSC · Base · Arbitrum · Bitcoin · 기타 체인 비중/규모 추이';
        }

        const src = isShare ? cryptoStore.chain_tvl_share_history : cryptoStore.chain_tvl_amount_history;
        const allYms = (src || []).map(r => r.date.slice(0, 7));
        rawKeys = sliceYmAxis(allYms, cryptoTimeframe);
        if (rawKeys.length > 0) {
            const byYm = new Map(src.map(r => [r.date.slice(0, 7), r]));
            labels = rawKeys.map(k => formatAxisLabel(k));
            datasets = CHAIN_LIST.map(ch => ({
                type: 'line',
                label: isShare ? `${ch} (%)` : `${ch} ($B)`,
                data: rawKeys.map(k => byYm.get(k)?.[ch] ?? 0),
                borderColor: CHAIN_COLORS[ch],
                backgroundColor: `${CHAIN_COLORS[ch]}99`,
                borderWidth: 1.2,
                fill: true,
                pointRadius: 0,
                tension: 0.15,
                stack: 'tvl'
            }));
            scales = {
                x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                y: {
                    stacked: true,
                    ...(isShare ? { min: 0, max: 100 } : {}),
                    title: { display: true, text: isShare ? '체인 TVL 점유율 (%)' : '체인 TVL ($B)', color: '#cbd5e1', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => (isShare ? `${v}%` : `$${v}B`) }
                }
            };
        }
    } else if (cryptoView === 'flows') {
        const hasFarside = ((cryptoStore.etf_flow_history?.btc?.length || 0) + (cryptoStore.etf_flow_history?.eth?.length || 0)) > 0;
        if (cryptoFlowsShowFarside && hasFarside) {
            if (titleEl) titleEl.textContent = '미국 현물 ETF 일별 순유입 (Farside Investors, US$M)';
            if (subEl) subEl.textContent = 'BTC · ETH 현물 ETF 일별 순유입/순유출(US$M) 누적 데이터';

            const btcF = cryptoStore.etf_flow_history.btc || [];
            const ethF = cryptoStore.etf_flow_history.eth || [];
            const dts = Array.from(new Set([...btcF.map(x => x.date), ...ethF.map(x => x.date)])).sort();
            rawKeys = dts.slice(-90);
            if (rawKeys.length > 0) {
                const bMap = new Map(btcF.map(x => [x.date, x.value]));
                const eMap = new Map(ethF.map(x => [x.date, x.value]));
                labels = rawKeys.map(k => formatAxisLabel(k));
                datasets = [
                    {
                        type: 'bar', label: 'BTC ETF 일별 순유입 ($M)',
                        data: rawKeys.map(k => bMap.get(k) ?? null),
                        backgroundColor: rawKeys.map(k => ((bMap.get(k) ?? 0) >= 0 ? 'rgba(52, 211, 153, 0.72)' : 'rgba(244, 63, 94, 0.72)')),
                        borderRadius: 3
                    },
                    {
                        type: 'bar', label: 'ETH ETF 일별 순유입 ($M)',
                        data: rawKeys.map(k => eMap.get(k) ?? null),
                        backgroundColor: 'rgba(129, 140, 248, 0.72)',
                        borderRadius: 3
                    }
                ];
                scales = {
                    x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                    y: {
                        title: { display: true, text: '순유입 (US$M)', color: '#34d399', font: { size: 11 } },
                        grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                        ticks: { color: '#94a3b8', callback: v => `$${v}M` }
                    }
                };
            }
        } else {
            if (titleEl) titleEl.textContent = '미국 현물 ETF 월간 달러 거래대금 vs 스테이블코인 시총(온체인 M2)';
            if (subEl) subEl.textContent = '좌축 막대: IBIT·FBTC·GBTC·BITB·ARKB(BTC) & ETHA·ETHE(ETH) 월간 거래대금($B) · 우축 선: 스테이블코인 총시총($B)';

            const bEtf = cryptoStore.btc_etf_monthly_dollar_vol;
            const eEtf = cryptoStore.eth_etf_monthly_dollar_vol;
            const stab = cryptoStore.stable_mcap_history;
            rawKeys = sliceYmAxis(buildUnionKeys([bEtf, eEtf, stab]), cryptoTimeframe);
            if (rawKeys.length > 0) {
                labels = rawKeys.map(k => formatAxisLabel(k));
                const ptR = rawKeys.length > 45 ? 0 : 2.5;
                if (bEtf.length > 0) {
                    datasets.push({
                        type: 'bar', label: 'BTC 현물 ETF 월거래대금 ($B)',
                        data: mapSeriesOntoAxis(rawKeys, bEtf),
                        backgroundColor: 'rgba(245, 158, 11, 0.55)', borderRadius: 4, yAxisID: 'y', order: 2
                    });
                }
                if (eEtf.length > 0) {
                    datasets.push({
                        type: 'bar', label: 'ETH 현물 ETF 월거래대금 ($B)',
                        data: mapSeriesOntoAxis(rawKeys, eEtf),
                        backgroundColor: 'rgba(129, 140, 248, 0.6)', borderRadius: 4, yAxisID: 'y', order: 3
                    });
                }
                if (stab.length > 0) {
                    datasets.push({
                        type: 'line', label: '스테이블코인 총시총 ($B, 우축)',
                        data: mapSeriesOntoAxis(rawKeys, stab),
                        borderColor: '#34d399', borderWidth: 2.4, fill: false, tension: 0.2, pointRadius: ptR, spanGaps: true, yAxisID: 'y1', order: 1
                    });
                }
                scales = {
                    x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                    y: {
                        type: 'linear', position: 'left',
                        title: { display: true, text: 'ETF 월 거래대금 ($B)', color: '#f59e0b', font: { size: 11 } },
                        grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                        ticks: { color: '#94a3b8', callback: v => `$${v}B` }
                    },
                    y1: {
                        type: 'linear', position: 'right',
                        title: { display: true, text: '스테이블코인 시총 ($B)', color: '#34d399', font: { size: 11 } },
                        grid: { drawOnChartArea: false }, border: { display: false },
                        ticks: { color: '#34d399', callback: v => `$${v}B` }
                    }
                };
            }
        }
    } else if (cryptoView === 'indices') {
        if (cryptoIndexSub === 'fng') {
            if (titleEl) titleEl.textContent = '암호화폐 공포 · 탐욕 지수 (Fear & Greed Index)';
            if (subEl) subEl.textContent = 'Alternative.me 2018~현재 · 20 이하 극단 공포(역발상 매수 구간) / 80 이상 극단 탐욕(과열 경계)';
            const fngM = normalizeMonthlyLast(cryptoStore.indices?.fng_monthly);
            rawKeys = sliceYmAxis(buildUnionKeys([fngM]), cryptoTimeframe);
            if (rawKeys.length > 0) {
                labels = rawKeys.map(k => formatAxisLabel(k));
                const ptR = rawKeys.length > 48 ? 0 : 2.5;
                datasets = [
                    {
                        type: 'line', label: '공포·탐욕 지수', data: mapSeriesOntoAxis(rawKeys, fngM),
                        borderColor: '#38bdf8', backgroundColor: 'rgba(56, 189, 248, 0.14)', borderWidth: 2.3, fill: true, tension: 0.2, pointRadius: ptR
                    },
                    { type: 'line', label: '극단 탐욕 (80)', data: rawKeys.map(() => 80), borderColor: '#f43f5e', borderWidth: 1.4, borderDash: [6, 6], pointRadius: 0, fill: false },
                    { type: 'line', label: '극단 공포 (20)', data: rawKeys.map(() => 20), borderColor: '#34d399', borderWidth: 1.4, borderDash: [6, 6], pointRadius: 0, fill: false }
                ];
                scales = {
                    x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                    y: {
                        min: 0, max: 100,
                        title: { display: true, text: 'Fear & Greed (0~100)', color: '#38bdf8', font: { size: 11 } },
                        grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                        ticks: { color: '#94a3b8' }
                    }
                };
            }
        } else if (cryptoIndexSub === 'alt') {
            if (titleEl) titleEl.textContent = '알트코인 시즌 지수 (30일 · 90일 · 365일)';
            if (subEl) subEl.textContent = 'BlockchainCenter · 25 이하 비트코인 시즌 / 75 이상 알트코인 시즌';
            const altM = cryptoStore.indices?.altcoin_season_monthly || [];
            rawKeys = sliceYmAxis(altM.map(r => r.date.slice(0, 7)), cryptoTimeframe);
            if (rawKeys.length > 0) {
                const byYm = new Map(altM.map(r => [r.date.slice(0, 7), r]));
                labels = rawKeys.map(k => formatAxisLabel(k));
                const ptR = rawKeys.length > 48 ? 0 : 2;
                datasets = [
                    { type: 'line', label: '알트시즌 90일 (기준)', data: rawKeys.map(k => byYm.get(k)?.s90 ?? null), borderColor: '#f59e0b', borderWidth: 2.4, fill: false, tension: 0.2, pointRadius: ptR, spanGaps: true },
                    { type: 'line', label: '알트시즌 30일', data: rawKeys.map(k => byYm.get(k)?.s30 ?? null), borderColor: '#38bdf8', borderWidth: 1.7, fill: false, tension: 0.2, pointRadius: 0, spanGaps: true },
                    { type: 'line', label: '알트시즌 365일', data: rawKeys.map(k => byYm.get(k)?.s365 ?? null), borderColor: '#818cf8', borderWidth: 1.7, borderDash: [4, 3], fill: false, tension: 0.2, pointRadius: 0, spanGaps: true },
                    { type: 'line', label: '알트 시즌 (75)', data: rawKeys.map(() => 75), borderColor: '#f43f5e', borderWidth: 1.3, borderDash: [6, 6], pointRadius: 0, fill: false },
                    { type: 'line', label: '비트코인 시즌 (25)', data: rawKeys.map(() => 25), borderColor: '#34d399', borderWidth: 1.3, borderDash: [6, 6], pointRadius: 0, fill: false }
                ];
                scales = {
                    x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                    y: {
                        min: 0, max: 100,
                        title: { display: true, text: 'Altcoin Season (0~100)', color: '#f59e0b', font: { size: 11 } },
                        grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                        ticks: { color: '#94a3b8' }
                    }
                };
            }
        } else if (cryptoIndexSub === 'cmc') {
            if (titleEl) titleEl.textContent = 'CMC 20 · CMC 100 대표 크립토 시장 지수';
            if (subEl) subEl.textContent = 'CoinMarketCap Keyless 대표 지수 추이 (공유 IP 레이트리밋 시 이전 데이터 유지)';
            const c20 = normalizeMonthlyLast(cryptoStore.indices?.cmc20_monthly);
            const c100 = normalizeMonthlyLast(cryptoStore.indices?.cmc100_monthly);
            rawKeys = sliceYmAxis(buildUnionKeys([c20, c100]), cryptoTimeframe);
            if (rawKeys.length > 0) {
                labels = rawKeys.map(k => formatAxisLabel(k));
                const ptR = rawKeys.length > 48 ? 0 : 2.5;
                if (c20.length > 0) {
                    datasets.push({ type: 'line', label: 'CMC 20 Index', data: mapSeriesOntoAxis(rawKeys, c20), borderColor: '#38bdf8', borderWidth: 2.3, fill: false, tension: 0.2, pointRadius: ptR, spanGaps: true });
                }
                if (c100.length > 0) {
                    datasets.push({ type: 'line', label: 'CMC 100 Index', data: mapSeriesOntoAxis(rawKeys, c100), borderColor: '#f59e0b', borderWidth: 2.2, fill: false, tension: 0.2, pointRadius: ptR, spanGaps: true });
                }
                scales = {
                    x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                    y: {
                        title: { display: true, text: 'Index Level', color: '#38bdf8', font: { size: 11 } },
                        grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                        ticks: { color: '#94a3b8' }
                    }
                };
            }
        } else {
            // onchain: BTC MVRV · Mayer Multiple · 200W MA vs Price
            if (titleEl) titleEl.textContent = 'BTC 온체인 밸류에이션 (MVRV · Mayer Multiple · 200주선 배수)';
            if (subEl) subEl.textContent = '좌축: BTC MVRV & Mayer Multiple(배) · 우축: BTC 가격 vs 200주 이동평균선 ($)';
            const mvrv = cryptoStore.btc_mvrv;
            const mayer = cryptoStore.btc_mayer_multiple;
            const btc = cryptoStore.btc_price;
            const ma200w = cryptoStore.btc_200w_ma;
            rawKeys = sliceYmAxis(buildUnionKeys([mvrv, mayer, btc, ma200w]), cryptoTimeframe);
            if (rawKeys.length > 0) {
                labels = rawKeys.map(k => formatAxisLabel(k));
                const ptR = rawKeys.length > 48 ? 0 : 2;
                if (mvrv.length > 0) {
                    datasets.push({ type: 'line', label: 'BTC MVRV (배)', data: mapSeriesOntoAxis(rawKeys, mvrv), borderColor: '#f43f5e', borderWidth: 2.2, fill: false, tension: 0.2, pointRadius: ptR, spanGaps: true, yAxisID: 'y' });
                }
                if (mayer.length > 0) {
                    datasets.push({ type: 'line', label: 'Mayer Multiple (배)', data: mapSeriesOntoAxis(rawKeys, mayer), borderColor: '#f59e0b', borderWidth: 2, fill: false, tension: 0.2, pointRadius: ptR, spanGaps: true, yAxisID: 'y' });
                }
                if (btc.length > 0) {
                    datasets.push({ type: 'line', label: 'BTC 가격 ($, 우축)', data: mapSeriesOntoAxis(rawKeys, btc), borderColor: '#38bdf8', borderWidth: 1.8, fill: false, tension: 0.2, pointRadius: 0, spanGaps: true, yAxisID: 'y1' });
                }
                if (ma200w.length > 0) {
                    datasets.push({ type: 'line', label: '200주 이동평균선 ($, 우축)', data: mapSeriesOntoAxis(rawKeys, ma200w), borderColor: '#34d399', borderWidth: 2, borderDash: [5, 4], fill: false, tension: 0.2, pointRadius: 0, spanGaps: true, yAxisID: 'y1' });
                }
                scales = {
                    x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                    y: {
                        type: 'linear', position: 'left',
                        title: { display: true, text: 'MVRV · Mayer (배)', color: '#f43f5e', font: { size: 11 } },
                        grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                        ticks: { color: '#94a3b8', callback: v => `${Number(v).toFixed(1)}x` }
                    },
                    y1: {
                        type: 'logarithmic', position: 'right',
                        title: { display: true, text: 'BTC · 200W MA ($, 로그)', color: '#38bdf8', font: { size: 11 } },
                        grid: { drawOnChartArea: false }, border: { display: false },
                        ticks: { color: '#38bdf8', callback: v => `$${Number(v).toLocaleString('en-US')}` }
                    }
                };
            }
        }
    } else {
        // View 5: BTC vs Macro (with Log Scale toggle & Real Yield Invert)
        const macroMeta = {
            m2: { label: '미국 M2 통화량 ($T)', unit: '$T', color: '#34d399', series: cryptoStore.macro_m2 },
            netliq: { label: '연준 순유동성 ($T)', unit: '$T', color: '#38bdf8', series: cryptoStore.macro_netliq },
            real10: { label: cryptoMacroInvert ? '10Y TIPS 실질금리 (%, 역축)' : '10Y TIPS 실질금리 (%)', unit: '%', color: '#f43f5e', series: cryptoStore.macro_real10 },
            ndx: { label: '나스닥-100 (NASDAQ100)', unit: 'pt', color: '#818cf8', series: cryptoStore.macro_ndx }
        }[cryptoMacroOverlay];

        if (titleEl) titleEl.textContent = `비트코인 (BTC) vs ${macroMeta.label}`;
        if (subEl) subEl.textContent = `좌축: BTC 가격(${cryptoLogScale ? '로그 스케일' : '선형 스케일'}) · 우축: 기존 MacroPulse 공식 시계열 재사용`;

        const btc = cryptoStore.btc_price;
        rawKeys = sliceYmAxis(buildUnionKeys([btc]), cryptoTimeframe);
        if (rawKeys.length > 0 && btc.length > 0) {
            labels = rawKeys.map(k => formatAxisLabel(k));
            const ptR = rawKeys.length > 48 ? 0 : 2.5;
            datasets.push({
                type: 'line',
                label: 'BTC 가격 (USD)',
                data: mapSeriesOntoAxis(rawKeys, btc),
                borderColor: '#f59e0b',
                backgroundColor: 'rgba(245, 158, 11, 0.12)',
                borderWidth: 2.4,
                fill: !cryptoLogScale,
                tension: 0.2,
                pointRadius: ptR,
                spanGaps: true,
                yAxisID: 'y'
            });
            const mVals = mapSeriesOntoAxis(rawKeys, macroMeta.series);
            if (mVals.some(v => v !== null)) {
                datasets.push({
                    type: 'line',
                    label: macroMeta.label,
                    data: mVals,
                    borderColor: macroMeta.color,
                    borderWidth: 2.1,
                    fill: false,
                    tension: 0.2,
                    pointRadius: ptR,
                    spanGaps: true,
                    yAxisID: 'y1'
                });
            }
            scales = {
                x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 12 } },
                y: {
                    type: cryptoLogScale ? 'logarithmic' : 'linear',
                    position: 'left',
                    title: { display: true, text: cryptoLogScale ? 'BTC 가격 ($, 로그)' : 'BTC 가격 ($)', color: '#f59e0b', font: { size: 11 } },
                    grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                    ticks: { color: '#94a3b8', callback: v => `$${Number(v).toLocaleString('en-US')}` }
                },
                y1: {
                    type: 'linear',
                    position: 'right',
                    reverse: cryptoMacroOverlay === 'real10' && cryptoMacroInvert,
                    title: { display: true, text: macroMeta.label, color: macroMeta.color, font: { size: 11 } },
                    grid: { drawOnChartArea: false }, border: { display: false },
                    ticks: {
                        color: macroMeta.color,
                        callback: v => {
                            if (macroMeta.unit === '$T') return `$${Number(v).toFixed(1)}T`;
                            if (macroMeta.unit === '%') return `${Number(v).toFixed(1)}%`;
                            return Number(v).toLocaleString('en-US');
                        }
                    }
                }
            };
        }
    }

    const hasMain = datasets.length > 0 && rawKeys.length > 0;
    if (emptyEl) emptyEl.classList.toggle('hidden', hasMain);
    if (!hasMain) return;

    cryptoMainChartInstance = new Chart(ctx, {
        data: { labels, datasets },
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
                    borderColor: 'rgba(96, 165, 250, 0.35)', borderWidth: 1, padding: 11, cornerRadius: 9,
                    callbacks: {
                        title: items => formatTooltipTitle(rawKeys[items[0]?.dataIndex ?? 0] || ''),
                        label: c => {
                            if (c.parsed.y === null || c.parsed.y === undefined) return null;
                            const lbl = c.dataset.label || '';
                            const v = c.parsed.y;
                            if (lbl.includes('USD') || lbl.includes('($,')) return ` ${lbl}: $${Math.round(v).toLocaleString('en-US')}`;
                            if (lbl.includes('$B')) return ` ${lbl}: $${v.toFixed(2)}B`;
                            if (lbl.includes('$M')) return ` ${lbl}: $${v.toFixed(1)}M`;
                            if (lbl.includes('$T')) return ` ${lbl}: $${v.toFixed(2)}T`;
                            if (lbl.includes('%')) return ` ${lbl}: ${v.toFixed(2)}%`;
                            if (lbl.includes('배')) return ` ${lbl}: ${v.toFixed(2)}x`;
                            return ` ${lbl}: ${v.toLocaleString('en-US')}`;
                        }
                    }
                }
            },
            scales
        }
    });
}

// ==========================================
// 4. Bottom Left: Crypto vs Other Assets Comparison
// ==========================================
export function renderCryptoAssetsChart() {
    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('cryptoAssetsChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (cryptoAssetsChartInstance) {
        cryptoAssetsChartInstance.destroy();
        cryptoAssetsChartInstance = null;
    }

    const emptyEl = document.getElementById('cryptoAssetsEmptyState');

    if (cryptoAssetCompMode === 'scale') {
        const snap = cryptoStore.asset_comparison_snapshot;
        const rows = [];
        if (snap) {
            if (snap.btc_t) rows.push({ label: '비트코인 (BTC)', val: snap.btc_t, color: 'rgba(245, 158, 11, 0.85)' });
            if (snap.total_crypto_t) rows.push({ label: '전체 크립토', val: snap.total_crypto_t, color: 'rgba(129, 140, 248, 0.85)' });
            if (snap.us_m2_t) rows.push({ label: '미국 M2 통화량', val: snap.us_m2_t, color: 'rgba(52, 211, 153, 0.8)' });
            if (snap.gold_t) rows.push({ label: '금 (WGC 22.4만톤)', val: snap.gold_t, color: 'rgba(250, 204, 21, 0.8)' });
            if (snap.us_equities_t) rows.push({ label: '미국 상장주식 (Z.1)', val: snap.us_equities_t, color: 'rgba(56, 189, 248, 0.8)' });
            if (snap.global_equities_t) rows.push({ label: '글로벌 주식 (SIFMA)', val: snap.global_equities_t, color: 'rgba(99, 102, 241, 0.65)' });
            if (snap.global_bonds_t) rows.push({ label: '글로벌 채권 (SIFMA)', val: snap.global_bonds_t, color: 'rgba(148, 163, 184, 0.65)' });
        }
        const has = rows.length > 0;
        if (emptyEl) emptyEl.classList.toggle('hidden', has);
        if (!has) return;

        cryptoAssetsChartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: rows.map(r => r.label),
                datasets: [{
                    label: '시총 규모 ($T, 로그)',
                    data: rows.map(r => r.val),
                    backgroundColor: rows.map(r => r.color),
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
                        callbacks: { label: c => ` 규모: $${Number(c.parsed.x).toFixed(2)}T` }
                    }
                },
                scales: {
                    x: {
                        type: 'logarithmic',
                        min: 0.5,
                        grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false },
                        ticks: { color: '#94a3b8', font: { size: 10 }, callback: v => `$${v}T` }
                    },
                    y: {
                        grid: { display: false }, border: { color: 'rgba(148,163,184,0.15)' },
                        ticks: { color: '#e2e8f0', font: { size: 11, weight: '500' } }
                    }
                }
            }
        });
    } else {
        const hist = cryptoStore.crypto_vs_assets_history || [];
        const rawKeys = sliceYmAxis(hist.map(r => r.date.slice(0, 7)), cryptoTimeframe);
        const has = rawKeys.length > 0;
        if (emptyEl) emptyEl.classList.toggle('hidden', has);
        if (!has) return;

        const byYm = new Map(hist.map(r => [r.date.slice(0, 7), r]));
        cryptoAssetsChartInstance = new Chart(ctx, {
            type: 'line',
            data: {
                labels: rawKeys.map(k => formatAxisLabel(k)),
                datasets: [
                    { label: 'BTC / 금 시총 (%)', data: rawKeys.map(k => byYm.get(k)?.btc_pct_of_gold ?? null), borderColor: '#f59e0b', borderWidth: 2.2, fill: false, tension: 0.2, pointRadius: 0, spanGaps: true },
                    { label: 'BTC / 미국 M2 (%)', data: rawKeys.map(k => byYm.get(k)?.btc_pct_of_m2 ?? null), borderColor: '#34d399', borderWidth: 2, fill: false, tension: 0.2, pointRadius: 0, spanGaps: true },
                    { label: '크립토 / 금 시총 (%)', data: rawKeys.map(k => byYm.get(k)?.crypto_pct_of_gold ?? null), borderColor: '#818cf8', borderWidth: 2, borderDash: [4, 3], fill: false, tension: 0.2, pointRadius: 0, spanGaps: true }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: {
                    legend: { position: 'top', align: 'end', labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 7, boxHeight: 7, padding: 8, color: '#cbd5e1', font: { size: 10 } } },
                    tooltip: {
                        backgroundColor: 'rgba(15, 23, 42, 0.96)', titleColor: '#f8fafc', bodyColor: '#e2e8f0',
                        borderColor: 'rgba(96, 165, 250, 0.35)', borderWidth: 1, padding: 10, cornerRadius: 8,
                        callbacks: {
                            title: items => formatTooltipTitle(rawKeys[items[0]?.dataIndex ?? 0] || ''),
                            label: c => (c.parsed.y !== null ? ` ${c.dataset.label}: ${c.parsed.y.toFixed(2)}%` : null)
                        }
                    }
                },
                scales: {
                    x: { grid: { display: false }, border: { color: 'rgba(148,163,184,0.12)' }, ticks: { color: '#94a3b8', maxTicksLimit: 8 } },
                    y: { grid: { color: 'rgba(148,163,184,0.08)' }, border: { display: false }, ticks: { color: '#94a3b8', callback: v => `${v}%` } }
                }
            }
        });
    }
}

// ==========================================
// 5. Bottom Center: Chain TVL Donut + Stablecoin Share Bar
// ==========================================
export function renderCryptoChainDonut() {
    // Stablecoin segmented share bar (USDT / USDC / Others)
    const barEl = document.getElementById('cryptoStableShareBar');
    const legendEl = document.getElementById('cryptoStableShareLegend');
    if (barEl && legendEl) {
        const bd = cryptoStore.stable_breakdown || [];
        if (bd.length > 0) {
            const usdt = bd.find(b => b.symbol.toUpperCase() === 'USDT')?.share_pct || 0;
            const usdc = bd.find(b => b.symbol.toUpperCase() === 'USDC')?.share_pct || 0;
            const rest = Math.max(0, Number((100 - usdt - usdc).toFixed(1)));
            barEl.innerHTML = `
                <div style="width:${usdt}%" class="h-full bg-emerald-400" title="USDT ${usdt.toFixed(1)}%"></div>
                <div style="width:${usdc}%" class="h-full bg-sky-400" title="USDC ${usdc.toFixed(1)}%"></div>
                <div style="width:${rest}%" class="h-full bg-slate-600" title="기타 ${rest.toFixed(1)}%"></div>
            `;
            legendEl.innerHTML = `
                <span class="text-emerald-400">USDT ${usdt.toFixed(1)}%</span>
                <span class="text-sky-300">USDC ${usdc.toFixed(1)}%</span>
                <span class="text-slate-400">기타 ${rest.toFixed(1)}%</span>
            `;
        } else {
            barEl.innerHTML = `<div class="w-full h-full bg-slate-800"></div>`;
            legendEl.innerHTML = `<span class="text-slate-500">스테이블코인 비중 대기 중</span>`;
        }
    }

    if (typeof Chart === 'undefined') return;
    const canvas = document.getElementById('cryptoChainDonut');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (cryptoChainDonutInstance) {
        cryptoChainDonutInstance.destroy();
        cryptoChainDonutInstance = null;
    }

    const snap = cryptoStore.chain_tvl_snapshot || [];
    const emptyEl = document.getElementById('cryptoDonutEmptyState');
    if (emptyEl) emptyEl.classList.toggle('hidden', snap.length > 0);
    if (snap.length === 0) return;

    const palette = ['#6366f1', '#14b8a6', '#f43f5e', '#f59e0b', '#38bdf8', '#3b82f6', '#f97316', '#a855f7', '#22c55e', '#ec4899', '#64748b'];
    const topSlice = snap.slice(0, 7);
    const othersVal = snap.slice(7).reduce((a, b) => a + (b.tvl_b || 0), 0);
    const othersPct = snap.slice(7).reduce((a, b) => a + (b.share_pct || 0), 0);
    const items = [...topSlice];
    if (othersVal > 0 && !items.some(x => x.name === 'Others')) {
        items.push({ name: 'Others', tvl_b: Number(othersVal.toFixed(2)), share_pct: Number(othersPct.toFixed(2)) });
    }

    cryptoChainDonutInstance = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: items.map(x => x.name),
            datasets: [{
                data: items.map(x => x.share_pct),
                backgroundColor: items.map((x, idx) => CHAIN_COLORS[x.name] || palette[idx % palette.length]),
                borderColor: '#0f172a',
                borderWidth: 2
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '62%',
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 7, boxHeight: 7, padding: 8, color: '#cbd5e1', font: { size: 10 } }
                },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.96)', titleColor: '#f8fafc', bodyColor: '#e2e8f0',
                    borderColor: 'rgba(96, 165, 250, 0.35)', borderWidth: 1, padding: 9, cornerRadius: 8,
                    callbacks: {
                        label: c => {
                            const it = items[c.dataIndex];
                            return ` ${it.name}: ${it.share_pct.toFixed(1)}% ($${it.tvl_b.toFixed(1)}B)`;
                        }
                    }
                }
            }
        }
    });
}

export function renderCryptoCharts() {
    renderCryptoMainChart();
    renderCryptoAssetsChart();
    renderCryptoChainDonut();
    if (cryptoMainChartInstance) cryptoMainChartInstance.resize();
    if (cryptoAssetsChartInstance) cryptoAssetsChartInstance.resize();
    if (cryptoChainDonutInstance) cryptoChainDonutInstance.resize();
}

// ==========================================
// 6. Time-Series Data Table (10 Columns)
// ==========================================
export function populateCryptoTable() {
    const tbody = document.getElementById('cryptoTableBody');
    const titleEl = document.getElementById('cryptoTableTitle');
    if (!tbody) return;
    tbody.innerHTML = '';

    const isAnnual = cryptoTimeframe === 'all';
    const fngM = normalizeMonthlyLast(cryptoStore.indices?.fng_monthly);
    const altM = (cryptoStore.indices?.altcoin_season_monthly || []).map(r => ({
        date: r.date,
        ym: String(r.date).slice(0, 7),
        value: r.s90
    }));
    const btcGoldM = (cryptoStore.crypto_vs_assets_history || [])
        .filter(r => r.btc_pct_of_gold !== null && r.btc_pct_of_gold !== undefined)
        .map(r => ({ date: r.date, ym: String(r.date).slice(0, 7), value: r.btc_pct_of_gold }));

    const union = buildUnionKeys([
        cryptoStore.btc_price,
        cryptoStore.eth_price,
        cryptoStore.stable_mcap_history,
        cryptoStore.tvl_total_history,
        fngM,
        altM
    ], isAnnual);

    const keys = isAnnual ? union : sliceYmAxis(union, cryptoTimeframe);

    if (titleEl) {
        if (keys.length === 0) {
            titleEl.textContent = '암호화폐 · 온체인 시계열 상세 데이터 테이블';
        } else if (isAnnual) {
            titleEl.textContent = `암호화폐 · 온체인 연도별 상세 데이터 테이블 (${keys[0]}년 ~ ${keys[keys.length - 1]}년)`;
        } else {
            titleEl.textContent = `암호화폐 · 온체인 월별 상세 데이터 테이블 (${keys.length}개월)`;
        }
    }

    if (keys.length === 0) {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td colspan="10" class="py-8 px-4 text-center text-xs sm:text-sm text-slate-400">
                암호화폐 시계열 데이터가 아직 없습니다. GitHub Actions 실행 후 자동으로 채워집니다.
            </td>
        `;
        tbody.appendChild(tr);
        return;
    }

    const mk = s => (isAnnual ? toAnnualMap(s) : toYmMap(s));
    const mBtc = mk(cryptoStore.btc_price);
    const mEth = mk(cryptoStore.eth_price);
    const mEb = mk(cryptoStore.eth_btc_ratio);
    const mMvrv = mk(cryptoStore.btc_mvrv);
    const mStab = mk(cryptoStore.stable_mcap_history);
    const mTvl = mk(cryptoStore.tvl_total_history);
    const mFng = mk(fngM);
    const mAlt = mk(altM);
    const mBg = mk(btcGoldM);

    const fmtInt = (v, prefix = '') => (v !== undefined && v !== null ? `${prefix}${Math.round(v).toLocaleString('en-US')}` : '—');
    const fmt = (v, digits = 2, prefix = '', suffix = '') => (v !== undefined && v !== null ? `${prefix}${Number(v).toFixed(digits)}${suffix}` : '—');

    for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i];
        const isLatest = i === keys.length - 1;
        const btc = mBtc.get(k);
        const eth = mEth.get(k);
        const eb = mEb.get(k);
        const mvrv = mMvrv.get(k);
        const stab = mStab.get(k);
        const tvl = mTvl.get(k);
        const fng = mFng.get(k);
        const alt = mAlt.get(k);
        const bg = mBg.get(k);

        const tr = document.createElement('tr');
        tr.className = isLatest
            ? 'bg-blue-500/10 hover:bg-blue-500/15 transition-colors'
            : 'hover:bg-slate-800/40 transition-colors';
        tr.innerHTML = `
            <td class="py-2.5 px-4 font-medium text-slate-200">
                ${isAnnual ? `${k}년` : k.replace('-', '.')}
                ${isLatest ? '<span class="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-sky-300 font-semibold">최신</span>' : ''}
            </td>
            <td class="py-2.5 px-4 text-right font-semibold text-amber-300">${fmtInt(btc, '$')}</td>
            <td class="py-2.5 px-4 text-right text-indigo-300">${fmtInt(eth, '$')}</td>
            <td class="py-2.5 px-4 text-right text-slate-300 font-mono">${fmt(eb, 4)}</td>
            <td class="py-2.5 px-4 text-right font-medium ${mvrv !== undefined && mvrv >= 3 ? 'text-rose-400' : (mvrv !== undefined && mvrv <= 1.1 ? 'text-emerald-400' : 'text-sky-300')}">${fmt(mvrv, 2)}</td>
            <td class="py-2.5 px-4 text-right text-emerald-400">${fmt(stab, 1, '$', 'B')}</td>
            <td class="py-2.5 px-4 text-right text-sky-300">${fmt(tvl, 1, '$', 'B')}</td>
            <td class="py-2.5 px-4 text-right font-medium ${fng !== undefined && fng <= 25 ? 'text-rose-400' : (fng !== undefined && fng >= 75 ? 'text-amber-300' : 'text-slate-200')}">${fmtInt(fng)}</td>
            <td class="py-2.5 px-4 text-right ${alt !== undefined && alt >= 75 ? 'text-amber-300 font-medium' : 'text-slate-300'}">${fmtInt(alt)}</td>
            <td class="py-2.5 px-4 text-right text-amber-200">${fmt(bg, 2, '', '%')}</td>
        `;
        tbody.appendChild(tr);
    }
}

// ==========================================
// 7. Interactive Controls
// ==========================================
export function switchCryptoView(view, ensureChartJs) {
    cryptoView = view;
    document.querySelectorAll('.crypto-tab').forEach(btn => {
        btn.className = 'crypto-tab px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`crypto-tab-${view}`);
    if (activeBtn) {
        activeBtn.className = 'crypto-tab px-3 py-1.5 rounded-lg text-xs font-semibold transition-all bg-blue-600 text-white shadow-sm';
    }
    syncSubbarsUI();
    ensureChartJs(renderCryptoMainChart);
}

export function switchCryptoTimeframe(range, ensureChartJs) {
    cryptoTimeframe = range;
    document.querySelectorAll('.crypto-range').forEach(btn => {
        btn.className = 'crypto-range px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 transition-all';
    });
    const activeBtn = document.getElementById(`crypto-range-${range}`);
    if (activeBtn) {
        activeBtn.className = 'crypto-range px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-sky-300 transition-all';
    }
    populateCryptoTable();
    ensureChartJs(() => {
        renderCryptoMainChart();
        if (cryptoAssetCompMode === 'history') renderCryptoAssetsChart();
    });
}

export function setCryptoDomMode(mode, ensureChartJs) {
    cryptoDomMode = mode;
    syncSubbarsUI();
    ensureChartJs(renderCryptoMainChart);
}

export function setCryptoTvlMode(mode, ensureChartJs) {
    cryptoTvlMode = mode;
    syncSubbarsUI();
    ensureChartJs(renderCryptoMainChart);
}

export function toggleCryptoFarsideFlows(ensureChartJs) {
    cryptoFlowsShowFarside = !cryptoFlowsShowFarside;
    syncSubbarsUI();
    ensureChartJs(renderCryptoMainChart);
}

export function setCryptoIndexSub(sub, ensureChartJs) {
    cryptoIndexSub = sub;
    syncSubbarsUI();
    ensureChartJs(renderCryptoMainChart);
}

export function setCryptoMacroOverlay(overlay, ensureChartJs) {
    cryptoMacroOverlay = overlay;
    syncSubbarsUI();
    ensureChartJs(renderCryptoMainChart);
}

export function toggleCryptoLogScale(ensureChartJs) {
    cryptoLogScale = !cryptoLogScale;
    syncSubbarsUI();
    ensureChartJs(renderCryptoMainChart);
}

export function toggleCryptoMacroInvert(ensureChartJs) {
    cryptoMacroInvert = !cryptoMacroInvert;
    syncSubbarsUI();
    ensureChartJs(renderCryptoMainChart);
}

export function setCryptoAssetCompMode(mode, ensureChartJs) {
    cryptoAssetCompMode = mode;
    syncSubbarsUI();
    ensureChartJs(renderCryptoAssetsChart);
}
