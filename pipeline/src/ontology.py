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
ROOTS_PATH = Path(__file__).parent.parent / "ontology" / "roots_v1.csv"

# Tier-1 affixes: processing/origin words around a known key (냉동다진마늘 → 마늘).
# Stripping them changes form, not substance, so the root entry's attributes hold;
# confidence is still capped because the match is inferred, not listed.
PREFIXES = ("냉동", "냉장", "건조", "볶은", "볶음", "다진", "깐", "생", "살균", "분리", "농축",
            "유기농", "국산", "수입", "청양", "구운", "압착")
SUFFIXES = ("분말", "가루", "농축액", "추출물", "추출액", "엑기스", "페이스트", "퓨레", "농축", "추출",
            "분태", "농축과즙", "과즙", "주스", "즙", "액", "슬라이스", "견과")
AFFIX_MAX_STRIPS = 4
AFFIX_CONFIDENCE_CAP = "medium"
_CONF_RANK = {"low": 0, "medium": 1, "high": 2}

# Category endings: 비타민D3혼합제제 is a preparation whose other components
# are unreported, so it maps to the opaque entry, never to its named part.
CATEGORY_SUFFIXES = (("혼합제제", "혼합제제"), ("제제", "혼합제제"), ("혼합분말", "혼합제제"),
                     ("향", "기타향료"), ("에센스", "기타향료"))

# Tier-2 risk roots (roots_v1.csv): a root inside an otherwise unknown name
# (돼지지방 ⊃ 돼지) can only ADD risk. Blank root columns take these values,
# which leave everything the root does not assert as unknown.
ROOT_DEFAULTS = {"kind": "ingredient", "animal": "unknown", "pork": "possible",
                 "alcohol": "possible", "vegetarian": "uncertain", "vegan": "uncertain",
                 "halal": "doubtful", "confidence": "low"}
