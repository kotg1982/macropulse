import os
import io
import re
import csv
import json
import math
import time
import statistics
import requests
from datetime import datetime, date, timezone, timedelta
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
    if z1_obs:
        val["z1_mcap"] = z1_obs
    elif prev.get("z1_mcap"):
        val["z1_mcap"] = prev["z1_mcap"]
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


# ==========================================
# CRYPTO & DIGITAL ASSETS (100% Free, Keyless)
# ==========================================
GOLD_TONNES_WGC = 224200.0
TROY_OZ_PER_TONNE = 32150.7466
GLOBAL_EQUITIES_REF = 157.8e12  # SIFMA Capital Markets Fact Book 2026 (2025년 말 기준)
GLOBAL_BONDS_REF = 160.7e12     # SIFMA Capital Markets Fact Book 2026 (2025년 말 기준)
CRYPTO_HALVING_DATES = ("2012-11-28", "2016-07-09", "2020-05-11", "2024-04-20")
TARGET_DEFI_CHAINS = ("Ethereum", "Solana", "Tron", "BSC", "Base", "Arbitrum", "Bitcoin")


def _load_previous_crypto(path="data.json"):
    """기존 data.json에 저장된 이전 crypto 데이터를 안전하게 불러옵니다."""
    if not os.path.exists(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            prev = json.load(f)
        prev_crypto = prev.get("crypto") if isinstance(prev, dict) else None
        return prev_crypto if isinstance(prev_crypto, dict) else {}
    except Exception as exc:
        print(f"[CRYPTO] 기존 data.json의 crypto 로드 실패(무시): {exc}", flush=True)
        return {}


def _fetch_crypto_global_snapshot():
    """1순위 CMC Keyless Public API, 실패 시 2순위 CoinGecko Public API로 글로벌 시총·도미넌스를 조회합니다."""
    # 1) CoinMarketCap Keyless Public API
    try:
        url = "https://pro-api.coinmarketcap.com/public-api/v1/global-metrics/quotes/latest"
        resp = requests.get(url, params={"convert": "USD"}, headers=BROWSER_UA_HEADERS, timeout=25)
        resp.raise_for_status()
        body = resp.json() or {}
        status = body.get("status") or {}
        if str(status.get("error_code")) == "0" and isinstance(body.get("data"), dict):
            d = body["data"]
            usd = (d.get("quote") or {}).get("USD") or {}
            total_mcap = _safe_float(usd.get("total_market_cap"))
            total_vol = _safe_float(usd.get("total_volume_24h"))
            btc_d = _safe_float(d.get("btc_dominance"))
            eth_d = _safe_float(d.get("eth_dominance"))
            stable_mcap = _safe_float(usd.get("stablecoin_market_cap") or d.get("stablecoin_market_cap"))
            if total_mcap and btc_d is not None and eth_d is not None:
                snap = {
                    "source": "CoinMarketCap",
                    "last_updated": str(usd.get("last_updated") or d.get("last_updated") or "")[:19],
                    "total_market_cap_usd": round(total_mcap, 2),
                    "total_volume_24h_usd": round(total_vol, 2) if total_vol is not None else None,
                    "btc_dominance": round(btc_d, 2),
                    "eth_dominance": round(eth_d, 2),
                    "btc_eth_dominance": round(btc_d + eth_d, 2),
                    "stablecoin_market_cap": round(stable_mcap, 2) if stable_mcap is not None else None,
                    "stable_dominance": round((stable_mcap / total_mcap) * 100.0, 2) if (stable_mcap and total_mcap > 0) else None,
                }
                print(
                    f"[CRYPTO] CMC 글로벌 스냅샷 완료: 총시총 ${total_mcap / 1e12:.2f}T, "
                    f"BTC.D {snap['btc_dominance']}%, ETH.D {snap['eth_dominance']}%",
                    flush=True,
                )
                return snap
        print(f"[CRYPTO] CMC 글로벌 비정상 응답(CoinGecko 폴백): error_code={status.get('error_code')}", flush=True)
    except Exception as exc:
        print(f"[CRYPTO] CMC 글로벌 실패(CoinGecko 폴백): {_short_err(exc)}", flush=True)

    # 2) CoinGecko Public API Fallback
    url = "https://api.coingecko.com/api/v3/global"
    resp = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=25)
    resp.raise_for_status()
    d = (resp.json() or {}).get("data") or {}
    total_mcap = _safe_float((d.get("total_market_cap") or {}).get("usd"))
    total_vol = _safe_float((d.get("total_volume") or {}).get("usd"))
    pct = d.get("market_cap_percentage") or {}
    btc_d = _safe_float(pct.get("btc"))
    eth_d = _safe_float(pct.get("eth"))
    usdt_d = _safe_float(pct.get("usdt")) or 0.0
    usdc_d = _safe_float(pct.get("usdc")) or 0.0
    stable_d = round(usdt_d + usdc_d, 2) if (usdt_d > 0 or usdc_d > 0) else None
    updated_ts = d.get("updated_at")
    last_upd = (
        datetime.fromtimestamp(int(updated_ts), tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
        if updated_ts
        else datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
    )
    if not total_mcap or btc_d is None or eth_d is None:
        raise ValueError("CoinGecko /api/v3/global 응답에서 필수 필드를 찾지 못했습니다.")

    snap = {
        "source": "CoinGecko",
        "last_updated": last_upd,
        "total_market_cap_usd": round(total_mcap, 2),
        "total_volume_24h_usd": round(total_vol, 2) if total_vol is not None else None,
        "btc_dominance": round(btc_d, 2),
        "eth_dominance": round(eth_d, 2),
        "btc_eth_dominance": round(btc_d + eth_d, 2),
        "stablecoin_market_cap": round(total_mcap * (stable_d / 100.0), 2) if stable_d is not None else None,
        "stable_dominance": stable_d,
    }
    print(
        f"[CRYPTO] CoinGecko 글로벌 스냅샷 완료: 총시총 ${total_mcap / 1e12:.2f}T, "
        f"BTC.D {snap['btc_dominance']}%, ETH.D {snap['eth_dominance']}%",
        flush=True,
    )
    return snap


def _fetch_coinmetrics_btc_eth():
    """Coin Metrics Community API에서 BTC/ETH 일별 시계열(2015~현재)을 페이지 순회 수집합니다."""
    url = "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics"
    params = {
        "assets": "btc,eth",
        "metrics": "CapMrktCurUSD,CapMVRVCur,PriceUSD,SplyCur",
        "frequency": "1d",
        "page_size": 10000,
        "start_time": "2015-01-01",
    }
    rows = []
    next_url = url
    next_params = params
    for _ in range(10):
        resp = requests.get(next_url, params=next_params, headers={"User-Agent": "Mozilla/5.0"}, timeout=35)
        resp.raise_for_status()
        body = resp.json() or {}
        batch = body.get("data") or []
        rows.extend(batch)
        next_url = body.get("next_page_url")
        next_params = None
        if not next_url:
            break

    by_asset = {"btc": {}, "eth": {}}
    for row in rows:
        asset = str(row.get("asset") or "").lower()
        if asset not in by_asset:
            continue
        dt = str(row.get("time") or "")[:10]
        if len(dt) != 10:
            continue
        by_asset[asset][dt] = {
            "date": dt,
            "price": _safe_float(row.get("PriceUSD")),
            "mcap": _safe_float(row.get("CapMrktCurUSD")),
            "mvrv": _safe_float(row.get("CapMVRVCur")),
            "supply": _safe_float(row.get("SplyCur")),
        }

    btc_daily = [by_asset["btc"][d] for d in sorted(by_asset["btc"].keys())]
    eth_daily = [by_asset["eth"][d] for d in sorted(by_asset["eth"].keys())]
    print(f"[CRYPTO] Coin Metrics 완료: BTC {len(btc_daily)}일, ETH {len(eth_daily)}일", flush=True)
    return btc_daily, eth_daily


def _fetch_yahoo_chart_series(symbol, range_str="10y", interval="1wk"):
    """Yahoo Finance Chart API에서 가격·거래량 시계열을 조회합니다."""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
    resp = requests.get(
        url,
        params={"range": range_str, "interval": interval},
        headers={"User-Agent": "Mozilla/5.0"},
        timeout=25,
    )
    resp.raise_for_status()
    chart = (resp.json() or {}).get("chart") or {}
    results = chart.get("result") or []
    if not results:
        return []
    res0 = results[0]
    timestamps = res0.get("timestamp") or []
    quote = ((res0.get("indicators") or {}).get("quote") or [{}])[0]
    closes = quote.get("close") or []
    volumes = quote.get("volume") or [None] * len(timestamps)
    out = []
    for ts, px, vol in zip(timestamps, closes, volumes):
        val = _safe_float(px)
        if ts is None or val is None:
            continue
        dt = datetime.fromtimestamp(int(ts), tz=timezone.utc).strftime("%Y-%m-%d")
        out.append({"date": dt, "close": val, "volume": _safe_float(vol) or 0.0})
    return out


def _fetch_fng_and_indices(prev_indices):
    """Alternative.me 공포·탐욕, BlockchainCenter 알트코인 시즌, CMC 최신/20/100 지수를 non-fatal로 수집합니다."""
    prev_idx = prev_indices if isinstance(prev_indices, dict) else {}
    indices = {}

    # 1) Alternative.me Fear & Greed (2018-02~present)
    try:
        resp = requests.get("https://api.alternative.me/fng/", params={"limit": 0}, headers={"User-Agent": "Mozilla/5.0"}, timeout=30)
        resp.raise_for_status()
        raw_list = (resp.json() or {}).get("data") or []
        daily_map = {}
        for item in raw_list:
            ts = _safe_float(item.get("timestamp"))
            val = _safe_float(item.get("value"))
            if ts is None or val is None:
                continue
            dt = datetime.fromtimestamp(int(ts), tz=timezone.utc).strftime("%Y-%m-%d")
            daily_map[dt] = {
                "date": dt,
                "value": int(round(val)),
                "classification": str(item.get("value_classification") or "").strip(),
            }
        if daily_map:
            sorted_dates = sorted(daily_map.keys())
            monthly_map = {}
            for dt in sorted_dates:
                monthly_map[dt[:7]] = daily_map[dt]["value"]
            indices["fng_monthly"] = [
                {"date": f"{ym}-01", "value": monthly_map[ym]}
                for ym in sorted(monthly_map.keys())
            ]
            indices["fng_recent_90d"] = [daily_map[dt] for dt in sorted_dates[-90:]]
            indices["fng_latest"] = daily_map[sorted_dates[-1]]
            print(
                f"[CRYPTO] Alternative.me 공포·탐욕 완료: {len(indices['fng_monthly'])}개월 "
                f"(최신 {indices['fng_latest']['date']}: {indices['fng_latest']['value']})",
                flush=True,
            )
    except Exception as exc:
        print(f"[CRYPTO] Alternative.me 공포·탐욕 실패(이전 데이터 유지): {_short_err(exc)}", flush=True)
        for k in ("fng_monthly", "fng_recent_90d", "fng_latest"):
            if prev_idx.get(k):
                indices[k] = prev_idx[k]

    # 1b) CMC Fear & Greed Latest (auxiliary)
    try:
        resp = requests.get(
            "https://pro-api.coinmarketcap.com/public-api/v3/fear-and-greed/latest",
            headers=BROWSER_UA_HEADERS,
            timeout=20,
        )
        resp.raise_for_status()
        body = resp.json() or {}
        if str((body.get("status") or {}).get("error_code")) == "0" and isinstance(body.get("data"), dict):
            d = body["data"]
            v = _safe_float(d.get("value"))
            if v is not None:
                indices["cmc_fng_latest"] = {
                    "value": int(round(v)),
                    "classification": str(d.get("value_classification") or "").strip(),
                    "updated": str(d.get("update_time") or "")[:10],
                }
                print(f"[CRYPTO] CMC 공포·탐욕 최신 완료: {indices['cmc_fng_latest']['value']}", flush=True)
    except Exception as exc:
        print(f"[CRYPTO] CMC 공포·탐욕 최신 실패(무시): {_short_err(exc)}", flush=True)
        if prev_idx.get("cmc_fng_latest"):
            indices["cmc_fng_latest"] = prev_idx["cmc_fng_latest"]

    # 2) BlockchainCenter Altcoin Season (30/90/365d)
    try:
        resp = requests.get(
            "https://api.blockchaincenter.net/api/coin/altcoinseason/",
            headers=BROWSER_UA_HEADERS,
            timeout=30,
        )
        resp.raise_for_status()
        body = resp.json() or {}
        score_obj = body.get("score") if isinstance(body, dict) else None
        if isinstance(score_obj, dict):
            s30_raw = score_obj.get("30") or {}
            s90_raw = score_obj.get("90") or {}
            s365_raw = score_obj.get("365") or {}
            all_dates = sorted(set(s30_raw.keys()) | set(s90_raw.keys()) | set(s365_raw.keys()))
            daily_alt = []
            monthly_alt = {}
            for dt in all_dates:
                if len(str(dt)) < 10:
                    continue
                d_iso = str(dt)[:10]
                v30 = _safe_float(s30_raw.get(dt))
                v90 = _safe_float(s90_raw.get(dt))
                v365 = _safe_float(s365_raw.get(dt))
                if v30 is None and v90 is None and v365 is None:
                    continue
                rec = {
                    "date": d_iso,
                    "s30": int(round(v30)) if v30 is not None else None,
                    "s90": int(round(v90)) if v90 is not None else None,
                    "s365": int(round(v365)) if v365 is not None else None,
                }
                daily_alt.append(rec)
                monthly_alt[d_iso[:7]] = {
                    "date": f"{d_iso[:7]}-01",
                    "s30": rec["s30"],
                    "s90": rec["s90"],
                    "s365": rec["s365"],
                }
            if daily_alt:
                indices["altcoin_season_monthly"] = [monthly_alt[ym] for ym in sorted(monthly_alt.keys())]
                indices["altcoin_season_recent_90d"] = daily_alt[-90:]
                indices["altcoin_season_latest"] = daily_alt[-1]
                print(
                    f"[CRYPTO] BlockchainCenter 알트시즌 완료: {len(indices['altcoin_season_monthly'])}개월 "
                    f"(최신 90D: {indices['altcoin_season_latest']['s90']})",
                    flush=True,
                )
    except Exception as exc:
        print(f"[CRYPTO] BlockchainCenter 알트시즌 실패(이전 데이터 유지): {_short_err(exc)}", flush=True)
        for k in ("altcoin_season_monthly", "altcoin_season_recent_90d", "altcoin_season_latest"):
            if prev_idx.get(k):
                indices[k] = prev_idx[k]

    # 2b) CMC Altcoin Season Latest (auxiliary)
    try:
        resp = requests.get(
            "https://pro-api.coinmarketcap.com/public-api/v1/altcoin-season-index/latest",
            headers=BROWSER_UA_HEADERS,
            timeout=20,
        )
        resp.raise_for_status()
        body = resp.json() or {}
        if str((body.get("status") or {}).get("error_code")) == "0" and isinstance(body.get("data"), dict):
            d = body["data"]
            v = _safe_float(d.get("value") if d.get("value") is not None else d.get("altcoinIndex"))
            if v is not None:
                indices["cmc_altcoin_season_latest"] = {
                    "value": int(round(v)),
                    "updated": str(d.get("updateTime") or d.get("last_updated") or "")[:10],
                }
                print(f"[CRYPTO] CMC 알트시즌 최신 완료: {indices['cmc_altcoin_season_latest']['value']}", flush=True)
    except Exception as exc:
        print(f"[CRYPTO] CMC 알트시즌 최신 실패(무시): {_short_err(exc)}", flush=True)
        if prev_idx.get("cmc_altcoin_season_latest"):
            indices["cmc_altcoin_season_latest"] = prev_idx["cmc_altcoin_season_latest"]

    # 3) CMC 20 & CMC 100 Historical Indices (non-fatal)
    for key, ep in (
        ("cmc20_monthly", "https://pro-api.coinmarketcap.com/public-api/v3/index/cmc20-historical"),
        ("cmc100_monthly", "https://pro-api.coinmarketcap.com/public-api/v3/index/cmc100-historical"),
    ):
        try:
            resp = requests.get(ep, headers=BROWSER_UA_HEADERS, timeout=25)
            resp.raise_for_status()
            body = resp.json() or {}
            if str((body.get("status") or {}).get("error_code")) != "0":
                raise ValueError(f"CMC error_code={(body.get('status') or {}).get('error_code')}")
            data_field = body.get("data")
            raw_pts = []
            if isinstance(data_field, list):
                raw_pts = data_field
            elif isinstance(data_field, dict):
                raw_pts = data_field.get("values") or data_field.get("points") or data_field.get("historical") or []
            daily_pts = []
            for pt in raw_pts:
                if not isinstance(pt, dict):
                    continue
                v = _safe_float(pt.get("value"))
                ts = pt.get("update_time") or pt.get("timestamp") or pt.get("date")
                if v is None or ts is None:
                    continue
                if isinstance(ts, (int, float)) or (isinstance(ts, str) and ts.isdigit()):
                    t_int = int(float(ts))
                    if t_int > 1e12:
                        t_int = int(t_int / 1000)
                    dt_iso = datetime.fromtimestamp(t_int, tz=timezone.utc).strftime("%Y-%m-%d")
                else:
                    dt_iso = str(ts)[:10]
                if len(dt_iso) == 10:
                    daily_pts.append({"date": dt_iso, "value": v})
            monthly = _resample_monthly_last(daily_pts, digits=2)
            if monthly:
                indices[key] = monthly
                print(f"[CRYPTO] {key} 로드 완료: {len(monthly)}개월", flush=True)
            elif prev_idx.get(key):
                indices[key] = prev_idx[key]
        except Exception as exc:
            print(f"[CRYPTO] {key} 로드 실패(이전 데이터 유지): {_short_err(exc)}", flush=True)
            if prev_idx.get(key):
                indices[key] = prev_idx[key]

    # 4) Halving cycle info
    today_utc = datetime.now(timezone.utc).date()
    last_halving = date(2024, 4, 20)
    indices["days_since_halving"] = max(0, (today_utc - last_halving).days)
    indices["halving_dates"] = list(CRYPTO_HALVING_DATES)

    return indices


def _fetch_defillama_free(prev_crypto):
    """DefiLlama 무료 엔드포인트만 사용해 체인 TVL·역사 TVL·DEX/수수료·스테이블코인 데이터를 수집합니다."""
    out = {}

    # 1) All Chains Current TVL Snapshot
    try:
        resp = requests.get("https://api.llama.fi/v2/chains", headers={"User-Agent": "Mozilla/5.0"}, timeout=30)
        resp.raise_for_status()
        chains = resp.json() or []
        valid = []
        for ch in chains:
            if not isinstance(ch, dict):
                continue
            tvl = _safe_float(ch.get("tvl"))
            name = str(ch.get("name") or "").strip()
            if name and tvl is not None and tvl > 0:
                valid.append((name, tvl))
        valid.sort(key=lambda x: x[1], reverse=True)
        total_tvl = sum(v for _, v in valid)
        if total_tvl > 0:
            top10 = valid[:10]
            others_tvl = sum(v for _, v in valid[10:])
            snap = [
                {
                    "name": name,
                    "tvl_b": round(tvl / 1e9, 2),
                    "share_pct": round((tvl / total_tvl) * 100.0, 2),
                }
                for name, tvl in top10
            ]
            if others_tvl > 0:
                snap.append({
                    "name": "Others",
                    "tvl_b": round(others_tvl / 1e9, 2),
                    "share_pct": round((others_tvl / total_tvl) * 100.0, 2),
                })
            out["chain_tvl_snapshot"] = snap
            out["defi_tvl_total_b"] = round(total_tvl / 1e9, 2)
            print(
                f"[CRYPTO] DefiLlama 체인 TVL 스냅샷 완료: 총 ${out['defi_tvl_total_b']}B "
                f"(1위 {snap[0]['name']} {snap[0]['share_pct']}%)",
                flush=True,
            )
    except Exception as exc:
        print(f"[CRYPTO] DefiLlama 체인 스냅샷 실패(이전 데이터 유지): {_short_err(exc)}", flush=True)
        for k in ("chain_tvl_snapshot", "defi_tvl_total_b"):
            if prev_crypto.get(k) is not None:
                out[k] = prev_crypto[k]

    # 2) Total Historical DeFi TVL (monthly compressed $B)
    try:
        resp = requests.get("https://api.llama.fi/v2/historicalChainTvl", headers={"User-Agent": "Mozilla/5.0"}, timeout=30)
        resp.raise_for_status()
        daily = []
        for row in resp.json() or []:
            ts = _safe_float(row.get("date"))
            tvl = _safe_float(row.get("tvl"))
            if ts is None or tvl is None:
                continue
            dt = datetime.fromtimestamp(int(ts), tz=timezone.utc).strftime("%Y-%m-%d")
            daily.append({"date": dt, "value": tvl / 1e9})
        monthly = _resample_monthly_last(daily, digits=2)
        if monthly:
            out["tvl_total_history"] = monthly
            print(f"[CRYPTO] DefiLlama 전체 TVL 역사 완료: {len(monthly)}개월", flush=True)
    except Exception as exc:
        print(f"[CRYPTO] DefiLlama 전체 TVL 역사 실패(이전 데이터 유지): {_short_err(exc)}", flush=True)
        if prev_crypto.get("tvl_total_history"):
            out["tvl_total_history"] = prev_crypto["tvl_total_history"]

    # 3) Per-Chain Historical TVL + Precomputed TVL Share (%)
    chain_monthly_maps = {}
    for ch in TARGET_DEFI_CHAINS:
        try:
            resp = requests.get(
                f"https://api.llama.fi/v2/historicalChainTvl/{ch}",
                headers={"User-Agent": "Mozilla/5.0"},
                timeout=25,
            )
            resp.raise_for_status()
            daily = []
            for row in resp.json() or []:
                ts = _safe_float(row.get("date"))
                tvl = _safe_float(row.get("tvl"))
                if ts is None or tvl is None:
                    continue
                dt = datetime.fromtimestamp(int(ts), tz=timezone.utc).strftime("%Y-%m-%d")
                daily.append({"date": dt, "value": tvl / 1e9})
            monthly = _resample_monthly_last(daily, digits=2)
            if monthly:
                chain_monthly_maps[ch] = _to_monthly_map(monthly)
        except Exception as exc:
            print(f"[CRYPTO] DefiLlama {ch} 역사 TVL 실패(무시): {_short_err(exc)}", flush=True)

    if chain_monthly_maps:
        total_m = _to_monthly_map(out.get("tvl_total_history"))
        all_yms = sorted(set().union(*(m.keys() for m in chain_monthly_maps.values())))
        share_hist = []
        amount_hist = []
        for ym in all_yms:
            row_amt = {"date": f"{ym}-01"}
            sum_chains = 0.0
            for ch in TARGET_DEFI_CHAINS:
                v = round(chain_monthly_maps.get(ch, {}).get(ym, 0.0), 2)
                row_amt[ch] = v
                sum_chains += v
            tot = total_m.get(ym)
            denom = max(tot, sum_chains) if (tot and tot > 0) else sum_chains
            if denom <= 0:
                continue
            others_b = max(0.0, round(denom - sum_chains, 2))
            row_amt["Others"] = others_b
            row_pct = {"date": f"{ym}-01"}
            for ch in TARGET_DEFI_CHAINS:
                row_pct[ch] = round((row_amt[ch] / denom) * 100.0, 2)
            row_pct["Others"] = round((others_b / denom) * 100.0, 2)
            amount_hist.append(row_amt)
            share_hist.append(row_pct)
        if share_hist:
            out["chain_tvl_share_history"] = share_hist
            out["chain_tvl_amount_history"] = amount_hist
            print(
                f"[CRYPTO] DefiLlama 7대 체인 TVL 비중 산출 완료: {len(share_hist)}개월 ({len(chain_monthly_maps)}체인)",
                flush=True,
            )
    else:
        for k in ("chain_tvl_share_history", "chain_tvl_amount_history"):
            if prev_crypto.get(k):
                out[k] = prev_crypto[k]

    # 4) DEX 24h Volume & Protocol Fees 24h Snapshot (Free Overview endpoints ONLY)
    try:
        resp = requests.get(
            "https://api.llama.fi/overview/dexs",
            params={"excludeTotalDataChart": "true"},
            headers={"User-Agent": "Mozilla/5.0"},
            timeout=25,
        )
        resp.raise_for_status()
        val = _safe_float((resp.json() or {}).get("total24h"))
        if val is not None:
            out["dex_volume_24h_b"] = round(val / 1e9, 2)
            print(f"[CRYPTO] DefiLlama DEX 24h 거래대금 완료: ${out['dex_volume_24h_b']}B", flush=True)
    except Exception as exc:
        print(f"[CRYPTO] DefiLlama DEX 24h 실패(이전 데이터 유지): {_short_err(exc)}", flush=True)
        if prev_crypto.get("dex_volume_24h_b") is not None:
            out["dex_volume_24h_b"] = prev_crypto["dex_volume_24h_b"]

    try:
        resp = requests.get(
            "https://api.llama.fi/overview/fees",
            params={"excludeChart": "true"},
            headers={"User-Agent": "Mozilla/5.0"},
            timeout=25,
        )
        resp.raise_for_status()
        val = _safe_float((resp.json() or {}).get("total24h"))
        if val is not None:
            out["protocol_fees_24h_m"] = round(val / 1e6, 2)
            print(f"[CRYPTO] DefiLlama 프로토콜 수수료 24h 완료: ${out['protocol_fees_24h_m']}M", flush=True)
    except Exception as exc:
        print(f"[CRYPTO] DefiLlama 수수료 24h 실패(이전 데이터 유지): {_short_err(exc)}", flush=True)
        if prev_crypto.get("protocol_fees_24h_m") is not None:
            out["protocol_fees_24h_m"] = prev_crypto["protocol_fees_24h_m"]

    # 5) Stablecoins Total Market Cap History ("On-Chain M2")
    try:
        resp = requests.get(
            "https://stablecoins.llama.fi/stablecoincharts/all",
            headers={"User-Agent": "Mozilla/5.0"},
            timeout=30,
        )
        resp.raise_for_status()
        daily = []
        for row in resp.json() or []:
            if not isinstance(row, dict):
                continue
            ts_raw = row.get("date")
            circ = row.get("totalCirculatingUSD") or {}
            usd_val = _safe_float(circ.get("peggedUSD"))
            if ts_raw is None or usd_val is None or usd_val <= 0:
                continue
            dt = datetime.fromtimestamp(int(ts_raw), tz=timezone.utc).strftime("%Y-%m-%d")
            daily.append({"date": dt, "value": usd_val / 1e9})
        daily.sort(key=lambda x: x["date"])
        if daily:
            monthly = _resample_monthly_last(daily, digits=2)
            out["stable_mcap_history"] = monthly
            latest_b = daily[-1]["value"]
            out["stable_mcap_b"] = round(latest_b, 2)
            if len(daily) > 30 and daily[-31]["value"] > 0:
                prev30 = daily[-31]["value"]
                out["stable_30d_chg_b"] = round(latest_b - prev30, 2)
                out["stable_30d_chg_pct"] = round(((latest_b / prev30) - 1.0) * 100.0, 2)
            if len(daily) > 90 and daily[-91]["value"] > 0:
                prev90 = daily[-91]["value"]
                out["stable_90d_chg_b"] = round(latest_b - prev90, 2)
                out["stable_90d_chg_pct"] = round(((latest_b / prev90) - 1.0) * 100.0, 2)
            print(
                f"[CRYPTO] DefiLlama 스테이블코인 시총 완료: {len(monthly)}개월 "
                f"(최신 ${out['stable_mcap_b']}B, 30D {out.get('stable_30d_chg_pct')}%)",
                flush=True,
            )
    except Exception as exc:
        print(f"[CRYPTO] DefiLlama 스테이블코인 역사 실패(이전 데이터 유지): {_short_err(exc)}", flush=True)
        for k in (
            "stable_mcap_history",
            "stable_mcap_b",
            "stable_30d_chg_b",
            "stable_30d_chg_pct",
            "stable_90d_chg_b",
            "stable_90d_chg_pct",
        ):
            if prev_crypto.get(k) is not None:
                out[k] = prev_crypto[k]

    # 6) Stablecoins Current Breakdown (pegType == "peggedUSD" ONLY)
    try:
        resp = requests.get(
            "https://stablecoins.llama.fi/stablecoins",
            params={"includePrices": "false"},
            headers={"User-Agent": "Mozilla/5.0"},
            timeout=30,
        )
        resp.raise_for_status()
        pegged = (resp.json() or {}).get("peggedAssets") or []
        usd_assets = []
        for asset in pegged:
            if not isinstance(asset, dict):
                continue
            if asset.get("pegType") != "peggedUSD":
                continue
            circ = asset.get("circulating") or {}
            mcap = _safe_float(circ.get("peggedUSD"))
            if mcap is None or mcap <= 0:
                continue
            usd_assets.append({
                "symbol": str(asset.get("symbol") or "").strip(),
                "name": str(asset.get("name") or "").strip(),
                "mcap_usd": mcap,
            })
        usd_assets.sort(key=lambda x: x["mcap_usd"], reverse=True)
        total_usd_stable = sum(a["mcap_usd"] for a in usd_assets)
        if total_usd_stable > 0:
            top6 = usd_assets[:6]
            others_usd = sum(a["mcap_usd"] for a in usd_assets[6:])
            breakdown = [
                {
                    "symbol": a["symbol"],
                    "name": a["name"],
                    "mcap_b": round(a["mcap_usd"] / 1e9, 2),
                    "share_pct": round((a["mcap_usd"] / total_usd_stable) * 100.0, 2),
                }
                for a in top6
            ]
            if others_usd > 0:
                breakdown.append({
                    "symbol": "Others",
                    "name": "기타 USD 스테이블",
                    "mcap_b": round(others_usd / 1e9, 2),
                    "share_pct": round((others_usd / total_usd_stable) * 100.0, 2),
                })
            usdt_usdc_pct = sum(
                b["share_pct"] for b in breakdown if b["symbol"].upper() in {"USDT", "USDC"}
            )
            out["stable_breakdown"] = breakdown
            out["usdt_usdc_share_pct"] = round(usdt_usdc_pct, 2)
            print(
                f"[CRYPTO] 스테이블코인 비중 완료: 상위 6종 (USDT+USDC {out['usdt_usdc_share_pct']}%)",
                flush=True,
            )
    except Exception as exc:
        print(f"[CRYPTO] 스테이블코인 비중 실패(이전 데이터 유지): {_short_err(exc)}", flush=True)
        for k in ("stable_breakdown", "usdt_usdc_share_pct"):
            if prev_crypto.get(k) is not None:
                out[k] = prev_crypto[k]

    return out


def _parse_farside_flows(html_text):
    """Farside Investors HTML 테이블에서 일별 날짜와 Total(US$m) 순유입을 best-effort로 추출합니다."""
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", html_text, flags=re.IGNORECASE | re.DOTALL)
    out = []
    for row_html in rows:
        cells = re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row_html, flags=re.IGNORECASE | re.DOTALL)
        if len(cells) < 3:
            continue
        cleaned = [re.sub(r"<[^>]+>", "", c).replace("&nbsp;", " ").strip() for c in cells]
        raw_dt = cleaned[0]
        iso_dt = None
        for fmt in ("%d %b %Y", "%d-%b-%Y", "%Y-%m-%d"):
            try:
                iso_dt = datetime.strptime(raw_dt, fmt).strftime("%Y-%m-%d")
                break
            except ValueError:
                continue
        if not iso_dt:
            continue
        raw_total = cleaned[-1].replace(",", "").strip()
        if not raw_total or raw_total in {"-", "—", "0.0", "0"}:
            if raw_total in {"0.0", "0"}:
                out.append({"date": iso_dt, "value": 0.0})
            continue
        neg = False
        if raw_total.startswith("(") and raw_total.endswith(")"):
            neg = True
            raw_total = raw_total[1:-1].strip()
        val = _safe_float(raw_total)
        if val is not None:
            if neg:
                val = -abs(val)
            out.append({"date": iso_dt, "value": round(val, 1)})
    return out


