"""Pull C002 식품(첨가물)품목제조보고(원재료) from 식품안전나라.

URL format (filters are path segments, not query strings):
    http://openapi.foodsafetykorea.go.kr/api/{key}/C002/json/{start}/{end}[/FIELD=value]

Response shape:
    {"C002": {"total_count": "...", "row": [...], "RESULT": {"CODE": "INFO-000", "MSG": ...}}}

Two modes:
    bulk   — page through the whole table, 1,000 rows per call, resumable
    lookup — fetch one product by 품목제조보고번호
"""
import os
import sys
import time
import requests
from dotenv import load_dotenv
from src.db import get_conn, init_db


load_dotenv()

API_BASE = "http://openapi.foodsafetykorea.go.kr/api"
SERVICE = "C002"
PAGE = 1000                      # max rows the API returns per call
OK_CODES = {"INFO-000"}          # 정상처리
EMPTY_CODES = {"INFO-200"}       # 해당하는 데이터가 없습니다


HOURLY_CAP_CODE = "INFO-320"     # >100 calls/hour without a CHNG_DT filter
KEY_BUSY_CODE = "INFO-500"       # 현재 접속 중인 인증키: one connection per key at a time
TABLES = {"C002": "c002", "C006": "c006"}   # same row shape: 품목제조보고(원재료)


class QuotaOrApiError(Exception):
    def __init__(self, msg, code=""):
        super().__init__(msg)
        self.code = code


def _key():
    k = os.getenv("FOOD_SAFETY_KEY")
    if not k:
        sys.exit("❌ FOOD_SAFETY_KEY not set in pipeline/.env")
    return k


def _call(start, end, filt=None, service=SERVICE):
    """One API call. Returns (total_count, rows). Raises on quota/API errors.

    INFO-500 (the key is busy with another connection) is retried after a pause.
    """
    url = f"{API_BASE}/{_key()}/{service}/json/{start}/{end}"
    if filt:
        url += f"/{filt}"
    for busy in range(10):
        total, rows, code = _call_once(url, service)
        if code != KEY_BUSY_CODE:
            return total, rows
        time.sleep(30)
    raise QuotaOrApiError(f"{KEY_BUSY_CODE}: key still busy after 10 retries", KEY_BUSY_CODE)


def _call_once(url, service):
    body = {}
    for attempt in range(3):
        try:
            resp = requests.get(url, timeout=60)
            resp.raise_for_status()
            body = resp.json()
            break
        except (requests.RequestException, ValueError) as e:
            if attempt == 2:
                raise QuotaOrApiError(f"network/parse error: {e}")
            time.sleep(5 * (attempt + 1))

    # Errors can come back either wrapped in the service name or at the top level
    block = body.get(service, body)
    result = block.get("RESULT", {})
    code = result.get("CODE", "")
    if code in EMPTY_CODES:
        return 0, [], code
    if code == KEY_BUSY_CODE:
        return 0, [], code
    if code not in OK_CODES:
        raise QuotaOrApiError(f"{code}: {result.get('MSG')}", code)
    return int(block.get("total_count", 0)), block.get("row", []), code


def _store(conn, rows, table="c002"):
    conn.executemany(f"""
        INSERT OR REPLACE INTO {table}
        (PRDLST_REPORT_NO, PRDLST_NM, BSSH_NM, PRDLST_DCNM,
         RAWMTRL_NM, RAWMTRL_ORDNO, PRMS_DT, CHNG_DT, LCNS_NO)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, [(r.get("PRDLST_REPORT_NO"), r.get("PRDLST_NM"), r.get("BSSH_NM"),
           r.get("PRDLST_DCNM"), r.get("RAWMTRL_NM"), r.get("RAWMTRL_ORDNO"),
           r.get("PRMS_DT"), r.get("CHNG_DT"), r.get("LCNS_NO")) for r in rows])
    conn.commit()


def _get_meta(conn, key, default=None):
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row[0] if row else default


def _set_meta(conn, key, value):
    conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (key, str(value)))
    conn.commit()


def bulk_pull(max_calls=250, service="C002"):
    """
    Page through a whole 품목제조보고(원재료) table (C002, or C006 for 축산물),
    resuming from the last saved position.

    Stops after max_calls, when the table is exhausted, or on a quota error —
    progress is saved after every page, so just run it again later.
    """
    table = TABLES[service]
    init_db()
    conn = get_conn()
    start = int(_get_meta(conn, f"{table}_next_start", 1))
    total = _get_meta(conn, f"{table}_total_count")
    print(f"Resuming {service} bulk pull at row {start:,}"
          + (f" of {int(total):,}" if total else ""))

    calls = 0
    try:
        while calls < max_calls:
            end = start + PAGE - 1
            try:
                total_count, rows = _call(start, end, service=service)
            except QuotaOrApiError as e:
                if e.code != HOURLY_CAP_CODE:
                    raise
                print(f"  hourly cap hit ({calls} calls so far) — waiting 61 min, then resuming")
                time.sleep(61 * 60)
                continue
            calls += 1
            if total_count:
                _set_meta(conn, f"{table}_total_count", total_count)
                total = total_count
            if not rows:
                print("✓ Reached end of table")
                break
            _store(conn, rows, table)
            start = end + 1
            _set_meta(conn, f"{table}_next_start", start)
            if calls % 10 == 0 or start > int(total or 0):
                have = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                print(f"  {calls} calls · {have:,} rows stored · next start {start:,}")
            if total and start > int(total):
                print("✓ Reached end of table")
                break
            time.sleep(0.3)
    except QuotaOrApiError as e:
        print(f"⚠ Stopped: {e}")
        print("  Progress is saved — run again later (the daily quota resets).")
    finally:
        have = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        conn.close()
        print(f"Done: {calls} calls this run · {have:,} rows in {table}")


def lookup(report_no):
    """Fetch a single product by 품목제조보고번호 and store it."""
    init_db()
    _, rows = _call(1, 5, f"PRDLST_REPORT_NO={report_no}")
    if rows:
        conn = get_conn()
        _store(conn, rows)
        conn.close()
    return rows


if __name__ == "__main__":
    # python -m src.api_puller bulk [max_calls] [C002|C006]
    # python -m src.api_puller lookup <품목제조보고번호>
    mode = sys.argv[1] if len(sys.argv) > 1 else "bulk"
    if mode == "lookup":
        for r in lookup(sys.argv[2]):
            print(r.get("PRDLST_NM"), "→", r.get("RAWMTRL_NM"))
    else:
        bulk_pull(int(sys.argv[2]) if len(sys.argv) > 2 else 250,
                  sys.argv[3] if len(sys.argv) > 3 else "C002")
