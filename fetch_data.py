import os
import io
import re
import csv
import json
import math
import time
import statistics
import requests
from datetime import datetime, timezone
from urllib.parse import urljoin

FRED_KEY = os.environ["FRED_API_KEY"]
MODELS = [
    "gemini-3.1-flash-lite",
    "gemini-3-flash-preview",
    "gemini-3.6-flash",
    "gemini-helium",
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemma-4-26b-a4b-it",
    "gemma-4-31b-it",
]
AUTH_ERROR_CODES = {401, 403}
SKIP_MODEL_CODES = {400, 404}
RETRYABLE_STATUS_CODES = {429, 500, 503, 504}
REQUIRED_AI_TABS = ("labor", "liquidity", "inflation", "rates", "credit")
MAX_ATTEMPTS_PER_MODEL = 2
RETRY_DELAY_SECONDS = 2
REQUEST_TIMEOUT_SECONDS = 40


def fetch_fred(series_id, start="1970-01-01"):
    url = "https://api.stlouisfed.org/fred/series/observations"
    params = {
        "series_id": series_id,
        "api_key": FRED_KEY,
        "file_type": "json",
        "observation_start": start
    }
    r = requests.get(url, params=params, timeout=30)
    r.raise_for_status()
    return [
        {"date": obs["date"], "value": float(obs["value"])}
        for obs in r.json().get("observations", [])
        if obs["value"] != "."
    ]


def fetch_treasury_avg_rate():
    # 미 재무부 공식 API (API 키 불필요)
    url = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/avg_interest_rates"
    params = {
        "filter": "security_desc:eq:Total Interest-bearing Debt",
        "sort": "-record_date",
        "page[size]": 120
    }
    r = requests.get(url, params=params, timeout=30)
    r.raise_for_status()
    return [
        {"date": row["record_date"], "value": float(row["avg_interest_rate_amt"])}
        for row in reversed(r.json().get("data", []))
    ]


def _to_monthly_map(obs_list):
    monthly = {}
    for item in obs_list or []:
        dt = item.get("date")
        val = item.get("value")
        if dt and val is not None:
            monthly[str(dt)[:7]] = float(val)
    return monthly


def _resample_monthly_last(obs_list, digits=2):
    """일별/고빈도 시계열을 각 월 마지막 거래일 값(YYYY-MM-01)으로 압축합니다."""
    if not obs_list:
        return []
    sorted_obs = sorted(
        (item for item in obs_list if item and item.get("date") and item.get("value") is not None),
        key=lambda x: str(x["date"]),
    )
    monthly = {}
    for item in sorted_obs:
        ym = str(item["date"])[:7]
        monthly[ym] = float(item["value"])
    return [
        {"date": f"{ym}-01", "value": round(monthly[ym], digits)}
        for ym in sorted(monthly.keys())
    ]


def _safe_float(val):
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        return f if math.isfinite(f) else None
    s = str(val).strip().replace(",", "").replace("%", "")
    if not s or s.upper() in {"NA", "N/A", "NAN", ".", "..", "-"}:
        return None
    try:
        f = float(s)
        return f if math.isfinite(f) else None
    except ValueError:
        return None


def _date_to_quarter_key(date_str):
    try:
        parts = str(date_str)[:10].split("-")
        year = int(parts[0])
        month = int(parts[1])
        quarter = (month - 1) // 3 + 1
        return (year, quarter)
    except Exception:
        return None


def _quarter_key_to_date(qkey):
    year, quarter = qkey
    month = (quarter - 1) * 3 + 1
    return f"{year:04d}-{month:02d}-01"


def _find_shiller_columns(sheet, data_start_row):
    """Shiller Data 시트 상단 헤더에서 주요 컬럼 인덱스를 동적으로 탐색합니다."""
    defaults = {
        "date": 0,
        "p": 1,
        "d": 2,
        "e": 3,
        "gs10": 6,
        "cape": 12,
        "tr_cape": 14,
        "ecy": None,
    }
    header_start = max(0, data_start_row - 5)
    ncols = sheet.ncols

    bottom_row = max(0, data_start_row - 1)
    bottom_tokens = []
    combined_headers = []
    for c in range(ncols):
        parts = []
        for r in range(header_start, data_start_row):
            cell_val = sheet.cell_value(r, c)
            txt = re.sub(r"\s+", " ", str(cell_val or "")).strip()
            if txt:
                parts.append(txt)
        combined_headers.append(" ".join(parts).lower())
        bottom_txt = re.sub(r"\s+", " ", str(sheet.cell_value(bottom_row, c) or "")).strip().lower()
        bottom_tokens.append(bottom_txt)

    found = dict(defaults)
    for c in range(ncols):
        bt = bottom_tokens[c]
        ch = combined_headers[c]
        if bt == "date" or ch == "date":
            found["date"] = c
        elif bt == "p":
            found["p"] = c
        elif bt == "d":
            found["d"] = c
        elif bt == "e":
            found["e"] = c
        elif "gs10" in ch:
            found["gs10"] = c
        elif "excess" in ch and "cape" in ch:
            found["ecy"] = c
        elif ("tr cape" in ch or ("total return" in ch and "cape" in ch) or bt == "tr cape"):
            found["tr_cape"] = c
        elif (bt == "cape" or ("cape" in ch and "tr" not in ch and "excess" not in ch)):
            found["cape"] = c

    return found


def fetch_shiller_data():
    """https://shillerdata.com/ 에서 최신 ie_data.xls 링크를 추출해 메모리 파싱합니다."""
    import xlrd

    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; MacroPulseBot/1.0; +https://github.com)"
    }
    page_url = "https://shillerdata.com/"
    page_resp = requests.get(page_url, headers=headers, timeout=30)
    page_resp.raise_for_status()

    match = re.search(r'href=["\']((?:https?:)?//[^"\']*ie_data\.xls[^"\']*)["\']', page_resp.text, flags=re.IGNORECASE)
    if match:
        xls_url = match.group(1).strip()
        if xls_url.startswith("//"):
            xls_url = "https:" + xls_url
    else:
        rel_match = re.search(r'href=["\']([^"\']*ie_data\.xls[^"\']*)["\']', page_resp.text, flags=re.IGNORECASE)
        if not rel_match:
            raise ValueError("shillerdata.com HTML에서 ie_data.xls 링크를 찾지 못했습니다.")
        xls_url = urljoin(page_url, rel_match.group(1).strip())

    xls_resp = requests.get(xls_url, headers=headers, allow_redirects=True, timeout=60)
    xls_resp.raise_for_status()

    wb = xlrd.open_workbook(file_contents=xls_resp.content)
    sheet = None
    for name in wb.sheet_names():
        if name.strip().lower() == "data":
            sheet = wb.sheet_by_name(name)
            break
    if sheet is None:
        raise ValueError(f"Shiller 엑셀에서 'Data' 시트를 찾지 못했습니다 (시트 목록: {wb.sheet_names()}).")

    data_start_row = None
    for r in range(min(30, sheet.nrows)):
        v0 = _safe_float(sheet.cell_value(r, 0))
        if v0 is not None and 1870.0 < v0 < 1875.0:
            data_start_row = r
            break
    if data_start_row is None:
        data_start_row = 8

    cols = _find_shiller_columns(sheet, data_start_row)

    def get_cell(r, col_idx):
        if col_idx is None or col_idx >= sheet.ncols:
            return None
        return _safe_float(sheet.cell_value(r, col_idx))

    sp500_price = []
    cape_list = []
    tr_cape_list = []
    ecy_raw = []
    trailing_pe = []
    div_yield = []

    for r in range(data_start_row, sheet.nrows):
        raw_dt = get_cell(r, cols["date"])
        if raw_dt is None:
            continue
        year = int(raw_dt)
        month = round((raw_dt % 1) * 100)
        if year < 1871 or year > 2100 or month < 1 or month > 12:
            continue
        date_str = f"{year:04d}-{month:02d}-01"

        p = get_cell(r, cols["p"])
        d = get_cell(r, cols["d"])
        e = get_cell(r, cols["e"])
        cape = get_cell(r, cols["cape"])
        tr_cape = get_cell(r, cols["tr_cape"])
        ecy = get_cell(r, cols["ecy"])

        if p is not None and p > 0:
            sp500_price.append({"date": date_str, "value": round(p, 2)})
        if cape is not None and cape > 0:
            cape_list.append({"date": date_str, "value": round(cape, 2)})
        if tr_cape is not None and tr_cape > 0:
            tr_cape_list.append({"date": date_str, "value": round(tr_cape, 2)})
        if ecy is not None:
            ecy_raw.append((date_str, ecy))
        if p is not None and p > 0 and e is not None and e > 0:
            trailing_pe.append({"date": date_str, "value": round(p / e, 2)})
        if p is not None and p > 0 and d is not None and d >= 0:
            div_yield.append({"date": date_str, "value": round((d / p) * 100.0, 2)})

    ecy_list = []
    if ecy_raw:
        max_abs_ecy = max(abs(v) for _, v in ecy_raw)
        scale = 100.0 if max_abs_ecy < 1.0 else 1.0
        ecy_list = [
            {"date": dt, "value": round(v * scale, 2)}
            for dt, v in ecy_raw
        ]

    result = {
        "sp500_shiller_price": sp500_price,
        "cape": cape_list,
        "sp500_trailing_pe": trailing_pe,
        "sp500_div_yield": div_yield,
    }
    if tr_cape_list:
        result["tr_cape"] = tr_cape_list
    if ecy_list:
        result["ecy"] = ecy_list

    print(
        f"[VAL] Shiller 로드 완료: 가격 {len(sp500_price)}건, CAPE {len(cape_list)}건, "
        f"TR_CAPE {len(tr_cape_list)}건, ECY {len(ecy_list)}건",
        flush=True,
    )
    return result


