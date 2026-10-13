"""Export decision-ready data for the web app (Phase 3).

    python -m src.export          # writes ../web/data/app.db and ../web/tests/fixtures
    python -m src.export --dry    # build and measure, write nothing
    python -m src.export --scan-fixtures   # only rewrite scan_cases.json from app.db
    python -m src.export --reports         # only build ../web/data/reports.db (~20 min)

Ships every product a barcode reaches (C002/C006 records via I2570, C005 and
푸드QR, plus 푸드QR label texts) and the consumer index. Each is assessed
against ALL rules once (judge.assess); the app filters by the user's profile and
aggregates (web/lib/verdict.ts mirrors judge.aggregate).

app.db tables
    products  id, source (c002 | c006 | foodqr), report_no, name, maker, category,
              ingredients, updated, rank, searchable, recognised, items (zlib JSON)
              recognised = items the ontology knows; among one product's factory
              reports, the most informative one is shown first
    names     product_id, norm, display      every known name and the maker, for search
    barcodes  code, product_id, source       canonical code (see canonical_barcode)
    meta      key, value                     the shared tables, as JSON

reports.db (optional, --reports): every C002/C006 record, for the barcode-miss flow
(look up a typed 품목보고번호, search one maker's products). Not merged into app.db:
~1.6M mostly B2B records would swamp everyday search and slow every rebuild.
    products  id, source, report_no, name, maker, category, ingredients, updated,
              norm (name search key), maker_norm, items (zlib JSON)
    meta      key, value     {"generated", "reasons"}: its items index into its own
                             reason list, which the server sends with each product

Compact item format (every product is checked to expand back losslessly):
    {"r": raw, "p": parent item index (nested items only), "k": 1 if recognised,
     "m": [[entry key, match type, matched text, confidence], …],
     "h": [[rule index, level index, reason index, match index], …]}
    rule index -1 = every allergen rule not listed explicitly for this item
    (opaque and unrecognised items have the same gap for all of them);
    match index -1 = no match (unrecognised).
"""
import argparse
import json
import random
import sqlite3
import unicodedata
import zlib
from datetime import date
from pathlib import Path

from src.db import get_conn
from src.judge import (ALL_RULES, INCOMPLETE, NO_INGREDIENTS, NOT_CERTIFIED, Hit, Profile,
                       aggregate, assess)
from src.ontology import ALLERGENS, Ontology
from src.parser import parse

WEB = Path(__file__).parent.parent.parent / "web"
APP_DB = WEB / "data" / "app.db"
REPORTS_DB = WEB / "data" / "reports.db"
FIXTURES = WEB / "tests" / "fixtures"
FIXTURE_PROFILES = [
    Profile(halal=True), Profile(avoid_pork=True), Profile(avoid_alcohol=True),
    Profile(vegetarian=True), Profile(vegan=True), Profile(allergens={"milk"}),
    Profile(halal=True, allergens={"wheat", "soy", "shrimp"}),
    Profile(vegan=True, avoid_alcohol=True, allergens={"peanut", "egg"}), Profile(),
]
FIXTURE_PRODUCTS = 300
# Real codes that reach several records, for web/tests/resolve.test.ts:
# banana milk (two factories plus a reformulation), Buldak (three products under one
# old C005 code), 신라면 (four factory reports), Oreo (three flavours), 얼큰한너구리
SCAN_BARCODES = ["88002798", "8801073210363", "8801043014809", "8801037088144",
                 "8801043004008"]
LEVELS = ("violation", "possible", "gap", "note")
ALLERGEN_RULES = [r for r in ALL_RULES if r.startswith("allergen:")]
ANY_ALLERGEN = -1


def canonical_barcode(code: str) -> str:
    """One form per product code: EAN-13 for GTIN-14 with a leading 0 and for
    UPC-A (12 digits, as some scanners report it); other lengths unchanged.
    web/lib/barcode.ts applies the same rule to scanned codes."""
    code = "".join(ch for ch in (code or "") if ch.isdigit())
    if len(code) == 14 and code.startswith("0"):
        return code[1:]
    if len(code) == 12:
        return "0" + code
    return code


