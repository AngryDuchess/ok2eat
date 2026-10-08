"""Phase 1 coverage report: how much of C002 the parser + ontology v1 resolves.

    python -m src.coverage            # all C002 rows and the consumer-index subset
    python -m src.coverage --top 50   # also list the 50 most frequent unresolved keys
                                      # and the 50 most frequent affix matches

Numbers describe data coverage only. The flag shares are attribute counts, not
verdicts — the decision engine (Phase 2) is what turns them into 안전/주의/회피.
"""
import argparse
from collections import Counter

from src.db import get_conn
from src.ontology import Ontology
from src.parser import parse

OPAQUE_KINDS = {"compound", "flavor"}


def measure(rows, onto):
    s = Counter()
    unresolved = Counter()
    affix = Counter()
    for (raw,) in rows:
        items = parse(raw)
        if not items:
            s["empty"] += 1
            continue
        s["products"] += 1
        all_ok, any_opaque = True, False
        flags = set()
        for top in items:
            for it in top.walk():
                s["items"] += 1
                found = onto.resolve(it)
                if found and found[0].match_type == "root":
                    # flags count below, but the item itself is still unknown
                    s["items_root_only"] += 1
                    if it.depth == 0:
                        all_ok = False
                        unresolved[it.key] += 1
                elif not found:
                    if it.depth == 0:             # a resolved parent covers its inner items
                        all_ok = False
                        unresolved[it.key] += 1
                    continue
                else:
                    s["items_resolved"] += 1
                s["match_" + found[0].match_type] += 1
                if found[0].match_type == "affix":
                    affix[(it.key, found[0].matched_text)] += 1
                for r in found:
                    e = r.entry
                    if e.kind in OPAQUE_KINDS and r.confidence == "low":
                        any_opaque = True
                    if e.pork == "yes": flags.add("pork_yes")
                    if e.pork == "possible": flags.add("pork_possible")
                    if e.alcohol == "yes": flags.add("alcohol_yes")
                    if e.halal == "prohibited": flags.add("halal_prohibited")
                    if e.vegetarian == "no": flags.add("not_vegetarian")
                    if e.allergens: flags.add("has_allergen")
        s["products_fully_resolved"] += all_ok
        s["products_with_opaque_compound"] += any_opaque
        for f in flags:
            s["products_" + f] += 1
    return s, unresolved, affix


def report(title, s, unresolved, affix, top):
    p = s["products"] or 1
    print(f"\n{title}")
    print(f"   products parsed              : {s['products']:,} (empty: {s['empty']:,})")
    print(f"   items resolved               : {s['items_resolved']:,} / {s['items']:,}"
          f" ({100 * s['items_resolved'] / max(s['items'], 1):.1f}%)")
    print("   resolved by                  : " + ", ".join(
        f"{t} {s['match_' + t]:,}" for t in ("exact", "alternative", "affix", "category", "note")))
    print(f"   unknown but risk-root flagged: {s['items_root_only']:,}")
    for k, label in [("products_fully_resolved", "every top-level item known"),
                     ("products_with_opaque_compound", "≥1 opaque compound/flavour"),
                     ("products_has_allergen", "≥1 mapped allergen"),
                     ("products_not_vegetarian", "≥1 non-vegetarian ingredient"),
                     ("products_pork_yes", "≥1 pork ingredient"),
                     ("products_pork_possible", "≥1 possible-pork ingredient"),
                     ("products_alcohol_yes", "≥1 alcohol ingredient"),
                     ("products_halal_prohibited", "≥1 halal-prohibited ingredient")]:
        print(f"   {label:<29}: {s[k]:,} ({100 * s[k] / p:.1f}%)")
    if top:
        print(f"   top {top} unresolved keys (incl. root-flagged):")
        for k, v in unresolved.most_common(top):
            print(f"      {v:>8,}  {k}")
        print(f"   top {top} affix matches (raw key → matched key):")
        for (k, m), v in affix.most_common(top):
            print(f"      {v:>8,}  {k} → {m}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--top", type=int, default=0)
    args = ap.parse_args()

    onto = Ontology()
    print(f"Ontology v1: {len(onto.entries)} entries, {len(onto.index)} keys/aliases")
    conn = get_conn()

    consumer = conn.execute("""
        SELECT x.RAWMTRL_NM FROM c002 x
        WHERE x.PRDLST_REPORT_NO IN (SELECT 품목제조보고번호 FROM products)
    """).fetchall()
    report("Consumer-index products (15100066 ∩ C002)", *measure(consumer, onto), args.top)

    everything = conn.execute("SELECT RAWMTRL_NM FROM c002").fetchall()
    report("All C002 rows (includes B2B intermediates)", *measure(everything, onto), args.top)
    conn.close()


if __name__ == "__main__":
    main()
