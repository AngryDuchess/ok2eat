"""Phase 2 verdict distribution over the consumer-index products, per profile.

    python -m src.verdicts            # distribution per profile
    python -m src.verdicts --top 15   # also the ingredients behind 주의 / 확인 불가

For each profile: share of 회피 / 주의 / 확인 불가 / 안전, and which ingredients
drive the 주의 and 확인 불가 products ("sole" = the only such ingredient in that
product, i.e. resolving it alone would change the verdict).
"""
import argparse
from collections import Counter

from src.db import get_conn
from src.judge import (AVOID, CAUTION, GAP, POSSIBLE, SAFE, UNVERIFIED, VIOLATION,
                       Profile, judge)
from src.ontology import Ontology
from src.parser import parse

PROFILES = {
    "halal": Profile(halal=True),
    "avoid_pork": Profile(avoid_pork=True),
    "avoid_alcohol": Profile(avoid_alcohol=True),
    "vegetarian": Profile(vegetarian=True),
    "vegan": Profile(vegan=True),
    "allergy_milk": Profile(allergens={"milk"}),
    "allergy_wheat": Profile(allergens={"wheat"}),
}
ORDER = (AVOID, CAUTION, UNVERIFIED, SAFE)


class CachedOntology:
    """Resolve each parsed item once across all profiles."""
    def __init__(self, onto):
        self.onto, self.cache = onto, {}

    def resolve(self, item):
        k = id(item)
        if k not in self.cache:
            self.cache[k] = self.onto.resolve(item)
        return self.cache[k]

    def asserted(self, r):
        return self.onto.asserted(r)


def driver(f, level):
    """What made this finding reach `level`: the entry, root or unrecognised key."""
    h = next(h for h in f.hits if h.level == level)
    if not h.via:
        return "(not recognised) " + f.raw[:30]
    key, kind = h.via.rsplit(" (", 1)
    return f"{key} [{kind[:-1]}]" if kind[:-1] in ("root", "category") else key


def measure(products, onto, profile):
    dist = Counter()
    causes = {CAUTION: Counter(), UNVERIFIED: Counter()}
    sole = {CAUTION: Counter(), UNVERIFIED: Counter()}
    single_gap = 0
    for items in products:
        v = judge(profile, items, onto)
        dist[v.overall] += 1
        if v.overall in causes:
            level = POSSIBLE if v.overall == CAUTION else GAP
            keys = {driver(f, level) for f in v.findings if any(h.level == level for h in f.hits)}
            causes[v.overall].update(keys)
            if len(keys) == 1:
                sole[v.overall].update(keys)
            if v.overall == UNVERIFIED and v.completeness.unassessed == 1:
                single_gap += 1
    return dist, causes, sole, single_gap


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--top", type=int, default=0)
    args = ap.parse_args()

    conn = get_conn()
    rows = conn.execute("""
        SELECT x.RAWMTRL_NM FROM c002 x
        WHERE x.PRDLST_REPORT_NO IN (SELECT 품목제조보고번호 FROM products)
    """).fetchall()
    conn.close()
    products = [parse(raw) for (raw,) in rows]
    onto = CachedOntology(Ontology())
    n = len(products)
    print(f"Consumer-index products: {n:,} (no ingredient list: "
          f"{sum(1 for p in products if not p):,})")
    print(f"\n{'profile':<15}" + "".join(f"{x:>14}" for x in ORDER) + "   확인불가 w/ 1 gap")
    results = {}
    for name, profile in PROFILES.items():
        results[name] = measure(products, onto, profile)
        dist, _, _, single = results[name]
        print(f"{name:<15}" + "".join(
            f"{dist[x]:>7,} {100 * dist[x] / n:5.1f}%" for x in ORDER)
            + f"   {single:,}")
    if args.top:
        for name, (dist, causes, sole, _) in results.items():
            for level in (CAUTION, UNVERIFIED):
                if not dist[level]:
                    continue
                print(f"\n{name} — {level} ({dist[level]:,} products): "
                      f"top {args.top} causes  [products, sole cause]")
                for k, c in causes[level].most_common(args.top):
                    print(f"   {c:>7,} {sole[level][k]:>7,}  {k}")


if __name__ == "__main__":
    main()
