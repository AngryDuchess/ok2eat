"""Pull barcode → 품목제조보고번호 sources into SQLite (resumable).

    python -m src.barcode_puller i2570    # 식품안전나라 I2570 유통바코드 (~53k rows, frozen 2018)
    python -m src.barcode_puller c005     # 식품안전나라 C005 바코드연계제품정보 (~260k rows, frozen 2018)
    python -m src.barcode_puller foodqr   # data.go.kr 푸드QR 정보 서비스 (live, a few thousand)
    python -m src.barcode_puller report   # how many barcodes reach our ingredient data

I2570/C005 use FOOD_SAFETY_KEY and share api_puller's paging and hourly-cap
handling; 푸드QR uses DATA_GO_KR_KEY. Every row also keeps its raw JSON.
"""
import json
import os
import re
import sys
import time

import requests
from dotenv import load_dotenv

from src.api_puller import (HOURLY_CAP_CODE, PAGE, QuotaOrApiError, _call, _get_meta,
                            _set_meta)
from src.db import get_conn, init_db

load_dotenv()

FOODQR_BASE = "https://apis.data.go.kr/1471000/FoodQrInfoService02"
FOODQR_PAGE = 100


def gtin13(code: str) -> str:
    """The 13-digit EAN a phone scanner reads: 푸드QR stores GTIN-14 with a leading 0."""
    code = (code or "").strip()
    return code[1:] if len(code) == 14 and code.startswith("0") else code


TABLES = {
    "i2570": ("I2570", "barcode_i2570", ["BRCD_NO", "PRDLST_REPORT_NO", "PRDT_NM", "CMPNY_NM",
                                          "LAST_UPDT_DTM"]),
    "c005": ("C005", "barcode_c005", ["BAR_CD", "PRDLST_REPORT_NO", "PRDLST_NM", "BSSH_NM",
                                       "PRDLST_DCNM", "PRMS_DT", "END_DT"]),
}


def pull_foodsafety(name, max_calls=400):
    service, table, cols = TABLES[name]
    init_db()
    conn = get_conn()
    start = int(_get_meta(conn, f"{name}_next_start", 1))
    total = _get_meta(conn, f"{name}_total_count")
    print(f"Resuming {service} at row {start:,}" + (f" of {int(total):,}" if total else ""))
    sql = (f"INSERT OR REPLACE INTO {table} ({', '.join(cols)}, raw) "
           f"VALUES ({', '.join('?' * (len(cols) + 1))})")
    calls = 0
    try:
        while calls < max_calls:
            end = start + PAGE - 1
            try:
                total_count, rows = _call(start, end, service=service)
            except QuotaOrApiError as e:
                if e.code != HOURLY_CAP_CODE:
                    raise
                print(f"  hourly cap hit ({calls} calls so far) — waiting 61 min")
                time.sleep(61 * 60)
                continue
            calls += 1
            if total_count:
                total = total_count
                _set_meta(conn, f"{name}_total_count", total)
            if not rows:
                break
            conn.executemany(sql, [[r.get(c) for c in cols] + [json.dumps(r, ensure_ascii=False)]
                                   for r in rows])
            conn.commit()
            start = end + 1
            _set_meta(conn, f"{name}_next_start", start)
            if calls % 10 == 0:
                print(f"  {calls} calls · next start {start:,} of {int(total or 0):,}")
            if total and start > int(total):
                break
            time.sleep(0.3)
    except QuotaOrApiError as e:
        print(f"⚠ Stopped: {e} — progress saved, run again later")
    finally:
        have = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        conn.close()
        print(f"{service}: {calls} calls this run · {have:,} rows in {table}")


def _foodqr(op, page):
    key = os.getenv("DATA_GO_KR_KEY") or sys.exit("❌ DATA_GO_KR_KEY not set in pipeline/.env")
    for attempt in range(3):
        try:
            r = requests.get(f"{FOODQR_BASE}/{op}", timeout=60, params={
                "serviceKey": key, "type": "json", "numOfRows": FOODQR_PAGE, "pageNo": page})
            r.raise_for_status()
            body = r.json()
            break
        except (requests.RequestException, ValueError) as e:
            if attempt == 2:
                raise
            time.sleep(5 * (attempt + 1))
    if body.get("header", {}).get("resultCode") != "00":
        raise RuntimeError(f"{op}: {body.get('header')}")
    b = body["body"]
    return int(b["totalCount"]), b.get("items") or []