def fetch_cboe_spx():
    """Cboe 공식 SPX 일별 종가 CSV를 받아 월말 종가로 리샘플링합니다."""
    url = "https://cdn.cboe.com/api/global/us_indices/daily_prices/SPX_History.csv"
    resp = requests.get(url, allow_redirects=True, timeout=30)
    resp.raise_for_status()

    reader = csv.DictReader(io.StringIO(resp.text))
    daily = []
    for row in reader:
        if not row:
            continue
        norm = {str(k).strip().upper(): (v.strip() if isinstance(v, str) else v) for k, v in row.items() if k is not None}
        raw_date = norm.get("DATE")
        val = _safe_float(norm.get("SPX"))
        if not raw_date or val is None:
            continue
        iso_date = None
        if "/" in raw_date:
            parts = raw_date.split("/")
            if len(parts) == 3:
                try:
                    m, d, y = int(parts[0]), int(parts[1]), int(parts[2])
                    iso_date = f"{y:04d}-{m:02d}-{d:02d}"
                except ValueError:
                    iso_date = None
        elif "-" in raw_date and len(raw_date) >= 10:
            iso_date = raw_date[:10]
        if iso_date:
            daily.append({"date": iso_date, "value": val})

    monthly = _resample_monthly_last(daily, digits=2)
    print(f"[VAL] Cboe SPX 로드 완료: {len(monthly)}개월 (일별 원본 {len(daily)}건)", flush=True)
    return monthly