def norm(s: str) -> str:
    """Search key, the same as web/lib/search.ts: NFKC, lower case, no whitespace."""
    return "".join(unicodedata.normalize("NFKC", s or "").lower().split())


class Tables:
    def __init__(self):
        self.reasons = {}

    def reason(self, text):
        return self.reasons.setdefault(text, len(self.reasons))


def _via(m):
    return f"{m[0]} ({m[1]})"


def encode_hits(a, tables):
    vias = [_via(m) for m in a.matches]
    enc = lambda h, rule: [rule, LEVELS.index(h.level), tables.reason(h.reason),
                           vias.index(h.via) if h.via else -1]
    by_rule = {h.rule: h for h in a.hits}
    out = [enc(h, ALL_RULES.index(h.rule)) for h in a.hits if not h.rule.startswith("allergen:")]
    allergen_hits = [by_rule.get(r) for r in ALLERGEN_RULES]
    common = max(set(allergen_hits), key=allergen_hits.count)   # None when most pass
    if common is not None and allergen_hits.count(common) > 1:
        out.append(enc(common, ANY_ALLERGEN))
    else:
        common = None
    for r, h in zip(ALLERGEN_RULES, allergen_hits):
        if h != common:
            if h is None:     # explicit pass under a wildcard cannot be expressed
                raise ValueError(f"{a.raw}: {r} passes but the other allergens do not")
            out.append(enc(h, ALL_RULES.index(r)))
    return out


def decode_hits(enc, matches, reasons):
    vias = [_via(m) for m in matches]
    explicit = {ALL_RULES[e[0]] for e in enc if e[0] != ANY_ALLERGEN}
    hits = []
    for rule_i, level_i, reason_i, via_i in enc:
        rules = ([r for r in ALLERGEN_RULES if r not in explicit] if rule_i == ANY_ALLERGEN
                 else [ALL_RULES[rule_i]])
        for r in rules:
            hits.append(Hit(r, LEVELS[level_i], reasons[reason_i],
                            vias[via_i] if via_i >= 0 else ""))
    return sorted(hits, key=lambda h: ALL_RULES.index(h.rule))


def product_json(pid, name, maker, category, raw, assessed, tables):
    items, index_of_path = [], {}
    for i, a in enumerate(assessed):
        it = {"r": a.raw}
        if a.path:
            it["p"] = index_of_path[a.path]
        index_of_path[a.path + (a.raw,)] = i
        if a.recognised:
            it["k"] = 1
        if a.matches:
            it["m"] = [list(m) for m in a.matches]
        it["h"] = encode_hits(a, tables)
        reasons = {v: k for k, v in tables.reasons.items()}
        if decode_hits(it["h"], a.matches, reasons) != list(a.hits):
            raise AssertionError(f"{pid}: lossy encoding of {a.raw!r}")
        items.append(it)
    return {"id": pid, "name": name, "maker": maker, "category": category,
            "ingredients": raw, "items": items}


def profile_json(p: Profile):
    return {"halal": p.halal, "avoidPork": p.avoid_pork, "avoidAlcohol": p.avoid_alcohol,
            "vegetarian": p.vegetarian, "vegan": p.vegan, "allergens": sorted(p.allergens)}


def verdict_json(v):
    return {
        "overall": v.overall,
        "findings": [{"raw": f.raw, "path": list(f.path), "severity": f.severity,
                      "hits": [[h.rule, h.level, h.reason, h.via] for h in f.hits]}
                     for f in v.findings],
        "completeness": {"items": v.completeness.items, "recognised": v.completeness.recognised,
                         "unassessed": v.completeness.unassessed,
                         "complete": v.completeness.complete},
        "caveats": list(v.caveats),
    }