# 우유맛, 딸기향: the name describes a flavour, not a substance, so roots say nothing.
# A root directly followed by a flavour word (밀크향분말, 쇠고기맛분말, 닭고기맛베이스)
# is skipped too.
FLAVOUR_ENDINGS = ("맛", "향", "향료", "풍미")
FLAVOUR_WORDS = ("맛", "향", "풍미")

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
MANDATORY_ALLERGENS = ALLERGENS - {"sesame", "tree_nut"}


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
    note), 'affix' (key matched after stripping PREFIXES/SUFFIXES), 'category'
    (an ending such as …혼합제제 or …향 mapped to an opaque entry), or 'root'
    (a risk root found inside the key; only the risk it names is known).
    matched_text: the string that was actually found in the index (or the root).
    """
    entry: Entry
    match_type: str
    matched_text: str
    confidence: str


def _cap(confidence: str, cap: str) -> str:
    return min(confidence, cap, key=_CONF_RANK.__getitem__)


class Ontology:
    def __init__(self, path: Path = CSV_PATH, roots_path: Path = ROOTS_PATH):
        self.entries: List[Entry] = []
        self.index: Dict[str, Entry] = {}
        self.learned: set = set()             # keys added by learn(), not from the CSV
        with open(path, encoding="utf-8", newline="") as f:
            for line_no, row in enumerate(csv.DictReader(f), start=2):
                self._add(row, line_no)
        self.roots: List[tuple] = []          # (root, excludes, Entry), longest root first
        self.root_asserted: Dict[str, frozenset] = {}   # root -> columns its CSV row fills
        with open(roots_path, encoding="utf-8", newline="") as f:
            for line_no, row in enumerate(csv.DictReader(f), start=2):
                self._add_root(row, line_no)
        self.roots.sort(key=lambda r: -len(r[0]))

    def _add_root(self, row, line_no):
        root = normalize_key(row["root"])
        if any(r[0] == root for r in self.roots):
            raise ValueError(f"roots line {line_no}: duplicate root {root!r}")
        self.root_asserted[root] = frozenset(k for k in ROOT_DEFAULTS if row.get(k))
        row = {**row, "key": root, "aliases": "",
               **{k: row.get(k) or v for k, v in ROOT_DEFAULTS.items()}}
        e = self._entry(row, f"roots line {line_no}")
        excludes = tuple(normalize_key(x) for x in row["exclude"].split("|") if x)
        self.roots.append((root, excludes, e))

    def _entry(self, row, where) -> Entry:
        for col, allowed in VOCAB.items():
            if row[col] not in allowed:
                raise ValueError(f"{where}: {col}={row[col]!r} not in {sorted(allowed)}")
        allergens = tuple(a for a in row["allergens"].split("|") if a)
        bad = set(allergens) - ALLERGENS
        if bad:
            raise ValueError(f"{where}: unknown allergen(s) {sorted(bad)}")
        return Entry(
            key=normalize_key(row["key"]),
            aliases=tuple(normalize_key(a) for a in row["aliases"].split("|") if a),
            en=row["en"], kind=row["kind"], allergens=allergens,
            animal=row["animal"], pork=row["pork"], alcohol=row["alcohol"],
            vegetarian=row["vegetarian"], vegan=row["vegan"], halal=row["halal"],
            confidence=row["confidence"], note=row["note"],
        )

    def _add(self, row, line_no):
        e = self._entry(row, f"line {line_no}")
        for k in (e.key,) + e.aliases:
            if k in self.index and self.index[k] is not e:
                raise ValueError(f"line {line_no}: key {k!r} already maps to {self.index[k].key!r}")
            self.index[k] = e
        self.entries.append(e)

    def learn(self, row: dict) -> Optional[Entry]:
        """Adds an entry outside the CSV (src.learn: described by the model, stored in
        learned.db). A key the ontology already knows is left alone: its own entry wins."""
        e = self._entry({**row, "aliases": ""}, f"learned {row.get('key')!r}")
        if e.key in self.index:
            return None
        self.index[e.key] = e
        self.entries.append(e)
        self.learned.add(e.key)
        return e

    def forget(self, key: str) -> bool:
        """Removes a learned entry (rejected or about to be replaced on review); CSV entries stay."""
        if key not in self.learned:
            return False
        e = self.index.pop(key)
        self.entries.remove(e)
        self.learned.discard(key)
        return True

    def asserted(self, r: Resolution) -> Optional[frozenset]:
        """Columns a root match actually states (the rest are ROOT_DEFAULTS
        placeholders meaning unknown); None for other matches, where every
        column is the entry's own value."""
        return self.root_asserted[r.matched_text] if r.match_type == "root" else None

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

    def find_roots(self, key: str) -> List[tuple]:
        """(entry, root) for every risk root inside key, longest first, no overlaps.

        Each root's exclude words are masked first, so 밀감 never yields wheat
        while 밀감밀가루 still does. A longer root claims its span, so 메밀
        (buckwheat) hides the 밀 inside it.
        """
        key = normalize_key(key)
        if key.endswith(FLAVOUR_ENDINGS):
            return []
        taken = [False] * len(key)
        found = []
        for root, excludes, e in self.roots:
            masked = key
            for x in excludes:
                masked = masked.replace(x, " " * len(x))  # keys never contain spaces
            start = masked.find(root)
            while start != -1:
                span = range(start, start + len(root))
                rest = masked[start + len(root):]
                rest = rest[2:] if rest.startswith("고기") else rest
                flavour = rest.startswith(FLAVOUR_WORDS)
                if not flavour and not any(taken[i] for i in span):
                    for i in span:
                        taken[i] = True
                    found.append((e, root))
                    break
                start = masked.find(root, start + 1)
        return found

    def resolve(self, item: Item) -> List[Resolution]:
        """Matches for one parsed item: its own key, else each 'A 또는 B' alternative,
        else the same with affixes stripped (confidence capped at medium),
        else any risk roots inside the key (only the named risk becomes known).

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
        if not found:
            for suffix, target in CATEGORY_SUFFIXES:
                if len(key) > len(suffix) and key.endswith(suffix):
                    add(self.index.get(target), "category", target)
                    break
        # Roots run after a category match too: 치즈혼합분말 is an opaque mix,
        # but the cheese in its name is still a milk allergen.
        if not found or found[0].match_type == "category":
            for k in (item.key,) + tuple(item.alternatives):
                for e, root in self.find_roots(k):
                    add(e, "root", root)
        for n in item.notes:
            add(self.lookup(n), "note", normalize_key(n))
        return found


if __name__ == "__main__":
    o = Ontology()
    print(f"{len(o.entries)} entries, {len(o.index)} keys/aliases")
