import os
import json
import requests
from datetime import datetime, timezone

FRED_KEY = os.environ["FRED_API_KEY"]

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
    with open("data.json", "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)

if __name__ == "__main__":
    main()
