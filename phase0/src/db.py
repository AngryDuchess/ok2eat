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
