import os
import re
import json
import time
import requests
from datetime import datetime, timezone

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


def build_macro_snapshot(payload):
    """수집된 공식 시계열에서 Gemini 프롬프트용 최신 핵심 수치 스냅샷을 추출합니다."""
    labor = payload.get("labor", {})
    liq = payload.get("liquidity", {})
    inf = payload.get("inflation", {})
    rates = payload.get("rates", {})
    credit = payload.get("credit", {})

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

    for tab in ("liquidity", "inflation", "rates", "credit"):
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
        "아래 제공된 미국 공식 거시경제 최신 수치 스냅샷만 근거로 5개 섹션 종합 진단 JSON을 작성하세요.\n\n"
        "[필수 규칙]\n"
        "1. 반드시 제공된 JSON 스냅샷 안의 공식 수치만 인용하고, 제공되지 않은 숫자는 절대 지어내지 마세요.\n"
        "2. 모든 텍스트는 자연스럽고 간결한 한국어로 작성하세요.\n"
        "3. 아래 JSON 스키마 키 이름과 타입을 정확히 지키고 순수 JSON 객체만 출력하세요.\n"
        "4. 점수 기준: liquidity(0=극심 긴축 ~ 100=매우 풍부), rates(0=안정 ~ 100=부채·금리 위험 극심), credit(0=매우 안정 ~ 100=신용경색 위험).\n\n"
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
        '  "liquidity": { "badge": "국면 뱃지", "score": 0~100정수, "headline": "한 줄 제목", "summary": "2문장 요약" },\n'
        '  "inflation": { "badge": "국면 뱃지", "headline": "한 줄 제목", "summary": "2문장 요약" },\n'
        '  "rates":     { "badge": "일드커브 국면", "score": 0~100정수, "headline": "한 줄 제목", "summary": "2문장 요약" },\n'
        '  "credit":    { "badge": "국면 뱃지", "score": 0~100정수, "headline": "한 줄 제목", "summary": "2문장 요약" }\n'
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