def _load_previous_valuation(path="data.json"):
    """기존 data.json에 저장된 이전 valuation 데이터를 안전하게 불러옵니다."""
    if not os.path.exists(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            prev = json.load(f)
        prev_val = prev.get("valuation") if isinstance(prev, dict) else None
        return prev_val if isinstance(prev_val, dict) else {}
    except Exception as exc:
        print(f"[VAL] 기존 data.json의 valuation 로드 실패(무시): {exc}", flush=True)
        return {}


def collect_valuation_data(rates_payload, prev_valuation=None):
    """무료 밸류에이션 데이터(Shiller, Cboe, FRED)와 파생 지표를 non-fatal 방식으로 수집·산출합니다."""
    prev = prev_valuation if isinstance(prev_valuation, dict) else {}
    val = {}

    # 1) Robert Shiller Excel
    shiller_keys = (
        "sp500_shiller_price",
        "cape",
        "tr_cape",
        "ecy",
        "sp500_trailing_pe",
        "sp500_div_yield",
    )
    try:
        shiller = fetch_shiller_data()
        for k in shiller_keys:
            if shiller.get(k):
                val[k] = shiller[k]
            elif prev.get(k):
                val[k] = prev[k]
    except Exception as exc:
        print(f"[VAL] Shiller 로드 실패(이전 데이터 재활용 시도): {_short_err(exc)}", flush=True)
        for k in shiller_keys:
            if prev.get(k):
                val[k] = prev[k]

    # 2) Cboe SPX Daily CSV -> Monthly Close
    try:
        cboe_spx = fetch_cboe_spx()
        if cboe_spx:
            val["cboe_spx"] = cboe_spx
        elif prev.get("cboe_spx"):
            val["cboe_spx"] = prev["cboe_spx"]
    except Exception as exc:
        print(f"[VAL] Cboe SPX 로드 실패(이전 데이터 재활용 시도): {_short_err(exc)}", flush=True)
        if prev.get("cboe_spx"):
            val["cboe_spx"] = prev["cboe_spx"]

    # 3) FRED Valuation Series (never use FRED SP500)
    fred_daily_specs = [
        ("nasdaq100", "NASDAQ100", "1986-01-01"),
        ("nasdaqcom", "NASDAQCOM", "1971-01-01"),
    ]
    for key, sid, start in fred_daily_specs:
        try:
            raw_obs = fetch_fred(sid, start)
            monthly = _resample_monthly_last(raw_obs, digits=2)
            if monthly:
                val[key] = monthly
                print(f"[VAL] FRED {sid} 로드 완료: {len(monthly)}개월 (일별 원본 {len(raw_obs)}건)", flush=True)
            elif prev.get(key):
                val[key] = prev[key]
        except Exception as exc:
            print(f"[VAL] FRED {sid} 로드 실패(이전 데이터 재활용 시도): {_short_err(exc)}", flush=True)
            if prev.get(key):
                val[key] = prev[key]

    fred_quarterly = {}
    fred_q_specs = [
        ("z1_mcap", "BOGZ1LM883164115Q", "1952-01-01"),
        ("gdp", "GDP", "1947-01-01"),
        ("cpatax", "CPATAX", "1947-01-01"),
    ]
    for key, sid, start in fred_q_specs:
        try:
            obs = fetch_fred(sid, start)
            fred_quarterly[key] = obs
            print(f"[VAL] FRED {sid} 로드 완료: {len(obs)}분기", flush=True)
        except Exception as exc:
            print(f"[VAL] FRED {sid} 로드 실패: {_short_err(exc)}", flush=True)

    # 4) Derived Ratios
    # 4a) Buffett Indicator (quarterly, %): (BOGZ1LM883164115Q [Millions] / 1000.0) / GDP [Billions] * 100
    z1_obs = fred_quarterly.get("z1_mcap") or []
    gdp_obs = fred_quarterly.get("gdp") or []
    cpatax_obs = fred_quarterly.get("cpatax") or []

    gdp_q = {}
    for item in gdp_obs:
        qk = _date_to_quarter_key(item.get("date"))
        if qk and item.get("value") is not None and item["value"] > 0:
            gdp_q[qk] = float(item["value"])

    buffett = []
    for item in z1_obs:
        qk = _date_to_quarter_key(item.get("date"))
        if qk and qk in gdp_q and item.get("value") is not None:
            ratio = ((float(item["value"]) / 1000.0) / gdp_q[qk]) * 100.0
            buffett.append({"date": _quarter_key_to_date(qk), "value": round(ratio, 2)})
    buffett.sort(key=lambda x: x["date"])
    if buffett:
        val["buffett_indicator"] = buffett
        print(f"[VAL] 버핏 지수 산출 완료: {len(buffett)}분기 (최신 {buffett[-1]['date']}: {buffett[-1]['value']}%)", flush=True)
    elif prev.get("buffett_indicator"):
        val["buffett_indicator"] = prev["buffett_indicator"]

    # 4b) Corporate Profit / GDP (quarterly, %): (CPATAX / GDP) * 100
    profit_gdp = []
    for item in cpatax_obs:
        qk = _date_to_quarter_key(item.get("date"))
        if qk and qk in gdp_q and item.get("value") is not None:
            ratio = (float(item["value"]) / gdp_q[qk]) * 100.0
            profit_gdp.append({"date": _quarter_key_to_date(qk), "value": round(ratio, 2)})
    profit_gdp.sort(key=lambda x: x["date"])
    if profit_gdp:
        val["profit_gdp_ratio"] = profit_gdp
        print(f"[VAL] 기업이익/GDP 산출 완료: {len(profit_gdp)}분기 (최신 {profit_gdp[-1]['date']}: {profit_gdp[-1]['value']}%)", flush=True)
    elif prev.get("profit_gdp_ratio"):
        val["profit_gdp_ratio"] = prev["profit_gdp_ratio"]

    # 4c) NDX / SPX & IXIC / SPX Ratios (monthly)
    spx_m = _to_monthly_map(val.get("cboe_spx"))
    ndx_m = _to_monthly_map(val.get("nasdaq100"))
    ixic_m = _to_monthly_map(val.get("nasdaqcom"))

    ndx_spx = []
    for ym in sorted(set(ndx_m.keys()) & set(spx_m.keys())):
        if spx_m[ym] > 0:
            ndx_spx.append({"date": f"{ym}-01", "value": round(ndx_m[ym] / spx_m[ym], 3)})
    if ndx_spx:
        val["ndx_spx_ratio"] = ndx_spx
        print(f"[VAL] NDX/SPX 비율 산출 완료: {len(ndx_spx)}개월 (최신 {ndx_spx[-1]['date']}: {ndx_spx[-1]['value']})", flush=True)
    elif prev.get("ndx_spx_ratio"):
        val["ndx_spx_ratio"] = prev["ndx_spx_ratio"]

    ixic_spx = []
    for ym in sorted(set(ixic_m.keys()) & set(spx_m.keys())):
        if spx_m[ym] > 0:
            ixic_spx.append({"date": f"{ym}-01", "value": round(ixic_m[ym] / spx_m[ym], 3)})
    if ixic_spx:
        val["ixic_spx_ratio"] = ixic_spx
        print(f"[VAL] IXIC/SPX 비율 산출 완료: {len(ixic_spx)}개월 (최신 {ixic_spx[-1]['date']}: {ixic_spx[-1]['value']})", flush=True)
    elif prev.get("ixic_spx_ratio"):
        val["ixic_spx_ratio"] = prev["ixic_spx_ratio"]

    # 4d) Real-time TIPS ERP (monthly, 2003~present, %p): (100 / CAPE) - month-end DFII10
    cape_m = _to_monthly_map(val.get("cape"))
    real10_monthly = _resample_monthly_last((rates_payload or {}).get("real10"), digits=2)
    real10_m = _to_monthly_map(real10_monthly)

    erp_tips = []
    for ym in sorted(set(cape_m.keys()) & set(real10_m.keys())):
        if cape_m[ym] > 0:
            erp = (100.0 / cape_m[ym]) - real10_m[ym]
            erp_tips.append({"date": f"{ym}-01", "value": round(erp, 2)})
    if erp_tips:
        val["erp_tips"] = erp_tips
        print(f"[VAL] TIPS ERP 산출 완료: {len(erp_tips)}개월 (최신 {erp_tips[-1]['date']}: {erp_tips[-1]['value']}%p)", flush=True)
    elif prev.get("erp_tips"):
        val["erp_tips"] = prev["erp_tips"]

    return val


MT_TO_LB = 2204.62262185
BROWSER_UA_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/126.0.0.0 Safari/537.36"
    )
}


def _map_to_series(ym_map, digits=2):
    return [
        {"date": f"{ym}-01", "value": round(float(ym_map[ym]), digits)}
        for ym in sorted(ym_map.keys())
        if ym_map[ym] is not None
    ]


def _normalize_monthly_series(obs_list, scale=1.0, digits=2):
    """월별 FRED 시계열의 날짜를 YYYY-MM-01로 정규화하고 단위 환산을 적용합니다."""
    ym_map = {}
    for item in obs_list or []:
        dt = item.get("date")
        val = _safe_float(item.get("value"))
        if dt and val is not None:
            ym_map[str(dt)[:7]] = val / scale
    return _map_to_series(ym_map, digits=digits)