def _fetch_institutional_proxies(prev_crypto):
    """Yahoo Finance 현물 ETF 월간 달러 거래대금 및 Farside 일별 순유입(best-effort)을 수집합니다."""
    out = {}

    btc_etfs = ("IBIT", "FBTC", "GBTC", "BITB", "ARKB")
    eth_etfs = ("ETHA", "ETHE")
    proxy_stocks = ("MSTR", "COIN")

    btc_monthly_vol = {}
    eth_monthly_vol = {}
    proxy_monthly_close = {}

    for group_name, syms, target_vol_map in (
        ("BTC ETF", btc_etfs, btc_monthly_vol),
        ("ETH ETF", eth_etfs, eth_monthly_vol),
    ):
        ok_cnt = 0
        for sym in syms:
            try:
                rows = _fetch_yahoo_chart_series(sym, range_str="2y", interval="1d")
                for r in rows:
                    ym = r["date"][:7]
                    dvol_b = (r["close"] * r["volume"]) / 1e9
                    target_vol_map[ym] = target_vol_map.get(ym, 0.0) + dvol_b
                if rows:
                    ok_cnt += 1
            except Exception as exc:
                print(f"[CRYPTO] Yahoo {sym} 로드 실패(무시): {_short_err(exc)}", flush=True)
        print(f"[CRYPTO] Yahoo {group_name} 거래대금 완료: {ok_cnt}/{len(syms)}종", flush=True)

    for sym in proxy_stocks:
        try:
            rows = _fetch_yahoo_chart_series(sym, range_str="2y", interval="1d")
            daily = [{"date": r["date"], "value": r["close"]} for r in rows]
            monthly = _resample_monthly_last(daily, digits=2)
            if monthly:
                proxy_monthly_close[sym] = monthly
        except Exception as exc:
            print(f"[CRYPTO] Yahoo {sym} 로드 실패(무시): {_short_err(exc)}", flush=True)

    if btc_monthly_vol:
        out["btc_etf_monthly_dollar_vol"] = _map_to_series(btc_monthly_vol, digits=2)
    elif prev_crypto.get("btc_etf_monthly_dollar_vol"):
        out["btc_etf_monthly_dollar_vol"] = prev_crypto["btc_etf_monthly_dollar_vol"]

    if eth_monthly_vol:
        out["eth_etf_monthly_dollar_vol"] = _map_to_series(eth_monthly_vol, digits=2)
    elif prev_crypto.get("eth_etf_monthly_dollar_vol"):
        out["eth_etf_monthly_dollar_vol"] = prev_crypto["eth_etf_monthly_dollar_vol"]

    if proxy_monthly_close:
        out["proxy_stocks"] = proxy_monthly_close
    elif prev_crypto.get("proxy_stocks"):
        out["proxy_stocks"] = prev_crypto["proxy_stocks"]

    # Best-Effort Farside Investors Daily Spot ETF Net Flows (never fail)
    prev_flows = prev_crypto.get("etf_flow_history") if isinstance(prev_crypto.get("etf_flow_history"), dict) else {}
    flows = {"btc": list(prev_flows.get("btc") or []), "eth": list(prev_flows.get("eth") or [])}
    farside_targets = (
        ("btc", ("https://farside.co.uk/btc/",)),
        ("eth", ("https://farside.co.uk/eth/", "https://farside.co.uk/ethereum-etf-flow-all-data/")),
    )
    for asset_key, urls in farside_targets:
        parsed_rows = []
        for url in urls:
            try:
                resp = requests.get(url, headers=BROWSER_UA_HEADERS, allow_redirects=True, timeout=20)
                if resp.status_code != 200:
                    print(f"[CRYPTO] Farside {asset_key.upper()} HTTP {resp.status_code}(무시)", flush=True)
                    continue
                parsed_rows = _parse_farside_flows(resp.text)
                if parsed_rows:
                    break
            except Exception as exc:
                print(f"[CRYPTO] Farside {asset_key.upper()} 실패(무시): {_short_err(exc)}", flush=True)
        if parsed_rows:
            merged_map = {item["date"]: item["value"] for item in flows[asset_key] if isinstance(item, dict) and item.get("date")}
            for item in parsed_rows:
                merged_map[item["date"]] = item["value"]
            sorted_dts = sorted(merged_map.keys())[-180:]
            flows[asset_key] = [{"date": d, "value": merged_map[d]} for d in sorted_dts]
            print(f"[CRYPTO] Farside {asset_key.upper()} 순유입 누적 완료: {len(flows[asset_key])}일", flush=True)

    if flows["btc"] or flows["eth"]:
        out["etf_flow_history"] = flows

    return out


