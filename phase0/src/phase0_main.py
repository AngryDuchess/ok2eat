"""Phase 0 report: product index, C002 coverage, parser on real rows.

Download first (resumable, run as often as the quota allows):
    python -m src.api_puller bulk 250

Then report:
    python -m src.phase0_main
"""
from pathlib import Path
from src.db import init_db, get_conn
from src.importer import import_standard_data
from src.ontology import Ontology
from src.parser import parse


def main():
    print("=" * 70)
    print("PHASE 0 REPORT")
    print("=" * 70)

    init_db()
    conn = get_conn()
    c = conn.cursor()

    # [1] Product index — import once
    if c.execute("SELECT COUNT(*) FROM products").fetchone()[0] == 0:
        print("\n[1/3] Importing standard nutrition data (first run only)...")
        json_path = Path(__file__).parent.parent.parent / "전국통합식품영양성분정보_가공식품_표준데이터.json"
        import_standard_data(json_path)
    else:
        print("\n[1/3] Product index already loaded")

    total_products = c.execute("SELECT COUNT(*) FROM products").fetchone()[0]

    # [2] C002 download progress + join coverage
    print("\n[2/3] C002 coverage")
    c002_rows = c.execute("SELECT COUNT(*) FROM c002").fetchone()[0]
    c002_total = c.execute("SELECT value FROM meta WHERE key='c002_total_count'").fetchone()
    c002_total = int(c002_total[0]) if c002_total else None
    with_text = c.execute(
        "SELECT COUNT(*) FROM c002 WHERE RAWMTRL_NM IS NOT NULL AND TRIM(RAWMTRL_NM) != ''"
    ).fetchone()[0]
    matched = c.execute("""
        SELECT COUNT(DISTINCT p.품목제조보고번호)
        FROM products p JOIN c002 x ON x.PRDLST_REPORT_NO = p.품목제조보고번호
    """).fetchone()[0]
    distinct_reports = c.execute(
        "SELECT COUNT(DISTINCT 품목제조보고번호) FROM products WHERE 품목제조보고번호 IS NOT NULL"
    ).fetchone()[0]

    pct = lambda a, b: f"{100 * a / b:.1f}%" if b else "—"
    print(f"   C002 rows downloaded : {c002_rows:,}"
          + (f" / {c002_total:,} ({pct(c002_rows, c002_total)})" if c002_total else ""))
    print(f"   ...with 원재료 text  : {with_text:,} ({pct(with_text, c002_rows)})")
    print(f"   Product index        : {total_products:,} products, {distinct_reports:,} distinct 보고번호")
    print(f"   Index ∩ C002 so far  : {matched:,} ({pct(matched, distinct_reports)})")
    if c002_total and c002_rows < c002_total:
        print("   (join coverage will rise as the bulk download continues)")

    # [3] Parser on real rows
    print("\n[3/3] Parser on real C002 rows")
    samples = c.execute("""
        SELECT PRDLST_NM, RAWMTRL_NM FROM c002
        WHERE RAWMTRL_NM IS NOT NULL AND LENGTH(RAWMTRL_NM) > 20
        ORDER BY RANDOM() LIMIT 5
    """).fetchall()
    if not samples:
        print("   (no rows yet — run: python -m src.api_puller bulk)")
    onto = Ontology()
    for name, raw in samples:
        items = [it for top in parse(raw) for it in top.walk()]
        unknown = []
        for it in items:
            if it.depth == 0:
                found = onto.resolve(it)
                if not found:
                    unknown.append(it.key)
                elif found[0].match_type == "root":   # risk flagged, still unknown
                    unknown.append(f"{it.key}[{'+'.join(r.matched_text for r in found)}]")
        print(f"\n   {name}")
        print(f"   원재료: {raw[:110]}{'…' if len(raw) > 110 else ''}")
        print(f"   → {len(items)} items · unresolved: {', '.join(unknown) or '—'}")
    print("\n   Full parser + ontology coverage: python -m src.coverage --top 50")

    conn.close()
    print("\n" + "=" * 70)


if __name__ == "__main__":
    main()