def fetch_worldbank_pink_sheet():
    """World Bank Commodity Markets 페이지에서 최신 Pink Sheet 월별 엑셀을 GET으로 받아 메모리 파싱합니다."""
    import openpyxl

    page_url = "https://www.worldbank.org/en/research/commodity-markets"
    page_resp = requests.get(page_url, headers=BROWSER_UA_HEADERS, allow_redirects=True, timeout=30)
    page_resp.raise_for_status()

    match = re.search(
        r'href=["\']([^"\']*CMO-Historical-Data-Monthly\.xlsx[^"\']*)["\']',
        page_resp.text,
        flags=re.IGNORECASE,
    )
    if not match:
        match = re.search(
            r'href=["\']([^"\']*CMO[^"\']*Monthly\.xlsx[^"\']*)["\']',
            page_resp.text,
            flags=re.IGNORECASE,
        )
    if not match:
        raise ValueError("World Bank 페이지에서 CMO-Historical-Data-Monthly.xlsx 링크를 찾지 못했습니다.")

    raw_href = match.group(1).strip()
    if raw_href.startswith("//"):
        xlsx_url = "https:" + raw_href
    else:
        xlsx_url = urljoin(page_url, raw_href)

    xlsx_resp = requests.get(xlsx_url, headers=BROWSER_UA_HEADERS, allow_redirects=True, timeout=60)
    xlsx_resp.raise_for_status()

    wb = openpyxl.load_workbook(io.BytesIO(xlsx_resp.content), read_only=True, data_only=True)
    try:
        sheet = None
        for name in wb.sheetnames:
            if name.strip().lower() == "monthly prices":
                sheet = wb[name]
                break
        if sheet is None:
            raise ValueError(f"World Bank 엑셀에서 'Monthly Prices' 시트를 찾지 못했습니다 (시트: {wb.sheetnames}).")

        col_idx = {
            "gold_usd_oz": None,
            "silver_usd_oz": None,
            "platinum_usd_oz": None,
            "copper_usd_lb": None,
            "wti_usd_bbl": None,
            "brent_usd_bbl": None,
            "natgas_usd_mmbtu": None,
            "aluminum_usd_mt": None,
            "iron_ore_usd_mt": None,
        }

        header_found = False
        rows_iter = sheet.iter_rows(values_only=True)
        for row_num, row in enumerate(rows_iter, start=1):
            if row_num > 15:
                break
            norm_cells = [
                re.sub(r"\s+", " ", str(c or "")).strip().lower()
                for c in (row or [])
            ]
            has_gold = any("gold" in h for h in norm_cells)
            has_other = any(("silver" in h or "copper" in h or "crude oil" in h) for h in norm_cells)
            if has_gold and has_other:
                for idx, h in enumerate(norm_cells):
                    if not h:
                        continue
                    if col_idx["gold_usd_oz"] is None and "gold" in h:
                        col_idx["gold_usd_oz"] = idx
                    elif col_idx["silver_usd_oz"] is None and "silver" in h:
                        col_idx["silver_usd_oz"] = idx
                    elif col_idx["platinum_usd_oz"] is None and "platinum" in h:
                        col_idx["platinum_usd_oz"] = idx
                    elif col_idx["copper_usd_lb"] is None and "copper" in h:
                        col_idx["copper_usd_lb"] = idx
                    elif col_idx["wti_usd_bbl"] is None and "crude oil, wti" in h:
                        col_idx["wti_usd_bbl"] = idx
                    elif col_idx["brent_usd_bbl"] is None and "crude oil, brent" in h:
                        col_idx["brent_usd_bbl"] = idx
                    elif col_idx["natgas_usd_mmbtu"] is None and ("natural gas, us" in h or "natural gas, u.s." in h):
                        col_idx["natgas_usd_mmbtu"] = idx
                    elif col_idx["aluminum_usd_mt"] is None and "aluminum" in h:
                        col_idx["aluminum_usd_mt"] = idx
                    elif col_idx["iron_ore_usd_mt"] is None and "iron ore" in h:
                        col_idx["iron_ore_usd_mt"] = idx
                header_found = True
                break

        if not header_found:
            raise ValueError("World Bank 'Monthly Prices' 시트 상위 15행에서 컬럼 헤더를 찾지 못했습니다.")

        date_re = re.compile(r"^(\d{4})M(\d{2})$")
        series_maps = {k: {} for k in col_idx.keys()}

        for row in rows_iter:
            if not row or row[0] is None:
                continue
            dt_str = str(row[0]).strip()
            m = date_re.match(dt_str)
            if not m:
                continue
            ym = f"{m.group(1)}-{m.group(2)}"

            for key, idx in col_idx.items():
                if idx is None or idx >= len(row):
                    continue
                val = _safe_float(row[idx])
                if val is None:
                    continue
                if key == "copper_usd_lb":
                    val = val / MT_TO_LB
                series_maps[key][ym] = val

        result = {}
        for key, ym_map in series_maps.items():
            if not ym_map:
                continue
            digits = 4 if key == "copper_usd_lb" else 2
            result[key] = _map_to_series(ym_map, digits=digits)

        print(
            f"[COM] World Bank Pink Sheet 로드 완료: "
            f"금 {len(result.get('gold_usd_oz', []))}개월, "
            f"은 {len(result.get('silver_usd_oz', []))}개월, "
            f"구리 {len(result.get('copper_usd_lb', []))}개월, "
            f"WTI {len(result.get('wti_usd_bbl', []))}개월",
            flush=True,
        )
        return result
    finally:
        wb.close()


def fetch_yahoo_commodities():
    """Yahoo Finance Chart API로 최근 3개월 원자재 선물을 수집해 월말 종가로 압축합니다."""
    symbols = {
        "gold_usd_oz": "GC=F",
        "silver_usd_oz": "SI=F",
        "platinum_usd_oz": "PL=F",
        "copper_usd_lb": "HG=F",
        "wti_usd_bbl": "CL=F",
        "brent_usd_bbl": "BZ=F",
        "natgas_usd_mmbtu": "NG=F",
    }
    headers = {"User-Agent": "Mozilla/5.0"}
    out = {}

    for key, sym in symbols.items():
        try:
            url = f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}"
            resp = requests.get(
                url,
                params={"range": "3mo", "interval": "1d"},
                headers=headers,
                timeout=20,
            )
            resp.raise_for_status()
            chart = (resp.json() or {}).get("chart") or {}
            results = chart.get("result") or []
            if not results:
                continue
            res0 = results[0]
            timestamps = res0.get("timestamp") or []
            quote = ((res0.get("indicators") or {}).get("quote") or [{}])[0]
            closes = quote.get("close") or []

            daily = []
            for ts, px in zip(timestamps, closes):
                val = _safe_float(px)
                if ts is None or val is None:
                    continue
                if key == "copper_usd_lb" and val > 100.0:
                    val = val / 100.0
                dt_iso = datetime.fromtimestamp(int(ts), tz=timezone.utc).strftime("%Y-%m-%d")
                daily.append({"date": dt_iso, "value": val})

            digits = 4 if key == "copper_usd_lb" else 2
            monthly = _resample_monthly_last(daily, digits=digits)
            if monthly:
                out[key] = monthly
        except Exception as exc:
            print(f"[COM] Yahoo {sym} 로드 실패(무시): {_short_err(exc)}", flush=True)

    print(f"[COM] Yahoo Finance 보완 로드 완료: {len(out)}/{len(symbols)}종", flush=True)
    return out


def _merge_newer_months(base_series, supplement_series, digits=2):
    """base_series의 마지막 기준월보다 최신인 월(또는 base가 비었을 때 전체)만 supplement에서 덧붙입니다."""
    base_map = _to_monthly_map(base_series)
    supp_map = _to_monthly_map(supplement_series)
    if not supp_map:
        return _map_to_series(base_map, digits=digits)
    if not base_map:
        return _map_to_series(supp_map, digits=digits)
    last_base_ym = max(base_map.keys())
    merged = dict(base_map)
    for ym, v in supp_map.items():
        if ym > last_base_ym:
            merged[ym] = v
    return _map_to_series(merged, digits=digits)