def collect_crypto_data(payload, prev_crypto=None):
    """100% 무료·무키 암호화폐·온체인·기관 프록시·타 자산 시총 비교 데이터를 수집·산출합니다."""
    prev = prev_crypto if isinstance(prev_crypto, dict) else {}
    crypto = {}

    # 1) Global Snapshot (CMC -> CoinGecko fallback)
    global_snap = None
    try:
        global_snap = _fetch_crypto_global_snapshot()
        crypto["global_snapshot"] = global_snap
    except Exception as exc:
        print(f"[CRYPTO] 글로벌 스냅샷 전체 실패(이전 데이터 유지): {_short_err(exc)}", flush=True)
        if prev.get("global_snapshot"):
            global_snap = prev["global_snapshot"]
            crypto["global_snapshot"] = global_snap

    # 2) BTC & ETH Long-Term Series (Coin Metrics -> FRED/Yahoo fallback)
    btc_daily = []
    eth_daily = []
    try:
        btc_daily, eth_daily = _fetch_coinmetrics_btc_eth()
    except Exception as exc:
        print(f"[CRYPTO] Coin Metrics 실패(FRED/Yahoo 폴백 시도): {_short_err(exc)}", flush=True)

    # Supplement or fallback prices via FRED CBBTCUSD / CBETHUSD & Yahoo BTC-USD / ETH-USD
    if len(btc_daily) < 30:
        try:
            fred_btc = fetch_fred("CBBTCUSD", "2015-01-01")
            if fred_btc:
                btc_daily = [{"date": x["date"], "price": x["value"], "mcap": None, "mvrv": None, "supply": None} for x in fred_btc]
                print(f"[CRYPTO] FRED CBBTCUSD 폴백 로드: {len(btc_daily)}일", flush=True)
        except Exception as exc:
            print(f"[CRYPTO] FRED CBBTCUSD 폴백 실패(Yahoo 시도): {_short_err(exc)}", flush=True)
            try:
                yh_btc = _fetch_yahoo_chart_series("BTC-USD", range_str="10y", interval="1wk")
                if yh_btc:
                    btc_daily = [{"date": x["date"], "price": x["close"], "mcap": None, "mvrv": None, "supply": None} for x in yh_btc]
                    print(f"[CRYPTO] Yahoo BTC-USD 폴백 로드: {len(btc_daily)}주", flush=True)
            except Exception as exc2:
                print(f"[CRYPTO] Yahoo BTC-USD 폴백 실패: {_short_err(exc2)}", flush=True)

    if len(eth_daily) < 30:
        try:
            fred_eth = fetch_fred("CBETHUSD", "2016-01-01")
            if fred_eth:
                eth_daily = [{"date": x["date"], "price": x["value"], "mcap": None, "mvrv": None, "supply": None} for x in fred_eth]
                print(f"[CRYPTO] FRED CBETHUSD 폴백 로드: {len(eth_daily)}일", flush=True)
        except Exception as exc:
            print(f"[CRYPTO] FRED CBETHUSD 폴백 실패(Yahoo 시도): {_short_err(exc)}", flush=True)
            try:
                yh_eth = _fetch_yahoo_chart_series("ETH-USD", range_str="10y", interval="1wk")
                if yh_eth:
                    eth_daily = [{"date": x["date"], "price": x["close"], "mcap": None, "mvrv": None, "supply": None} for x in yh_eth]
                    print(f"[CRYPTO] Yahoo ETH-USD 폴백 로드: {len(eth_daily)}주", flush=True)
            except Exception as exc2:
                print(f"[CRYPTO] Yahoo ETH-USD 폴백 실패: {_short_err(exc2)}", flush=True)

    # Precompute BTC/ETH metrics on daily array, compress to monthly (+ recent 90d)
    if btc_daily:
        btc_prices_d = [{"date": r["date"], "value": r["price"]} for r in btc_daily if r.get("price") is not None]
        btc_mcaps_d = [{"date": r["date"], "value": r["mcap"]} for r in btc_daily if r.get("mcap") is not None]
        btc_mvrvs_d = [{"date": r["date"], "value": r["mvrv"]} for r in btc_daily if r.get("mvrv") is not None]

        crypto["btc_price"] = _resample_monthly_last(btc_prices_d, digits=2)
        if btc_mcaps_d:
            crypto["btc_mcap_usd"] = _resample_monthly_last(btc_mcaps_d, digits=0)
        if btc_mvrvs_d:
            crypto["btc_mvrv"] = _resample_monthly_last(btc_mvrvs_d, digits=3)

        # 200D MA, Mayer Multiple, ATH, Drawdown
        ma200_d = []
        mayer_d = []
        dd_d = []
        running_ath = 0.0
        window = []
        win_sum = 0.0
        for item in btc_prices_d:
            px = item["value"]
            dt = item["date"]
            if px > running_ath:
                running_ath = px
            if running_ath > 0:
                dd_d.append({"date": dt, "value": ((px / running_ath) - 1.0) * 100.0})
            window.append(px)
            win_sum += px
            if len(window) > 200:
                win_sum -= window.pop(0)
            if len(window) == 200:
                ma = win_sum / 200.0
                ma200_d.append({"date": dt, "value": ma})
                if ma > 0:
                    mayer_d.append({"date": dt, "value": px / ma})

        if ma200_d:
            crypto["btc_200d_ma"] = _resample_monthly_last(ma200_d, digits=2)
            crypto["btc_mayer_multiple"] = _resample_monthly_last(mayer_d, digits=3)
        if dd_d:
            crypto["btc_drawdown_pct"] = _resample_monthly_last(dd_d, digits=2)
            crypto["btc_ath"] = round(running_ath, 2)
            crypto["btc_latest_drawdown_pct"] = round(dd_d[-1]["value"], 2)

        # 200W MA from weekly closes
        weekly_map = {}
        for item in btc_prices_d:
            try:
                y, m, d = map(int, item["date"].split("-"))
                iso_y, iso_w, _ = date(y, m, d).isocalendar()
                weekly_map[(iso_y, iso_w)] = (item["date"], item["value"])
            except Exception:
                continue
        weekly_list = [weekly_map[k] for k in sorted(weekly_map.keys())]
        ma200w_pts = []
        w_win = []
        w_sum = 0.0
        for dt, px in weekly_list:
            w_win.append(px)
            w_sum += px
            if len(w_win) > 200:
                w_sum -= w_win.pop(0)
            if len(w_win) == 200:
                ma200w_pts.append({"date": dt, "value": w_sum / 200.0})
        if ma200w_pts:
            crypto["btc_200w_ma"] = _resample_monthly_last(ma200w_pts, digits=2)

        # Recent 90d BTC summary
        crypto["btc_recent_90d"] = [
            {"date": item["date"], "value": round(item["value"], 2)}
            for item in btc_prices_d[-90:]
        ]
    else:
        for k in (
            "btc_price", "btc_mcap_usd", "btc_mvrv", "btc_200d_ma",
            "btc_mayer_multiple", "btc_200w_ma", "btc_drawdown_pct",
            "btc_ath", "btc_latest_drawdown_pct", "btc_recent_90d",
        ):
            if prev.get(k) is not None:
                crypto[k] = prev[k]

    if eth_daily:
        eth_prices_d = [{"date": r["date"], "value": r["price"]} for r in eth_daily if r.get("price") is not None]
        eth_mcaps_d = [{"date": r["date"], "value": r["mcap"]} for r in eth_daily if r.get("mcap") is not None]
        eth_mvrvs_d = [{"date": r["date"], "value": r["mvrv"]} for r in eth_daily if r.get("mvrv") is not None]

        crypto["eth_price"] = _resample_monthly_last(eth_prices_d, digits=2)
        if eth_mcaps_d:
            crypto["eth_mcap_usd"] = _resample_monthly_last(eth_mcaps_d, digits=0)
        if eth_mvrvs_d:
            crypto["eth_mvrv"] = _resample_monthly_last(eth_mvrvs_d, digits=3)
    else:
        for k in ("eth_price", "eth_mcap_usd", "eth_mvrv"):
            if prev.get(k) is not None:
                crypto[k] = prev[k]

    # ETH/BTC Ratio (monthly)
    btc_p_m = _to_monthly_map(crypto.get("btc_price"))
    eth_p_m = _to_monthly_map(crypto.get("eth_price"))
    eth_btc = []
    for ym in sorted(set(btc_p_m.keys()) & set(eth_p_m.keys())):
        if btc_p_m[ym] > 0:
            eth_btc.append({"date": f"{ym}-01", "value": round(eth_p_m[ym] / btc_p_m[ym], 5)})
    if eth_btc:
        crypto["eth_btc_ratio"] = eth_btc
    elif prev.get("eth_btc_ratio"):
        crypto["eth_btc_ratio"] = prev["eth_btc_ratio"]

    # 3) Famous Crypto Indices (Alternative.me, BlockchainCenter, CMC)
    crypto["indices"] = _fetch_fng_and_indices(prev.get("indices"))

    # 4) DefiLlama Free Data (TVL, Chains, DEX/Fees, Stablecoins)
    llama = _fetch_defillama_free(prev)
    crypto.update(llama)

    # 1b) Update daily cumulative dominance_history now that stable_mcap_b is available
    dom_hist = list(prev.get("dominance_history") or [])
    if global_snap and global_snap.get("total_market_cap_usd"):
        today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        tot_mcap = float(global_snap["total_market_cap_usd"])
        btc_d = float(global_snap["btc_dominance"])
        eth_d = float(global_snap["eth_dominance"])
        btc_eth_d = round(btc_d + eth_d, 2)
        stable_d = global_snap.get("stable_dominance")
        if stable_d is None and crypto.get("stable_mcap_b") and tot_mcap > 0:
            stable_d = round(((float(crypto["stable_mcap_b"]) * 1e9) / tot_mcap) * 100.0, 2)
            global_snap["stable_dominance"] = stable_d
        others_d = round(max(0.0, 100.0 - btc_eth_d - (float(stable_d) if stable_d is not None else 0.0)), 2)

        dom_by_date = {
            str(item["date"])[:10]: item
            for item in dom_hist
            if isinstance(item, dict) and item.get("date")
        }
        dom_by_date[today_str] = {
            "date": today_str,
            "total_mcap": round(tot_mcap, 2),
            "btc_d": round(btc_d, 2),
            "eth_d": round(eth_d, 2),
            "btc_eth_d": btc_eth_d,
            "others_d": others_d,
            "stable_d": round(float(stable_d), 2) if stable_d is not None else None,
        }
        sorted_dts = sorted(dom_by_date.keys())[-2000:]
        crypto["dominance_history"] = [dom_by_date[d] for d in sorted_dts]
    elif dom_hist:
        crypto["dominance_history"] = dom_hist

    # 2b) Long-term relative share history (2015~present): BTC vs ETH vs Stablecoins
    btc_mcap_m = _to_monthly_map(crypto.get("btc_mcap_usd"))
    eth_mcap_m = _to_monthly_map(crypto.get("eth_mcap_usd"))
    stable_b_m = _to_monthly_map(crypto.get("stable_mcap_history"))
    share_yms = sorted(btc_mcap_m.keys())
    btc_eth_share = []
    for ym in share_yms:
        b_v = btc_mcap_m.get(ym, 0.0)
        e_v = eth_mcap_m.get(ym, 0.0)
        s_v = stable_b_m.get(ym, 0.0) * 1e9
        denom = b_v + e_v + s_v
        if denom > 0:
            btc_eth_share.append({
                "date": f"{ym}-01",
                "btc_pct": round((b_v / denom) * 100.0, 2),
                "eth_pct": round((e_v / denom) * 100.0, 2),
                "stable_pct": round((s_v / denom) * 100.0, 2),
            })
    if btc_eth_share:
        crypto["btc_eth_share_history"] = btc_eth_share
    elif prev.get("btc_eth_share_history"):
        crypto["btc_eth_share_history"] = prev["btc_eth_share_history"]

    # 5) Institutional Proxies (US Spot ETFs + Farside Best-Effort)
    inst = _fetch_institutional_proxies(prev)
    crypto.update(inst)

    # 6) Crypto vs Other Asset Classes Market Cap Comparison
    try:
        gold_series = (payload.get("commodities") or {}).get("gold_usd_oz") or []
        gold_m = _to_monthly_map(gold_series)
        latest_gold_oz = gold_series[-1]["value"] if gold_series else None
        if latest_gold_oz is None:
            try:
                yh_gold = _fetch_yahoo_chart_series("GC=F", range_str="1mo", interval="1d")
                if yh_gold:
                    latest_gold_oz = yh_gold[-1]["close"]
            except Exception:
                latest_gold_oz = None

        gold_mcap_usd = (
            GOLD_TONNES_WGC * TROY_OZ_PER_TONNE * float(latest_gold_oz)
            if latest_gold_oz
            else None
        )

        z1_series = (payload.get("valuation") or {}).get("z1_mcap") or []
        us_eq_mcap_usd = float(z1_series[-1]["value"]) * 1e6 if z1_series else None

        m2_series = (payload.get("liquidity") or {}).get("m2") or []
        m2_m = _to_monthly_map(m2_series)
        us_m2_usd = float(m2_series[-1]["value"]) * 1e9 if m2_series else None

        latest_btc_mcap = (
            crypto["btc_mcap_usd"][-1]["value"]
            if crypto.get("btc_mcap_usd")
            else None
        )
        latest_total_crypto = (
            global_snap.get("total_market_cap_usd")
            if isinstance(global_snap, dict)
            else None
        )

        comp = {
            "btc_t": round(latest_btc_mcap / 1e12, 3) if latest_btc_mcap else None,
            "total_crypto_t": round(latest_total_crypto / 1e12, 3) if latest_total_crypto else None,
            "gold_t": round(gold_mcap_usd / 1e12, 2) if gold_mcap_usd else None,
            "us_m2_t": round(us_m2_usd / 1e12, 2) if us_m2_usd else None,
            "us_equities_t": round(us_eq_mcap_usd / 1e12, 2) if us_eq_mcap_usd else None,
            "global_equities_t": round(GLOBAL_EQUITIES_REF / 1e12, 1),
            "global_bonds_t": round(GLOBAL_BONDS_REF / 1e12, 1),
            "btc_pct_of_gold": round((latest_btc_mcap / gold_mcap_usd) * 100.0, 2) if (latest_btc_mcap and gold_mcap_usd) else None,
            "crypto_pct_of_gold": round((latest_total_crypto / gold_mcap_usd) * 100.0, 2) if (latest_total_crypto and gold_mcap_usd) else None,
            "btc_pct_of_m2": round((latest_btc_mcap / us_m2_usd) * 100.0, 2) if (latest_btc_mcap and us_m2_usd) else None,
            "crypto_pct_of_m2": round((latest_total_crypto / us_m2_usd) * 100.0, 2) if (latest_total_crypto and us_m2_usd) else None,
            "crypto_pct_of_us_equities": round((latest_total_crypto / us_eq_mcap_usd) * 100.0, 2) if (latest_total_crypto and us_eq_mcap_usd) else None,
            "crypto_pct_of_global_equities": round((latest_total_crypto / GLOBAL_EQUITIES_REF) * 100.0, 2) if latest_total_crypto else None,
            "crypto_pct_of_global_bonds": round((latest_total_crypto / GLOBAL_BONDS_REF) * 100.0, 2) if latest_total_crypto else None,
        }
        crypto["asset_comparison_snapshot"] = comp

        # Monthly historical crypto vs assets ratios
        dom_m = {}
        for item in crypto.get("dominance_history") or []:
            if item.get("date") and item.get("total_mcap"):
                dom_m[str(item["date"])[:7]] = float(item["total_mcap"])

        vs_hist = []
        for ym in sorted(btc_mcap_m.keys()):
            b_mcap = btc_mcap_m[ym]
            g_oz = gold_m.get(ym)
            g_mcap = GOLD_TONNES_WGC * TROY_OZ_PER_TONNE * g_oz if g_oz else None
            m2_val = m2_m.get(ym) * 1e9 if ym in m2_m else None
            tot_c = dom_m.get(ym)
            if tot_c is None:
                tot_c = b_mcap + eth_mcap_m.get(ym, 0.0) + stable_b_m.get(ym, 0.0) * 1e9
            rec = {
                "date": f"{ym}-01",
                "btc_pct_of_gold": round((b_mcap / g_mcap) * 100.0, 2) if g_mcap else None,
                "btc_pct_of_m2": round((b_mcap / m2_val) * 100.0, 2) if m2_val else None,
                "crypto_pct_of_gold": round((tot_c / g_mcap) * 100.0, 2) if (tot_c and g_mcap) else None,
            }
            if rec["btc_pct_of_gold"] is not None or rec["btc_pct_of_m2"] is not None:
                vs_hist.append(rec)
        if vs_hist:
            crypto["crypto_vs_assets_history"] = vs_hist
        print(
            f"[CRYPTO] 타 자산 시총 비교 완료: BTC/금 {comp.get('btc_pct_of_gold')}%, "
            f"크립토/M2 {comp.get('crypto_pct_of_m2')}% ({len(vs_hist)}개월)",
            flush=True,
        )
    except Exception as exc:
        print(f"[CRYPTO] 타 자산 시총 비교 실패(이전 데이터 유지): {_short_err(exc)}", flush=True)
        for k in ("asset_comparison_snapshot", "crypto_vs_assets_history"):
            if prev.get(k):
                crypto[k] = prev[k]

    return crypto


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
    crypto = payload.get("crypto", {})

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
        "crypto": {
            "total_mcap_t": round(float((crypto.get("global_snapshot") or {}).get("total_market_cap_usd")) / 1e12, 3)
            if (crypto.get("global_snapshot") or {}).get("total_market_cap_usd") else None,
            "btc_price": val(crypto.get("btc_price"), scale=1.0, digits=0),
            "eth_price": val(crypto.get("eth_price"), scale=1.0, digits=0),
            "btc_d": (crypto.get("global_snapshot") or {}).get("btc_dominance"),
            "eth_d": (crypto.get("global_snapshot") or {}).get("eth_dominance"),
            "btc_eth_d": (crypto.get("global_snapshot") or {}).get("btc_eth_dominance"),
            "fear_greed": ((crypto.get("indices") or {}).get("fng_latest") or {}).get("value"),
            "altcoin_season_90d": ((crypto.get("indices") or {}).get("altcoin_season_latest") or {}).get("s90"),
            "defi_tvl_b": crypto.get("defi_tvl_total_b"),
            "top_chain": (crypto.get("chain_tvl_snapshot") or [{}])[0].get("name")
            if crypto.get("chain_tvl_snapshot") else None,
            "stable_mcap_b": crypto.get("stable_mcap_b"),
            "stable_30d_chg_pct": crypto.get("stable_30d_chg_pct"),
            "btc_mvrv": val(crypto.get("btc_mvrv"), scale=1.0, digits=2),
            "mayer_multiple": val(crypto.get("btc_mayer_multiple"), scale=1.0, digits=3),
            "eth_btc_ratio": val(crypto.get("eth_btc_ratio"), scale=1.0, digits=5),
            "btc_pct_of_gold": (crypto.get("asset_comparison_snapshot") or {}).get("btc_pct_of_gold"),
            "crypto_pct_of_m2": (crypto.get("asset_comparison_snapshot") or {}).get("crypto_pct_of_m2"),
            "btc_drawdown_pct": crypto.get("btc_latest_drawdown_pct"),
            "days_since_halving": (crypto.get("indices") or {}).get("days_since_halving"),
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

    for tab in ("liquidity", "inflation", "rates", "credit", "valuation", "commodities", "crypto"):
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
        "4. 점수 기준: liquidity(0=극심 긴축 ~ 100=매우 풍부), rates(0=안정 ~ 100=부채·금리 위험 극심), credit(0=매우 안정 ~ 100=신용경색 위험), valuation(0=역사적 저평가 ~ 100=역사적 고평가 부담 극심), commodities(0=실물 인플레·안전선호 안정 ~ 100=실물 인플레·안전선호 경계 극심), crypto(0=침체·극단 공포 ~ 100=시장 과열·극단 탐욕).\n\n"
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
        '  "commodities": { "badge": "국면 뱃지 (예: 안전선호 · 에너지 경계)", "score": 0~100정수, "headline": "핵심 한 줄 제목", "summary": "2문장 요약 (반드시 제공된 수치만 인용)" },\n'
        '  "crypto":      { "badge": "국면 뱃지 (예: 극단 공포 · BTC 방어)", "score": 0~100정수, "headline": "핵심 한 줄 제목", "summary": "2문장 요약 (반드시 제공된 수치만 인용)" }\n'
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

    prev_crypto = _load_previous_crypto("data.json")
    try:
        payload["crypto"] = collect_crypto_data(payload, prev_crypto=prev_crypto)
    except Exception as exc:
        print(f"[CRYPTO] 암호화폐 수집 중 예기치 못한 오류(이전 데이터 유지): {_short_err(exc)}", flush=True)
        if prev_crypto:
            payload["crypto"] = prev_crypto
        else:
            payload["crypto"] = {}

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