def meta(tables, onto, n_products):
    return {
        "generated": date.today().isoformat(), "products": n_products,
        "rules": list(ALL_RULES), "levels": list(LEVELS), "allergens": sorted(ALLERGENS),
        "reasons": list(tables.reasons),
        # key -> [English name, ontology note]; root matches use "roots"
        "entries": {e.key: [e.en, e.note] for e in onto.entries},
        "roots": {root: [e.en, e.note] for root, _, e in onto.roots},
        "caveats": {"noIngredients": NO_INGREDIENTS, "incomplete": INCOMPLETE,
                    "notCertified": NOT_CERTIFIED},
    }


def collect(conn):
    """{product id: record} for everything the app ships."""
    wanted = """
        SELECT PRDLST_REPORT_NO FROM barcode_i2570 UNION SELECT PRDLST_REPORT_NO FROM barcode_c005
        UNION SELECT IMRPT_NO FROM foodqr_mnf UNION SELECT 품목제조보고번호 FROM products"""
    in_index = {r[0] for r in conn.execute("SELECT 품목제조보고번호 FROM products")}
    recs = {}
    for table in ("c002", "c006"):
        for rn, name, maker, cat, raw, prms, chng in conn.execute(f"""
                SELECT PRDLST_REPORT_NO, PRDLST_NM, BSSH_NM, PRDLST_DCNM, RAWMTRL_NM,
                       PRMS_DT, CHNG_DT
                FROM {table} WHERE RAWMTRL_NM <> '' AND PRDLST_REPORT_NO IN ({wanted})"""):
            recs.setdefault(rn, dict(
                id=rn, source=table, report_no=rn, name=name or "", maker=maker or "",
                category=cat or "", ingredients=raw, updated=chng or prms or "",
                in_index=rn in in_index))
    # 푸드QR: the label's own ingredient text, newest label version per barcode
    makers = {canonical_barcode(c): m for c, m in conn.execute(
        "SELECT gtin13, BUES_NM FROM foodqr_mnf")}
    reports = {canonical_barcode(c): r for c, r in conn.execute(
        "SELECT gtin13, IMRPT_NO FROM foodqr_mnf")}
    latest = {}
    for code, elb, ver, name, text, start in conn.execute("""
            SELECT gtin13, ELB_MNG_NO, CAST(VER_NO AS INTEGER), PRDCT_NM, rawmtrl_text,
                   json_extract(raw, '$.VLD_BGNG_YMD')
            FROM foodqr_rawmtrl WHERE rawmtrl_text <> ''"""):
        code = canonical_barcode(code)
        if code not in latest or (elb, ver) > latest[code][:2]:
            latest[code] = (elb, ver, name, text, start)
    for code, (_, _, name, text, start) in latest.items():
        rn = reports.get(code, "")
        base = recs.get(rn, {})
        recs["qr:" + code] = dict(
            id="qr:" + code, source="foodqr", report_no=rn, name=name or base.get("name", ""),
            maker=makers.get(code) or base.get("maker", ""), category=base.get("category", ""),
            ingredients=text, updated=(start or "")[:8], in_index=rn in in_index)
    return recs


def barcode_links(conn, recs):
    """[(code, product id, source)]; one code may reach several report numbers (factories)."""
    links = set()
    for table, bc, rn in (("barcode_i2570", "BRCD_NO", "PRDLST_REPORT_NO"),
                          ("barcode_c005", "BAR_CD", "PRDLST_REPORT_NO"),
                          ("foodqr_mnf", "gtin13", "IMRPT_NO")):
        src = table.split("_")[-1]
        for code, r in conn.execute(f"SELECT {bc}, {rn} FROM {table}"):
            code = canonical_barcode(code)
            if len(code) >= 8 and r in recs:
                links.add((code, r, src))
    for pid in recs:
        if pid.startswith("qr:"):
            links.add((pid[3:], pid, "foodqr"))
    return sorted(links)


def known_names(conn, recs):
    """{product id: {display names}}: report name, consumer index and barcode-source names."""
    names = {pid: {r["name"]} for pid, r in recs.items() if r["name"]}
    for sql in ("SELECT 품목제조보고번호, 식품명 FROM products",
                "SELECT PRDLST_REPORT_NO, PRDT_NM FROM barcode_i2570",
                "SELECT PRDLST_REPORT_NO, PRDLST_NM FROM barcode_c005",
                "SELECT IMRPT_NO, PRDCT_NM FROM foodqr_mnf"):
        for rn, name in conn.execute(sql):
            if rn in recs and name:
                names.setdefault(rn, set()).add(name)
    return names


