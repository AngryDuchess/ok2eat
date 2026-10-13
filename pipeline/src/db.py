"""SQLite database schema and operations for Phase 0."""
import sqlite3
from pathlib import Path


DB_PATH = Path(__file__).parent.parent / "data" / "fooddb.db"


def init_db():
    """Create tables if they don't exist."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()

    # Products from the standard nutrition data
    c.execute("""
    CREATE TABLE IF NOT EXISTS products (
        식품코드 TEXT PRIMARY KEY,
        식품명 TEXT NOT NULL,
        품목제조보고번호 TEXT,
        제조사명 TEXT,
        수입여부 TEXT,
        원산지국명 TEXT,
        식품대분류명 TEXT,
        식품중분류명 TEXT,
        식품소분류명 TEXT,
        데이터기준일자 TEXT
    )
    """)

    # Raw materials / ingredients from the API
    c.execute("""
    CREATE TABLE IF NOT EXISTS raw_materials (
        id INTEGER PRIMARY KEY,
        품목제조보고번호 TEXT NOT NULL,
        원재료명 TEXT NOT NULL,
        원재료_표시순서 INTEGER,
        FOREIGN KEY(품목제조보고번호) REFERENCES products(품목제조보고번호),
        UNIQUE(품목제조보고번호, 원재료명, 원재료_표시순서)
    )
    """)

    # C002 품목제조보고(원재료) — one row per reported product, bulk-downloaded
    c.execute("""
    CREATE TABLE IF NOT EXISTS c002 (
        PRDLST_REPORT_NO TEXT PRIMARY KEY,
        PRDLST_NM TEXT,
        BSSH_NM TEXT,
        PRDLST_DCNM TEXT,
        RAWMTRL_NM TEXT,
        RAWMTRL_ORDNO TEXT,
        PRMS_DT TEXT,
        CHNG_DT TEXT,
        LCNS_NO TEXT
    )
    """)

    # C006 축산물 품목제조보고(원재료): meat/dairy products, same row shape as C002
    c.execute("""
    CREATE TABLE IF NOT EXISTS c006 (
        PRDLST_REPORT_NO TEXT PRIMARY KEY,
        PRDLST_NM TEXT,
        BSSH_NM TEXT,
        PRDLST_DCNM TEXT,
        RAWMTRL_NM TEXT,
        RAWMTRL_ORDNO TEXT,
        PRMS_DT TEXT,
        CHNG_DT TEXT,
        LCNS_NO TEXT
    )
    """)

    # Barcode → 품목제조보고번호 sources (barcode_puller.py). `raw` keeps the full API row.
    # I2570 유통바코드 and C005 바코드연계제품정보 stopped updating after 2018.
    c.execute("""
    CREATE TABLE IF NOT EXISTS barcode_i2570 (
        BRCD_NO TEXT, PRDLST_REPORT_NO TEXT, PRDT_NM TEXT, CMPNY_NM TEXT,
        LAST_UPDT_DTM TEXT, raw TEXT,
        PRIMARY KEY (BRCD_NO, PRDLST_REPORT_NO)
    )
    """)
    c.execute("""
    CREATE TABLE IF NOT EXISTS barcode_c005 (
        BAR_CD TEXT, PRDLST_REPORT_NO TEXT, PRDLST_NM TEXT, BSSH_NM TEXT,
        PRDLST_DCNM TEXT, PRMS_DT TEXT, END_DT TEXT, raw TEXT,
        PRIMARY KEY (BAR_CD, PRDLST_REPORT_NO)
    )
    """)
    # 푸드QR 정보 서비스 (data.go.kr 15143798): live, voluntary, small. Barcodes are
    # GTIN-14 with a leading 0; `gtin13` holds the 13-digit form a scanner reads.
    c.execute("""
    CREATE TABLE IF NOT EXISTS foodqr_mnf (
        ELB_MNG_NO TEXT, VER_NO TEXT, BRCD_NO TEXT, gtin13 TEXT, IMRPT_NO TEXT,
        PRDCT_NM TEXT, BUES_NM TEXT, LAST_MDFCN_DT TEXT, raw TEXT,
        PRIMARY KEY (ELB_MNG_NO, VER_NO, IMRPT_NO)
    )
    """)
    c.execute("""
    CREATE TABLE IF NOT EXISTS foodqr_rawmtrl (
        ELB_MNG_NO TEXT, VER_NO TEXT, RWMT_LTID_SN TEXT, BRCD_NO TEXT, gtin13 TEXT,
        PRDCT_NM TEXT, rawmtrl_text TEXT, raw TEXT,
        PRIMARY KEY (ELB_MNG_NO, VER_NO, RWMT_LTID_SN)
    )
    """)

    # Resumable-download bookkeeping
    c.execute("""
    CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT
    )
    """)

    # Parsed tokens from raw material strings
    c.execute("""
    CREATE TABLE IF NOT EXISTS ingredient_tokens (
        id INTEGER PRIMARY KEY,
        품목제조보고번호 TEXT NOT NULL,
        token TEXT NOT NULL,
        token_type TEXT,  -- 'ingredient', 'origin', 'qualifier', 'allergen'
        confidence REAL DEFAULT 1.0,
        FOREIGN KEY(품목제조보고번호) REFERENCES products(품목제조보고번호)
    )
    """)

    # Food additive standards (from API #2)
    c.execute("""
    CREATE TABLE IF NOT EXISTS food_additives (
        품목한글명 TEXT PRIMARY KEY,
        품목분류코드 TEXT,
        품목분류명 TEXT
    )
    """)

    # Allergen mappings
    c.execute("""
    CREATE TABLE IF NOT EXISTS allergen_mappings (
        token TEXT PRIMARY KEY,
        allergen_ko TEXT,
        allergen_en TEXT,
        category TEXT  -- 'dairy', 'nut', 'shellfish', 'tree_nut', 'gluten', 'egg', 'sesame', 'sulfite'
    )
    """)

    conn.commit()
    conn.close()


def get_conn():
    """Get a database connection."""
    return sqlite3.connect(DB_PATH)
