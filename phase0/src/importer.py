"""Import standard nutrition data into SQLite."""
import json
from pathlib import Path
from src.db import init_db, get_conn


def import_standard_data(json_path):
    """Import the standard nutrition data (표준데이터) into SQLite."""
    init_db()

    with open(json_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    records = data["records"]

    conn = get_conn()
    c = conn.cursor()

    inserted = 0
    for record in records:
        try:
            식품코드 = record.get("식품코드")
            식품명 = record.get("식품명")
            품목제조보고번호 = record.get("품목제조보고번호")
            제조사명 = record.get("제조사명")
            수입여부 = record.get("수입여부")
            원산지국명 = record.get("원산지국명")
            식품대분류명 = record.get("식품대분류명")
            식품중분류명 = record.get("식품중분류명")
            식품소분류명 = record.get("식품소분류명")
            데이터기준일자 = record.get("데이터기준일자")

            if not 식품코드 or not 식품명:
                continue

            c.execute("""
            INSERT OR IGNORE INTO products (
                식품코드, 식품명, 품목제조보고번호, 제조사명,
                수입여부, 원산지국명, 식품대분류명, 식품중분류명,
                식품소분류명, 데이터기준일자
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                식품코드, 식품명, 품목제조보고번호, 제조사명,
                수입여부, 원산지국명, 식품대분류명, 식품중분류명,
                식품소분류명, 데이터기준일자
            ))
            inserted += 1
        except (KeyError, IndexError, TypeError):
            continue

    conn.commit()
    conn.close()

    print(f"✓ Imported {inserted} products into SQLite")

    if inserted > 0:
        conn = get_conn()
        c = conn.cursor()
        c.execute("SELECT COUNT(*) FROM products WHERE 품목제조보고번호 IS NOT NULL")
        with_report_no = c.fetchone()[0]
        c.execute("SELECT COUNT(*) FROM products")
        total = c.fetchone()[0]
        conn.close()

        print(f"  - Total products: {total}")
        if total > 0:
            print(f"  - Products with 품목제조보고번호: {with_report_no} ({100*with_report_no/total:.1f}%)")


if __name__ == "__main__":
    json_path = Path(__file__).parent.parent.parent / "전국통합식품영양성분정보_가공식품_표준데이터.json"
    import_standard_data(json_path)