def write_scan_fixtures():
    """{meta, barcodes: {code: [product, …]}} read back from app.db, so the products
    and the meta tables they index into always come from the same build."""
    db = sqlite3.connect(f"file:{APP_DB.as_posix()}?mode=ro", uri=True)
    m = json.loads(db.execute("SELECT value FROM meta WHERE key = 'meta'").fetchone()[0])
    out = {}
    for code in SCAN_BARCODES:
        out[code] = []
        for pid, src, rn, name, maker, cat, raw, upd, items in db.execute("""
                SELECT DISTINCT p.id, p.source, p.report_no, p.name, p.maker, p.category,
                       p.ingredients, p.updated, p.items
                FROM barcodes b JOIN products p ON p.id = b.product_id
                WHERE b.code = ? ORDER BY p.id""", (code,)):
            out[code].append({"id": pid, "source": src, "reportNo": rn, "name": name,
                              "maker": maker, "category": cat, "ingredients": raw,
                              "updated": upd, "items": json.loads(zlib.decompress(items))})
    db.close()
    FIXTURES.mkdir(parents=True, exist_ok=True)
    (FIXTURES / "scan_cases.json").write_text(
        json.dumps({"meta": m, "barcodes": out}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8")


def write_reports_db():
    """Every C002/C006 record with an ingredient list, assessed like app.db's products."""
    onto = Ontology()
    conn = get_conn()
    tables = Tables()
    tmp = REPORTS_DB.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    db.executescript("""
        CREATE TABLE products (id TEXT PRIMARY KEY, source TEXT, report_no TEXT, name TEXT,
            maker TEXT, category TEXT, ingredients TEXT, updated TEXT, norm TEXT,
            maker_norm TEXT, items BLOB);
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    """)
    seen, batch, n = set(), [], 0
    for table in ("c002", "c006"):
        for rn, name, maker, cat, raw, prms, chng in conn.execute(f"""
                SELECT PRDLST_REPORT_NO, PRDLST_NM, BSSH_NM, PRDLST_DCNM, RAWMTRL_NM, PRMS_DT, CHNG_DT
                FROM {table} WHERE RAWMTRL_NM <> ''"""):
            if rn in seen:
                continue
            seen.add(rn)
            assessed = assess(parse(raw), ALL_RULES, onto)
            items = product_json(rn, name, maker, cat, raw, assessed, tables)["items"]
            batch.append((rn, table, rn, name or "", maker or "", cat or "", raw, chng or prms or "",
                          norm(name), norm(maker),
                          zlib.compress(json.dumps(items, ensure_ascii=False,
                                                   separators=(",", ":")).encode(), 6)))
            if len(batch) == 5000:
                db.executemany("INSERT INTO products VALUES (?,?,?,?,?,?,?,?,?,?,?)", batch)
                n += len(batch)
                batch = []
                if n % 100_000 == 0:
                    print(f"  {n:,} records", flush=True)
    db.executemany("INSERT INTO products VALUES (?,?,?,?,?,?,?,?,?,?,?)", batch)
    n += len(batch)
    conn.close()
    db.execute("INSERT INTO meta VALUES ('meta', ?)", (json.dumps(
        {"generated": date.today().isoformat(), "reasons": list(tables.reasons)}, ensure_ascii=False),))
    db.commit()
    db.close()
    tmp.replace(REPORTS_DB)
    print(f"written {REPORTS_DB} ({n:,} records, {REPORTS_DB.stat().st_size / 1e6:.0f} MB)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry", action="store_true", help="build and measure, write nothing")
    ap.add_argument("--scan-fixtures", action="store_true",
                    help="only rewrite tests/fixtures/scan_cases.json from the existing app.db")
    ap.add_argument("--reports", action="store_true",
                    help="only build ../web/data/reports.db (every C002/C006 record, ~20 min)")
    args = ap.parse_args()
    if args.reports:
        write_reports_db()
        return
    if args.scan_fixtures:
        write_scan_fixtures()
        return

    onto = Ontology()
    conn = get_conn()
    recs = collect(conn)
    links = barcode_links(conn, recs)
    names = known_names(conn, recs)
    conn.close()
    with_barcode = {pid for _, pid, _ in links}

    tables = Tables()
    rows, fixture_src = [], []
    for pid, r in recs.items():
        assessed = assess(parse(r["ingredients"]), ALL_RULES, onto)
        product = product_json(pid, r["name"], r["maker"], r["category"], r["ingredients"],
                               assessed, tables)
        # a current 푸드QR label first, then anything with a retail barcode, then the index
        rank = 3 * (r["source"] == "foodqr") + 2 * (pid in with_barcode) + r["in_index"]
        searchable = not r["name"].lstrip().startswith("수출")
        recognised = sum(a.recognised for a in assessed)
        rows.append((pid, r["source"], r["report_no"], r["name"], r["maker"], r["category"],
                     r["ingredients"], r["updated"], rank, int(searchable), recognised,
                     zlib.compress(json.dumps(product["items"], ensure_ascii=False,
                                              separators=(",", ":")).encode(), 6)))
        fixture_src.append((product, assessed))

    rng = random.Random(20261008)
    picked = rng.sample(fixture_src, min(FIXTURE_PRODUCTS, len(fixture_src)))
    m = meta(tables, onto, len(recs))
    fixtures = {"meta": m, "cases": [
        {"product": prod, "profile": profile_json(p), "verdict": verdict_json(aggregate(a, p))}
        for prod, a in picked for p in FIXTURE_PROFILES]}

    by_source = {}
    for r in recs.values():
        by_source[r["source"]] = by_source.get(r["source"], 0) + 1
    size = sum(len(row[-1]) + sum(len(str(x).encode()) for x in row[:-1]) for row in rows)
    print(f"products: {len(recs):,} {by_source}  with a barcode: {len(with_barcode):,}")
    print(f"barcode links: {len(links):,} ({len({c for c, _, _ in links}):,} codes)  "
          f"names: {sum(len(v) for v in names.values()):,}")
    print(f"product rows ≈ {size / 1e6:.0f} MB (items compressed)")
    if args.dry:
        return

    APP_DB.parent.mkdir(parents=True, exist_ok=True)
    tmp = APP_DB.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    db.executescript("""
        CREATE TABLE products (id TEXT PRIMARY KEY, source TEXT, report_no TEXT, name TEXT,
            maker TEXT, category TEXT, ingredients TEXT, updated TEXT, rank INTEGER,
            searchable INTEGER, recognised INTEGER, items BLOB);
        CREATE TABLE names (product_id TEXT, norm TEXT, display TEXT);
        CREATE TABLE barcodes (code TEXT, product_id TEXT, source TEXT,
            PRIMARY KEY (code, product_id, source));
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    """)
    db.executemany("INSERT INTO products VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", rows)
    db.executemany("INSERT INTO names VALUES (?,?,?)",
                   [(pid, norm(n), n) for pid, ns in names.items() for n in sorted(ns)]
                   + [(pid, norm(r["maker"]), r["maker"]) for pid, r in recs.items()
                      if r["maker"]])
    db.executemany("INSERT INTO barcodes VALUES (?,?,?)", links)
    db.execute("INSERT INTO meta VALUES ('meta', ?)", (json.dumps(m, ensure_ascii=False),))
    db.execute("CREATE INDEX names_product ON names (product_id)")
    db.commit()
    db.execute("VACUUM")
    db.close()
    tmp.replace(APP_DB)
    FIXTURES.mkdir(parents=True, exist_ok=True)
    (FIXTURES / "judge_cases.json").write_text(
        json.dumps(fixtures, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    write_scan_fixtures()
    print(f"written {APP_DB} ({APP_DB.stat().st_size / 1e6:.0f} MB) and {FIXTURES}")


if __name__ == "__main__":
    main()