def _strip_html(s):
    # PRVW_CN wraps each ingredient in naver dictionary links; keep only the label text
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", s or "")).replace(" ,", ",").strip()


def pull_foodqr():
    init_db()
    conn = get_conn()
    jobs = [
        ("getFoodQrProdMnfInfo02", "foodqr_mnf",
         ["ELB_MNG_NO", "VER_NO", "BRCD_NO", "gtin13", "IMRPT_NO", "PRDCT_NM", "BUES_NM",
          "LAST_MDFCN_DT"]),
        ("getFoodQrProdRawmtrl02", "foodqr_rawmtrl",
         ["ELB_MNG_NO", "VER_NO", "RWMT_LTID_SN", "BRCD_NO", "gtin13", "PRDCT_NM", "rawmtrl_text"]),
    ]
    for op, table, cols in jobs:
        sql = (f"INSERT OR REPLACE INTO {table} ({', '.join(cols)}, raw) "
               f"VALUES ({', '.join('?' * (len(cols) + 1))})")
        page, total, got = 1, None, 0
        while total is None or (page - 1) * FOODQR_PAGE < total:
            total, items = _foodqr(op, page)
            if not items:
                break
            rows = []
            for it in items:
                it = {**it, "gtin13": gtin13(it.get("BRCD_NO")),
                      "rawmtrl_text": _strip_html(it.get("PRVW_CN"))}
                raw = {k: v for k, v in it.items() if k not in ("gtin13", "rawmtrl_text")}
                rows.append([it.get(c) for c in cols] + [json.dumps(raw, ensure_ascii=False)])
            conn.executemany(sql, rows)
            conn.commit()
            got += len(items)
            page += 1
            time.sleep(0.2)
        print(f"{op}: {got:,} of {total:,} rows → {table}")
    conn.close()


def report():
    """How far each source gets a scanned barcode toward an ingredient list."""
    conn = get_conn()
    q = lambda s: conn.execute(s).fetchone()[0]
    c002 = "SELECT PRDLST_REPORT_NO FROM c002 WHERE RAWMTRL_NM <> ''"
    app = "SELECT 품목제조보고번호 FROM products"
    for name, table, bc, rn in [("I2570", "barcode_i2570", "BRCD_NO", "PRDLST_REPORT_NO"),
                                ("C005", "barcode_c005", "BAR_CD", "PRDLST_REPORT_NO"),
                                ("푸드QR", "foodqr_mnf", "gtin13", "IMRPT_NO")]:
        n = q(f"SELECT COUNT(DISTINCT {bc}) FROM {table}")
        if not n:
            print(f"{name:7} not pulled yet")
            continue
        hit = q(f"SELECT COUNT(DISTINCT {bc}) FROM {table} WHERE {rn} IN ({c002})")
        hit_app = q(f"SELECT COUNT(DISTINCT {bc}) FROM {table} WHERE {rn} IN ({c002}) "
                    f"AND {rn} IN ({app})")
        print(f"{name:7} barcodes {n:>8,} · reach a C002 ingredient list {hit:>8,} "
              f"({100 * hit / n:4.1f}%) · of those in today's app index {hit_app:,}")
    union = q(f"""SELECT COUNT(*) FROM (
        SELECT BRCD_NO b FROM barcode_i2570 WHERE PRDLST_REPORT_NO IN ({c002})
        UNION SELECT BAR_CD FROM barcode_c005 WHERE PRDLST_REPORT_NO IN ({c002})
        UNION SELECT gtin13 FROM foodqr_mnf WHERE IMRPT_NO IN ({c002}))""")
    reports = q(f"""SELECT COUNT(*) FROM (
        SELECT PRDLST_REPORT_NO r FROM barcode_i2570 UNION SELECT PRDLST_REPORT_NO FROM barcode_c005
        UNION SELECT IMRPT_NO FROM foodqr_mnf) WHERE r IN ({c002})""")
    labels = q("SELECT COUNT(DISTINCT gtin13) FROM foodqr_rawmtrl")
    print(f"all sources: {union:,} barcodes → {reports:,} distinct C002 products; "
          f"푸드QR label ingredient text for {labels:,} barcodes")
    conn.close()


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "report"
    if mode in TABLES:
        pull_foodsafety(mode, int(sys.argv[2]) if len(sys.argv) > 2 else 400)
    elif mode == "foodqr":
        pull_foodqr()
    else:
        report()