def _load_previous_commodities(path="data.json"):
    """기존 data.json에 저장된 이전 commodities 데이터를 안전하게 불러옵니다."""
    if not os.path.exists(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            prev = json.load(f)
        prev_com = prev.get("commodities") if isinstance(prev, dict) else None
        return prev_com if isinstance(prev_com, dict) else {}
    except Exception as exc:
        print(f"[COM] 기존 data.json의 commodities 로드 실패(무시): {exc}", flush=True)
        return {}


def collect_commodities_data(valuation_payload=None, prev_commodities=None):
    """무료 원자재 데이터(World Bank, Yahoo, FRED, Cboe SPX 재사용)와 파생 비율을 non-fatal로 수집·산출합니다."""
    prev = prev_commodities if isinstance(prev_commodities, dict) else {}
    com = {}

    # 1) World Bank Pink Sheet (1960~)
    wb_data = {}
    try:
        wb_data = fetch_worldbank_pink_sheet()
    except Exception as exc:
        print(f"[COM] World Bank Pink Sheet 로드 실패(FRED/Yahoo/이전 데이터 폴백): {_short_err(exc)}", flush=True)

    # 2) Yahoo Finance Chart API (최근 3개월 공백 보완)
    yahoo_data = {}
    try:
        yahoo_data = fetch_yahoo_commodities()
    except Exception as exc:
        print(f"[COM] Yahoo Finance 보완 로드 실패(무시): {_short_err(exc)}", flush=True)

    # 3) FRED 무료 원자재·달러 시리즈 (중단된 금/은 및 SP500 절대 미사용)
    fred_daily_specs = [
        ("wti_usd_bbl", "DCOILWTICO", "1986-01-01", 2),
        ("brent_usd_bbl", "DCOILBRENTEU", "1987-01-01", 2),
        ("natgas_usd_mmbtu", "DHHNGSP", "1997-01-01", 2),
        ("broad_usd", "DTWEXBGS", "2006-01-01", 2),
    ]
    fred_series = {}
    for key, sid, start, digits in fred_daily_specs:
        try:
            raw_obs = fetch_fred(sid, start)
            monthly = _resample_monthly_last(raw_obs, digits=digits)
            if monthly:
                fred_series[key] = monthly
                print(f"[COM] FRED {sid} 로드 완료: {len(monthly)}개월 (일별 원본 {len(raw_obs)}건)", flush=True)
        except Exception as exc:
            print(f"[COM] FRED {sid} 로드 실패: {_short_err(exc)}", flush=True)

    fred_monthly_specs = [
        ("copper_usd_lb", "PCOPPUSDM", "1992-01-01", MT_TO_LB, 4),
        ("all_index", "PALLFNFINDEXM", "1992-01-01", 1.0, 2),
        ("energy_index", "PNRGINDEXM", "1992-01-01", 1.0, 2),
        ("metal_index", "PMETAINDEXM", "1992-01-01", 1.0, 2),
        ("food_index", "PFOODINDEXM", "1992-01-01", 1.0, 2),
    ]
    for key, sid, start, scale, digits in fred_monthly_specs:
        try:
            raw_obs = fetch_fred(sid, start)
            monthly = _normalize_monthly_series(raw_obs, scale=scale, digits=digits)
            if monthly:
                fred_series[key] = monthly
                print(f"[COM] FRED {sid} 로드 완료: {len(monthly)}개월", flush=True)
        except Exception as exc:
            print(f"[COM] FRED {sid} 로드 실패: {_short_err(exc)}", flush=True)

    # Merge commodities: World Bank (base) -> FRED (newer months for energy/copper) -> Yahoo (newest gap)
    primary_specs = [
        ("gold_usd_oz", 2, False),
        ("silver_usd_oz", 2, False),
        ("platinum_usd_oz", 2, False),
        ("copper_usd_lb", 4, True),
        ("wti_usd_bbl", 2, True),
        ("brent_usd_bbl", 2, True),
        ("natgas_usd_mmbtu", 2, True),
    ]
    for key, digits, use_fred in primary_specs:
        merged = wb_data.get(key) or []
        if use_fred and fred_series.get(key):
            merged = _merge_newer_months(merged, fred_series[key], digits=digits)
        if yahoo_data.get(key):
            merged = _merge_newer_months(merged, yahoo_data[key], digits=digits)
        if merged:
            com[key] = merged
        elif prev.get(key):
            com[key] = prev[key]

    # Optional World Bank metals
    for opt_key in ("aluminum_usd_mt", "iron_ore_usd_mt"):
        if wb_data.get(opt_key):
            com[opt_key] = wb_data[opt_key]
        elif prev.get(opt_key):
            com[opt_key] = prev[opt_key]

    # IMF Commodity Indices & Broad USD Index
    for idx_key in ("all_index", "energy_index", "metal_index", "food_index", "broad_usd"):
        if fred_series.get(idx_key):
            com[idx_key] = fred_series[idx_key]
        elif prev.get(idx_key):
            com[idx_key] = prev[idx_key]

    # 4) Reuse Cboe SPX monthly close from valuation (or fallback direct fetch)
    spx_series = []
    if isinstance(valuation_payload, dict):
        spx_series = valuation_payload.get("cboe_spx") or valuation_payload.get("spx_cboe") or []
    if not spx_series:
        try:
            spx_series = fetch_cboe_spx()
        except Exception as exc:
            print(f"[COM] Cboe SPX 폴백 로드 실패: {_short_err(exc)}", flush=True)

    # 5) Derived Ratios (monthly YYYY-MM-01)
    gold_m = _to_monthly_map(com.get("gold_usd_oz"))
    silver_m = _to_monthly_map(com.get("silver_usd_oz"))
    copper_m = _to_monthly_map(com.get("copper_usd_lb"))
    wti_m = _to_monthly_map(com.get("wti_usd_bbl"))
    brent_m = _to_monthly_map(com.get("brent_usd_bbl"))
    spx_m = _to_monthly_map(spx_series)

    gsr = []
    for ym in sorted(set(gold_m.keys()) & set(silver_m.keys())):
        if silver_m[ym] > 0:
            gsr.append({"date": f"{ym}-01", "value": round(gold_m[ym] / silver_m[ym], 2)})
    if gsr:
        com["gold_silver_ratio"] = gsr
        print(f"[COM] 금·은 비율 산출 완료: {len(gsr)}개월 (최신 {gsr[-1]['date']}: {gsr[-1]['value']})", flush=True)
    elif prev.get("gold_silver_ratio"):
        com["gold_silver_ratio"] = prev["gold_silver_ratio"]

    cgr = []
    for ym in sorted(set(copper_m.keys()) & set(gold_m.keys())):
        if gold_m[ym] > 0:
            cgr.append({"date": f"{ym}-01", "value": round(copper_m[ym] / gold_m[ym], 6)})
    if cgr:
        com["copper_gold_ratio"] = cgr
        print(f"[COM] 구리/금 비율 산출 완료: {len(cgr)}개월 (최신 {cgr[-1]['date']}: {cgr[-1]['value']})", flush=True)
    elif prev.get("copper_gold_ratio"):
        com["copper_gold_ratio"] = prev["copper_gold_ratio"]

    gor = []
    for ym in sorted(set(gold_m.keys()) & set(wti_m.keys())):
        if wti_m[ym] > 5.0:
            gor.append({"date": f"{ym}-01", "value": round(gold_m[ym] / wti_m[ym], 2)})
    if gor:
        com["gold_oil_ratio"] = gor
        print(f"[COM] 금/원유 비율 산출 완료: {len(gor)}개월 (최신 {gor[-1]['date']}: {gor[-1]['value']})", flush=True)
    elif prev.get("gold_oil_ratio"):
        com["gold_oil_ratio"] = prev["gold_oil_ratio"]

    spx_gold = []
    for ym in sorted(set(spx_m.keys()) & set(gold_m.keys())):
        if gold_m[ym] > 0:
            spx_gold.append({"date": f"{ym}-01", "value": round(spx_m[ym] / gold_m[ym], 3)})
    if spx_gold:
        com["spx_gold_ratio"] = spx_gold
        print(f"[COM] SPX/금 비율 산출 완료: {len(spx_gold)}개월 (최신 {spx_gold[-1]['date']}: {spx_gold[-1]['value']})", flush=True)
    elif prev.get("spx_gold_ratio"):
        com["spx_gold_ratio"] = prev["spx_gold_ratio"]

    brent_wti = []
    for ym in sorted(set(brent_m.keys()) & set(wti_m.keys())):
        brent_wti.append({"date": f"{ym}-01", "value": round(brent_m[ym] - wti_m[ym], 2)})
    if brent_wti:
        com["brent_wti_spread"] = brent_wti
        print(f"[COM] Brent-WTI 스프레드 산출 완료: {len(brent_wti)}개월 (최신 {brent_wti[-1]['date']}: {brent_wti[-1]['value']})", flush=True)
    elif prev.get("brent_wti_spread"):
        com["brent_wti_spread"] = prev["brent_wti_spread"]

    return com


def _latest_item(obs_list):
    if not obs_list:
        return None
    return obs_list[-1]


def _latest_yoy_pct(obs_list):
    monthly = _to_monthly_map(obs_list)
    if not monthly:
        return None
    keys = sorted(monthly.keys())
    latest_ym = keys[-1]
    y, m = map(int, latest_ym.split("-"))
    prev_ym = f"{y - 1:04d}-{m:02d}"
    prev_val = monthly.get(prev_ym)
    if not prev_val:
        return None
    return round(((monthly[latest_ym] / prev_val) - 1.0) * 100.0, 2)


def _latest_mom_pct(obs_list):
    monthly = _to_monthly_map(obs_list)
    if len(monthly) < 2:
        return None
    keys = sorted(monthly.keys())
    cur_ym, prev_ym = keys[-1], keys[-2]
    prev_val = monthly.get(prev_ym)
    if not prev_val:
        return None
    return round(((monthly[cur_ym] / prev_val) - 1.0) * 100.0, 2)


def _latest_mom_diff(obs_list):
    monthly = _to_monthly_map(obs_list)
    if len(monthly) < 2:
        return None
    keys = sorted(monthly.keys())
    return round(monthly[keys[-1]] - monthly[keys[-2]], 2)


def _series_snapshot_stats(obs_list, digits=2):
    """시계열의 최신값·역사적 중앙값·평균·백분위를 산출합니다."""
    valid = [
        (str(item["date"]), float(item["value"]))
        for item in (obs_list or [])
        if item and item.get("date") and item.get("value") is not None
    ]
    if not valid:
        return None
    latest_date, latest_val = valid[-1]
    vals = [v for _, v in valid]
    med = statistics.median(vals)
    avg = sum(vals) / len(vals)
    pct = (sum(1 for v in vals if v <= latest_val) / len(vals)) * 100.0
    return {
        "date": latest_date,
        "value": round(latest_val, digits),
        "median": round(med, digits),
        "mean": round(avg, digits),
        "percentile": round(pct, 1),
        "count": len(vals),
    }


def build_macro_snapshot(payload):
    """수집된 공식 시계열에서 Gemini 프롬프트용 최신 핵심 수치 스냅샷을 추출합니다."""
    labor = payload.get("labor", {})
    liq = payload.get("liquidity", {})
    inf = payload.get("inflation", {})
    rates = payload.get("rates", {})
    credit = payload.get("credit", {})
    valuation = payload.get("valuation", {})
    commodities = payload.get("commodities", {})

    def val(series, scale=1.0, digits=2):
        item = _latest_item(series)
        if not item:
            return None
        return {"date": item["date"], "value": round(item["value"] / scale, digits)}

    # Liquidity derived metrics
    walcl_t = val(liq.get("walcl"), scale=1e6, digits=2)
    tga_b = val(liq.get("tga"), scale=1e3, digits=1)
    rrp_b = val(liq.get("rrp"), scale=1.0, digits=2)
    m2_t = val(liq.get("m2"), scale=1e3, digits=2)
    reserves_t = val(liq.get("reserves"), scale=1e6, digits=2)
    sofr = val(liq.get("sofr"), scale=1.0, digits=2)
    iorb = val(liq.get("iorb"), scale=1.0, digits=2)

    net_liq_t = None
    if walcl_t and tga_b and rrp_b:
        net_liq_t = round(walcl_t["value"] - (tga_b["value"] + rrp_b["value"]) / 1000.0, 2)

    sofr_iorb_bp = None
    if sofr and iorb:
        sofr_iorb_bp = round((sofr["value"] - iorb["value"]) * 100)

    # Rates derived spreads
    y10 = val(rates.get("y10"))
    y2 = val(rates.get("y2"))
    y1 = val(rates.get("y1"))
    m3 = val(rates.get("m3"))

    spread_10_2_bp = round((y10["value"] - y2["value"]) * 100) if (y10 and y2) else None
    spread_10_1_bp = round((y10["value"] - y1["value"]) * 100) if (y10 and y1) else None
    spread_10_3m_bp = round((y10["value"] - m3["value"]) * 100) if (y10 and m3) else None

    return {
        "as_of_utc": payload.get("updated_at", "")[:10],
        "labor": {
            "nfp_mom_change_k": _latest_mom_diff(labor.get("payems")),
            "payems_latest": val(labor.get("payems"), scale=1.0, digits=1),
            "unrate_pct": val(labor.get("unrate"), scale=1.0, digits=1),
            "ahe_yoy_pct": _latest_yoy_pct(labor.get("ahe")),
            "ahe_mom_pct": _latest_mom_pct(labor.get("ahe")),
            "lfpr_pct": val(labor.get("lfpr"), scale=1.0, digits=1),
        },
        "liquidity": {
            "walcl_trillion": walcl_t,
            "tga_billion": tga_b,
            "rrp_billion": rrp_b,
            "net_liquidity_trillion": net_liq_t,
            "m2_trillion": m2_t,
            "m2_yoy_pct": _latest_yoy_pct(liq.get("m2")),
            "reserves_trillion": reserves_t,
            "sofr_pct": sofr,
            "iorb_pct": iorb,
            "sofr_minus_iorb_bp": sofr_iorb_bp,
        },
        "inflation": {
            "cpi_yoy_pct": _latest_yoy_pct(inf.get("cpi")),
            "cpi_mom_pct": _latest_mom_pct(inf.get("cpi")),
            "core_cpi_yoy_pct": _latest_yoy_pct(inf.get("core_cpi")),
            "core_cpi_mom_pct": _latest_mom_pct(inf.get("core_cpi")),
            "supercore_yoy_pct": _latest_yoy_pct(inf.get("supercore")),
            "supercore_mom_pct": _latest_mom_pct(inf.get("supercore")),
            "pce_yoy_pct": _latest_yoy_pct(inf.get("pce")),
            "core_pce_yoy_pct": _latest_yoy_pct(inf.get("core_pce")),
            "shelter_yoy_pct": _latest_yoy_pct(inf.get("shelter")),
            "food_yoy_pct": _latest_yoy_pct(inf.get("food")),
            "energy_yoy_pct": _latest_yoy_pct(inf.get("energy")),
            "energy_mom_pct": _latest_mom_pct(inf.get("energy")),
        },
        "rates": {
            "ffr_pct": val(rates.get("ffr")),
            "m3_pct": m3,
            "y1_pct": y1,
            "y2_pct": y2,
            "y10_pct": y10,
            "y30_pct": val(rates.get("y30")),
            "real10_tips_pct": val(rates.get("real10")),
            "spread_10y_2y_bp": spread_10_2_bp,
            "spread_10y_1y_bp": spread_10_1_bp,
            "spread_10y_3m_bp": spread_10_3m_bp,
            "federal_debt_trillion": val(rates.get("debt"), scale=1e6, digits=2),
            "avg_debt_interest_rate_pct": val(rates.get("avg_debt_rate"), scale=1.0, digits=2),
        },
        "credit": {
            "hy_oas_pct": val(credit.get("hy")),
            "ccc_oas_pct": val(credit.get("ccc")),
            "ig_oas_pct": val(credit.get("ig")),
            "cc_delinq_pct": val(credit.get("cc_delinq")),
            "cc_chargeoff_pct": val(credit.get("cc_chargeoff")),
            "mtg_delinq_pct": val(credit.get("mtg_delinq")),
            "cre_delinq_pct": val(credit.get("cre_delinq")),
            "sloos_net_tightening_pct": val(credit.get("sloos"), scale=1.0, digits=1),
            "stlfsi4": val(credit.get("stlfsi")),
            "nfci": val(credit.get("nfci")),
        },
        "valuation": {
            "cape": _series_snapshot_stats(valuation.get("cape"), digits=2),
            "ecy": _series_snapshot_stats(valuation.get("ecy"), digits=2),
            "erp_tips": _series_snapshot_stats(valuation.get("erp_tips"), digits=2),
            "sp500_trailing_pe": _series_snapshot_stats(valuation.get("sp500_trailing_pe"), digits=2),
            "sp500_div_yield": _series_snapshot_stats(valuation.get("sp500_div_yield"), digits=2),
            "buffett_indicator_pct": _series_snapshot_stats(valuation.get("buffett_indicator"), digits=2),
            "profit_gdp_pct": _series_snapshot_stats(valuation.get("profit_gdp_ratio"), digits=2),
            "ndx_spx_ratio": _series_snapshot_stats(valuation.get("ndx_spx_ratio"), digits=3),
            "ixic_spx_ratio": _series_snapshot_stats(valuation.get("ixic_spx_ratio"), digits=3),
        },
        "commodities": {
            "gold_usd_oz": _series_snapshot_stats(commodities.get("gold_usd_oz"), digits=2),
            "silver_usd_oz": _series_snapshot_stats(commodities.get("silver_usd_oz"), digits=2),
            "platinum_usd_oz": _series_snapshot_stats(commodities.get("platinum_usd_oz"), digits=2),
            "copper_usd_lb": _series_snapshot_stats(commodities.get("copper_usd_lb"), digits=4),
            "wti_usd_bbl": _series_snapshot_stats(commodities.get("wti_usd_bbl"), digits=2),
            "brent_usd_bbl": _series_snapshot_stats(commodities.get("brent_usd_bbl"), digits=2),
            "natgas_usd_mmbtu": _series_snapshot_stats(commodities.get("natgas_usd_mmbtu"), digits=2),
            "gold_silver_ratio": _series_snapshot_stats(commodities.get("gold_silver_ratio"), digits=2),
            "copper_gold_ratio": _series_snapshot_stats(commodities.get("copper_gold_ratio"), digits=6),
            "gold_oil_ratio": _series_snapshot_stats(commodities.get("gold_oil_ratio"), digits=2),
            "spx_gold_ratio": _series_snapshot_stats(commodities.get("spx_gold_ratio"), digits=3),
            "brent_wti_spread": _series_snapshot_stats(commodities.get("brent_wti_spread"), digits=2),
            "all_index": _series_snapshot_stats(commodities.get("all_index"), digits=2),
            "energy_index": _series_snapshot_stats(commodities.get("energy_index"), digits=2),
            "metal_index": _series_snapshot_stats(commodities.get("metal_index"), digits=2),
            "food_index": _series_snapshot_stats(commodities.get("food_index"), digits=2),
            "broad_usd": _series_snapshot_stats(commodities.get("broad_usd"), digits=2),
        },
    }


def _strip_json_fences(text):
    cleaned = text.strip()
    match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", cleaned, flags=re.DOTALL | re.IGNORECASE)
    return match.group(1).strip() if match else cleaned


def _extract_json_object(text):
    cleaned = _strip_json_fences(text)
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("응답 텍스트에서 JSON 객체를 찾을 수 없습니다.")
    return json.loads(cleaned[start:end + 1])


def _short_err(text, limit=200):
    return str(text or "").strip().replace("\r", " ").replace("\n", " ")[:limit]


def _clamp_score(value):
    try:
        return max(0, min(100, int(round(float(value)))))
    except (TypeError, ValueError):
        return None


def _sanitize_ai_briefing(raw_obj, today_str):
    if not isinstance(raw_obj, dict):
        return None

    result = {
        "generated_at": str(raw_obj.get("generated_at") or today_str)[:10]
    }

    labor = raw_obj.get("labor")
    if isinstance(labor, dict):
        points = []
        for pt in labor.get("points") or []:
            if isinstance(pt, dict) and pt.get("title") and pt.get("body"):
                points.append({
                    "title": str(pt["title"]).strip(),
                    "body": str(pt["body"]).strip(),
                })
        labor_clean = {}
        if labor.get("badge"):
            labor_clean["badge"] = str(labor["badge"]).strip()
        if points:
            labor_clean["points"] = points[:3]
        if labor.get("headline"):
            labor_clean["headline"] = str(labor["headline"]).strip()
        if labor.get("summary"):
            labor_clean["summary"] = str(labor["summary"]).strip()
        if labor.get("score") is not None:
            sc = _clamp_score(labor.get("score"))
            if sc is not None:
                labor_clean["score"] = sc
        if labor_clean:
            result["labor"] = labor_clean

    for tab in ("liquidity", "inflation", "rates", "credit", "valuation", "commodities"):
        sec = raw_obj.get(tab)
        if not isinstance(sec, dict):
            continue
        clean = {}
        if sec.get("badge"):
            clean["badge"] = str(sec["badge"]).strip()
        if tab != "inflation" and sec.get("score") is not None:
            sc = _clamp_score(sec.get("score"))
            if sc is not None:
                clean["score"] = sc
        if sec.get("headline"):
            clean["headline"] = str(sec["headline"]).strip()
        if sec.get("summary"):
            clean["summary"] = str(sec["summary"]).strip()
        if clean:
            result[tab] = clean

    return result if len(result) > 1 else None


def _load_previous_ai_briefing(path="data.json"):
    """기존 data.json에 저장된 이전 ai_briefing을 안전하게 불러옵니다."""
    if not os.path.exists(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            prev = json.load(f)
        prev_briefing = prev.get("ai_briefing") if isinstance(prev, dict) else None
        return prev_briefing if isinstance(prev_briefing, dict) and prev_briefing else None
    except Exception as exc:
        print(f"[AI] 기존 data.json의 ai_briefing 로드 실패(무시): {exc}", flush=True)
        return None


def generate_ai_briefing(payload):
    """Gemini/Gemma REST API를 멀티 모델 폴백·재시도로 호출해 ai_briefing을 생성합니다. 실패 시 None 반환(non-fatal)."""
    gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not gemini_key:
        print("[AI] GEMINI_API_KEY가 설정되지 않아 ai_briefing 생성을 건너뜁니다.", flush=True)
        return None

    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    snapshot = build_macro_snapshot(payload)

    prompt = (
        "당신은 MacroPulse 거시경제 대시보드의 수석 이코노미스트입니다.\n"
        "아래 제공된 미국 공식 거시경제 최신 수치 스냅샷만 근거로 섹션별 종합 진단 JSON을 작성하세요.\n\n"
        "[필수 규칙]\n"
        "1. 반드시 제공된 JSON 스냅샷 안의 공식 수치만 인용하고, 제공되지 않은 숫자는 절대 지어내지 마세요.\n"
        "2. 모든 텍스트는 자연스럽고 간결한 한국어로 작성하세요.\n"
        "3. 아래 JSON 스키마 키 이름과 타입을 정확히 지키고 순수 JSON 객체만 출력하세요.\n"
        "4. 점수 기준: liquidity(0=극심 긴축 ~ 100=매우 풍부), rates(0=안정 ~ 100=부채·금리 위험 극심), credit(0=매우 안정 ~ 100=신용경색 위험), valuation(0=역사적 저평가 ~ 100=역사적 고평가 부담 극심), commodities(0=실물 인플레·안전선호 안정 ~ 100=실물 인플레·안전선호 경계 극심).\n\n"
        "[출력 JSON 스키마]\n"
        "{\n"
        f'  "generated_at": "{today_str}",\n'
        '  "labor": {\n'
        '    "badge": "국면 뱃지 (2~8자)",\n'
        '    "points": [\n'
        '      { "title": "포인트1 제목(수치 포함)", "body": "1~2문장 해설" },\n'
        '      { "title": "포인트2 제목(수치 포함)", "body": "1~2문장 해설" },\n'
        '      { "title": "포인트3 제목(수치 포함)", "body": "1~2문장 해설" }\n'
        "    ]\n"
        "  },\n"
        '  "liquidity":   { "badge": "국면 뱃지", "score": 0~100정수, "headline": "한 줄 제목", "summary": "2문장 요약" },\n'
        '  "inflation":   { "badge": "국면 뱃지", "headline": "한 줄 제목", "summary": "2문장 요약" },\n'
        '  "rates":       { "badge": "일드커브 국면", "score": 0~100정수, "headline": "한 줄 제목", "summary": "2문장 요약" },\n'
        '  "credit":      { "badge": "국면 뱃지", "score": 0~100정수, "headline": "한 줄 제목", "summary": "2문장 요약" },\n'
        '  "valuation":   { "badge": "국면 뱃지 (예: 역사적 고평가 · 이익률 뒷받침)", "score": 0~100정수, "headline": "한 줄 제목", "summary": "2문장 요약" },\n'
        '  "commodities": { "badge": "국면 뱃지 (예: 안전선호 · 에너지 경계)", "score": 0~100정수, "headline": "핵심 한 줄 제목", "summary": "2문장 요약 (반드시 제공된 수치만 인용)" }\n'
        "}\n\n"
        "[공식 거시경제 최신 스냅샷]\n"
        f"{json.dumps(snapshot, ensure_ascii=False)}"
    )

    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": gemini_key,
    }
    base_contents = [
        {
            "role": "user",
            "parts": [{"text": prompt}],
        }
    ]

    max_attempts = MAX_ATTEMPTS_PER_MODEL

    for model in MODELS:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        if model.startswith("gemma-"):
            body = {"contents": base_contents}
        else:
            body = {
                "contents": base_contents,
                "generationConfig": {
                    "responseMimeType": "application/json",
                },
            }

        for attempt in range(1, max_attempts + 1):
            print(f"[AI] 시도: {model} ({attempt}/{max_attempts})", flush=True)
            try:
                resp = requests.post(
                    url,
                    headers=headers,
                    json=body,
                    timeout=REQUEST_TIMEOUT_SECONDS,
                )
            except requests.exceptions.RequestException as exc:
                print(
                    f"[AI] 실패: {model} status=NET_ERR err={_short_err(exc)}",
                    flush=True,
                )
                if attempt < max_attempts:
                    time.sleep(RETRY_DELAY_SECONDS)
                    continue
                break

            status = resp.status_code

            if status in AUTH_ERROR_CODES:
                print(
                    f"[AI] 실패: {model} status={status} err={_short_err(resp.text)}",
                    flush=True,
                )
                print(
                    "[AI] 인증 오류(401/403)로 AI 브리핑 생성을 즉시 중단합니다(수치 데이터는 정상 저장됩니다).",
                    flush=True,
                )
                return None

            if status in SKIP_MODEL_CODES:
                print(
                    f"[AI] 실패: {model} status={status} err={_short_err(resp.text)}",
                    flush=True,
                )
                break

            if status in RETRYABLE_STATUS_CODES:
                print(
                    f"[AI] 실패: {model} status={status} err={_short_err(resp.text)}",
                    flush=True,
                )
                if attempt < max_attempts:
                    time.sleep(RETRY_DELAY_SECONDS)
                    continue
                break

            if status != 200:
                print(
                    f"[AI] 실패: {model} status={status} err={_short_err(resp.text)}",
                    flush=True,
                )
                break

            try:
                data = resp.json()
                candidates = data.get("candidates") or []
                parts = candidates[0].get("content", {}).get("parts", []) if candidates else []
                text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
                if not text.strip():
                    print(f"[AI] 실패: {model} status=200 err=응답 본문이 비어 있음", flush=True)
                    break

                parsed = _extract_json_object(text)
                sanitized = _sanitize_ai_briefing(parsed, today_str)
                missing_keys = [
                    k for k in REQUIRED_AI_TABS
                    if not sanitized or not isinstance(sanitized.get(k), dict) or not sanitized[k]
                ]
                if missing_keys:
                    print(
                        f"[AI] 실패: {model} status=200 err=필수 키 누락({', '.join(missing_keys)})",
                        flush=True,
                    )
                    break

                print(f"[AI] ai_briefing 생성 완료 (model={model})", flush=True)
                return sanitized
            except Exception as exc:
                print(
                    f"[AI] 실패: {model} status=200 err=JSON 파싱 실패: {_short_err(exc)}",
                    flush=True,
                )
                break

    print("[AI] 모든 모델 호출이 실패했습니다(수치 데이터는 정상 저장됩니다).", flush=True)
    return None


def main():
    payload = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "labor": {
            "payems": fetch_fred("PAYEMS"),
            "unrate": fetch_fred("UNRATE"),
            "ahe": fetch_fred("CES0500000003"),
            "lfpr": fetch_fred("CIVPART"),
        },
        "liquidity": {
            "walcl": fetch_fred("WALCL", "2003-01-01"),
            "tga": fetch_fred("WTREGEN", "2003-01-01"),
            "rrp": fetch_fred("RRPONTSYD", "2013-01-01"),
            "m2": fetch_fred("M2SL", "2003-01-01"),
            "reserves": fetch_fred("WRESBAL", "2003-01-01"),
            "sofr": fetch_fred("SOFR", "2018-01-01"),
            "iorb": fetch_fred("IORB", "2021-01-01"),
        },
        "inflation": {
            "cpi": fetch_fred("CPIAUCSL"),
            "core_cpi": fetch_fred("CPILFESL"),
            "supercore": fetch_fred("CUSR0000SASL2RS"),
            "pce": fetch_fred("PCEPI"),
            "core_pce": fetch_fred("PCEPILFE"),
            "shelter": fetch_fred("CUSR0000SAH1"),
            "food": fetch_fred("CPIUFDSL"),
            "energy": fetch_fred("CPIENGSL"),
        },
        "rates": {
            "ffr": fetch_fred("FEDFUNDS"),
            "m1": fetch_fred("DGS1MO", "2020-01-01"),
            "m3": fetch_fred("DGS3MO"),
            "m6": fetch_fred("DGS6MO", "2020-01-01"),
            "y1": fetch_fred("DGS1"),
            "y2": fetch_fred("DGS2"),
            "y5": fetch_fred("DGS5", "2020-01-01"),
            "y10": fetch_fred("DGS10"),
            "y20": fetch_fred("DGS20", "2020-01-01"),
            "y30": fetch_fred("DGS30", "2020-01-01"),
            "real10": fetch_fred("DFII10", "2003-01-01"),
            "debt": fetch_fred("GFDEBTN"),
            "avg_debt_rate": fetch_treasury_avg_rate(),
        },
        "credit": {
            "hy": fetch_fred("BAMLH0A0HYM2", "1996-01-01"),
            "ccc": fetch_fred("BAMLH0A3HYC", "1996-01-01"),
            "ig": fetch_fred("BAMLC0A0CM", "1996-01-01"),
            "cc_delinq": fetch_fred("DRCCLACBS", "1991-01-01"),
            "cc_chargeoff": fetch_fred("CORCCACBS", "1991-01-01"),
            "mtg_delinq": fetch_fred("DRSFRMACBS", "1991-01-01"),
            "cre_delinq": fetch_fred("DRCRELEXFACBS", "1991-01-01"),
            "sloos": fetch_fred("DRTSCILM", "1990-01-01"),
            "stlfsi": fetch_fred("STLFSI4", "1993-01-01"),
            "nfci": fetch_fred("NFCI", "1990-01-01"),
        }
    }

    prev_valuation = _load_previous_valuation("data.json")
    try:
        payload["valuation"] = collect_valuation_data(payload.get("rates"), prev_valuation=prev_valuation)
    except Exception as exc:
        print(f"[VAL] 밸류에이션 수집 중 예기치 못한 오류(이전 데이터 유지): {_short_err(exc)}", flush=True)
        if prev_valuation:
            payload["valuation"] = prev_valuation
        else:
            payload["valuation"] = {}

    prev_commodities = _load_previous_commodities("data.json")
    try:
        payload["commodities"] = collect_commodities_data(
            valuation_payload=payload.get("valuation"),
            prev_commodities=prev_commodities,
        )
    except Exception as exc:
        print(f"[COM] 원자재 수집 중 예기치 못한 오류(이전 데이터 유지): {_short_err(exc)}", flush=True)
        if prev_commodities:
            payload["commodities"] = prev_commodities
        else:
            payload["commodities"] = {}

    ai_briefing = generate_ai_briefing(payload)
    if ai_briefing:
        payload["ai_briefing"] = ai_briefing
    else:
        prev_briefing = _load_previous_ai_briefing("data.json")
        if prev_briefing:
            payload["ai_briefing"] = prev_briefing
            print("[AI] 이전 data.json의 ai_briefing을 유지합니다.", flush=True)

    with open("data.json", "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)


if __name__ == "__main__":
    main()
