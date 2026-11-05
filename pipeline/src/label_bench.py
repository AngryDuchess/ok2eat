"""Score label readers (OCR, vision models) against label_photos/truth.json.

    python -m src.label_bench <texts.json> [--name NAME]

texts.json maps a photo file name (Image_3-1.jpg) to the text read from it.
All shots of one product are joined (in truth.json order) and go through
read_label, the same path as pasted text. Each field is scored twice:

  read  what read_label extracted (what the app would use)
  seen  whether the answer is in the text at all, whatever the parser did
        (separates "the reader missed it" from "the parser missed it")
"""
import argparse
import difflib
import json
import re
import sys
import unicodedata
from pathlib import Path

from src.label import DECLARED, read_label

ROOT = Path(__file__).resolve().parents[2]
TRUTH = ROOT / "label_photos" / "truth.json"
NAMES = sorted(DECLARED, key=len, reverse=True)
NAME_RE = re.compile("|".join(re.escape(n) for n in NAMES))


def canon(names):
    """Printed allergen names → ontology keys (달걀, 알류, 계란 → 계란)."""
    return {DECLARED.get(n, n) for n in names}


def allergens_in(text):
    return canon(NAME_RE.findall(text))


def squash(s):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", s or ""))


def prf(got, want):
    tp = len(got & want)
    return tp, len(got), len(want)


def score(texts, truth):
    rows, tot = [], {}
    for p in truth["products"]:
        text = "\n".join(texts.get(f, "") for f in p["photos"])
        r = read_label(text)
        flat = squash(text)
        want_decl = canon(p["declared"])
        want_cc = canon(p["cross_contact"])
        want_rep = {n.replace("-", "") for n in p["report_numbers"]}
        got_cc = set().union(*[allergens_in(s) for s in r.cross_contact]) if r.cross_contact else set()
        row = {
            "id": p["id"], "product": p["product"].split(" (")[0],
            "declared": prf(canon(r.declared), want_decl),
            "cross_contact": prf(got_cc, want_cc),
            "report": prf(set(r.report_numbers), want_rep),
            "report_seen": (sum(n in re.sub(r"\D", "", text) for n in want_rep), len(want_rep)),
            "ingredients": difflib.SequenceMatcher(None, squash(r.ingredients), squash(p["ingredients"])).ratio(),
            # best-matching stretch of the raw text, to see what the reader got before parsing
            "ingredients_seen": difflib.SequenceMatcher(None, flat, squash(p["ingredients"])).find_longest_match().size
                                / max(1, len(squash(p["ingredients"]))),
            "decl_seen": "함유" in text and want_decl <= allergens_in(text),
            "got": {"declared": r.declared, "cross_contact": r.cross_contact, "report": r.report_numbers},
        }
        rows.append(row)
        for k in ("declared", "cross_contact", "report"):
            t = tot.setdefault(k, [0, 0, 0])
            for i in range(3):
                t[i] += row[k][i]
    return rows, tot


def fmt(tp, got, want):
    return f"{tp}/{want}" + (f" (+{got - tp} wrong)" if got > tp else "")


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("texts")
    ap.add_argument("--name", default="")
    ap.add_argument("--json", help="write per-product results here")
    a = ap.parse_args(argv)
    texts = json.loads(Path(a.texts).read_text(encoding="utf-8"))
    truth = json.loads(TRUTH.read_text(encoding="utf-8"))
    rows, tot = score(texts, truth)
    print(f"== {a.name or a.texts}")
    print(f"{'#':>2} {'product':<16} {'declared':<14} {'cross-contact':<14} {'report':<10} {'rep seen':<8} ingr  seen")
    for r in rows:
        print(f"{r['id']:>2} {r['product'][:16]:<16} {fmt(*r['declared']):<14} {fmt(*r['cross_contact']):<14} "
              f"{fmt(*r['report']):<10} {'%d/%d' % r['report_seen']:<8} {r['ingredients']:.2f}  {r['ingredients_seen']:.2f}")
    for k, (tp, got, want) in tot.items():
        print(f"{k:>14}: recall {tp}/{want} = {tp / max(1, want):.0%}, precision {tp}/{got} = {tp / max(1, got):.0%}")
    n = len(rows)
    print(f"{'products':>14}: declared box fully right {sum(r['declared'][0] == r['declared'][2] == r['declared'][1] for r in rows)}/{n}, "
          f"mean ingredient similarity {sum(r['ingredients'] for r in rows) / n:.2f}")
    if a.json:
        Path(a.json).write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
