"""Ingredient ontology v1: load ontology/ingredients_v1.csv and resolve parser keys.

Each row is one canonical ingredient with dietary attributes. Values are
deliberately not booleans: 'possible', 'uncertain', 'source_dependent' and
'doubtful' carry the cases public data cannot settle. `halal` only expresses
risk — its best value is 'none_known', never 'halal'.
"""
import csv
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional

from src.parser import Item, normalize_key

CSV_PATH = Path(__file__).parent.parent / "ontology" / "ingredients_v1.csv"

# Tier-1 affixes: processing/origin words around a known key (냉동다진마늘 → 마늘).
# Stripping them changes form, not substance, so the root entry's attributes hold;
# confidence is still capped because the match is inferred, not listed.
PREFIXES = ("냉동", "냉장", "건조", "볶은", "다진", "깐", "생", "살균", "분리", "농축",
            "유기농", "국산", "수입", "청양")
SUFFIXES = ("분말", "가루", "농축액", "추출물", "추출액", "엑기스", "페이스트", "퓨레",
            "분태", "즙", "액", "슬라이스")
AFFIX_MAX_STRIPS = 4
AFFIX_CONFIDENCE_CAP = "medium"
_CONF_RANK = {"low": 0, "medium": 1, "high": 2}

VOCAB = {
    "kind": {"ingredient", "additive", "compound", "flavor"},
    "animal": {"no", "dairy", "egg", "meat", "fish", "shellfish", "insect", "bee",
               "source_dependent", "unknown"},
    "pork": {"no", "yes", "possible"},
    "alcohol": {"no", "yes", "possible"},
    "vegetarian": {"yes", "likely", "uncertain", "no"},
    "vegan": {"yes", "likely", "uncertain", "no"},
    "halal": {"none_known", "doubtful", "prohibited"},
    "confidence": {"high", "medium", "low"},
}
# Korean mandatory allergen labelling groups plus international extras
ALLERGENS = {
    "egg", "milk", "buckwheat", "peanut", "soy", "wheat", "mackerel", "crab", "shrimp",
    "pork", "peach", "tomato", "sulfite", "walnut", "chicken", "beef", "squid",
    "shellfish", "pine_nut",                     # 식품 등의 표시기준 알레르기 유발물질
    "sesame", "tree_nut",                        # not mandatory in Korea
}


@dataclass(frozen=True)
class Entry:
    key: str
    aliases: tuple
    en: str
    kind: str
    allergens: tuple
    animal: str
    pork: str
    alcohol: str
    vegetarian: str
    vegan: str
    halal: str
    confidence: str
    note: str


@dataclass(frozen=True)
class Resolution:
    """How one item matched an entry, so every verdict stays traceable.

    match_type: 'exact' (item key), 'alternative' ('A 또는 B'), 'note' (bracket
    note), or 'affix' (key matched after stripping PREFIXES/SUFFIXES).
    matched_text: the string that was actually found in the index.
    """
    entry: Entry
    match_type: str
    matched_text: str
    confidence: str


def _cap(confidence: str, cap: str) -> str:
    return min(confidence, cap, key=_CONF_RANK.__getitem__)


class Ontology:
    def __init__(self, path: Path = CSV_PATH):
        self.entries: List[Entry] = []
        self.index: Dict[str, Entry] = {}
        with open(path, encoding="utf-8", newline="") as f:
            for line_no, row in enumerate(csv.DictReader(f), start=2):
                self._add(row, line_no)

    def _add(self, row, line_no):
        for col, allowed in VOCAB.items():
            if row[col] not in allowed:
                raise ValueError(f"line {line_no}: {col}={row[col]!r} not in {sorted(allowed)}")
        allergens = tuple(a for a in row["allergens"].split("|") if a)
        bad = set(allergens) - ALLERGENS
        if bad:
            raise ValueError(f"line {line_no}: unknown allergen(s) {sorted(bad)}")
        e = Entry(
            key=normalize_key(row["key"]),
            aliases=tuple(normalize_key(a) for a in row["aliases"].split("|") if a),
            en=row["en"], kind=row["kind"], allergens=allergens,
            animal=row["animal"], pork=row["pork"], alcohol=row["alcohol"],
            vegetarian=row["vegetarian"], vegan=row["vegan"], halal=row["halal"],
            confidence=row["confidence"], note=row["note"],
        )
        for k in (e.key,) + e.aliases:
            if k in self.index and self.index[k] is not e:
                raise ValueError(f"line {line_no}: key {k!r} already maps to {self.index[k].key!r}")
            self.index[k] = e
        self.entries.append(e)

    def lookup(self, key: str) -> Optional[Entry]:
        return self.index.get(normalize_key(key))

    def strip_affixes(self, key: str) -> Optional[tuple]:
        """(entry, matched_text) for the fewest-strips affix match, else None.

        Breadth-first, so 생강분말 → 생강 (one strip) wins over 생|강분말. The
        unstripped key itself is not tried: callers do the exact lookup first.
        """
        key = normalize_key(key)
        seen, queue = {key}, deque([(key, 0)])
        while queue:
            cur, depth = queue.popleft()
            if depth == AFFIX_MAX_STRIPS:
                continue
            nxt = [cur[len(p):] for p in PREFIXES if cur.startswith(p)]
            nxt += [cur[:-len(s)] for s in SUFFIXES if cur.endswith(s)]
            for cand in nxt:
                if not cand or cand in seen:
                    continue
                seen.add(cand)
                e = self.index.get(cand)
                if e:
                    return e, cand
                queue.append((cand, depth + 1))
        return None

    def resolve(self, item: Item) -> List[Resolution]:
        """Matches for one parsed item: its own key, else each 'A 또는 B' alternative,
        else the same with affixes stripped (confidence capped at medium).

        Notes are also checked (e.g. 합성착향료(Ethanol)) because they can name
        a substance that matters, such as ethanol as a flavour carrier.
        """
        found: List[Resolution] = []

        def add(e, match_type, text, cap=None):
            if e and all(r.entry is not e for r in found):
                conf = _cap(e.confidence, cap) if cap else e.confidence
                found.append(Resolution(e, match_type, text, conf))

        key = normalize_key(item.key)
        add(self.index.get(key), "exact", key)
        if not found:
            for a in item.alternatives:
                add(self.lookup(a), "alternative", normalize_key(a))
        if not found:
            for k in (item.key,) + tuple(item.alternatives):
                hit = self.strip_affixes(k)
                if hit:
                    add(hit[0], "affix", hit[1], AFFIX_CONFIDENCE_CAP)
        for n in item.notes:
            add(self.lookup(n), "note", normalize_key(n))
        return found


if __name__ == "__main__":
    o = Ontology()
    print(f"{len(o.entries)} entries, {len(o.index)} keys/aliases")
